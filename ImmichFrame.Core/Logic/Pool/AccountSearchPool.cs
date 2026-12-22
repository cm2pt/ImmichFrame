using ImmichFrame.Core.Api;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;

namespace ImmichFrame.Core.Logic.Pool;

/// <summary>
/// The account's library search. In the default random order each request asks Immich for a
/// random sample. In the other orders (<see cref="SlideshowOrders"/>) it deals from a deck: the
/// ids of every matching photo, shuffled or by date taken, walked once and then rebuilt, so
/// photos added in the meantime join the next round.
/// </summary>
public class AccountSearchPool(
    IApiCache apiCache,
    ImmichApi immichApi,
    IAccountSettings accountSettings,
    Func<string>? order = null,
    Random? random = null,
    CancellationToken replaced = default) : IAssetPool
{
    /// <summary>Immich's largest page for a metadata search.</summary>
    internal const int DeckPageSize = 1000;

    /// <summary>A cap on the deck, so a huge library can't hold the server's memory.</summary>
    internal const int MaxDeckSize = 250_000;

    /// <summary>Deleted photos one call skips before it settles for what it has; the next call goes on
    /// from there. A key that lost its access answers "gone" for every photo in the deck.</summary>
    public const int MaxMissesPerCall = 100;

    private readonly Random _random = random ?? Random.Shared;
    private readonly SemaphoreSlim _deckLock = new(1, 1);
    private List<Guid>? _deck;
    private string? _deckOrder;
    private int _position;
    private List<Guid>? _nextDeck;
    private string? _nextDeckOrder;

    private string Order => SlideshowOrders.Normalize(order?.Invoke());

    public async Task<long> GetAssetCount(CancellationToken ct = default)
    {
        var (tagIds, excludedTagIds) = await ResolveTags(ct);
        if (SearchFilters.HasConfiguredSource(accountSettings) && !SearchFilters.HasMatchingBranch(accountSettings, tagIds))
        {
            return 0;
        }

        var filter = SearchFilters.ForAccount(accountSettings, tagIds, excludedTagIds);
        return await apiCache.GetOrAddAsync("stats", async () =>
        {
            var stats = await immichApi.SearchAssetStatisticsAsync(new StatisticsSearchDto
            {
                Filter = filter
            }, ct);
            return stats.Total;
        });
    }

    public Task<IEnumerable<AssetResponseDto>> GetAssets(int requested, CancellationToken ct = default) =>
        Take(requested, advance: true, ct);

    /// <summary>The photos that come next, without using them up (the admin page's "Up next").</summary>
    public Task<IEnumerable<AssetResponseDto>> PeekAssets(int requested, CancellationToken ct = default) =>
        Take(requested, advance: false, ct);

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
            var misses = 0;
            // A deck that was emptied once, or a library with no matches, gives up after one rebuild.
            var rebuilt = false;
            while (dealt.Count < requested && misses < MaxMissesPerCall)
            {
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

                var batch = deck.Skip(position).Take(requested - dealt.Count).ToList();
                var assets = await FetchAssets(batch, ct);
                position += batch.Count;
                misses += batch.Count - assets.Count;
                dealt.AddRange(assets);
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
        var (ids, cursor, page) = await SearchPage(currentOrder, filter, null, null, ct);
        var hasMore = cursor != null || page != null;
        var assets = await FetchAssets(ids.Take(requested).ToList(), ct);
        return assets.Count == requested || (!hasMore && ids.Count <= requested) ? assets : null;
    }

    private async Task<List<AssetResponseDto>> FetchAssets(List<Guid> ids, CancellationToken ct) =>
        (await Task.WhenAll(ids.Select(id => FetchAsset(id, ct)))).OfType<AssetResponseDto>().ToList();

    /// <summary>The photo, or null when it was deleted since the deck was built. Immich answers 400 for
    /// an asset that is missing or not the account's. Anything else (401, 429, 502…) is Immich's
    /// trouble, not the photo's, and is thrown.</summary>
    private async Task<AssetResponseDto?> FetchAsset(Guid id, CancellationToken ct)
    {
        try
        {
            return await immichApi.GetAssetInfoAsync(id, null, null, ct);
        }
        catch (ApiException ex) when (ex.StatusCode is 400 or 404)
        {
            return null;
        }
    }

    private async Task<(List<Guid> Ids, string? Cursor, long? Page)> SearchPage(
        string currentOrder, SearchFilter filter, string? cursor, long? page, CancellationToken ct)
    {
        var direction = currentOrder == SlideshowOrders.NewestFirst ? AssetOrder.Desc : AssetOrder.Asc;
        var response = await immichApi.SearchAssetsAsync(null, null, new MetadataSearchDto
        {
            Filter = filter,
            Size = DeckPageSize,
            // Not the deprecated Order field: Immich rejects it next to Filter/OrderBy.
            OrderBy = new SearchOrder { Field = SearchOrderField.FileCreatedAt, Direction = direction },
            Cursor = cursor,
            Page = page
        }, ct);

        var ids = (response?.Assets?.Items ?? []).Select(a => a.Id).ToList();
        var nextCursor = response?.Assets?.NextCursor;
        long? nextPage = nextCursor == null && long.TryParse(response?.Assets?.NextPage, out var next) ? next : null;
        return ids.Count == 0 ? (ids, null, null) : (ids, nextCursor, nextPage);
    }

    private async Task<List<Guid>> BuildDeck(string currentOrder, SearchFilter filter, CancellationToken ct)
    {
        // A pool that was replaced (an account changed) stops reading the library: nobody will see
        // the deck it's building.
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct, replaced);
        var ids = new List<Guid>();
        string? cursor = null;
        long? page = null;
        do
        {
            cts.Token.ThrowIfCancellationRequested();
            (var pageIds, cursor, page) = await SearchPage(currentOrder, filter, cursor, page, cts.Token);
            ids.AddRange(pageIds);
        } while ((cursor != null || page != null) && ids.Count < MaxDeckSize);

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
