using System.Collections.Concurrent;
using BloomFilter;
using ImmichFrame.Core.Exceptions;
using ImmichFrame.Core.Interfaces;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.Core.Logic.AccountSelection;

/// <summary>
/// Remembers which account each photo came from. The record outlives a rebuild of the accounts:
/// it is kept per account identity (server address and API key), not per account object, and
/// only the current accounts are ever asked.
/// </summary>
public class BloomFilterAssetAccountTracker(ILogger<BloomFilterAssetAccountTracker> _logger) : IAssetAccountTracker
{
    // Lazy<Task<...>> so concurrent RecordAssetLocation calls for the same account build
    // exactly one filter (GetOrAdd alone doesn't guarantee single execution of the factory).
    private readonly ConcurrentDictionary<object, Lazy<Task<IBloomFilter>>> filters = new();

    private readonly record struct Identity(string Server, string Key);

    /// <summary>The same server and API key are the same photos, whatever else changed.</summary>
    private static object KeyOf(IAccountImmichFrameLogic account) =>
        account.AccountSettings is { } settings
            ? new Identity(settings.ImmichServerUrl ?? string.Empty, settings.ApiKeyFile ?? settings.ApiKey ?? string.Empty)
            : account;

    public async ValueTask<bool> RecordAssetLocation(IAccountImmichFrameLogic account, Guid assetId)
    {
        var key = KeyOf(account);
        var lazyFilter = filters.GetOrAdd(key, _ => new Lazy<Task<IBloomFilter>>(() => NewFilter(account)));
        IBloomFilter filter;
        try
        {
            filter = await lazyFilter.Value;
        }
        catch
        {
            // A faulted Lazy would otherwise be cached forever; evict it (only if it is
            // still this exact entry) so the next call rebuilds the filter.
            filters.TryRemove(KeyValuePair.Create(key, lazyFilter));
            throw;
        }
        return await filter.AddAsync(assetId.ToString());
    }

    private async Task<IBloomFilter> NewFilter(IImmichFrameLogic account)
    {
        return FilterBuilder.Build(await account.GetTotalAssets());
    }

    public T ForAsset<T>(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts, Func<IAccountImmichFrameLogic, T> f,
        Func<IAccountImmichFrameLogic, bool>? last = null)
    {
        var ordered = last == null ? accounts.ToList() : accounts.OrderBy(last).ToList();
        foreach (var account in ordered)
        {
            // A filter still being built cannot have recorded this asset yet.
            if (!filters.TryGetValue(KeyOf(account), out var filter) || !filter.Value.IsCompletedSuccessfully) continue;

            if (filter.Value.Result.Contains(assetId.ToString()))
            {
                try
                {
                    return f(account);
                }
                catch (Exception e)
                {
                    _logger.LogWarning(e, "Failed to locate asset {assetId} in {account}. Must be false positive, trying next account.", assetId, account);
                }
            }
        }

        if (ordered.Count > 0)
        {
            // Nobody recorded it (an account's server or key changed since the photo was dealt):
            // one try on the account most likely to answer, rather than refusing the photo.
            _logger.LogDebug("No record of asset {assetId}; trying {account}", assetId, ordered[0]);
            return f(ordered[0]);
        }

        _logger.LogError("Failed to locate account for asset {assetId}", assetId);
        throw new AssetNotFoundException();
    }

    public void KeepOnly(IEnumerable<IAccountImmichFrameLogic> accounts)
    {
        var keep = accounts.Select(KeyOf).ToHashSet();
        foreach (var key in filters.Keys.Where(key => !keep.Contains(key)))
        {
            filters.TryRemove(key, out _);
        }
    }
}
