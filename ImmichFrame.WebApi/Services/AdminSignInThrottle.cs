using System.Collections.Concurrent;

namespace ImmichFrame.WebApi.Services;

/// <summary>
/// Slows down guessing the admin password. Every admin request carries the password, so each
/// wrong one counts as a failed sign-in, per remote address. The first
/// <see cref="FreeFailures"/> are free; after that the address must wait before trying again:
/// <see cref="FirstWait"/>, doubling with each further failure up to <see cref="MaxWait"/>.
/// A right password resets the count, and so does <see cref="ForgetAfter"/> without failures.
/// The count is per address as the server sees it: behind a reverse proxy that is the proxy's,
/// so everyone coming through it shares one count.
/// </summary>
public class AdminSignInThrottle(TimeProvider time)
{
    public const int FreeFailures = 5;
    public static readonly TimeSpan FirstWait = TimeSpan.FromSeconds(5);
    public static readonly TimeSpan MaxWait = TimeSpan.FromMinutes(1);
    public static readonly TimeSpan ForgetAfter = TimeSpan.FromMinutes(15);

    /// <summary>A cap on remembered addresses, so a flood of them can't fill memory.</summary>
    public const int MaxTracked = 1000;

    private sealed class Failures
    {
        public int Count;
        public DateTimeOffset Last;
    }

    /// <summary>How a sign-in went.</summary>
    public enum Outcome
    {
        Right,
        Wrong,
        Throttled
    }

    private readonly ConcurrentDictionary<string, Failures> _failures = new(StringComparer.Ordinal);

    /// <summary>How long this address must still wait before its next try; null when it may try now.</summary>
    public TimeSpan? RetryAfter(string address)
    {
        if (!_failures.TryGetValue(address, out var failures))
        {
            return null;
        }

        var now = time.GetUtcNow();
        lock (failures)
        {
            return WaitLeft(failures, now);
        }
    }

    /// <summary>
    /// One sign-in from this address: refused while it must wait, otherwise the password is
    /// checked and the outcome counted, all under the address's lock. Requests sent at the same
    /// moment take turns, so they can't all pass the check before any wrong one is counted, and
    /// a right password is never refused for tries that were still in progress.
    /// </summary>
    /// <param name="isRight">Checks the password (a constant-time comparison); runs at most once.</param>
    public Outcome Attempt(string address, Func<bool> isRight, out TimeSpan retryAfter)
    {
        var now = time.GetUtcNow();
        var failures = EntryFor(address, now);
        lock (failures)
        {
            if (WaitLeft(failures, now) is { } wait)
            {
                retryAfter = wait;
                return Outcome.Throttled;
            }

            retryAfter = TimeSpan.Zero;
            if (isRight())
            {
                failures.Count = 0;
                return Outcome.Right;
            }

            if (now - failures.Last >= ForgetAfter)
            {
                failures.Count = 0;
            }

            failures.Count++;
            failures.Last = now;
            return Outcome.Wrong;
        }
    }

    /// <summary>The wait left for an entry; null when none. Caller holds its lock.</summary>
    private static TimeSpan? WaitLeft(Failures failures, DateTimeOffset now)
    {
        if (now - failures.Last >= ForgetAfter)
        {
            return null;
        }

        var wait = Wait(failures.Count) - (now - failures.Last);
        return wait > TimeSpan.Zero ? wait : null;
    }

    private Failures EntryFor(string address, DateTimeOffset now)
    {
        if (!_failures.ContainsKey(address) && _failures.Count >= MaxTracked)
        {
            Prune(now);
        }

        return _failures.GetOrAdd(address, _ => new Failures());
    }

    /// <summary>Counts a wrong password from this address.</summary>
    internal void Failed(string address)
    {
        var now = time.GetUtcNow();
        var failures = EntryFor(address, now);
        lock (failures)
        {
            if (now - failures.Last >= ForgetAfter)
            {
                failures.Count = 0;
            }

            failures.Count++;
            failures.Last = now;
        }
    }

    /// <summary>A right password: this address starts afresh.</summary>
    internal void Succeeded(string address) => _failures.TryRemove(address, out _);

    /// <summary>The wait after this many failures in a row.</summary>
    internal static TimeSpan Wait(int failures)
    {
        if (failures < FreeFailures)
        {
            return TimeSpan.Zero;
        }

        var doublings = Math.Min(failures - FreeFailures, 10);
        var wait = FirstWait * Math.Pow(2, doublings);
        return wait < MaxWait ? wait : MaxWait;
    }

    private void Prune(DateTimeOffset now)
    {
        var lastFailures = _failures
            .Select(e =>
            {
                lock (e.Value)
                {
                    return (Address: e.Key, e.Value.Last);
                }
            })
            .ToList();
        foreach (var (address, _) in lastFailures.Where(e => now - e.Last >= ForgetAfter))
        {
            _failures.TryRemove(address, out _);
        }

        // Still full: forget the addresses that failed longest ago, so new ones are counted.
        var excess = _failures.Count - MaxTracked + 1;
        foreach (var (address, _) in lastFailures.Where(e => now - e.Last < ForgetAfter).OrderBy(e => e.Last).Take(Math.Max(excess, 0)))
        {
            _failures.TryRemove(address, out _);
        }
    }
}

/// <summary>An admin sign-in turned away because its address failed too often; answered with 429.</summary>
public class AdminSignInThrottledException(TimeSpan retryAfter) : Exception(Words(retryAfter))
{
    public TimeSpan RetryAfter { get; } = retryAfter;

    /// <summary>The wait in whole seconds, rounded up (at least 1): what Retry-After says.</summary>
    public int Seconds => SecondsOf(RetryAfter);

    private static int SecondsOf(TimeSpan wait) => Math.Max(1, (int)Math.Ceiling(wait.TotalSeconds));

    /// <summary>
    /// "Too many tries. Try again in 5 seconds." — the wait the answer's Retry-After gives: in
    /// seconds under a minute, then in minutes. The admin page counts down with the same words
    /// (sign-in.ts, lockoutWords), so the two never disagree.
    /// </summary>
    internal static string Words(TimeSpan wait) => SecondsOf(wait) switch
    {
        1 => "Too many tries. Try again in 1 second.",
        < 60 and var seconds => $"Too many tries. Try again in {seconds} seconds.",
        var seconds => (int)Math.Ceiling(seconds / 60.0) switch
        {
            1 => "Too many tries. Try again in a minute.",
            var minutes => $"Too many tries. Try again in {minutes} minutes."
        }
    };
}
