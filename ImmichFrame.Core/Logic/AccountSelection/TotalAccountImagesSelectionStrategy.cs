using ImmichFrame.Core.Models;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.Core.Logic.AccountSelection;

/// <summary>
/// Shares the slideshow between accounts by their photo counts. An account that can't be read
/// (a refused key, a server that doesn't answer in time) is left out for a while when another
/// can stand in (see <see cref="AccountHealth"/>), so the others keep the frame going; only when
/// every account fails does a request fail.
/// </summary>
public class TotalAccountImagesSelectionStrategy(
    ILogger<TotalAccountImagesSelectionStrategy> _logger,
    IAssetAccountTracker _tracker,
    IList<IAccountImmichFrameLogic> _accounts,
    AccountHealth? health = null) : IAccountSelectionStrategy
{
    private readonly AccountHealth _health = health ?? new AccountHealth(_logger);
    private readonly Dictionary<IAccountImmichFrameLogic, double> _carry = new(ReferenceEqualityComparer.Instance);

    public async Task<(IAccountImmichFrameLogic, AssetResponseDto)?> GetNextAsset()
    {
        if (_accounts.Count == 0)
        {
            _logger.LogDebug("No accounts configured, returning no asset");
            return null;
        }

        var candidates = await _health.FromEach(_accounts, logic => logic.GetTotalAssets(), "total");
        while (true)
        {
            var chosen = await candidates.ChooseOne(c => Task.FromResult(c.Result));
            if (chosen.Account == null)
            {
                _logger.LogDebug("No account has any assets");
                return null;
            }

            AssetResponseDto? asset;
            try
            {
                // Without another account to stand in, there's no reason to stop waiting.
                var others = candidates.Count(c => c.Result > 0 && !ReferenceEquals(c.Account, chosen.Account)) > 0;
                asset = await _health.Ask(chosen.Account, "next", () => chosen.Account.GetNextAsset(), withDeadline: others);
            }
            catch (Exception) when (candidates.Count(c => c.Result > 0) > 1)
            {
                // Another account has photos: show one of those instead (the failure is logged).
                candidates.Remove(chosen);
                continue;
            }

            if (asset != null)
            {
                await _tracker.RecordAssetLocation(chosen.Account, asset.Id);
                return (chosen.Account, asset);
            }

            _logger.LogDebug("No next asset found");
            return null;
        }
    }

    /// <summary>
    /// The accounts that could be read, each with its share of the photos. Accounts that failed
    /// are left out (and logged); throws only when every account failed.
    /// </summary>
    private async Task<List<(IAccountImmichFrameLogic Account, double Proportion)>> GetProportions()
    {
        var totals = await _health.FromEach(_accounts, logic => logic.GetTotalAssets(), "total");
        var sum = totals.Sum(t => t.Result);
        // No account reported any assets: avoid 0/0 NaN proportions; uniform weights keep the
        // (empty) batches intact.
        return totals
            .Select(t => (t.Account, sum == 0 ? 1d : (double)t.Result / sum))
            .ToList();
    }

    public async Task<IEnumerable<(IAccountImmichFrameLogic, AssetResponseDto)>> PeekAssets()
    {
        if (_accounts.Count == 0)
        {
            return [];
        }

        return _accounts.Any(a => a.KeepsOrder) ? await GetOrderedAssets(peek: true) : await GetAssets();
    }

    /// <summary>
    /// For the ordered slideshows: each account deals its share of a batch, by its photo count,
    /// and the shares are interleaved without shuffling. Nothing dealt is dropped, so "every
    /// photo once" holds across accounts too.
    /// </summary>
    private async Task<IEnumerable<(IAccountImmichFrameLogic, AssetResponseDto)>> GetOrderedAssets(bool peek)
    {
        var proportions = await GetProportions();
        var sum = proportions.Sum(p => p.Proportion);
        // Each account's fair part of a batch is rarely whole, so the fraction carries over to the
        // next batch: a 3-photo account next to a 10,000-photo one gets a photo now and then, not
        // one in every batch. A peek doesn't spend the carry.
        var due = new List<(IAccountImmichFrameLogic Account, int Count)>();
        lock (_carry)
        {
            foreach (var (account, proportion) in proportions)
            {
                var share = sum > 0 ? proportion / sum : 0;
                var owed = (_carry.TryGetValue(account, out var c) ? c : 0) + PooledImmichFrameLogic.BatchSize * share;
                var count = (int)Math.Floor(owed + 1e-9);
                if (!peek)
                {
                    _carry[account] = owed - count;
                }

                if (count > 0)
                {
                    due.Add((account, count));
                }
            }
        }

        var lists = await _health.FromEach(due, d => d.Account, async d =>
        {
            var assets = (peek ? await d.Account.PeekAssets(d.Count) : await d.Account.GetAssets(d.Count)).ToList();
            foreach (var asset in assets)
            {
                await _tracker.RecordAssetLocation(d.Account, asset.Id);
            }

            return assets.Select(asset => (d.Account, asset)).ToList();
        }, peek ? "peek" : "deal");

        return lists.Select(l => l.Result).Interleave().ToList();
    }

    public async Task<IEnumerable<(IAccountImmichFrameLogic, AssetResponseDto)>> GetAssets()
    {
        if (_accounts.Count == 0)
        {
            _logger.LogDebug("No accounts configured, returning no assets");
            return Enumerable.Empty<(IAccountImmichFrameLogic, AssetResponseDto)>();
        }

        if (_accounts.Any(a => a.KeepsOrder))
        {
            return await GetOrderedAssets(peek: false);
        }

        var proportions = await GetProportions();
        var maxAccount = proportions.Max(p => p.Proportion);

        var accountAssetTupleList = await _health.FromEach(proportions, p => p.Account, async p =>
        {
            var assets = (await p.Account.GetAssets()).ToList();
            var proportion = p.Proportion / maxAccount;
            _logger.LogDebug("Retrieved {total} asset(s) for account [{account}], will take {proportion}%", assets.Count, p.Account, proportion * 100);
            return assets.Shuffle().TakeProportional(proportion).ToList();
        }, "batch");

        _logger.LogDebug("Processing {} list(s) of asset(s) of length {}", accountAssetTupleList.Count, string.Join(",", accountAssetTupleList.Select(a => a.Result.Count)));

        foreach (var (p, assets) in accountAssetTupleList)
        {
            foreach (var asset in assets)
            {
                await _tracker.RecordAssetLocation(p.Account, asset.Id);
            }
        }

        var all = accountAssetTupleList.SelectMany(tuple => tuple.Result.Select(asset => (tuple.Item.Account, asset))).ToList();

        _logger.LogDebug("Returning {count} asset(s)", all.Count);

        return all;
    }

    /// <summary>
    /// The current account that holds the asset; when two might, a resting one is tried last, so
    /// a photo both accounts can show comes from the one that answers.
    /// </summary>
    public T ForAsset<T>(Guid assetId, Func<IAccountImmichFrameLogic, T> f)
        => _tracker.ForAsset(assetId, _accounts.AsReadOnly(), f, account => _health.IsResting(account, out _));

    /// <inheritdoc cref="ForAsset{T}"/>
    /// <remarks>An account that answers that it doesn't have the photo hands it on to the next.</remarks>
    public Task<T> ForAssetAsync<T>(Guid assetId, Func<IAccountImmichFrameLogic, Task<T>> f)
        => ForAssetAsync(assetId, (account, _) => f(account));

    /// <inheritdoc cref="ForAsset{T}"/>
    public Task<T> ForAssetAsync<T>(Guid assetId, Func<IAccountImmichFrameLogic, bool, Task<T>> f)
        => _tracker.ForAssetAsync(assetId, _accounts.AsReadOnly(), f, account => _health.IsResting(account, out _));
}