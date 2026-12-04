using System.Collections.Concurrent;

namespace ImmichFrame.WebApi.Services;

/// <summary>
/// Slows down guessing the admin password. Every admin request carries the password, so each
/// wrong one counts as a failed sign-in, per remote address. The first
/// <see cref="FreeFailures"/> are free; after that the address must wait before trying again:
/// <see cref="FirstWait"/>, doubling with each further failure up to <see cref="MaxWait"/>.
/// A right password resets the count, and so does <see cref="ForgetAfter"/> without failures.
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
            if (now - failures.Last >= ForgetAfter)
            {
                return null;
            }

            var wait = Wait(failures.Count) - (now - failures.Last);
            return wait > TimeSpan.Zero ? wait : null;
        }
    }

    /// <summary>Counts a wrong password from this address.</summary>
    public void Failed(string address)
    {
        var now = time.GetUtcNow();
        if (!_failures.ContainsKey(address) && _failures.Count >= MaxTracked)
        {
            Prune(now);
        }

        var failures = _failures.GetOrAdd(address, _ => new Failures());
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
                    return (Address: e.Key, e.Value.Last);
                }
            })
            .ToList();
        foreach (var (address, last) in lastFailures.Where(e => now - e.Last >= ForgetAfter))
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
public class AdminSignInThrottledException(TimeSpan retryAfter)
    : Exception("Too many tries. Try again in a minute.")
{
    public TimeSpan RetryAfter { get; } = retryAfter;
}
