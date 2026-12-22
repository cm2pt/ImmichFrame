using System.Runtime.ExceptionServices;
using ImmichFrame.Core.Api;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.Core.Logic.AccountSelection;

public class TotalAccountImagesSelectionStrategy(
    ILogger<TotalAccountImagesSelectionStrategy> _logger,
    IAssetAccountTracker _tracker,
    IList<IAccountImmichFrameLogic> _accounts) : IAccountSelectionStrategy
{
    private readonly Dictionary<IAccountImmichFrameLogic, double> _carry = new(ReferenceEqualityComparer.Instance);

    public async Task<(IAccountImmichFrameLogic, AssetResponseDto)?> GetNextAsset()
    {
        if (_accounts.Count == 0)
        {
            _logger.LogDebug("No accounts configured, returning no asset");
            return null;
        }

        var failures = new List<Exception>();
        var totals = await GetTotals(failures);
        while (totals.Count > 0)
        {
            var chosen = (await totals.ChooseOne(entry => Task.FromResult(entry.Value))).Key;
            if (chosen == null)
            {
                break;
            }

            var (answered, asset) = await Try(chosen, chosen.GetNextAsset, failures);
            if (!answered)
            {
                totals.Remove(chosen);
                continue;
            }

            if (asset != null)
            {
                await _tracker.RecordAssetLocation(chosen, asset.Id);
                return (chosen, asset);
            }

            _logger.LogDebug("No next asset found");
            return null;
        }

        ThrowIfAny(failures);
        return null;
    }

    /// <summary>
    /// Asks one account. When it fails (its Immich is down, or refuses the key) the others carry on
    /// without it, and it's asked again for the next batch. Being called off is not a failure.
    /// </summary>
    private async Task<(bool Answered, T? Result)> Try<T>(
        IAccountImmichFrameLogic account, Func<Task<T>> ask, List<Exception> failures)
    {
        try
        {
            return (true, await ask());
        }
        catch (Exception ex) when (!ex.IsCancellation())
        {
            _logger.LogWarning(ex, "Account [{account}] failed, going on without it", account);
            lock (failures)
            {
                failures.Add(ex);
            }

            return (false, default);
        }
    }

    /// <summary>For when no account could answer: the first one's reason.</summary>
    private static void ThrowIfAny(List<Exception> failures)
    {
        if (failures.Count > 0)
        {
            ExceptionDispatchInfo.Throw(failures[0]);
        }
    }

    /// <summary>The photo counts of the accounts that answer.</summary>
    private async Task<Dictionary<IAccountImmichFrameLogic, long>> GetTotals(List<Exception> failures)
    {
        var totals = await Task.WhenAll(_accounts.Select(async account =>
            (account, count: await Try(account, account.GetTotalAssets, failures))));
        return totals.Where(t => t.count.Answered).ToDictionary(t => t.account, t => t.count.Result,
            (IEqualityComparer<IAccountImmichFrameLogic>)ReferenceEqualityComparer.Instance);
    }

    /// <summary>Each account's part of a batch, by its photo count (even parts when none has any).</summary>
    private static Dictionary<IAccountImmichFrameLogic, double> GetProportions(
        IReadOnlyDictionary<IAccountImmichFrameLogic, long> totals)
    {
        var sum = totals.Values.Sum();
        return totals.ToDictionary(t => t.Key, t => sum == 0 ? 1d / totals.Count : (double)t.Value / sum,
            (IEqualityComparer<IAccountImmichFrameLogic>)ReferenceEqualityComparer.Instance);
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
        var failures = new List<Exception>();
        var totals = await GetTotals(failures);
        var lists = _accounts.ToDictionary(a => a, _ => new List<AssetResponseDto>(),
            (IEqualityComparer<IAccountImmichFrameLogic>)ReferenceEqualityComparer.Instance);
        var asked = new Dictionary<IAccountImmichFrameLogic, int>(ReferenceEqualityComparer.Instance);
        var anyAnswered = false;
        // What a failing account was asked for goes to the others, so the batch is still a full one.
        for (double wanted = PooledImmichFrameLogic.BatchSize; wanted > 0 && totals.Count > 0;)
        {
            var proportions = GetProportions(totals);
            var counts = TakeShares(proportions, wanted, peek);
            var answers = await Task.WhenAll(counts.Where(c => c.Value > 0).Select(async c =>
            {
                var (account, count) = c;
                // Peeking again starts over, so it asks for the whole of its part.
                var before = asked.GetValueOrDefault(account);
                var (answered, assets) = await Try(account,
                    async () => (peek ? await account.PeekAssets(before + count) : await account.GetAssets(count)).ToList(),
                    failures);
                return (account, count, answered, assets);
            }));

            var wantedNow = wanted;
            wanted = 0;
            foreach (var (account, count, answered, assets) in answers)
            {
                if (!answered)
                {
                    var share = wantedNow * proportions[account];
                    totals.Remove(account);
                    wanted += share;
                    if (!peek)
                    {
                        // It owes nothing for a batch it had no part in.
                        lock (_carry)
                        {
                            _carry[account] += count - share;
                        }
                    }

                    continue;
                }

                anyAnswered = true;
                asked[account] = asked.GetValueOrDefault(account) + count;
                if (peek)
                {
                    lists[account].Clear();
                }

                lists[account].AddRange(assets!);
            }
        }

        if (!anyAnswered)
        {
            ThrowIfAny(failures);
        }

        foreach (var (account, assets) in lists)
        {
            foreach (var asset in assets)
            {
                await _tracker.RecordAssetLocation(account, asset.Id);
            }
        }

        return _accounts.Select(account => lists[account].Select(asset => (account, asset)).ToList()).Interleave().ToList();
    }

    /// <summary>
    /// How many of <paramref name="wanted"/> photos each account deals. Its fair part is rarely whole,
    /// so the fraction carries over to the next batch: a 3-photo account next to a 10,000-photo one
    /// gets a photo now and then, not one in every batch. A peek doesn't spend the carry.
    /// </summary>
    private Dictionary<IAccountImmichFrameLogic, int> TakeShares(
        Dictionary<IAccountImmichFrameLogic, double> proportions, double wanted, bool peek)
    {
        var counts = new Dictionary<IAccountImmichFrameLogic, int>(ReferenceEqualityComparer.Instance);
        lock (_carry)
        {
            foreach (var (account, proportion) in proportions)
            {
                var due = _carry.GetValueOrDefault(account) + wanted * proportion;
                counts[account] = (int)Math.Floor(due + 1e-9);
                if (!peek)
                {
                    _carry[account] = due - counts[account];
                }
            }
        }

        return counts;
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

        var failures = new List<Exception>();
        var totals = await GetTotals(failures);
        var batches = await Task.WhenAll(totals.Keys.Select(async account =>
            (account, batch: await Try(account, account.GetAssets, failures))));
        foreach (var (account, _) in batches.Where(b => !b.batch.Answered))
        {
            totals.Remove(account);
        }

        if (totals.Count == 0)
        {
            ThrowIfAny(failures);
        }

        // Of the accounts that answered, the largest gives its whole batch and the others a part of theirs.
        var proportions = GetProportions(totals);
        var largest = proportions.Values.DefaultIfEmpty(1).Max();
        var accountAssetTupleList = batches.Where(b => b.batch.Answered).Select(b =>
        {
            var assets = b.batch.Result!.ToList();
            var proportion = proportions[b.account] / largest;
            _logger.LogDebug("Retrieved {total} asset(s) for account [{account}], will take {proportion}%", assets.Count, b.account, proportion * 100);
            // Taken once: Shuffle gives another order each time it's read.
            return (b.account, assets: assets.Shuffle().TakeProportional(proportion).ToList());
        }).ToList();

        _logger.LogDebug("Processing {} list(s) of asset(s) of length {}", accountAssetTupleList.Count, string.Join(",", accountAssetTupleList.Select(a => a.assets.Count)));

        foreach (var accountAssetTuple in accountAssetTupleList)
        {
            foreach (var asset in accountAssetTuple.assets)
            {
                await _tracker.RecordAssetLocation(accountAssetTuple.account, asset.Id);
            }
        }

        var assets = accountAssetTupleList.SelectMany(tuple => tuple.assets.Select(asset => (tuple.account, asset))).ToList();

        _logger.LogDebug("Returning {count} asset(s)", assets.Count);

        return assets;
    }

    public T ForAsset<T>(Guid assetId, Func<IAccountImmichFrameLogic, T> f)
        => _tracker.ForAsset(assetId, f);
}