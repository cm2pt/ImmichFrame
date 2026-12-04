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

    internal sealed class Failures
    {
        public int Count;

        /// <summary>Tries begun and not yet ended: each counts as a failure until it ends.</summary>
        public int InFlight;

        public DateTimeOffset Last;
    }

    /// <summary>A try reserved by <see cref="TryBegin"/>; pass it to <see cref="End"/>.</summary>
    public sealed class SignInTry
    {
        internal SignInTry(string address, Failures entry)
        {
            Address = address;
            Entry = entry;
        }

        internal string Address { get; }
        internal Failures Entry { get; }
        internal bool Ended { get; set; }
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
    /// Checks and reserves a try for this address in one step, so requests sent at the same
    /// moment can't all pass the check before any of them is counted: a try counts as a failure
    /// until <see cref="End"/> says how it went. Returns how long to wait when it may not try now.
    /// </summary>
    public TimeSpan? TryBegin(string address, out SignInTry? attempt)
    {
        var now = time.GetUtcNow();
        var failures = EntryFor(address, now);
        lock (failures)
        {
            if (WaitLeft(failures, now) is { } wait)
            {
                attempt = null;
                return wait;
            }

            if (failures.InFlight == 0 && now - failures.Last >= ForgetAfter)
            {
                failures.Count = 0;
            }

            failures.InFlight++;
            failures.Last = now;
            attempt = new SignInTry(address, failures);
            return null;
        }
    }

    /// <summary>Ends a try begun with <see cref="TryBegin"/>: a wrong password counts, a right one starts afresh.</summary>
    public void End(SignInTry attempt, bool rightPassword)
    {
        var failures = attempt.Entry;
        lock (failures)
        {
            if (attempt.Ended)
            {
                return;
            }

            attempt.Ended = true;
            failures.InFlight--;
            if (!rightPassword)
            {
                failures.Count++;
                failures.Last = time.GetUtcNow();
            }
        }

        if (rightPassword)
        {
            _failures.TryRemove(KeyValuePair.Create(attempt.Address, failures));
        }
    }

    /// <summary>The wait left for an entry (its tries in flight counted as failures); null when none. Caller holds its lock.</summary>
    private TimeSpan? WaitLeft(Failures failures, DateTimeOffset now)
    {
        if (failures.InFlight == 0 && now - failures.Last >= ForgetAfter)
        {
            return null;
        }

        var wait = Wait(failures.Count + failures.InFlight) - (now - failures.Last);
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
    public void Failed(string address)
    {
        var now = time.GetUtcNow();
        var failures = EntryFor(address, now);
        lock (failures)
        {
            if (failures.InFlight == 0 && now - failures.Last >= ForgetAfter)
            {
                failures.Count = 0;
            }

            failures.Count++;
            failures.Last = now;
        }
    }

    /// <summary>A right password: this address starts afresh.</summary>
    public void Succeeded(string address) => _failures.TryRemove(address, out _);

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
                    return (Address: e.Key, e.Value.Last, e.Value.InFlight);
                }
            })
            .Where(e => e.InFlight == 0) // a try in progress keeps its address
            .ToList();
        foreach (var (address, _, _) in lastFailures.Where(e => now - e.Last >= ForgetAfter))
        {
            _failures.TryRemove(address, out _);
        }

        // Still full: forget the addresses that failed longest ago, so new ones are counted.
        var excess = _failures.Count - MaxTracked + 1;
        foreach (var (address, _, _) in lastFailures.Where(e => now - e.Last < ForgetAfter).OrderBy(e => e.Last).Take(Math.Max(excess, 0)))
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

    /// <summary>"Too many tries. Try again in 5 seconds." — the wait the answer's Retry-After gives.</summary>
    internal static string Words(TimeSpan wait) => SecondsOf(wait) switch
    {
        1 => "Too many tries. Try again in a second.",
        >= 60 => "Too many tries. Try again in a minute.",
        var seconds => $"Too many tries. Try again in {seconds} seconds."
    };
}
