using System.Runtime.ExceptionServices;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.Core.Helpers;

/// <summary>
/// Asks accounts for photos without letting one broken account hold up the others.
/// <list type="bullet">
/// <item>When another account can stand in, a call gets a short deadline; past it, the others go
/// ahead without that account. The call itself isn't cut off: when it finishes later, its answer
/// is kept for the next request, which gets it at once.</item>
/// <item>An account that fails or misses the deadline rests for a while: it's left out while
/// another account can stand in. When none can, it's asked anyway, without a deadline, since
/// there is nothing else to show (a large library can take a while to list).</item>
/// <item>A call that finishes after all, even late, ends the rest.</item>
/// <item>One call per account and kind at a time: requests that come while one is in progress
/// wait for that one instead of asking again.</item>
/// </list>
/// One instance serves one set of accounts; everything asking those accounts shares it.
/// </summary>
public sealed class AccountHealth(ILogger logger, TimeProvider? time = null)
{
    /// <summary>How long one account may take to answer before the others go ahead without it.</summary>
    public static readonly TimeSpan DefaultDeadline = TimeSpan.FromSeconds(8);

    /// <summary>How long an account that failed is left out (while another can stand in).</summary>
    public static readonly TimeSpan DefaultRest = TimeSpan.FromMinutes(2);

    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly object _lock = new();
    private readonly Dictionary<object, Failure> _failures = new(ReferenceEqualityComparer.Instance);
    private readonly Dictionary<CallKey, Pending> _pending = new();
    private readonly Dictionary<CallKey, Leftover> _leftovers = new();

    public TimeSpan Deadline { get; init; } = DefaultDeadline;
    public TimeSpan Rest { get; init; } = DefaultRest;

    private readonly record struct CallKey(object Account, string Kind)
    {
        public bool Equals(CallKey other) => ReferenceEquals(Account, other.Account) && Kind == other.Kind;
        public override int GetHashCode() => HashCode.Combine(System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(Account), Kind);
    }

    private sealed class Failure
    {
        public DateTimeOffset RestUntil;
        public Exception Error = null!;
    }

    private sealed class Pending(Task task)
    {
        public Task Task { get; } = task;

        /// <summary>Requests still waiting for it; when none are, a late answer is kept as a leftover.</summary>
        public int Waiting;

        /// <summary>Set (under the lock) once the call has ended and its outcome was taken in.</summary>
        public bool Finished;
    }

    private sealed record Leftover(object? Value, DateTimeOffset At);

    /// <summary>
    /// Asks every account that isn't resting (or all of them, when every one is), at once, and
    /// returns the answers that came. Throws when every account asked failed.
    /// </summary>
    /// <param name="kind">What is asked ("total", "deal"…): calls of the same kind to the same account are shared.</param>
    public Task<List<(TAccount Account, TResult Result)>> FromEach<TAccount, TResult>(
        IEnumerable<TAccount> accounts, Func<TAccount, Task<TResult>> call, string kind = "") where TAccount : notnull
        => FromEach(accounts, account => account, call, kind);

    /// <inheritdoc cref="FromEach{TAccount,TResult}(IEnumerable{TAccount},Func{TAccount,Task{TResult}},string)"/>
    /// <param name="accountOf">The account an item belongs to, when the items carry more than the account.</param>
    public async Task<List<(TItem Item, TResult Result)>> FromEach<TItem, TResult>(
        IEnumerable<TItem> items, Func<TItem, object> accountOf, Func<TItem, Task<TResult>> call, string kind = "")
    {
        var all = items.ToList();
        var asked = all.Where(item => !IsResting(accountOf(item), out _)).ToList();
        if (asked.Count == 0)
        {
            // Nobody can stand in: resting would only make every request fail.
            asked = all;
        }

        var withDeadline = asked.Count > 1;
        var answers = await Task.WhenAll(asked.Select(async item =>
        {
            try
            {
                return (Item: item, Result: await Ask(accountOf(item), kind, () => call(item), withDeadline), Error: (Exception?)null);
            }
            catch (Exception ex)
            {
                return (Item: item, Result: default(TResult)!, Error: ex);
            }
        }));

        var failed = answers.Where(a => a.Error != null).ToList();
        if (asked.Count > 0 && failed.Count == asked.Count)
        {
            ExceptionDispatchInfo.Throw(failed[0].Error!);
        }

        return answers.Where(a => a.Error == null).Select(a => (a.Item, a.Result)).ToList();
    }

    /// <summary>
    /// Asks one account. Joins a call of the same kind already in progress, or takes the answer
    /// of one that finished after its requests stopped waiting. With a deadline, gives up waiting
    /// (a <see cref="TimeoutException"/>) after <see cref="Deadline"/>; the call goes on.
    /// </summary>
    public async Task<TResult> Ask<TResult>(object account, string kind, Func<Task<TResult>> call, bool withDeadline)
    {
        var key = new CallKey(account, kind);
        Pending pending;
        TaskCompletionSource<TResult>? started = null;
        lock (_lock)
        {
            if (_leftovers.Remove(key, out var leftover) && _time.GetUtcNow() - leftover.At < Rest)
            {
                return (TResult)leftover.Value!;
            }

            if (_pending.TryGetValue(key, out var existing) && existing.Task is Task<TResult>)
            {
                pending = existing;
            }
            else
            {
                started = new TaskCompletionSource<TResult>(TaskCreationOptions.RunContinuationsAsynchronously);
                pending = new Pending(started.Task);
                _pending[key] = pending;
            }

            pending.Waiting++;
        }

        if (started != null)
        {
            // Outside the lock: the call may do work before its first await.
            _ = Start(call).ContinueWith(t =>
            {
                Finished(key, pending, t);
                started.TrySetFromTask(t);
            }, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
        }

        var task = (Task<TResult>)pending.Task;
        try
        {
            return withDeadline ? await task.WaitAsync(Deadline, _time) : await task;
        }
        catch (TimeoutException) when (!task.IsCompleted)
        {
            bool gaveUp;
            lock (_lock)
            {
                // Finished decides under this lock whether a late answer is kept for later.
                gaveUp = !pending.Finished;
                if (gaveUp) pending.Waiting--;
            }

            if (!gaveUp)
            {
                // It finished just as the deadline passed: use it.
                return await task;
            }

            var late = new TimeoutException($"No answer within {Deadline.TotalSeconds:0.#} seconds.");
            Failed(account, late);
            throw late;
        }
    }

    private static Task<TResult> Start<TResult>(Func<Task<TResult>> call)
    {
        try
        {
            return call();
        }
        catch (Exception ex)
        {
            return Task.FromException<TResult>(ex);
        }
    }

    /// <summary>A call ended: remember how it went, and keep its answer if nobody is waiting for it any more.</summary>
    private void Finished<TResult>(CallKey key, Pending pending, Task<TResult> task)
    {
        lock (_lock)
        {
            pending.Finished = true;
            if (_pending.TryGetValue(key, out var current) && ReferenceEquals(current, pending))
            {
                _pending.Remove(key);
            }

            if (task.IsCompletedSuccessfully && pending.Waiting == 0)
            {
                _leftovers[key] = new Leftover(task.Result, _time.GetUtcNow());
            }
        }

        if (task.IsCompletedSuccessfully)
        {
            Answered(key.Account);
        }
        else
        {
            Failed(key.Account, task.Exception?.InnerException ?? new OperationCanceledException());
        }
    }

    /// <summary>Whether the account failed lately and should be left out while another can stand in.</summary>
    public bool IsResting(object account, out Exception? error)
    {
        lock (_lock)
        {
            if (_failures.TryGetValue(account, out var failure) && _time.GetUtcNow() < failure.RestUntil)
            {
                error = failure.Error;
                return true;
            }
        }

        error = null;
        return false;
    }

    private void Failed(object account, Exception error)
    {
        bool first;
        lock (_lock)
        {
            first = !_failures.ContainsKey(account);
            _failures[account] = new Failure { RestUntil = _time.GetUtcNow() + Rest, Error = error };
        }

        // Once per failure streak at Warning, with the details; then quieter until it recovers.
        if (first)
        {
            logger.LogWarning(error, "{account} couldn't be read, so it's left out for {minutes} minutes while another account can stand in: {message}",
                account, Rest.TotalMinutes, error.Message);
        }
        else
        {
            logger.LogDebug("{account} still can't be read: {message}", account, error.Message);
        }
    }

    private void Answered(object account)
    {
        bool recovered;
        lock (_lock)
        {
            recovered = _failures.Remove(account);
        }

        if (recovered)
        {
            logger.LogInformation("{account} can be read again", account);
        }
    }
}
