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

    // REGRESSION (re-review of F1): with one account, a slow answer (an 8-second hiccup, a deck
    // for a big library) was cut off at the deadline. Nobody can stand in, so it's waited for.
    [Test]
    public async Task TheOnlyAccount_IsWaitedForPastTheDeadline()
    {
        var slow = new Account("slow", async () => { await Task.Delay(300); return 5; });
        var health = Health(TimeSpan.FromMilliseconds(50));

        var answers = await health.FromEach([slow], a => a.Total());

        Assert.That(answers.Select(a => a.Result), Is.EqualTo(new[] { 5 }));
    }

    // REGRESSION (re-review of F1): an answer that came after the deadline was thrown away, so the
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

    // REGRESSION (re-review, R4): requests that came while a call to a hung account was in progress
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
        });
    }

    // REGRESSION (re-review of F1): with one account, a single slow or failed call (an Immich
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

    // REGRESSION (re-review of F1): a call that missed the deadline but then finished (an ordered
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
}
