using BloomFilter;
using ImmichFrame.Core.Api;
using ImmichFrame.Core.Exceptions;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.Core.Logic.AccountSelection;

/// <summary>
/// Remembers which account each photo came from.
/// <para>Each build of the accounts records afresh, in a filter sized for what the account shows
/// now (an account widened from an album to its whole library would overfill an old one and claim
/// every photo). The records of earlier builds stay, per account identity (server and key), newest
/// first, and are looked up after the current ones: screens still hold photos dealt before a change,
/// and the admin page autosaves after each edit, so several rebuilds can come before a new batch.</para>
/// <para>Bounded: a record is dropped <see cref="Window"/> after it was last written (longer than a
/// screen keeps a queued photo) or when an identity has more than <see cref="RecordsPerAccount"/>;
/// all of an identity's records go when it is no longer an account (removed, or its key changed).
/// At about 9.6 bits a photo, a 100,000-photo account's record is ~120 KB, so at most ~480 KB for it (4 records).</para>
/// </summary>
public class BloomFilterAssetAccountTracker(ILogger<BloomFilterAssetAccountTracker> _logger, TimeProvider? time = null) : IAssetAccountTracker
{
    /// <summary>How long after its last photo a record is kept: covers a screen's queue (a batch shown one photo at a time).</summary>
    public static readonly TimeSpan Window = TimeSpan.FromHours(2);

    /// <summary>Records kept per account identity (the current build's and earlier ones).</summary>
    public const int RecordsPerAccount = 4;

    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly object _lock = new();

    // Identity → its records, newest first. A record belongs to one build's account object.
    private readonly Dictionary<object, List<Record>> _records = new();

    private sealed class Record(IAccountImmichFrameLogic owner, DateTimeOffset now)
    {
        public IAccountImmichFrameLogic Owner { get; } = owner;

        // Lazy<Task<...>> so concurrent RecordAssetLocation calls build exactly one filter.
        public Lazy<Task<IBloomFilter>> Filter { get; } = new(() => NewFilter(owner));

        public DateTimeOffset LastWritten { get; set; } = now;

        public bool Holds(string id) => Filter.Value.IsCompletedSuccessfully && Filter.Value.Result.Contains(id);

        private static async Task<IBloomFilter> NewFilter(IImmichFrameLogic account) =>
            FilterBuilder.Build(await account.GetTotalAssets());
    }

    private readonly record struct Identity(string Server, string Key);

    /// <summary>The same server and API key are the same photos, whatever else changed.</summary>
    private static object KeyOf(IAccountImmichFrameLogic account) =>
        account.AccountSettings is { } settings
            ? new Identity(settings.ImmichServerUrl ?? string.Empty, settings.ApiKeyFile ?? settings.ApiKey ?? string.Empty)
            : account;

    public async ValueTask<bool> RecordAssetLocation(IAccountImmichFrameLogic account, Guid assetId)
    {
        Record record;
        lock (_lock)
        {
            var key = KeyOf(account);
            if (!_records.TryGetValue(key, out var list))
            {
                _records[key] = list = [];
            }

            record = list.FirstOrDefault(r => ReferenceEquals(r.Owner, account)) ?? NewRecord(list, account);
        }

        IBloomFilter filter;
        try
        {
            filter = await record.Filter.Value;
        }
        catch
        {
            // A faulted filter would otherwise stay forever; drop the record so the next call starts again.
            lock (_lock)
            {
                if (_records.TryGetValue(KeyOf(account), out var list)) list.Remove(record);
            }

            throw;
        }

        var added = await filter.AddAsync(assetId.ToString());
        lock (_lock)
        {
            record.LastWritten = _time.GetUtcNow();
        }

        return added;
    }

    /// <summary>A new record, first in its identity's list (under the lock); the oldest beyond the limit go.</summary>
    private Record NewRecord(List<Record> list, IAccountImmichFrameLogic account)
    {
        var record = new Record(account, _time.GetUtcNow());
        list.Insert(0, record);
        if (list.Count > RecordsPerAccount)
        {
            list.RemoveRange(RecordsPerAccount, list.Count - RecordsPerAccount);
        }

        return record;
    }

    /// <summary>
    /// The accounts to try for the asset, in order: those whose record of this build holds it,
    /// then those whose earlier records hold it (newest first); when none does, the first account
    /// (one try, no fan-out). Only an account's own identity's records are used.
    /// </summary>
    private List<IAccountImmichFrameLogic> Candidates(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts,
        Func<IAccountImmichFrameLogic, bool>? last)
    {
        var ordered = last == null ? accounts.ToList() : accounts.OrderBy(last).ToList();
        var id = assetId.ToString();
        var candidates = new List<IAccountImmichFrameLogic>();
        lock (_lock)
        {
            var oldest = _time.GetUtcNow() - Window;
            var records = ordered.ToDictionary(a => a, a => _records.TryGetValue(KeyOf(a), out var list)
                ? list.Where(r => r.LastWritten >= oldest).ToList()
                : [], ReferenceEqualityComparer.Instance);
            candidates.AddRange(ordered.Where(a => records[a].Any(r => ReferenceEquals(r.Owner, a) && r.Holds(id))));
            candidates.AddRange(ordered.Where(a => records[a].Any(r => !ReferenceEquals(r.Owner, a) && r.Holds(id))));
        }

        candidates = candidates.Distinct().ToList();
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
        Func<IAccountImmichFrameLogic, bool>? last = null, CancellationToken ct = default)
    {
        var candidates = Candidates(assetId, accounts, last);
        for (var i = 0; i < candidates.Count; i++)
        {
            try
            {
                return await f(candidates[i]);
            }
            catch (Exception e) when (i < candidates.Count - 1 && !ct.IsCancellationRequested
                                      && (NotThere(e) || AccountHealth.IsTheAccounts(e)))
            {
                // This account doesn't have it (a false positive of the record), or can't be
                // reached and rests anyway: the next one that may hold it is tried.
                _logger.LogDebug(e, "{account} couldn't give asset {assetId}; trying the next account", candidates[i], assetId);
            }
        }

        _logger.LogError("Failed to locate account for asset {assetId}", assetId);
        throw new AssetNotFoundException();
    }

    /// <summary>Immich's answer for a photo an account doesn't have (or may not read).</summary>
    private static bool NotThere(Exception e) => e is AssetNotFoundException or ApiException { StatusCode: 400 or 404 };

    public void KeepOnly(IEnumerable<IAccountImmichFrameLogic> accounts)
    {
        var identities = accounts.Select(KeyOf).ToHashSet();
        lock (_lock)
        {
            var oldest = _time.GetUtcNow() - Window;
            foreach (var key in _records.Keys.ToList())
            {
                if (!identities.Contains(key))
                {
                    _records.Remove(key); // removed, or its server or key changed
                    continue;
                }

                _records[key].RemoveAll(r => r.LastWritten < oldest);
            }
        }
    }
}
