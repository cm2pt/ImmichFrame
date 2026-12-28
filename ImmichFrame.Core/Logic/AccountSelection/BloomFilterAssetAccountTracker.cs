using System.Collections.Concurrent;
using System.Runtime.ExceptionServices;
using BloomFilter;
using ImmichFrame.Core.Immich;
using ImmichFrame.Core.Exceptions;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.Core.Logic.AccountSelection;

/// <summary>
/// Remembers which account dealt each photo, as a hint for which account to try first.
/// <para>Each account of the current build has one record, sized from its photo count, kept as
/// long as the build and dropped at the next rebuild. Correctness doesn't depend on it: a photo
/// load walks every current account (those whose record claims the photo first, then the rest,
/// resting accounts last), each tried once, and moves on when one doesn't have it or fails. So a
/// photo a screen queued before any number of rebuilds is still found, and one nobody has costs
/// one quick refusal per account.</para>
/// </summary>
public class BloomFilterAssetAccountTracker(ILogger<BloomFilterAssetAccountTracker> _logger) : IAssetAccountTracker
{
    private const int FallbackCapacity = 100_000;

    // Lazy<Task<...>> so concurrent RecordAssetLocation calls build exactly one filter per account.
    private readonly ConcurrentDictionary<IAccountImmichFrameLogic, Lazy<Task<IBloomFilter>>> logicToFilter =
        new(ReferenceEqualityComparer.Instance);

    public async ValueTask<bool> RecordAssetLocation(IAccountImmichFrameLogic account, Guid assetId)
    {
        var lazy = logicToFilter.GetOrAdd(account, a => new Lazy<Task<IBloomFilter>>(() => NewFilter(a)));
        IBloomFilter filter;
        try
        {
            filter = await lazy.Value;
        }
        catch
        {
            // A faulted filter would otherwise stay forever; drop it so the next call starts again.
            logicToFilter.TryRemove(new KeyValuePair<IAccountImmichFrameLogic, Lazy<Task<IBloomFilter>>>(account, lazy));
            throw;
        }

        return await filter.AddAsync(assetId.ToString());
    }

    private async Task<IBloomFilter> NewFilter(IImmichFrameLogic account)
    {
        long total;
        try
        {
            total = await account.GetTotalAssets();
        }
        catch (Exception ex) when (!ex.IsCancellation())
        {
            // The photo to record is already dealt: a record of a usual size beats losing it.
            _logger.LogWarning(ex, "Couldn't count the photos of {account}", account);
            total = FallbackCapacity;
        }

        return FilterBuilder.Build(total);
    }

    private bool Claims(IAccountImmichFrameLogic account, string id) =>
        logicToFilter.TryGetValue(account, out var lazy)
        && lazy.IsValueCreated && lazy.Value.IsCompletedSuccessfully && lazy.Value.Result.Contains(id);

    /// <summary>
    /// Every account once, in the order to try them: those whose record claims the asset, then
    /// the others; healthy before resting (<paramref name="last"/>), otherwise in account order.
    /// </summary>
    private List<IAccountImmichFrameLogic> Candidates(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts,
        Func<IAccountImmichFrameLogic, bool>? last) => Walk(assetId, accounts, last).Select(c => c.Account).ToList();

    private List<(IAccountImmichFrameLogic Account, bool Claimed)> Walk(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts,
        Func<IAccountImmichFrameLogic, bool>? last)
    {
        var ordered = (last == null ? accounts.AsEnumerable() : accounts.OrderBy(last)).Distinct().ToList();
        var id = assetId.ToString();
        var claim = ordered.Where(a => Claims(a, id)).ToList();
        if (claim.Count == 0 && ordered.Count > 0)
        {
            // Dealt before the last rebuild (or never): the walk below finds its account.
            _logger.LogDebug("No record of asset {assetId}; trying the accounts in order: {accounts}", assetId, string.Join(", ", ordered));
        }

        return claim.Select(a => (a, true)).Concat(ordered.Except(claim).Select(a => (a, false))).ToList();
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
                _logger.LogDebug(e, "{account} couldn't give asset {assetId}; trying the next account", candidates[i], assetId);
            }
        }

        _logger.LogError("Failed to locate account for asset {assetId}", assetId);
        throw new AssetNotFoundException();
    }

    public Task<T> ForAssetAsync<T>(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts, Func<IAccountImmichFrameLogic, Task<T>> f,
        Func<IAccountImmichFrameLogic, bool>? last = null, CancellationToken ct = default)
        => ForAssetAsync(assetId, accounts, (account, _) => f(account), last, ct);

    public async Task<T> ForAssetAsync<T>(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts, Func<IAccountImmichFrameLogic, bool, Task<T>> f,
        Func<IAccountImmichFrameLogic, bool>? last = null, CancellationToken ct = default)
    {
        var candidates = Walk(assetId, accounts, last);
        ExceptionDispatchInfo? unreachable = null;
        for (var i = 0; i < candidates.Count; i++)
        {
            try
            {
                // A try is "sure" when the record claims the asset for that account, or when no
                // account is left after it: a short deadline there can't buy a stand-in, it would only
                // fail a slow owner (say, a photo queued before an account save).
                return await f(candidates[i].Account, candidates[i].Claimed || i == candidates.Count - 1);
            }
            catch (Exception e) when (!ct.IsCancellationRequested && (NotThere(e) || AccountHealth.IsTheAccounts(e)))
            {
                if (!NotThere(e)) unreachable ??= ExceptionDispatchInfo.Capture(e);
                if (i == candidates.Count - 1)
                {
                    // Nobody gave it. If an account that may hold it couldn't be reached, that is
                    // the answer (Immich unreachable: 504), not the others' "not here" (404). An
                    // accepted trade-off: while an account is down, a photo nobody has also reads
                    // as unreachable, since we can't tell; the frame treats both alike (skips it).
                    if (unreachable != null && NotThere(e)) unreachable.Throw();
                    throw;
                }

                // This account doesn't have it, or can't be reached and rests anyway (a hung one
                // costs at most the deadline: see AccountHealth.Load): the next one is tried.
                _logger.LogDebug(e, "{account} couldn't give asset {assetId}; trying the next account", candidates[i].Account, assetId);
            }
        }

        _logger.LogError("Failed to locate account for asset {assetId}", assetId);
        throw new AssetNotFoundException();
    }

    /// <summary>Immich's answer for a photo an account doesn't have (or may not read).</summary>
    private static bool NotThere(Exception e) => e is AssetNotFoundException or ImmichApiException { StatusCode: 400 or 404 };

    public void KeepOnly(IEnumerable<IAccountImmichFrameLogic> accounts)
    {
        var current = accounts.ToHashSet<IAccountImmichFrameLogic>(ReferenceEqualityComparer.Instance);
        foreach (var account in logicToFilter.Keys)
        {
            if (!current.Contains(account)) logicToFilter.TryRemove(account, out _);
        }
    }
}
