using System.Runtime.ExceptionServices;
using ImmichFrame.Core.Exceptions;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Immich;
using ImmichFrame.Core.Immich.Client.Models;
using ImmichFrame.Core.Interfaces;
using AssetResponseDto = ImmichFrame.Core.Models.AssetResponseDto;

namespace ImmichFrame.Core.Logic.Pool;

/// <summary>
/// The account's library search. In the default random order each request asks Immich for a
/// random sample. In the other orders (<see cref="SlideshowOrders"/>) it deals from a deck: the
/// ids of every matching photo, shuffled or by date taken, walked once and then rebuilt, so
/// photos added in the meantime join the next round. Newest first, the new ones come next.
/// </summary>
public class AccountSearchPool(
    IApiCache apiCache,
    IImmichApi immichApi,
    IAccountSettings accountSettings,
    Func<string>? order = null,
    Random? random = null,
    CancellationToken replaced = default,
    TimeProvider? time = null) : IAssetPool
{
    /// <summary>Immich's largest page for a metadata search.</summary>
    internal const int DeckPageSize = 1000;

    /// <summary>A cap on the deck, so a huge library can't hold the server's memory.</summary>
    internal const int MaxDeckSize = 250_000;

    /// <summary>Photos one call skips (deleted, or ones Immich can't give) before it settles for what it
    /// has; the next call goes on from there. A key that lost its access answers "gone" for every photo
    /// in the deck.</summary>
    public const int MaxMissesPerCall = 100;

    /// <summary>Photos from elsewhere in the deck that tell a photo that fails from an Immich that does.</summary>
    internal const int ProbeCount = 5;

    /// <summary>How often, newest first, to look for photos added since the round began.</summary>
    public static readonly TimeSpan NewPhotosEvery = TimeSpan.FromMinutes(1);

    private static readonly TimeSpan VersionTimeout = TimeSpan.FromSeconds(5);

    /// <summary>How often to ask again for a version that something in between hides.</summary>
    private static readonly TimeSpan HiddenVersionEvery = TimeSpan.FromMinutes(5);

    /// <summary>The same when Immich may be down or just starting.</summary>
    private static readonly TimeSpan LostVersionEvery = TimeSpan.FromSeconds(1);

    private readonly Random _random = random ?? Random.Shared;
    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly SemaphoreSlim _deckLock = new(1, 1);
    private List<Guid>? _deck;
    private string? _deckOrder;
    private int _position;
    private List<Guid>? _nextDeck;
    private string? _nextDeckOrder;
    private DateTimeOffset _lookedForNewPhotos;
    private DateTimeOffset _askVersionAgain;

    private string Order => SlideshowOrders.Normalize(order?.Invoke());

    public Task<long> GetAssetCount(CancellationToken ct = default) => Filtered(() => Count(ct), ct);

    private async Task<long> Count(CancellationToken ct)
    {
        var (tagIds, excludedTagIds) = await ResolveTags(ct);
        if (SearchFilters.HasConfiguredSource(accountSettings) && !SearchFilters.HasMatchingBranch(accountSettings, tagIds))
        {
            return 0;
        }

        var filter = SearchFilters.ForAccount(accountSettings, tagIds, excludedTagIds);
        return await apiCache.GetOrAddAsync("stats", () =>
            immichApi.CountAssetsAsync(new StatisticsSearchDto { Filter = filter }, ct));
    }

    public Task<IEnumerable<AssetResponseDto>> GetAssets(int requested, CancellationToken ct = default) =>
        Filtered(() => Take(requested, advance: true, ct), ct);

    /// <summary>The photos that come next, without using them up (the admin page's "Up next").</summary>
    public Task<IEnumerable<AssetResponseDto>> PeekAssets(int requested, CancellationToken ct = default) =>
        Filtered(() => Take(requested, advance: false, ct), ct);

    private async Task<IEnumerable<AssetResponseDto>> Take(int requested, bool advance, CancellationToken ct)
    {
        var (tagIds, excludedTagIds) = await ResolveTags(ct);
        if (SearchFilters.HasConfiguredSource(accountSettings) && !SearchFilters.HasMatchingBranch(accountSettings, tagIds))
        {
            return [];
        }

        var filter = SearchFilters.ForAccount(accountSettings, tagIds, excludedTagIds);
        var currentOrder = Order;
        if (currentOrder == SlideshowOrders.Random)
        {
            return await immichApi.SearchRandomAsync(new RandomSearchDto
            {
                Size = requested,
                WithExif = true,
                WithPeople = true,
                Filter = filter
            }, ct);
        }

        return await Deal(requested, advance, currentOrder, filter, ct);
    }

    private async Task<IEnumerable<AssetResponseDto>> Deal(
        int requested, bool advance, string currentOrder, SearchFilter filter, CancellationToken ct)
    {
        var dealt = new List<AssetResponseDto>(Math.Max(requested, 0));
        await _deckLock.WaitAsync(ct);
        try
        {
            // Everything works on local copies until the photos are in hand, so a request that fails
            // (Immich down, busy, refusing the key) leaves the screens' place where it was. A peek
            // (advance=false) never moves it.
            var deck = _deckOrder == currentOrder ? _deck : null;
            var position = deck == null ? 0 : _position;
            if (currentOrder == SlideshowOrders.NewestFirst && position < deck?.Count
                && _time.GetUtcNow() - _lookedForNewPhotos >= NewPhotosEvery)
            {
                deck.InsertRange(position, await NewPhotos(deck, currentOrder, filter, ct));
            }

            var misses = 0;
            // A deck that was emptied once, or a library with no matches, gives up after one rebuild.
            var rebuilt = false;
            var pruned = false;
            while (dealt.Count < requested)
            {
                if (misses >= MaxMissesPerCall)
                {
                    if (dealt.Count > 0 || rebuilt || pruned)
                    {
                        break;
                    }

                    // Nothing but skipped photos: many were deleted at once. Rather than show nothing,
                    // the rest of the round goes on without what is no longer in the library. Once:
                    // a key that lost its access would go on forever.
                    pruned = true;
                    misses = 0;
                    var library = await BuildDeck(currentOrder, filter, ct);
                    var present = library.ToHashSet();
                    // The shown ones stay in front: NewPhotos would take them for new.
                    deck = [.. deck!.Take(position), .. deck!.Skip(position).Where(present.Contains)];
                    if (position >= deck.Count)
                    {
                        _nextDeck = library;
                        _nextDeckOrder = currentOrder;
                    }
                }

                if (deck == null || position >= deck.Count)
                {
                    if (rebuilt)
                    {
                        break;
                    }

                    // Looking at the start of a round by date takes its first page only.
                    if (!advance && NextDeckFor(currentOrder) == null && currentOrder != SlideshowOrders.Shuffle
                        && await PeekFirstPage(requested - dealt.Count, currentOrder, filter, ct) is { } firstPage)
                    {
                        dealt.AddRange(firstPage);
                        break;
                    }

                    // A new round is kept in _nextDeck until it's dealt from: the round the screens get
                    // is the one the admin previewed, and a failed request doesn't build it twice.
                    if (NextDeckFor(currentOrder) == null)
                    {
                        _nextDeck = await BuildDeck(currentOrder, filter, ct);
                        _nextDeckOrder = currentOrder;
                    }

                    deck = _nextDeck!;
                    position = 0;
                    rebuilt = true;
                    if (deck.Count == 0)
                    {
                        break;
                    }
                }

                var (assets, used, failure) = await FetchAssets(deck, position, requested - dealt.Count, ct);
                position += used;
                misses += used - assets.Count;
                dealt.AddRange(assets);
                if (failure != null)
                {
                    // What was in hand before Immich failed is shown; the next call starts at the
                    // photo that failed.
                    if (dealt.Count == 0)
                    {
                        ExceptionDispatchInfo.Throw(failure);
                    }

                    break;
                }
            }

            if (advance)
            {
                _deck = deck;
                _deckOrder = currentOrder;
                _position = position;
                if (rebuilt)
                {
                    _nextDeck = null;
                    _nextDeckOrder = null;
                }
            }
            else if (rebuilt && deck!.Count == 0)
            {
                // Nothing matched: the screens look again rather than being dealt an empty round.
                _nextDeck = null;
                _nextDeckOrder = null;
            }
        }
        finally
        {
            _deckLock.Release();
        }

        return dealt;
    }

    private List<Guid>? NextDeckFor(string currentOrder) => _nextDeckOrder == currentOrder ? _nextDeck : null;

    /// <summary>
    /// The first photos of a round by date, from one page of the library instead of all of it. Null
    /// when that page isn't enough (photos in it are gone), for the whole deck to answer.
    /// </summary>
    private async Task<List<AssetResponseDto>?> PeekFirstPage(int requested, string currentOrder, SearchFilter filter, CancellationToken ct)
    {
        var (ids, cursor) = await SearchPage(currentOrder, filter, null, ct);
        var (assets, _, failure) = await FetchAssets(ids, 0, requested, ct);
        if (failure != null)
        {
            ExceptionDispatchInfo.Throw(failure);
        }

        return assets.Count == requested || (cursor == null && ids.Count <= requested) ? assets : null;
    }

    /// <summary>
    /// The next photos of the deck, without the ones that are gone, and how many places that used up.
    /// A photo Immich can't give (its record is broken, or the client can't read it) is skipped too,
    /// or it would hold up the slideshow for good, but only while Immich gives others. When Immich
    /// itself is in trouble, the places used end before the first photo that failed, and
    /// <c>Failure</c> says why. Refusing the key (401) or asking to slow down (429) is never about a
    /// photo, and is thrown.
    /// </summary>
    private async Task<(List<AssetResponseDto> Assets, int Used, Exception? Failure)> FetchAssets(
        List<Guid> deck, int position, int count, CancellationToken ct)
    {
        var results = await Task.WhenAll(deck.Skip(position).Take(count).Select(id => FetchAsset(id, ct)));
        var failed = Enumerable.Range(0, results.Length).Where(i => results[i].Failure != null).ToList();
        if (failed.Count > 0)
        {
            ThrowIfRefused(results);
            if (!await IsAboutThePhotos(results, deck, position, ct))
            {
                return (Loaded(results.Take(failed[0])), failed[0], results[failed[0]].Failure);
            }

            // Once more, for one that only stumbled: what's skipped now isn't shown this round.
            var again = await Task.WhenAll(failed.Select(i => FetchAsset(deck[position + i], ct)));
            ThrowIfRefused(again);
            for (var i = 0; i < failed.Count; i++)
            {
                results[failed[i]] = again[i];
            }
        }

        return (Loaded(results), results.Length, null);
    }

    private static List<AssetResponseDto> Loaded(IEnumerable<FetchResult> results) =>
        results.Select(r => r.Asset).OfType<AssetResponseDto>().ToList();

    private static void ThrowIfRefused(IEnumerable<FetchResult> results)
    {
        if (results.FirstOrDefault(r => r.Failure is ImmichApiException { StatusCode: 401 or 429 }).Failure is { } refused)
        {
            ExceptionDispatchInfo.Throw(refused);
        }
    }

    /// <summary>
    /// Whether the failures are the photos' own: Immich gives (nearly) all of a few others, taken from
    /// all over the deck, as broken ones tend to sit together. In an outage, even one where a request
    /// gets through now and then, it doesn't. Not asked when nothing loaded and the answers can't come
    /// from a photo (no connection, 502…).
    /// </summary>
    private async Task<bool> IsAboutThePhotos(FetchResult[] results, List<Guid> deck, int position, CancellationToken ct)
    {
        var anyLoaded = results.Any(r => r.Asset != null);
        // 200: an answer the client can't read.
        if (!anyLoaded && !results.Any(r => r.Failure is ImmichApiException { StatusCode: 200 or 500 }))
        {
            return false;
        }

        var others = deck.Count - results.Length;
        if (others == 0)
        {
            return anyLoaded;
        }

        var probes = Math.Min(ProbeCount, others);
        var answers = await Task.WhenAll(Enumerable.Range(0, probes)
            .Select(i => deck[(int)((position + results.Length + (long)i * others / probes) % deck.Count)])
            .Select(id => FetchAsset(id, ct)));
        var loaded = answers.Count(r => r.Asset != null);
        var failed = answers.Count(r => r.Failure != null);
        return loaded > failed && failed <= 1;
    }

    /// <summary>A photo, or why it couldn't be had. Neither: it's gone.</summary>
    private readonly record struct FetchResult(AssetResponseDto? Asset, Exception? Failure);

    /// <summary>Immich answers 400 for an asset that is missing or not the account's.</summary>
    private async Task<FetchResult> FetchAsset(Guid id, CancellationToken ct)
    {
        try
        {
            return new(await immichApi.GetAssetInfoAsync(id, ct), null);
        }
        catch (ImmichApiException ex) when (ex.StatusCode is 400 or 404)
        {
            return default;
        }
        catch (Exception ex) when (!ct.IsCancellationRequested && !ex.IsCancellation())
        {
            return new(null, ex);
        }
    }

    private async Task<(List<Guid> Ids, string? Cursor)> SearchPage(
        string currentOrder, SearchFilter filter, string? cursor, CancellationToken ct)
    {
        var direction = currentOrder == SlideshowOrders.NewestFirst ? AssetOrder.Desc : AssetOrder.Asc;
        var found = await immichApi.SearchAssetsAsync(new MetadataSearchDto
        {
            Filter = filter,
            Size = DeckPageSize,
            // Not the deprecated Order field: Immich rejects it next to Filter/OrderBy.
            OrderBy = new SearchOrder { Field = SearchOrderField.FileCreatedAt, Direction = direction },
            Cursor = cursor
        }, ct);

        return found.Ids.Count == 0 ? ([], null) : (found.Ids.ToList(), found.NextCursor);
    }

    /// <summary>
    /// The photos at the top of the library that the deck doesn't know: added since its round began.
    /// Goes on to the next page while a whole page is new. Ones taken longer ago join the next round.
    /// </summary>
    private async Task<List<Guid>> NewPhotos(List<Guid> deck, string currentOrder, SearchFilter filter, CancellationToken ct)
    {
        _lookedForNewPhotos = _time.GetUtcNow();
        var known = deck.ToHashSet();
        var added = new List<Guid>();
        string? cursor = null;
        bool allNew;
        try
        {
            do
            {
                (var ids, cursor) = await SearchPage(currentOrder, filter, cursor, ct);
                var unknown = ids.Where(id => !known.Contains(id)).ToList();
                added.AddRange(unknown);
                allNew = unknown.Count == ids.Count;
            } while (allNew && cursor != null && deck.Count + added.Count < MaxDeckSize);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested && !ex.IsCancellation())
        {
            // An extra: the round goes on without it, and the photos themselves say if Immich is in trouble.
        }

        return added;
    }

    private async Task<List<Guid>> BuildDeck(string currentOrder, SearchFilter filter, CancellationToken ct)
    {
        _lookedForNewPhotos = _time.GetUtcNow();
        // A pool that was replaced (an account changed) stops reading the library: nobody will see
        // the deck it's building.
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct, replaced);
        var ids = new List<Guid>();
        string? cursor = null;
        do
        {
            cts.Token.ThrowIfCancellationRequested();
            (var pageIds, cursor) = await SearchPage(currentOrder, filter, cursor, cts.Token);
            ids.AddRange(pageIds);
        } while (cursor != null && ids.Count < MaxDeckSize);

        if (ids.Count > MaxDeckSize)
        {
            ids.RemoveRange(MaxDeckSize, ids.Count - MaxDeckSize);
        }

        if (currentOrder == SlideshowOrders.Shuffle)
        {
            // Fisher–Yates: every order equally likely.
            for (var i = ids.Count - 1; i > 0; i--)
            {
                var j = _random.Next(i + 1);
                (ids[i], ids[j]) = (ids[j], ids[i]);
            }
        }

        return ids;
    }

    /// <summary>
    /// Asks Immich for photos, if it filters them. A version that didn't come only counts when the photos
    /// do: if they fail too, Immich itself is away, and another version may come back.
    /// </summary>
    private async Task<T> Filtered<T>(Func<Task<T>> ask, CancellationToken ct)
    {
        await RequireFilter(ct);
        try
        {
            return await ask();
        }
        catch when (_askVersionAgain != DateTimeOffset.MaxValue)
        {
            _askVersionAgain = default;
            throw;
        }
    }

    /// <summary>
    /// Stops at an Immich without a photo filter (<see cref="ImmichVersions.Oldest"/>). Only a clear
    /// answer counts: a proxy may hide the version, and the slideshow works there.
    /// </summary>
    private async Task RequireFilter(CancellationToken ct)
    {
        var asked = _time.GetUtcNow();
        if (asked < _askVersionAgain) return;

        using var limit = new CancellationTokenSource(VersionTimeout, _time);
        using var either = CancellationTokenSource.CreateLinkedTokenSource(ct, limit.Token);
        try
        {
            var version = await immichApi.GetServerVersionAsync(either.Token);
            // Not remembered, so an Immich that was updated is used at once.
            if (version.TooOld(accountSettings.ImmichServerUrl) is { } tooOld)
            {
                // Nothing filtered a round it gave while its version was unknown.
                _deckOrder = _nextDeckOrder = null;
                throw new ImmichTooOldException(tooOld);
            }

            _askVersionAgain = DateTimeOffset.MaxValue;
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException or ImmichApiException { StatusCode: >= 500 })
        {
            // Twice as long as it took on top: a version that is slow to fail would hold up photo after photo.
            _askVersionAgain = _time.GetUtcNow() + LostVersionEvery + 2 * (_time.GetUtcNow() - asked);
        }
        catch (Exception ex) when (ex is not ImmichTooOldException && !ct.IsCancellationRequested)
        {
            _askVersionAgain = _time.GetUtcNow() + HiddenVersionEvery;
        }
    }

    private async Task<(IReadOnlyList<Guid> TagIds, IReadOnlyList<Guid> ExcludedTagIds)> ResolveTags(CancellationToken ct)
    {
        var wanted = accountSettings.Tags ?? [];
        var excluded = accountSettings.ExcludedTags ?? [];
        if (wanted.Count == 0 && excluded.Count == 0)
        {
            return ([], []);
        }

        var allTags = await apiCache.GetOrAddAsync($"allTags_{accountSettings.ImmichServerUrl}",
            () => immichApi.GetAllTagsAsync(ct));
        var tagValueToTag = allTags.ToDictionary(t => t.Value);
        List<Guid> Resolve(IEnumerable<string> values) => values
            .Where(tagValueToTag.ContainsKey)
            .Select(value => tagValueToTag[value].Id)
            .ToList();

        return (Resolve(wanted), Resolve(excluded));
    }
}
