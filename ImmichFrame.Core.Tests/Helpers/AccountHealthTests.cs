using ImmichFrame.Core.Immich;
using ImmichFrame.Core.Helpers;
using Microsoft.Extensions.Logging;
using NUnit.Framework;

namespace ImmichFrame.Core.Tests.Helpers;

[TestFixture]
public class AccountHealthTests
{
    private sealed class Clock : TimeProvider
    {
        private DateTimeOffset _now = new(2026, 1, 1, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan by) => _now += by;
    }

    private sealed class ListLogger : ILogger
    {
        public List<(LogLevel Level, string Message, Exception? Error)> Lines { get; } = new();
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            lock (Lines) Lines.Add((logLevel, formatter(state, exception), exception));
        }
    }

    private sealed class Account(string name, Func<Task<int>> answer)
    {
        public int Asked;

        public Task<int> Total()
        {
            Interlocked.Increment(ref Asked);
            return answer();
        }

        public override string ToString() => name;
    }

    private Clock _clock = null!;
    private ListLogger _log = null!;

    [SetUp]
    public void SetUp()
    {
        _clock = new Clock();
        _log = new ListLogger();
    }

    private AccountHealth Health(TimeSpan? deadline = null) =>
        new(_log, _clock) { Deadline = deadline ?? AccountHealth.DefaultDeadline };

    private static Account Good(string name = "good") => new(name, () => Task.FromResult(5));
    private static Account Broken(string name = "broken") => new(name, () => Task.FromException<int>(new HttpRequestException("refused")));
    private static Account Silent(string name = "silent") => new(name, () => new TaskCompletionSource<int>().Task);

    // REGRESSION: an Immich server that never answered (a dead address) held every frame request
    // for the HTTP client's 100-second timeout, while the other accounts had photos ready.
    [Test]
    public async Task ASilentAccount_IsLeftOutAfterTheDeadline()
    {
        var good = Good();
        var health = Health(TimeSpan.FromMilliseconds(200));

        var work = health.FromEach([Silent(), good], a => a.Total());
        var finished = await Task.WhenAny(work, Task.Delay(TimeSpan.FromSeconds(10)));

        Assert.That(finished, Is.SameAs(work), "waited for the silent account");
        Assert.That((await work).Select(a => a.Account), Is.EqualTo(new[] { good }));
    }

    // REGRESSION: after the deadline, every request still asked the dead server again and waited
    // the deadline once more; it must be left out for a while instead.
    [Test]
    public async Task AFailedAccount_RestsThenIsAskedOnceMore()
    {
        var broken = Broken();
        var good = Good();
        var health = Health();

        await health.FromEach([broken, good], a => a.Total());
        await health.FromEach([broken, good], a => a.Total());
        Assert.That(broken.Asked, Is.EqualTo(1), "asked again while resting");

        _clock.Advance(AccountHealth.DefaultRest - TimeSpan.FromSeconds(1));
        await health.FromEach([broken, good], a => a.Total());
        Assert.That(broken.Asked, Is.EqualTo(1), "asked again before the rest was over");

        _clock.Advance(TimeSpan.FromSeconds(2));
        await health.FromEach([broken, good], a => a.Total());
        Assert.That(broken.Asked, Is.EqualTo(2), "not asked again after the rest");
        Assert.That(good.Asked, Is.EqualTo(4));
    }

    // Resting only skips an account when another can stand in: a lone broken account is asked
    // every time (and fails every time), instead of failing without being asked.
    [Test]
    public void EveryAccountResting_IsAskedAnyway()
    {
        var broken = Broken();
        var health = Health();

        Assert.ThrowsAsync<HttpRequestException>(() => health.FromEach([broken], a => a.Total()));
        var again = Assert.ThrowsAsync<HttpRequestException>(() => health.FromEach([broken], a => a.Total()));

        Assert.Multiple(() =>
        {
            Assert.That(again!.Message, Is.EqualTo("refused"));
            Assert.That(broken.Asked, Is.EqualTo(2));
        });
    }

    // REGRESSION: with one account, a slow answer (an 8-second hiccup, a deck
    // for a big library) was cut off at the deadline. Nobody can stand in, so it's waited for.
    [Test]
    public async Task TheOnlyAccount_IsWaitedForPastTheDeadline()
    {
        var slow = new Account("slow", async () => { await Task.Delay(300); return 5; });
        var health = Health(TimeSpan.FromMilliseconds(50));

        var answers = await health.FromEach([slow], a => a.Total());

        Assert.That(answers.Select(a => a.Result), Is.EqualTo(new[] { 5 }));
    }

    // REGRESSION: an answer that came after the deadline was thrown away, so the
    // next request asked again (and an ordered slideshow skipped the photos it had dealt).
    [Test]
    public async Task ALateAnswer_IsGivenToTheNextRequest_WithoutAskingAgain()
    {
        var late = new TaskCompletionSource<int>();
        var slow = new Account("slow", () => late.Task);
        var health = Health(TimeSpan.FromMilliseconds(50));

        await health.FromEach([slow, Good("other")], a => a.Total(), "deal");
        late.SetResult(7);
        var answers = await health.FromEach([slow, Good("other")], a => a.Total(), "deal");

        Assert.Multiple(() =>
        {
            Assert.That(answers.Single(a => a.Account == slow).Result, Is.EqualTo(7));
            Assert.That(slow.Asked, Is.EqualTo(1));
        });
    }

    // REGRESSION: requests that came while a call to a hung account was in progress
    // each asked it again, piling up calls that ran until the HTTP client's timeout.
    [Test]
    public async Task RequestsAtOnce_ShareTheCallInProgress()
    {
        var hung = Silent();
        var health = Health(TimeSpan.FromMilliseconds(100));

        await Task.WhenAll(Enumerable.Range(0, 30).Select(_ => health.FromEach([hung, Good()], a => a.Total(), "total")));

        Assert.That(hung.Asked, Is.EqualTo(1));
    }

    [Test]
    public async Task AnAnswerSomeoneGot_IsNotGivenAgain()
    {
        var good = Good();
        var health = Health();

        await health.FromEach([good], a => a.Total(), "deal");
        await health.FromEach([good], a => a.Total(), "deal");

        Assert.That(good.Asked, Is.EqualTo(2));
    }

    [Test]
    public void AMissedDeadline_IsATimeout()
    {
        var health = Health(TimeSpan.FromMilliseconds(100));

        var ex = Assert.ThrowsAsync<TimeoutException>(() => health.Ask("silent", "total", () => new TaskCompletionSource<int>().Task, withDeadline: true));

        Assert.That(health.IsResting("silent", out var error), Is.True);
        Assert.That(error, Is.SameAs(ex));
    }

    // One Warning (with the exception) per failure streak, Debug while it lasts, one Information
    // line when the account answers again: a dead server must not fill the log.
    [Test]
    public async Task Logging_OneWarningPerStreak_ThenDebug_ThenRecovery()
    {
        var failing = true;
        var flaky = new Account("Account Pool [http://immich-family.local/api]",
            () => failing ? Task.FromException<int>(new HttpRequestException("refused")) : Task.FromResult(3));
        var health = Health();

        for (var i = 0; i < 3; i++)
        {
            Assert.ThrowsAsync<HttpRequestException>(() => health.FromEach([flaky], a => a.Total()));
            _clock.Advance(AccountHealth.DefaultRest);
        }

        failing = false;
        await health.FromEach([flaky], a => a.Total());
        await health.FromEach([flaky], a => a.Total());

        var lines = _log.Lines;
        Assert.Multiple(() =>
        {
            Assert.That(lines.Select(l => l.Level), Is.EqualTo(new[]
            {
                LogLevel.Warning, LogLevel.Debug, LogLevel.Debug, LogLevel.Information
            }));
            Assert.That(lines[0].Error, Is.TypeOf<HttpRequestException>());
            Assert.That(lines[0].Message, Does.Contain("immich-family.local"));
            Assert.That(lines[3].Message, Does.Contain("can be read again"));
            // One account: nobody stands in, so the line doesn't say so.
            Assert.That(lines[0].Message, Does.Not.Contain("stand"));
        });
    }

    // REGRESSION: with one account, a single slow or failed call (an Immich
    // restart, an 8-second hiccup) made the frame and Up next fail for the whole 2-minute rest,
    // without asking Immich again although it was back. Resting only helps when another account
    // can stand in: when every account is resting, ask them anyway.
    [Test]
    public async Task TheOnlyAccount_IsAskedAgain_EvenWhileResting()
    {
        var fail = true;
        var only = new Account("only", () => fail ? Task.FromException<int>(new HttpRequestException("reset")) : Task.FromResult(5));
        var health = Health();

        Assert.ThrowsAsync<HttpRequestException>(() => health.FromEach([only], a => a.Total()));
        fail = false; // Immich answers again a moment later
        var answers = await health.FromEach([only], a => a.Total());

        Assert.That(answers.Select(a => a.Result), Is.EqualTo(new[] { 5 }));
    }

    // REGRESSION: a call that missed the deadline but then finished (an ordered
    // slideshow's deck for a big library takes longer than 8 s to build) still left the account
    // out for 2 minutes, although it had answered. A late success ends the rest.
    [Test]
    public async Task ACallThatFinishesAfterTheDeadline_EndsTheRest()
    {
        var late = new TaskCompletionSource<int>();
        var calls = 0;
        var slow = new Account("slow", () => ++calls == 1 ? late.Task : Task.FromResult(5));
        var other = Good("other");
        var health = Health(TimeSpan.FromMilliseconds(50));

        await health.FromEach(new[] { slow, other }, a => a.Total()); // slow misses the deadline
        late.SetResult(5);                                           // ...and answers soon after
        await Task.Delay(50);
        var answers = await health.FromEach(new[] { slow, other }, a => a.Total());

        Assert.That(answers.Select(a => a.Account.ToString()), Does.Contain("slow"));
    }

    // REGRESSION: two requests at the same moment shared one "deal" call,
    // so two screens got the very same photos. Only read-only kinds are shared.
    [Test]
    public async Task DealingCalls_AreNeverShared()
    {
        var gate = new TaskCompletionSource<int>();
        var account = new Account("only", () => gate.Task);
        var health = Health();

        var first = health.FromEach([account], a => a.Total(), "deal");
        var second = health.FromEach([account], a => a.Total(), "deal");
        gate.SetResult(1);
        await Task.WhenAll(first, second);

        Assert.That(account.Asked, Is.EqualTo(2));
    }

    // REGRESSION: instead of sharing, a hanging account rests: while its
    // call runs past the deadline, other requests leave it out (another account stands in).
    [Test]
    public async Task AHangingAccount_IsLeftOut_NotAskedAgain()
    {
        var hung = Silent();
        var health = Health(TimeSpan.FromMilliseconds(50));

        await health.FromEach([hung, Good()], a => a.Total(), "deal");
        var later = await Task.WhenAll(Enumerable.Range(0, 30).Select(_ => health.FromEach([hung, Good()], a => a.Total(), "deal")));

        Assert.Multiple(() =>
        {
            Assert.That(hung.Asked, Is.EqualTo(1));
            Assert.That(later.All(answers => answers.Single().Account.ToString() == "good"), Is.True);
        });
    }

    // REGRESSION: calls to one account went one at a time, so three screens
    // asking a slow but healthy Immich (4 s a call) waited 4, 8 and 12 s, and a screen that waited
    // behind another's call went ahead without the account. Until a call is overdue they run side
    // by side.
    [Test]
    public async Task RequestsAtOnce_ToASlowHealthyAccount_RunSideBySide()
    {
        var gate = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
        var slow = new Account("slow", () => gate.Task);
        var health = Health(TimeSpan.FromSeconds(5));

        var screens = Enumerable.Range(0, 3).Select(_ => health.FromEach([slow, Good("other")], a => a.Total(), "batch")).ToList();
        await Task.Delay(50);
        Assert.That(slow.Asked, Is.EqualTo(3), "a screen waited behind another's call");
        gate.SetResult(4);
        var answers = await Task.WhenAll(screens);

        Assert.Multiple(() =>
        {
            Assert.That(answers.All(a => a.Any(x => x.Account == slow && x.Result == 4)), Is.True, "a screen went ahead without the slow account");
            Assert.That(health.IsResting(slow, out _), Is.False);
        });
    }

    // REGRESSION: before any call was overdue, 30 requests at once each made
    // a call to a freshly hung account: 30 connections. Until it has answered in time, an account
    // gets at most 4 calls at once.
    [Test]
    public async Task AnAccountNotYetProven_GetsAtMostFourCallsAtOnce()
    {
        var hung = Silent();
        var health = Health(TimeSpan.FromMilliseconds(200));

        var answers = await Task.WhenAll(Enumerable.Range(0, 30).Select(_ => health.FromEach([hung, Good()], a => a.Total(), "batch")));

        Assert.Multiple(() =>
        {
            Assert.That(hung.Asked, Is.EqualTo(AccountHealth.MaxCallsUntilProven));
            Assert.That(answers.All(a => a.Single().Account.ToString() == "good"), Is.True);
        });
    }

    // once it has answered in time, five screens at once each get their own call at once.
    [Test]
    public async Task AProvenAccount_TakesFiveScreensAtOnce()
    {
        var gate = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
        var calls = 0;
        var slow = new Account("slow", () => Interlocked.Increment(ref calls) == 1 ? Task.FromResult(1) : gate.Task);
        var health = Health(TimeSpan.FromSeconds(5));
        await health.FromEach([slow, Good("other")], a => a.Total(), "batch"); // answered in time

        var screens = Enumerable.Range(0, 5).Select(_ => health.FromEach([slow, Good("other")], a => a.Total(), "batch")).ToList();
        await Task.Delay(50);
        Assert.That(slow.Asked, Is.EqualTo(6), "a screen waited for a free call");
        gate.SetResult(4);
        await Task.WhenAll(screens);
    }

    // an account that answered in time and then hangs gets at most 8 calls at once.
    [Test]
    public async Task AProvenAccountThatHangs_GetsAtMostEightCallsAtOnce()
    {
        var calls = 0;
        var flaky = new Account("flaky", () => Interlocked.Increment(ref calls) == 1 ? Task.FromResult(1) : new TaskCompletionSource<int>().Task);
        var health = Health(TimeSpan.FromMilliseconds(200));
        await health.FromEach([flaky, Good()], a => a.Total(), "batch");

        await Task.WhenAll(Enumerable.Range(0, 30).Select(_ => health.FromEach([flaky, Good()], a => a.Total(), "batch")));

        Assert.That(flaky.Asked, Is.EqualTo(1 + AccountHealth.MaxCalls));
    }

    // Once a call is overdue (running past the deadline, even with nobody able to stop waiting for
    // it), requests wait for it instead of making another: a hung account is reached once.
    [Test]
    public async Task OnceACallIsOverdue_RequestsWaitForIt()
    {
        var late = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
        var only = new Account("only", () => late.Task);
        var health = Health(TimeSpan.FromSeconds(8));

        var first = health.FromEach([only], a => a.Total(), "batch");
        _clock.Advance(TimeSpan.FromSeconds(9)); // the call is now overdue
        var more = Enumerable.Range(0, 30).Select(_ => health.FromEach([only], a => a.Total(), "batch")).ToList();
        await Task.Delay(50);

        Assert.Multiple(() =>
        {
            Assert.That(only.Asked, Is.EqualTo(1), "a second call beside an overdue one");
            Assert.That(health.IsResting(only, out _), Is.True, "an account with an overdue call rests");
        });
        late.SetResult(7);
        await first;
        await Task.WhenAll(more);
    }

    // REGRESSION: a photo load from an account that hung waited the HTTP
    // client's 100 s every time, and its failure didn't count, so the account never rested.
    [Test]
    public async Task Load_ThatCantReachTheAccount_RestsIt_AndTheNextLoadFailsFast()
    {
        var health = Health(TimeSpan.FromMilliseconds(100));
        var account = new object();

        Assert.ThrowsAsync<TaskCanceledException>(() => health.Load<int>(account, () => Task.FromException<int>(new TaskCanceledException("HttpClient.Timeout")), standIn: true));
        var next = health.Load(account, () => new TaskCompletionSource<int>().Task, standIn: true);
        var finished = await Task.WhenAny(next, Task.Delay(TimeSpan.FromSeconds(5)));

        Assert.Multiple(() =>
        {
            Assert.That(health.IsResting(account, out _), Is.True);
            Assert.That(_log.Lines.Any(l => l.Message.Contains("left out")), Is.True, "no \"left out\" line");
            Assert.That(finished, Is.SameAs(next), "the second load waited for the HTTP timeout");
            Assert.That(next.Exception?.InnerException, Is.TypeOf<TimeoutException>());
        });
    }

    // REGRESSION: a photo that never comes counted as its account's failure when the HTTP client gave
    // it up, though the account's other photos came. When none came, the account rests: a list of
    // photos says nothing about them (a photo disk that is gone, say).
    [TestCase(true)]
    [TestCase(false)]
    public async Task Load_OfAPhotoThatNeverComes_RestsTheAccount_OnlyWhenNoOtherCame(bool anotherCame)
    {
        var health = Health();
        var only = Good("only");
        var never = new TaskCompletionSource<int>();
        await health.Load(only, () => Task.FromResult(1), photoCame: _ => true); // what came before says nothing
        _clock.Advance(TimeSpan.FromSeconds(1));

        var load = health.Load(only, () => never.Task);
        _clock.Advance(TimeSpan.FromSeconds(99));
        await health.FromEach([only], a => a.Total(), "deal");
        if (anotherCame) await health.Load(only, () => Task.FromResult(2), photoCame: _ => true);
        never.SetException(new TaskCanceledException("HttpClient.Timeout"));

        Assert.ThrowsAsync<TaskCanceledException>(() => load);
        Assert.That(health.IsResting(only, out _), Is.EqualTo(!anotherCame));
    }

    // REGRESSION: with such a photo as the probe, every other load failed at once until it ended
    // (up to 100 seconds), though the others came. The frame ran through its photos that way.
    [TestCase(true)]
    [TestCase(false)]
    public async Task AProbeThatNeverComes_RestsTheAccount_OnlyWhenNoOtherPhotoCame(bool anotherCame)
    {
        var health = Health(TimeSpan.FromMilliseconds(100));
        var only = Good("only");
        Assert.ThrowsAsync<TaskCanceledException>(() => health.Load<int>(only, () => Task.FromException<int>(new TaskCanceledException("HttpClient.Timeout"))));
        Assert.That(health.IsResting(only, out _), Is.True);

        var probe = health.Load(only, () => new TaskCompletionSource<int>().Task);
        _clock.Advance(TimeSpan.FromSeconds(1));
        await health.FromEach([only], a => a.Total(), "deal"); // ends the rest
        if (anotherCame) await health.Load(only, () => Task.FromResult(2), photoCame: _ => true);

        Assert.ThrowsAsync<TimeoutException>(() => probe);
        Assert.That(health.IsResting(only, out _), Is.EqualTo(!anotherCame));
    }

    [Test]
    public async Task APhotoOfAnotherAccount_SaysNothingAboutTheOneThatHangs()
    {
        var health = Health();
        var hung = Good("hung");
        var never = new TaskCompletionSource<int>();

        var load = health.Load(hung, () => never.Task, standIn: true);
        _clock.Advance(TimeSpan.FromSeconds(99));
        await health.Load(Good("other"), () => Task.FromResult(2), standIn: true, photoCame: _ => true);
        never.SetException(new TaskCanceledException("HttpClient.Timeout"));

        Assert.ThrowsAsync<TaskCanceledException>(() => load);
        Assert.That(health.IsResting(hung, out _), Is.True);
    }

    [TestCase(true)]
    [TestCase(false)]
    public void WhatCameAfterTheDeadline_CountsAsAnotherPhoto_OnlyWhenItIsOne(bool photo)
    {
        var health = Health(TimeSpan.FromMilliseconds(100));
        var only = Good("only");
        var never = new TaskCompletionSource<int>();
        var hangs = health.Load(only, () => never.Task);
        _clock.Advance(TimeSpan.FromSeconds(1));
        Assert.ThrowsAsync<TaskCanceledException>(() => health.Load<int>(only, () => Task.FromException<int>(new TaskCanceledException("HttpClient.Timeout"))));

        var late = new TaskCompletionSource<int>();
        var probe = health.Load(only, () => late.Task, photoCame: photo ? _ => true : null);
        Assert.ThrowsAsync<TimeoutException>(() => probe);
        _clock.Advance(TimeSpan.FromSeconds(1));
        late.SetResult(1);
        never.SetException(new TaskCanceledException("HttpClient.Timeout"));

        Assert.ThrowsAsync<TaskCanceledException>(() => hangs);
        Assert.That(health.IsResting(only, out _), Is.EqualTo(!photo));
    }

    // REGRESSION: any failure rested the account, so one broken original
    // that Immich answers with a 500 (a large library can have thousands) left the whole account out for 2 minutes.
    [TestCase(500)]
    [TestCase(502)]
    public void Load_OfABrokenPhoto_DoesntRestTheAccount(int status)
    {
        var health = Health();
        var account = new object();
        var broken = new ImmichApiException("Immich", status, null);

        Assert.ThrowsAsync<ImmichApiException>(() => health.Load<int>(account, () => Task.FromException<int>(broken), standIn: true));

        Assert.Multiple(() =>
        {
            Assert.That(health.IsResting(account, out _), Is.False);
            Assert.That(_log.Lines.Any(l => l.Message.Contains("left out")), Is.False);
        });
    }

    // a dealing call that fails for a reason other than the account's doesn't rest it either;
    // a refused key does.
    [Test]
    public async Task ADealingCall_RestsTheAccount_OnlyForTheAccountsOwnFailures()
    {
        var health = Health();
        var oddity = new Account("oddity", () => Task.FromException<int>(new InvalidOperationException("odd answer")));
        var refused = new Account("refused", () => Task.FromException<int>(
            new ImmichApiException("Unauthorized", 401, null)));

        await health.FromEach([oddity, refused, Good()], a => a.Total(), "batch");

        Assert.Multiple(() =>
        {
            Assert.That(health.IsResting(oddity, out _), Is.False);
            Assert.That(health.IsResting(refused, out _), Is.True);
        });
    }

    // A photo the account doesn't have (404) is not the account's failure.
    [Test]
    public void Load_OfAPhotoTheAccountDoesntHave_DoesntRestIt()
    {
        var health = Health();
        var account = new object();
        var missing = new ImmichApiException("Not found", 404, null);

        Assert.ThrowsAsync<ImmichApiException>(() => health.Load<int>(account, () => Task.FromException<int>(missing), standIn: true));

        Assert.That(health.IsResting(account, out _), Is.False);
    }

    // While a call to the account is overdue, a load gets the deadline.
    [Test]
    public async Task Load_WhileACallIsOverdue_GetsTheDeadline()
    {
        var health = new AccountHealth(_log, _clock) { Deadline = TimeSpan.FromMilliseconds(100) };
        var only = Silent("only");
        _ = health.FromEach([only], a => a.Total(), "batch");
        _clock.Advance(TimeSpan.FromSeconds(1));

        var load = health.Load(only, () => new TaskCompletionSource<int>().Task);
        var finished = await Task.WhenAny(load, Task.Delay(TimeSpan.FromSeconds(5)));

        Assert.That(finished, Is.SameAs(load));
        // Seen, so the timeout isn't left unobserved (see AFailureNobodyWaitsFor_IsObserved).
        Assert.That(load.Exception?.InnerException, Is.TypeOf<TimeoutException>());
    }

    // Requests at once to a healthy account each get their own call, one after the other.
    [Test]
    public async Task RequestsAtOnce_ToAHealthyAccount_EachMakeTheirOwnCall()
    {
        var calls = 0;
        var account = new Account("only", async () => { await Task.Delay(5); return Interlocked.Increment(ref calls); });
        var health = Health(TimeSpan.FromSeconds(5));

        var answers = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => health.FromEach([account, Good("other")], a => a.Total(), "deal")));

        Assert.That(answers.Select(a => a.Single(x => x.Account == account).Result).Order(), Is.EqualTo(new[] { 1, 2, 3, 4, 5 }));
    }

    // REGRESSION: with nobody to stand in, a hanging account is asked
    // anyway, but never a second time while its call still runs: the request waits for that call
    // and, when it brings an answer of this kind, takes it.
    [Test]
    public async Task AHangingAccount_WithNobodyToStandIn_GetsNoSecondCall()
    {
        var late = new TaskCompletionSource<int>();
        var slow = new Account("slow", () => late.Task);
        var health = Health(TimeSpan.FromMilliseconds(50));
        await health.FromEach([slow, Good("other")], a => a.Total(), "deal"); // slow misses the deadline

        var alone = health.FromEach([slow], a => a.Total(), "deal");
        await Task.Delay(100);
        Assert.That(slow.Asked, Is.EqualTo(1), "asked a second time while hanging");
        late.SetResult(7);

        Assert.Multiple(async () =>
        {
            Assert.That((await alone).Single().Result, Is.EqualTo(7));
            Assert.That(slow.Asked, Is.EqualTo(1));
        });
    }

    // REGRESSION: a dealt batch kept from before a settings change (the
    // slideshow's order) was shown after it. A change drops kept answers, and those still on the way.
    [Test]
    public async Task ASettingsChange_DropsLateAnswers()
    {
        var calls = 0;
        var late = new TaskCompletionSource<int>();
        var slow = new Account("slow", () => ++calls == 1 ? late.Task : Task.FromResult(2));
        var health = Health(TimeSpan.FromMilliseconds(50));

        await health.FromEach([slow, Good("other")], a => a.Total(), "deal");
        health.ForgetLateAnswers();
        late.SetResult(1); // the old order's batch arrives after the change
        await Task.Delay(20);
        var answers = await health.FromEach([slow, Good("other")], a => a.Total(), "deal");

        Assert.That(answers.Single(a => a.Account == slow).Result, Is.EqualTo(2));
    }

    // REGRESSION: a photo of a hanging account waited for the HTTP client's
    // 100-second timeout. A resting account's loads get the short deadline; a late one is closed.
    [Test]
    public async Task Load_FromARestingAccount_FailsFast_AndClosesALateAnswer()
    {
        var hung = Silent("hung");
        var health = Health(TimeSpan.FromMilliseconds(50));
        await health.FromEach([hung, Good()], a => a.Total(), "deal"); // hung now rests
        var image = new TaskCompletionSource<string>();
        string? closed = null;

        var load = health.Load(hung, () => image.Task, late => closed = late);
        var finished = await Task.WhenAny(load, Task.Delay(TimeSpan.FromSeconds(5)));
        image.SetResult("photo");

        Assert.Multiple(() =>
        {
            Assert.That(finished, Is.SameAs(load), "waited for the hanging account");
            Assert.That(load.Exception?.InnerException, Is.TypeOf<TimeoutException>());
            Assert.That(closed, Is.EqualTo("photo"));
        });
    }

    // REGRESSION: every photo load to a hung, resting account opened its own
    // connection and waited out the deadline. One load at a time probes it; the rest fail at once.
    [Test]
    public async Task ABurstOfLoads_ToAHungRestingAccount_OpensAtMostOneCall()
    {
        var health = Health(TimeSpan.FromMilliseconds(200));
        var hung = new object();
        Assert.ThrowsAsync<HttpRequestException>(() => health.Load<int>(hung, () => Task.FromException<int>(new HttpRequestException("reset")), standIn: true));
        Assert.That(health.IsResting(hung, out _), Is.True);
        var calls = 0;

        var loads = Enumerable.Range(0, 30)
            .Select(_ => health.Load(hung, () => { Interlocked.Increment(ref calls); return new TaskCompletionSource<int>().Task; }, standIn: true))
            .ToList();
        // Already faulted as they were made: no clock needed to show they didn't wait.
        var failedAtOnce = loads.Count(l => l.IsFaulted && l.Exception!.InnerException is TimeoutException);

        Assert.Multiple(() =>
        {
            Assert.That(calls, Is.EqualTo(1), "connections opened to the hung account");
            Assert.That(failedAtOnce, Is.EqualTo(29));
        });
        // The probe times out after the deadline: seen here, so its exception isn't left
        // unobserved for a later test's finalizer (AFailureNobodyWaitsFor_IsObserved) to count.
        await Task.WhenAll(loads.Select(l => l.ContinueWith(t => _ = t.Exception, TaskScheduler.Default)));
    }

    // a load past its deadline is the probe while it still runs; when it answers, the account is
    // back and loads go through again.
    [Test]
    public async Task ALateLoad_IsTheProbe_UntilItEnds()
    {
        var health = Health(TimeSpan.FromMilliseconds(100));
        var account = new object();
        var late = new TaskCompletionSource<int>();
        var calls = 0;
        Func<Task<int>> call = () => { Interlocked.Increment(ref calls); return calls == 1 ? late.Task : Task.FromResult(2); };

        var wrongTry = health.Load(account, call, standIn: true, unclaimed: true); // a wrong try on a hung account
        Assert.That(await Task.WhenAny(wrongTry, Task.Delay(TimeSpan.FromSeconds(5))), Is.SameAs(wrongTry), "the wrong try had no deadline");
        Assert.That(wrongTry.Exception?.InnerException, Is.TypeOf<TimeoutException>());
        var whileLate = health.Load(account, call, standIn: true);
        late.SetResult(1);
        var after = await health.Load(account, call, standIn: true);

        Assert.Multiple(() =>
        {
            Assert.That(whileLate.IsFaulted && whileLate.Exception!.InnerException is TimeoutException, Is.True, "failed at once");
            Assert.That(after, Is.EqualTo(2));
            Assert.That(calls, Is.EqualTo(2));
            Assert.That(health.IsResting(account, out _), Is.False);
        });
    }

    [Test]
    public async Task Load_FromAHealthyAccount_HasNoDeadline()
    {
        var health = Health(TimeSpan.FromMilliseconds(50));
        var load = health.Load("healthy", async () => { await Task.Delay(200); return "photo"; });
        Assert.That(await load, Is.EqualTo("photo"));
    }

    // A call every asker stopped waiting for, which then fails, must not surface as an
    // unobserved task exception.
    [Test]
    public async Task AFailureNobodyWaitsFor_IsObserved()
    {
        // REGRESSION: under CPU load this failed for another test's unobserved task, finalized
        // while this one listened. Earlier tests' garbage goes first, and only this test's own
        // failure (by its message) counts.
        const string reset = "reset (nobody waits for this call)";
        GC.Collect();
        GC.WaitForPendingFinalizers();
        var unobserved = 0;
        EventHandler<UnobservedTaskExceptionEventArgs> count = (_, e) =>
        {
            if (e.Exception.Flatten().InnerExceptions.Any(x => Causes(x).Any(c => c.Message == reset))) Interlocked.Increment(ref unobserved);
        };
        TaskScheduler.UnobservedTaskException += count;
        try
        {
            var late = new TaskCompletionSource<int>();
            var health = Health(TimeSpan.FromMilliseconds(20));
            await health.FromEach([new Account("slow", () => late.Task), Good()], a => a.Total(), "deal");
            late.SetException(new HttpRequestException(reset));
            await Task.Delay(50);
            GC.Collect();
            GC.WaitForPendingFinalizers();
            GC.Collect();
        }
        finally
        {
            TaskScheduler.UnobservedTaskException -= count;
        }

        Assert.That(unobserved, Is.Zero);
    }

    /// <summary>An exception and the ones inside it (a timeout can wrap the failure it gave up on).</summary>
    private static IEnumerable<Exception> Causes(Exception? e)
    {
        for (; e != null; e = e.InnerException) yield return e;
    }
}
