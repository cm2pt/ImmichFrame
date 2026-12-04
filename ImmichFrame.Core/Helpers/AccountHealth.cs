using System.Runtime.ExceptionServices;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.Core.Helpers;

/// <summary>
/// Asks accounts for photos without letting one broken account hold up the frame. Every call gets
/// a short deadline. An account that fails or misses it (a refused key, a server that doesn't
/// answer) is left out for a while and then asked once more, so a server that is down costs one
/// wait every few minutes, not one on every request. Only when every account fails does a call
/// fail.
/// </summary>
public sealed class AccountHealth(ILogger logger, TimeProvider? time = null)
{
    /// <summary>How long one account may take to answer before the others go ahead without it.</summary>
    public static readonly TimeSpan DefaultDeadline = TimeSpan.FromSeconds(8);

    /// <summary>How long an account that failed is left out before it's asked again.</summary>
    public static readonly TimeSpan DefaultRest = TimeSpan.FromMinutes(2);

    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly Dictionary<object, State> _states = new(ReferenceEqualityComparer.Instance);

    public TimeSpan Deadline { get; init; } = DefaultDeadline;
    public TimeSpan Rest { get; init; } = DefaultRest;

    private sealed class State
    {
        public DateTimeOffset RestUntil;
        public Exception Error = null!;
    }

    /// <summary>
    /// Asks every account that isn't resting at once and returns the answers of those that
    /// answered in time. Throws when every account asked failed, or when every account is still
    /// resting (then with its last error, without asking).
    /// </summary>
    public Task<List<(TAccount Account, TResult Result)>> FromEach<TAccount, TResult>(
        IEnumerable<TAccount> accounts, Func<TAccount, Task<TResult>> call) where TAccount : notnull
        => FromEach(accounts, account => account, call);

    /// <inheritdoc cref="FromEach{TAccount,TResult}(IEnumerable{TAccount},Func{TAccount,Task{TResult}})"/>
    /// <param name="accountOf">The account an item belongs to, when the items carry more than the account.</param>
    public async Task<List<(TItem Item, TResult Result)>> FromEach<TItem, TResult>(
        IEnumerable<TItem> items, Func<TItem, object> accountOf, Func<TItem, Task<TResult>> call)
    {
        var all = items.ToList();
        var asked = all.Where(item => !IsResting(accountOf(item), out _)).ToList();
        if (all.Count > 0 && asked.Count == 0)
        {
            IsResting(accountOf(all[0]), out var error);
            ExceptionDispatchInfo.Throw(error!);
        }

        var answers = await Task.WhenAll(asked.Select(async item =>
        {
            try
            {
                return (Item: item, Result: await Ask(accountOf(item), () => call(item)), Error: (Exception?)null);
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
    /// Asks one account, within the deadline, and remembers how it went: a failure (or a missed
    /// deadline, as a <see cref="TimeoutException"/>) leaves the account out for a while.
    /// </summary>
    public async Task<TResult> Ask<TResult>(object account, Func<Task<TResult>> call)
    {
        Task<TResult>? task = null;
        try
        {
            task = call();
            var result = await task.WaitAsync(Deadline, _time);
            Answered(account);
            return result;
        }
        catch (TimeoutException) when (task is { IsCompleted: false })
        {
            // The call goes on in the background; nobody waits for it, so its failure must not
            // go unobserved.
            _ = task.ContinueWith(static t => _ = t.Exception, CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            var late = new TimeoutException($"No answer within {Deadline.TotalSeconds:0.#} seconds.");
            Failed(account, late);
            throw late;
        }
        catch (Exception ex)
        {
            Failed(account, ex);
            throw;
        }
    }

    /// <summary>Whether the account failed lately and should be left out for now.</summary>
    public bool IsResting(object account, out Exception? error)
    {
        lock (_states)
        {
            if (_states.TryGetValue(account, out var state) && _time.GetUtcNow() < state.RestUntil)
            {
                error = state.Error;
                return true;
            }
        }

        error = null;
        return false;
    }

    private void Failed(object account, Exception error)
    {
        bool first;
        lock (_states)
        {
            first = !_states.ContainsKey(account);
            _states[account] = new State { RestUntil = _time.GetUtcNow() + Rest, Error = error };
        }

        // Once per failure streak at Warning, with the details; then quieter until it recovers.
        if (first)
        {
            logger.LogWarning(error, "Leaving out {account} for {minutes} minutes, it couldn't be read: {message}",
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
        lock (_states)
        {
            recovered = _states.Remove(account);
        }

        if (recovered)
        {
            logger.LogInformation("{account} can be read again", account);
        }
    }
}
