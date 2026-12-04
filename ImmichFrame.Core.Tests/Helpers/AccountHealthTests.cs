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

    [Test]
    public async Task EveryAccountResting_FailsWithItsErrorWithoutAsking()
    {
        var broken = Broken();
        var health = Health();

        Assert.ThrowsAsync<HttpRequestException>(() => health.FromEach([broken], a => a.Total()));
        var again = Assert.ThrowsAsync<HttpRequestException>(() => health.FromEach([broken], a => a.Total()));

        Assert.Multiple(() =>
        {
            Assert.That(again!.Message, Is.EqualTo("refused"));
            Assert.That(broken.Asked, Is.EqualTo(1));
        });
        await Task.CompletedTask;
    }

    [Test]
    public void AMissedDeadline_IsATimeout()
    {
        var health = Health(TimeSpan.FromMilliseconds(100));

        var ex = Assert.ThrowsAsync<TimeoutException>(() => health.Ask("silent", () => new TaskCompletionSource<int>().Task));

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
}
