using System.Runtime.ExceptionServices;
using ImmichFrame.Core.Immich;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.Core.Helpers;

/// <summary>
/// Asks accounts for photos without letting one broken account hold up the others.
/// <list type="bullet">
/// <item>When another account can stand in, a call gets a short deadline; past it, the others go
/// ahead without that account. The call itself isn't cut off: when it finishes later, its answer
/// is kept for the next request of that kind, which gets it at once (so a dealt batch of an
/// ordered slideshow isn't lost).</item>
/// <item>An account is resting while a call to it is overdue (still running past the deadline:
/// it hangs), and for a while after it failed. A resting account is left out while another can
/// stand in. When none can, it's asked anyway, without a deadline, since there is nothing else to
/// show (a large library can take a while to list).</item>
/// <item>Calls to a healthy account run side by side: at most <see cref="MaxCallsUntilProven"/>
/// at once until it has answered within the deadline (a new build, or after a failure), and at
/// most <see cref="MaxCalls"/> after, so a fresh hang ties up only a few connections. Once a call to it is overdue, a request waits for
/// that call to end (until its own deadline, when it has one) instead of making another, so
/// requests never pile up on an account that hangs.</item>
/// <item>A call that finishes after all, even late, ends the rest.</item>
/// <item>Only reads that give every asker the same answer ("total", "peek") are shared between
/// requests that come at the same moment. Every other call (dealing photos) is a request's own,
/// so two screens never get the same batch.</item>
/// </list>
/// One instance serves one set of accounts; everything asking those accounts shares it.
/// </summary>
public sealed class AccountHealth(ILogger logger, TimeProvider? time = null)
{
    /// <summary>How long one account may take to answer before the others go ahead without it.</summary>
    public static readonly TimeSpan DefaultDeadline = TimeSpan.FromSeconds(8);

    /// <summary>How long an account that failed is left out (while another can stand in).</summary>
    public static readonly TimeSpan DefaultRest = TimeSpan.FromMinutes(2);

    /// <summary>Kinds of call that read without changing anything, so one answer serves every asker.</summary>
    private static readonly HashSet<string> SharedKinds = ["total", "peek"];

    /// <summary>Calls at once to an account not yet known to answer in time.</summary>
    public const int MaxCallsUntilProven = 4;

    /// <summary>
    /// Calls at once to an account that answers in time (several screens at the same moment).
    /// Photo loads (<see cref="Load{T}"/>) aren't capped: one connection per photo request.
    /// </summary>
    public const int MaxCalls = 8;

    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly object _lock = new();
    private readonly Dictionary<object, Failure> _failures = new(ReferenceEqualityComparer.Instance);
    private readonly Dictionary<object, HashSet<Task>> _hanging = new(ReferenceEqualityComparer.Instance);
    private readonly Dictionary<object, HashSet<Pending>> _running = new(ReferenceEqualityComparer.Instance);
    private readonly HashSet<object> _proven = new(ReferenceEqualityComparer.Instance);
    private readonly Dictionary<object, DateTimeOffset> _loaded = new(ReferenceEqualityComparer.Instance);

    // The one photo load in flight to each resting account (its probe): while it runs, further
    // loads to that account fail at once instead of opening another connection to a hung server.
    private readonly Dictionary<object, Task> _probes = new(ReferenceEqualityComparer.Instance);
    private readonly Dictionary<CallKey, Pending> _shared = new();
    private readonly Dictionary<CallKey, Leftover> _leftovers = new();
    private int _generation;
    private volatile bool _retired;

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

    private sealed class Pending(Task task, int generation, bool standIn, DateTimeOffset started)
    {
        public Task Task { get; } = task;
        public DateTimeOffset Started { get; } = started;
        public int Generation { get; } = generation;

        /// <summary>Whether another account could stand in when it was asked (for the log's words).</summary>
        public bool StandIn { get; } = standIn;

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
    /// <param name="kind">What is asked ("total", "deal"…): late answers are kept per kind, and the read-only kinds are shared.</param>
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
    /// Asks one account. Takes the answer of an earlier call of this kind that finished after its
    /// request stopped waiting; joins a read-only call of this kind already in progress; otherwise
    /// makes its own call, once an overdue call to that account (if any) has ended. With a
    /// deadline, gives up waiting (a <see cref="TimeoutException"/>) after <see cref="Deadline"/>;
    /// the call goes on.
    /// </summary>
    /// <param name="withDeadline">Whether another account can stand in, so waiting may stop.</param>
    public async Task<TResult> Ask<TResult>(object account, string kind, Func<Task<TResult>> call, bool withDeadline)
    {
        var key = new CallKey(account, kind);
        var stopAt = withDeadline ? _time.GetUtcNow() + Deadline : (DateTimeOffset?)null;
        Pending pending;
        while (true)
        {
            Task[] busy;
            TaskCompletionSource<TResult>? started = null;
            lock (_lock)
            {
                if (_leftovers.Remove(key, out var leftover) && _time.GetUtcNow() - leftover.At < Rest)
                {
                    return (TResult)leftover.Value!;
                }

                if (SharedKinds.Contains(kind) && _shared.TryGetValue(key, out var existing) && existing.Task is Task<TResult>)
                {
                    pending = existing;
                    pending.Waiting++;
                    break;
                }

                busy = Overdue(account);
                if (busy.Length == 0 && _running.TryGetValue(account, out var inFlight)
                    && inFlight.Count >= (Proven(account) ? MaxCalls : MaxCallsUntilProven))
                {
                    // As many calls as the account gets are running: wait for one to end first.
                    busy = inFlight.Select(p => p.Task).ToArray();
                }

                if (busy.Length == 0)
                {
                    pending = Register(key, withDeadline, out started);
                }
                else
                {
                    pending = null!;
                }
            }

            if (started != null)
            {
                // Outside the lock: the call may do work before its first await.
                Run(key, pending, started, call);
                break;
            }

            // A call to this account is overdue (no second one beside it), or as many as an unproven
            // account gets are running. Wait for one to end, then look again (its answer, when it
            // is of this kind and nobody waits for it, is a leftover).
            var ended = Task.WhenAny(busy).ContinueWith(static _ => true, CancellationToken.None,
                TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            try
            {
                await WaitUntil(ended, stopAt);
            }
            catch (TimeoutException)
            {
                throw TimedOut(account, standIn: true);
            }
        }

        var task = (Task<TResult>)pending.Task;
        try
        {
            return await WaitUntil(task, stopAt);
        }
        catch (TimeoutException) when (!task.IsCompleted)
        {
            bool gaveUp;
            lock (_lock)
            {
                // Finished decides under this lock whether a late answer is kept for later.
                gaveUp = !pending.Finished;
                if (gaveUp)
                {
                    pending.Waiting--;
                    Add(_hanging, account, task);
                    _proven.Remove(account);
                }
            }

            if (!gaveUp)
            {
                // It finished just as the deadline passed: use it.
                return await task;
            }

            throw TimedOut(account, standIn: true);
        }
    }

    /// <summary>Registers a new call (under the lock); <see cref="Run"/> starts it.</summary>
    private Pending Register<TResult>(CallKey key, bool standIn, out TaskCompletionSource<TResult> started)
    {
        started = new TaskCompletionSource<TResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        var pending = new Pending(started.Task, _generation, standIn, _time.GetUtcNow()) { Waiting = 1 };
        if (SharedKinds.Contains(key.Kind))
        {
            _shared[key] = pending;
        }

        if (!_running.TryGetValue(key.Account, out var running))
        {
            _running[key.Account] = running = [];
        }

        running.Add(pending);
        return pending;
    }

    /// <summary>Whether the account answered in time lately and has nothing overdue (under the lock).</summary>
    private bool Proven(object account) => _proven.Contains(account) && Overdue(account).Length == 0;

    /// <summary>
    /// The calls to the account that are overdue (under the lock): one a request gave up on, or
    /// one running past the deadline although nobody could stop waiting for it.
    /// </summary>
    private Task[] Overdue(object account)
    {
        var late = _hanging.TryGetValue(account, out var hanging) ? hanging.ToList() : [];
        if (_running.TryGetValue(account, out var running))
        {
            var dueBy = _time.GetUtcNow() - Deadline;
            late.AddRange(running.Where(p => p.Started <= dueBy).Select(p => p.Task));
        }

        return late.Distinct().ToArray();
    }

    private void Run<TResult>(CallKey key, Pending pending, TaskCompletionSource<TResult> started, Func<Task<TResult>> call)
    {
        _ = Start(call).ContinueWith(t =>
        {
            Finished(key, pending, t);
            started.TrySetFromTask(t);
            if (t.IsFaulted)
            {
                // Every asker may have stopped waiting: don't leave the failure unobserved.
                _ = started.Task.Exception;
            }
        }, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
    }

    private static void Add(Dictionary<object, HashSet<Task>> calls, object account, Task task)
    {
        if (!calls.TryGetValue(account, out var tasks))
        {
            calls[account] = tasks = [];
        }

        tasks.Add(task);
    }

    private static void Remove(Dictionary<object, HashSet<Task>> calls, object account, Task task)
    {
        if (calls.TryGetValue(account, out var tasks) && tasks.Remove(task) && tasks.Count == 0)
        {
            calls.Remove(account);
        }
    }

    /// <summary>Waits for the task, until <paramref name="stopAt"/> when there is one.</summary>
    private async Task<T> WaitUntil<T>(Task<T> task, DateTimeOffset? stopAt)
    {
        if (stopAt is not { } at)
        {
            return await task;
        }

        var left = at - _time.GetUtcNow();
        if (left <= TimeSpan.Zero && !task.IsCompleted)
        {
            throw new TimeoutException();
        }

        return await task.WaitAsync(left > TimeSpan.Zero ? left : TimeSpan.Zero, _time);
    }

    private TimeoutException NoAnswer() => new($"No answer within {Deadline.TotalSeconds:0.#} seconds.");

    private TimeoutException TimedOut(object account, bool standIn)
    {
        var late = NoAnswer();
        Failed(account, late, standIn);
        return late;
    }

    /// <summary>
    /// Loads something from an account that isn't dealt by the slideshow (a photo's image). A
    /// load that fails because the account can't be reached counts like any failed call (the
    /// account rests), unless another photo came from it in the meantime: then only this one
    /// hangs (a file Immich can't read, say). While it rests, or a call to it is overdue, a
    /// load gets the short deadline, so a request fails fast instead of waiting for the HTTP client's
    /// timeout; a late answer is handed to <paramref name="discardLate"/>. Otherwise a load waits as
    /// long as Immich takes (a slow but healthy server, disks waking, is still shown), except a likely wrong try
    /// (<paramref name="unclaimed"/>, with another account to stand in), which gets the deadline so
    /// a hung account that doesn't hold the photo costs a walk at most that.
    /// <para>A resting account gets one load at a time (a probe): while one is in flight, even past
    /// its deadline, further loads to it fail at once rather than open more connections.</para>
    /// </summary>
    /// <param name="standIn">Whether another account can stand in (and for the log's words).</param>
    /// <param name="unclaimed">Whether this is a likely wrong try: no record says this account holds
    /// what's loaded, and another account is still left to try after it.</param>
    /// <param name="photoCame">Whether the answer shows that the account's photos come. None: it doesn't (albums,
    /// people and faces are in Immich's database, which still answers when its photo storage is gone).</param>
    public async Task<T> Load<T>(object account, Func<Task<T>> call, Action<T>? discardLate = null, bool standIn = false,
        bool unclaimed = false, Func<T, bool>? photoCame = null)
    {
        bool resting;
        TaskCompletionSource? probe = null;
        lock (_lock)
        {
            resting = IsResting(account, out _);
            if (resting)
            {
                if (_probes.TryGetValue(account, out var running) && !running.IsCompleted)
                {
                    throw new TimeoutException($"{account} doesn't answer: an earlier load to it is still waiting.");
                }

                probe = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                _probes[account] = probe.Task;
            }
        }

        var started = _time.GetUtcNow();
        var task = Start(call);
        if (probe != null)
        {
            _ = task.ContinueWith(_ => EndProbe(account, probe.Task, probe), CancellationToken.None,
                TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
        }

        try
        {
            var result = resting || (standIn && unclaimed) ? await task.WaitAsync(Deadline, _time) : await task;
            Loaded(account, photoCame?.Invoke(result) == true);
            return result;
        }
        catch (TimeoutException) when (!task.IsCompleted)
        {
            HoldProbe(account, task);
            _ = task.ContinueWith(t =>
            {
                if (t.IsCompletedSuccessfully)
                {
                    discardLate?.Invoke(t.Result);
                    Loaded(account, photoCame?.Invoke(t.Result) == true);
                }
                else
                {
                    _ = t.Exception;
                }
            }, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            throw LoadedSince(account, started) ? NoAnswer() : TimedOut(account, standIn);
        }
        catch (Exception ex) when (IsTheAccounts(ex))
        {
            if (!LoadedSince(account, started))
            {
                Failed(account, ex, standIn);
            }

            throw;
        }
    }

    private void Loaded(object account, bool photo)
    {
        if (photo)
        {
            lock (_lock)
            {
                _loaded[account] = _time.GetUtcNow();
            }
        }

        Answered(account);
    }

    /// <summary>Whether another photo came from the account since then: one that never comes is that photo's fault, not the account's.</summary>
    private bool LoadedSince(object account, DateTimeOffset started)
    {
        lock (_lock)
        {
            return _loaded.TryGetValue(account, out var at) && at > started;
        }
    }

    /// <summary>A load past its deadline is the account's probe until it ends (unless one runs already).</summary>
    private void HoldProbe(object account, Task late)
    {
        lock (_lock)
        {
            if (_probes.TryGetValue(account, out var running) && !running.IsCompleted)
            {
                return;
            }

            _probes[account] = late;
        }

        _ = late.ContinueWith(_ => EndProbe(account, late, null), CancellationToken.None,
            TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
    }

    private void EndProbe(object account, Task probe, TaskCompletionSource? done)
    {
        lock (_lock)
        {
            if (_probes.TryGetValue(account, out var running) && ReferenceEquals(running, probe))
            {
                _probes.Remove(account);
            }
        }

        done?.TrySetResult();
    }

    /// <summary>
    /// Whether a failure is the account's, so it should rest: no answer in time, no connection,
    /// or a refused key. A server error about one photo (Immich can't read a broken original) or
    /// anything else is about that request only.
    /// </summary>
    public static bool IsTheAccounts(Exception ex)
    {
        for (var e = ex; e != null; e = e.InnerException)
        {
            if (e is TimeoutException or OperationCanceledException or HttpRequestException or ImmichApiException { StatusCode: 401 or 403 })
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>
    /// The settings changed (the slideshow's order, say): answers kept from before, and those of
    /// calls still running, no longer fit and are dropped.
    /// </summary>
    public void ForgetLateAnswers()
    {
        lock (_lock)
        {
            _generation++;
            _leftovers.Clear();
        }
    }

    /// <summary>Other accounts took over, and these are told to stop: that's no failure to log.</summary>
    public void Retire() => _retired = true;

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
            if (_shared.TryGetValue(key, out var current) && ReferenceEquals(current, pending))
            {
                _shared.Remove(key);
            }

            if (_running.TryGetValue(key.Account, out var running) && running.Remove(pending) && running.Count == 0)
            {
                _running.Remove(key.Account);
            }

            Remove(_hanging, key.Account, pending.Task);

            if (task.IsCompletedSuccessfully && _time.GetUtcNow() - pending.Started <= Deadline)
            {
                _proven.Add(key.Account);
            }

            if (task.IsCompletedSuccessfully && pending.Waiting == 0 && pending.Generation == _generation)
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
            var error = task.Exception?.InnerException ?? new OperationCanceledException();
            if (IsTheAccounts(error))
            {
                Failed(key.Account, error, pending.StandIn);
            }
            else
            {
                // A problem with this request, not with the account: it isn't left out for it.
                logger.LogWarning(error, "{account} couldn't answer a request: {message}", key.Account, error.Message);
            }
        }
    }

    /// <summary>
    /// Whether the account should be left out while another can stand in: a call to it is overdue,
    /// or it failed lately.
    /// </summary>
    public bool IsResting(object account, out Exception? error)
    {
        lock (_lock)
        {
            _failures.TryGetValue(account, out var failure);
            if (Overdue(account).Length > 0 || (failure != null && _time.GetUtcNow() < failure.RestUntil))
            {
                error = failure?.Error;
                return true;
            }
        }

        error = null;
        return false;
    }

    private void Failed(object account, Exception error, bool standIn)
    {
        if (_retired)
        {
            return;
        }

        bool first;
        lock (_lock)
        {
            first = !_failures.ContainsKey(account);
            _failures[account] = new Failure { RestUntil = _time.GetUtcNow() + Rest, Error = error };
            _proven.Remove(account);
        }

        // Once per failure streak at Warning, with the details; then quieter until it recovers.
        if (first && standIn)
        {
            logger.LogWarning(error, "{account} couldn't be read, so it's left out for {minutes} minutes while another account stands in: {message}",
                account, Rest.TotalMinutes, error.Message);
        }
        else if (first)
        {
            logger.LogWarning(error, "{account} couldn't be read: {message}", account, error.Message);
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
