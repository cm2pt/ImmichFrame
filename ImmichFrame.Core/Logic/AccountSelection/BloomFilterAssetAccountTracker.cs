using System.Collections.Concurrent;
using BloomFilter;
using ImmichFrame.Core.Api;
using ImmichFrame.Core.Exceptions;
using ImmichFrame.Core.Interfaces;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.Core.Logic.AccountSelection;

/// <summary>
/// Remembers which account each photo came from. Each build of the accounts records afresh, in a
/// filter sized for what the account shows now (an account widened from an album to its whole
/// library would overfill an old one and claim every photo). The previous build's record of an
/// account that is still there (same server and key) is kept as a second lookup until the next
/// rebuild, so photos a screen queued before a change still find their account.
/// </summary>
public class BloomFilterAssetAccountTracker(ILogger<BloomFilterAssetAccountTracker> _logger) : IAssetAccountTracker
{
    // Lazy<Task<...>> so concurrent RecordAssetLocation calls for the same account build
    // exactly one filter (GetOrAdd alone doesn't guarantee single execution of the factory).
    private readonly ConcurrentDictionary<IAccountImmichFrameLogic, Lazy<Task<IBloomFilter>>> logicToFilter =
        new(ReferenceEqualityComparer.Instance);

    private readonly object _rebuild = new();
    private volatile Dictionary<object, IBloomFilter> _previous = new();

    private readonly record struct Identity(string Server, string Key);

    /// <summary>The same server and API key are the same photos, whatever else changed.</summary>
    private static object KeyOf(IAccountImmichFrameLogic account) =>
        account.AccountSettings is { } settings
            ? new Identity(settings.ImmichServerUrl ?? string.Empty, settings.ApiKeyFile ?? settings.ApiKey ?? string.Empty)
            : account;

    public async ValueTask<bool> RecordAssetLocation(IAccountImmichFrameLogic account, Guid assetId)
    {
        var lazyFilter = logicToFilter.GetOrAdd(account, acc => new Lazy<Task<IBloomFilter>>(() => NewFilter(acc)));
        IBloomFilter filter;
        try
        {
            filter = await lazyFilter.Value;
        }
        catch
        {
            // A faulted Lazy would otherwise be cached forever; evict it (only if it is
            // still this exact entry) so the next call rebuilds the filter.
            logicToFilter.TryRemove(KeyValuePair.Create(account, lazyFilter));
            throw;
        }
        return await filter.AddAsync(assetId.ToString());
    }

    private async Task<IBloomFilter> NewFilter(IImmichFrameLogic account)
    {
        return FilterBuilder.Build(await account.GetTotalAssets());
    }

    /// <summary>
    /// The accounts to try for the asset, in order: those whose record of this build holds it,
    /// then those whose record of the build before holds it; when none does, the first account
    /// (one try, no fan-out).
    /// </summary>
    private List<IAccountImmichFrameLogic> Candidates(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts,
        Func<IAccountImmichFrameLogic, bool>? last)
    {
        var ordered = last == null ? accounts.ToList() : accounts.OrderBy(last).ToList();
        var id = assetId.ToString();
        // A filter still being built cannot have recorded this asset yet.
        var now = ordered.Where(a => logicToFilter.TryGetValue(a, out var f) && f.Value.IsCompletedSuccessfully && f.Value.Result.Contains(id));
        var previous = _previous;
        var before = ordered.Where(a => previous.TryGetValue(KeyOf(a), out var f) && f.Contains(id));
        var candidates = now.Concat(before).Distinct().ToList();
        if (candidates.Count == 0 && ordered.Count > 0)
        {
            // Nobody recorded it (an account's server or key changed since the photo was dealt):
            // one try on the account most likely to answer, rather than refusing the photo.
            _logger.LogDebug("No record of asset {assetId}; trying {account}", assetId, ordered[0]);
            candidates.Add(ordered[0]);
        }

        return candidates;
    }

    public T ForAsset<T>(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts, Func<IAccountImmichFrameLogic, T> f,
        Func<IAccountImmichFrameLogic, bool>? last = null)
    {
        var candidates = Candidates(assetId, accounts, last);
        for (var i = 0; i < candidates.Count; i++)
        {
            try
            {
                return f(candidates[i]);
            }
            catch (Exception e) when (i < candidates.Count - 1)
            {
                _logger.LogWarning(e, "Failed to locate asset {assetId} in {account}. Must be false positive, trying next account.", assetId, candidates[i]);
            }
        }

        _logger.LogError("Failed to locate account for asset {assetId}", assetId);
        throw new AssetNotFoundException();
    }

    public async Task<T> ForAssetAsync<T>(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts, Func<IAccountImmichFrameLogic, Task<T>> f,
        Func<IAccountImmichFrameLogic, bool>? last = null)
    {
        var candidates = Candidates(assetId, accounts, last);
        for (var i = 0; i < candidates.Count; i++)
        {
            try
            {
                return await f(candidates[i]);
            }
            catch (Exception e) when (i < candidates.Count - 1 && NotThere(e))
            {
                // A false positive of the record: this account doesn't have it. The next one may.
                _logger.LogDebug(e, "{account} doesn't have asset {assetId}; trying the next account", candidates[i], assetId);
            }
        }

        _logger.LogError("Failed to locate account for asset {assetId}", assetId);
        throw new AssetNotFoundException();
    }

    /// <summary>Immich's answer for a photo an account doesn't have (or may not read).</summary>
    private static bool NotThere(Exception e) => e is AssetNotFoundException or ApiException { StatusCode: 400 or 404 };

    public void KeepOnly(IEnumerable<IAccountImmichFrameLogic> accounts)
    {
        var current = accounts.ToList();
        var identities = current.Select(KeyOf).ToHashSet();
        lock (_rebuild)
        {
            var previous = new Dictionary<object, IBloomFilter>();
            foreach (var (logic, filter) in logicToFilter)
            {
                if (filter.Value.IsCompletedSuccessfully && identities.Contains(KeyOf(logic)))
                {
                    previous[KeyOf(logic)] = filter.Value.Result;
                }
            }

            // The build before that is dropped now; so are the records of accounts not in this build.
            _previous = previous;
            var keep = current.ToHashSet(ReferenceEqualityComparer.Instance);
            foreach (var logic in logicToFilter.Keys.Where(l => !keep.Contains(l)))
            {
                logicToFilter.TryRemove(logic, out _);
            }
        }
    }
}
