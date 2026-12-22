using ImmichFrame.WebApi.Database;
using ImmichFrame.WebApi.Services;
using ImmichFrame.WebApi.Tests.Helpers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Services
{
    [TestFixture]
    public class ScreenRegistryTests
    {
        private static readonly DateTimeOffset Start = new(2026, 11, 18, 10, 0, 0, TimeSpan.Zero);

        private SqliteTestDb _db;
        private ManualTimeProvider _clock;

        [SetUp]
        public void Setup()
        {
            _db = new SqliteTestDb();
            _clock = new ManualTimeProvider(Start);
        }

        [TearDown]
        public void TearDown() => _db.Dispose();

        private ScreenRegistry CreateRegistry(bool withDb = true) =>
            new(withDb ? _db : null, _clock, NullLogger<ScreenRegistry>.Instance);

        private async Task<DateTime> PersistedLastSeen(string id)
        {
            await using var db = _db.CreateDbContext();
            return (await db.Screens.AsNoTracking().SingleAsync(s => s.ClientIdentifier == id)).LastSeenUtc;
        }

        [Test]
        public async Task Record_NewScreen_IsListedAndPersisted()
        {
            var registry = CreateRegistry();

            await registry.RecordAsync("living-room", "AppleTV", "192.168.1.20");

            var screen = (await registry.GetScreensAsync()).Single();
            Assert.Multiple(async () =>
            {
                Assert.That(screen.ClientIdentifier, Is.EqualTo("living-room"));
                Assert.That(screen.UserAgent, Is.EqualTo("AppleTV"));
                Assert.That(screen.RemoteAddress, Is.EqualTo("192.168.1.20"));
                Assert.That(screen.FirstSeenUtc, Is.EqualTo(Start.UtcDateTime));
                Assert.That(await PersistedLastSeen("living-room"), Is.EqualTo(Start.UtcDateTime));
            });
        }

        [Test]
        public async Task Record_WithinInterval_UpdatesMemoryButNotTheDatabase()
        {
            var registry = CreateRegistry();
            await registry.RecordAsync("kitchen", null, null);

            _clock.Advance(TimeSpan.FromSeconds(30));
            await registry.RecordAsync("kitchen", null, null);

            Assert.Multiple(async () =>
            {
                Assert.That((await registry.GetScreensAsync()).Single().LastSeenUtc,
                    Is.EqualTo(Start.AddSeconds(30).UtcDateTime));
                Assert.That(await PersistedLastSeen("kitchen"), Is.EqualTo(Start.UtcDateTime));
            });
        }

        [Test]
        public async Task Record_AfterInterval_WritesTheDatabaseAgain()
        {
            var registry = CreateRegistry();
            await registry.RecordAsync("kitchen", null, null);

            _clock.Advance(ScreenRegistry.PersistInterval + TimeSpan.FromSeconds(1));
            await registry.RecordAsync("kitchen", null, null);

            Assert.That(await PersistedLastSeen("kitchen"),
                Is.EqualTo(Start.Add(ScreenRegistry.PersistInterval).AddSeconds(1).UtcDateTime));
        }

        [Test]
        public async Task Screens_SurviveARestart_WithTheirNames()
        {
            var registry = CreateRegistry();
            await registry.RecordAsync("ipad-kitchen", "Safari", null);
            await registry.RenameAsync("ipad-kitchen", "  Kitchen  ");

            var restarted = CreateRegistry();
            var screen = (await restarted.GetScreensAsync()).Single();

            Assert.Multiple(() =>
            {
                Assert.That(screen.ClientIdentifier, Is.EqualTo("ipad-kitchen"));
                Assert.That(screen.Name, Is.EqualTo("Kitchen"));
                Assert.That(screen.UserAgent, Is.EqualTo("Safari"));
            });
        }

        // REGRESSION: a screen opened with ?client=Living%20Room was listed as "Unnamed iPad 4".
        [TestCase("Living Room", "Living Room")]
        [TestCase("living-room", "living-room")]
        [TestCase("  Frame_Kitchen ", "Frame_Kitchen")]
        [TestCase("Décor 2", "Décor 2")]
        [TestCase("facade", "facade")]
        [TestCase("3f2504e0-4f89-41d3-9a0c-0305e82c3301", null)]
        [TestCase("{3F2504E04F8941D39A0C0305E82C3301}", null)]
        [TestCase("a1b2c3d4e5f60718", null)]
        [TestCase("00:1b:44:11:3a:b7", null)]
        [TestCase("..", null)]
        [TestCase("Unnamed iPad", null)]
        public async Task Screens_AreCalledWhatTheyWereOpenedAs(string id, string? expected)
        {
            var registry = CreateRegistry();
            await registry.RecordAsync(id, null, null);
            registry.RecordRejected(id + "x", null, null, sentSecret: false);

            Assert.That((await registry.GetScreensAsync()).Single().Name, Is.EqualTo(expected));
        }

        [Test]
        public async Task Screens_GivenNamesWin_AndNoTwoAreTheSame()
        {
            var registry = CreateRegistry();
            await registry.RecordAsync("kitchen", null, null);
            await registry.RecordAsync("KITCHEN", null, null);
            await registry.RecordAsync("Hall", null, null);
            await registry.RecordAsync("b", null, null);
            await registry.RenameAsync("b", "Hall");
            registry.RecordRejected("Kitchen", null, null, sentSecret: true);

            var names = (await registry.GetScreensAsync()).ToDictionary(s => s.ClientIdentifier, s => s.Name);
            Assert.Multiple(async () =>
            {
                Assert.That(names["b"], Is.EqualTo("Hall"));
                Assert.That(names["Hall"], Is.EqualTo("Hall 2"));
                Assert.That(names.Values.Select(SettingsService.NameKey), Is.Unique);
                Assert.That((await registry.GetRejectedAsync()).Single().Name, Is.EqualTo("Kitchen 3"));
            });

            await registry.RenameAsync("Hall", "Hallway");
            await registry.RenameAsync("b", null);
            names = (await registry.GetScreensAsync()).ToDictionary(s => s.ClientIdentifier, s => s.Name);
            Assert.Multiple(() =>
            {
                Assert.That(names["Hall"], Is.EqualTo("Hallway"));
                Assert.That(names["b"], Is.EqualTo("b"));
            });
        }

        [Test]
        public async Task Rename_BlankName_ClearsIt_AndUnknownScreenReturnsFalse()
        {
            var registry = CreateRegistry();
            await registry.RecordAsync("tv", null, null);
            await registry.RenameAsync("tv", "Living room");

            Assert.Multiple(async () =>
            {
                Assert.That(await registry.RenameAsync("tv", "   "), Is.True);
                Assert.That((await registry.GetScreensAsync()).Single().Name, Is.EqualTo("tv"), "back to what it was opened as");
                Assert.That(await registry.RenameAsync("nope", "x"), Is.False);
            });
        }

        [Test]
        public async Task Forget_RemovesFromMemoryAndDatabase()
        {
            var registry = CreateRegistry();
            await registry.RecordAsync("old-tablet", null, null);

            Assert.That(await registry.ForgetAsync("old-tablet"), Is.True);

            await using var db = _db.CreateDbContext();
            Assert.Multiple(async () =>
            {
                Assert.That(await registry.GetScreensAsync(), Is.Empty);
                Assert.That(await db.Screens.CountAsync(), Is.Zero);
                Assert.That(await registry.ForgetAsync("old-tablet"), Is.False);
            });
        }

        [Test]
        public async Task GetScreens_NewestFirst()
        {
            var registry = CreateRegistry();
            await registry.RecordAsync("a", null, null);
            _clock.Advance(TimeSpan.FromMinutes(5));
            await registry.RecordAsync("b", null, null);

            var ids = (await registry.GetScreensAsync()).Select(s => s.ClientIdentifier);

            Assert.That(ids, Is.EqualTo(new[] { "b", "a" }));
        }

        [Test]
        public async Task Record_BlankIdentifier_IsIgnored_AndLongOnesAreCut()
        {
            var registry = CreateRegistry();
            await registry.RecordAsync("   ", null, null);
            await registry.RecordAsync(new string('x', 500), null, null);

            var screen = (await registry.GetScreensAsync()).Single();
            Assert.That(screen.ClientIdentifier, Has.Length.EqualTo(ScreenRegistry.MaxIdentifierLength));
        }

        [Test]
        public async Task WithoutDatabase_KeepsScreensInMemory()
        {
            var registry = CreateRegistry(withDb: false);

            await registry.RecordAsync("file-mode-screen", null, null);
            await registry.RenameAsync("file-mode-screen", "Hall");

            await using var db = _db.CreateDbContext();
            Assert.Multiple(async () =>
            {
                Assert.That((await registry.GetScreensAsync()).Single().Name, Is.EqualTo("Hall"));
                Assert.That(await db.Screens.CountAsync(), Is.Zero);
            });
        }

        [Test]
        public async Task Record_AtTheCap_ForgetsTheOldestUnnamedScreenToMakeRoom()
        {
            var registry = CreateRegistry();
            for (var i = 0; i < ScreenRegistry.MaxScreens; i++)
            {
                await registry.RecordAsync($"screen-{i}", null, null);
                _clock.Advance(TimeSpan.FromSeconds(1));
            }
            // The oldest one has a name: the oldest unnamed one goes instead.
            await registry.RenameAsync("screen-0", "Kitchen");

            await registry.RecordAsync("new-screen", null, null);

            var ids = (await registry.GetScreensAsync()).Select(s => s.ClientIdentifier).ToList();
            await using var db = _db.CreateDbContext();
            Assert.Multiple(async () =>
            {
                Assert.That(ids, Has.Count.EqualTo(ScreenRegistry.MaxScreens));
                Assert.That(ids, Does.Contain("new-screen"));
                Assert.That(ids, Does.Contain("screen-0"));
                Assert.That(ids, Does.Not.Contain("screen-1"));
                Assert.That(await db.Screens.AnyAsync(s => s.ClientIdentifier == "screen-1"), Is.False);
            });
        }

        // The identifier comes from the request: a line break in it must not fake a log line.
        [Test]
        public async Task Record_AtTheCap_LogsTheForgottenScreenOnOneLine()
        {
            var logger = new CapturingLogger();
            var registry = new ScreenRegistry(null, _clock, logger);
            await registry.RecordAsync("old\r\nfake: entry", null, null);
            for (var i = 0; i < ScreenRegistry.MaxScreens; i++)
            {
                _clock.Advance(TimeSpan.FromSeconds(1));
                await registry.RecordAsync($"screen-{i}", null, null);
            }

            var line = logger.Messages.Single(m => m.Contains("Screen list full"));
            Assert.That(line, Does.Contain("fake").And.Not.Contain("\n").And.Not.Contain("\r"));
        }

        private class CapturingLogger : ILogger<ScreenRegistry>
        {
            public List<string> Messages { get; } = [];
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
            public bool IsEnabled(LogLevel logLevel) => true;
            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
                Messages.Add(formatter(state, exception));
        }

        [Test]
        public async Task Rejected_KeepsTheKnownName_AndExpiresAfterAWeek()
        {
            var registry = CreateRegistry();
            await registry.RecordAsync("kitchen", "iPad", "192.168.1.30");
            await registry.RenameAsync("kitchen", "Kitchen iPad");

            registry.RecordRejected("kitchen", "iPad", "192.168.1.30", sentSecret: true);
            var rejected = (await registry.GetRejectedAsync()).Single();
            Assert.Multiple(() =>
            {
                Assert.That(rejected.Name, Is.EqualTo("Kitchen iPad"));
                Assert.That(rejected.Attempts, Is.EqualTo(1));
                Assert.That(rejected.LastRejectedUtc, Is.EqualTo(Start.UtcDateTime));
            });

            _clock.Advance(ScreenRegistry.RejectedRetention + TimeSpan.FromMinutes(1));
            Assert.That(await registry.GetRejectedAsync(), Is.Empty);
        }

        [Test]
        public async Task Rejected_IsCapped()
        {
            var registry = CreateRegistry(withDb: false);
            for (var i = 0; i < ScreenRegistry.MaxRejected + 10; i++)
            {
                registry.RecordRejected($"screen-{i}", null, null, sentSecret: false);
            }

            Assert.That(await registry.GetRejectedAsync(), Has.Count.EqualTo(ScreenRegistry.MaxRejected));
        }

        // REGRESSION: 50 made-up identifiers filled the list, and a real screen with an old secret
        // was never shown.
        [Test]
        public async Task Rejected_AtTheCap_TheOldestMakesRoom()
        {
            var registry = CreateRegistry(withDb: false);
            for (var i = 0; i < ScreenRegistry.MaxRejected; i++)
            {
                registry.RecordRejected($"junk-{i}", null, null, sentSecret: false);
                _clock.Advance(TimeSpan.FromSeconds(1));
            }
            registry.RecordRejected("junk-0", null, null, sentSecret: false);
            _clock.Advance(TimeSpan.FromSeconds(1));

            registry.RecordRejected("kitchen", null, null, sentSecret: true);

            var ids = (await registry.GetRejectedAsync()).Select(r => r.ClientIdentifier).ToList();
            Assert.That(ids, Has.Count.EqualTo(ScreenRegistry.MaxRejected));
            Assert.That(ids, Does.Contain("kitchen").And.Contain("junk-0").And.Not.Contain("junk-1"));
        }

        private sealed class FlakyDb(SqliteTestDb db) : IDbContextFactory<SettingsDbContext>
        {
            public bool Down;
            public SettingsDbContext CreateDbContext() => Down ? throw new IOException("database is locked") : db.CreateDbContext();
        }

        // REGRESSION: one failed load counted as loaded, and the next last-seen write then replaced
        // the stored names with nothing.
        [Test]
        public async Task FailedLoad_IsRetried_AndKeepsTheStoredNames()
        {
            var first = CreateRegistry();
            foreach (var id in new[] { "kitchen", "hall" })
            {
                await first.RecordAsync(id, null, null);
                await first.RenameAsync(id, $"The {id}");
            }

            var db = new FlakyDb(_db) { Down = true };
            var registry = new ScreenRegistry(db, _clock, NullLogger<ScreenRegistry>.Instance);
            await registry.RecordAsync("kitchen", null, null);
            await registry.RecordAsync("hall", null, null);
            await registry.RenameAsync("hall", "Hallway"); // the database doesn't take it yet
            db.Down = false;
            _clock.Advance(ScreenRegistry.PersistInterval);

            await registry.RecordAsync("kitchen", null, null);
            await registry.RecordAsync("hall", null, null);

            var names = (await registry.GetScreensAsync()).ToDictionary(s => s.ClientIdentifier, s => s.Name);
            var stored = (await CreateRegistry().GetScreensAsync()).ToDictionary(s => s.ClientIdentifier, s => s.Name);
            Assert.Multiple(() =>
            {
                Assert.That(names["kitchen"], Is.EqualTo("The kitchen"));
                Assert.That(names["hall"], Is.EqualTo("Hallway"));
                Assert.That(stored, Is.EqualTo(names));
            });
        }

        // A write while the stored screens can't be read leaves the stored name alone.
        [Test]
        public async Task LastSeenWrite_NeverTouchesTheName()
        {
            var first = CreateRegistry();
            await first.RecordAsync("kitchen", null, null);
            await first.RenameAsync("kitchen", "Kitchen");

            var db = new FlakyDb(_db) { Down = true };
            var registry = new ScreenRegistry(db, _clock, NullLogger<ScreenRegistry>.Instance);
            await registry.GetScreensAsync();
            db.Down = false;
            await registry.RecordAsync("kitchen", null, null); // before the load is tried again

            Assert.That((await CreateRegistry().GetScreensAsync()).Single().Name, Is.EqualTo("Kitchen"));
        }
    }
}
