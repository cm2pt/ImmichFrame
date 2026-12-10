using ImmichFrame.WebApi.Database;
using ImmichFrame.WebApi.Services;
using ImmichFrame.WebApi.Tests.Helpers;
using Microsoft.EntityFrameworkCore;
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

        [Test]
        public async Task Rename_BlankName_ClearsIt_AndUnknownScreenReturnsFalse()
        {
            var registry = CreateRegistry();
            await registry.RecordAsync("tv", null, null);
            await registry.RenameAsync("tv", "Living room");

            Assert.Multiple(async () =>
            {
                Assert.That(await registry.RenameAsync("tv", "   "), Is.True);
                Assert.That((await registry.GetScreensAsync()).Single().Name, Is.Null);
                Assert.That(await registry.RenameAsync("nope", "x"), Is.False);
            });
        }

        // Add a Screen builds ?client=Kitchen from the name typed there; the screen was listed as
        // "Unnamed Mac 2" because nothing kept the name.
        [Test]
        public async Task ExpectNamed_TheScreenTakesTheNameItWasGivenWhenItFirstShowsUp()
        {
            var registry = CreateRegistry();
            await registry.ExpectNamedAsync("Kitchen");

            await registry.RecordAsync("Kitchen", "Safari", null);

            await using var db = _db.CreateDbContext();
            Assert.Multiple(async () =>
            {
                Assert.That((await registry.GetScreensAsync()).Single().Name, Is.EqualTo("Kitchen"));
                Assert.That((await db.Screens.AsNoTracking().SingleAsync()).Name, Is.EqualTo("Kitchen"));
            });
        }

        // A frame's first requests (config, photos, weather, calendar) arrive together: the name
        // went to whichever request didn't create the shared entry, and was lost.
        [Test]
        public async Task ExpectNamed_SurvivesTheScreensFirstRequestsArrivingTogether()
        {
            var registry = CreateRegistry();
            var ids = Enumerable.Range(1, 20).Select(i => $"Screen {i}").ToList();
            foreach (var id in ids) await registry.ExpectNamedAsync(id);

            await Task.WhenAll(ids.SelectMany(id => Enumerable.Range(0, 8).Select(_ => Task.Run(() => registry.RecordAsync(id, null, null)))));

            await using var db = _db.CreateDbContext();
            Assert.Multiple(async () =>
            {
                Assert.That((await registry.GetScreensAsync()).Select(s => s.Name), Is.EquivalentTo(ids));
                Assert.That(await db.Screens.AsNoTracking().Select(s => s.Name).ToListAsync(), Is.EquivalentTo(ids));
            });
        }

        // The screen's first request can land while Add a Screen's name is on its way: the screen
        // is written unnamed, and the next request, within PersistInterval, takes the name. That
        // request writes it too, or the list has the name and the database doesn't.
        [Test]
        public async Task ExpectNamed_ARequestThatTakesTheNameLaterWritesIt()
        {
            var clock = new ClockWithAHook(Start);
            var registry = new ScreenRegistry(_db, clock, NullLogger<ScreenRegistry>.Instance);
            await registry.GetScreensAsync();
            // Between ExpectNamedAsync finding no such screen and keeping the name, the screen's
            // first request arrives.
            clock.Next = () => registry.RecordAsync("Hall", null, null).GetAwaiter().GetResult();
            await registry.ExpectNamedAsync("Hall");

            await registry.RecordAsync("Hall", null, null);

            await using var db = _db.CreateDbContext();
            Assert.Multiple(async () =>
            {
                Assert.That((await registry.GetScreensAsync()).Single().Name, Is.EqualTo("Hall"));
                Assert.That((await db.Screens.AsNoTracking().SingleAsync()).Name, Is.EqualTo("Hall"));
            });
        }

        /// <summary>A clock that runs <see cref="Next"/> once, the next time it's read.</summary>
        private sealed class ClockWithAHook(DateTimeOffset now) : TimeProvider
        {
            public Action? Next { get; set; }

            public override DateTimeOffset GetUtcNow()
            {
                var next = Next;
                Next = null;
                next?.Invoke();
                return now;
            }
        }

        [Test]
        public async Task ExpectNamed_OnlyNamesThatScreen_AndNotWithATakenName()
        {
            var registry = CreateRegistry();
            await registry.RecordAsync("ipad-1", null, null);
            await registry.RenameAsync("ipad-1", "Kitchen");
            await registry.ExpectNamedAsync("Kitchen");
            await registry.ExpectNamedAsync("Unnamed Mac 3");

            await registry.RecordAsync("guid-1234", null, null);
            await registry.RecordAsync("Kitchen", null, null);
            await registry.RecordAsync("Unnamed Mac 3", null, null);

            var names = (await registry.GetScreensAsync()).ToDictionary(s => s.ClientIdentifier, s => s.Name);
            Assert.Multiple(() =>
            {
                Assert.That(names["guid-1234"], Is.Null);
                Assert.That(names["Kitchen"], Is.Null, "another screen is already called Kitchen");
                Assert.That(names["Unnamed Mac 3"], Is.Null);
            });
        }

        [Test]
        public async Task ExpectNamed_NamesAKnownUnnamedScreenNow_ButNeverRenamesOne()
        {
            var registry = CreateRegistry();
            await registry.RecordAsync("Hallway", null, null);
            await registry.RecordAsync("Den", null, null);
            await registry.RenameAsync("Den", "Study");

            await registry.ExpectNamedAsync("Hallway");
            await registry.ExpectNamedAsync("Den");

            var names = (await registry.GetScreensAsync()).ToDictionary(s => s.ClientIdentifier, s => s.Name);
            Assert.Multiple(() =>
            {
                Assert.That(names["Hallway"], Is.EqualTo("Hallway"));
                Assert.That(names["Den"], Is.EqualTo("Study"));
            });
        }

        [Test]
        public async Task ExpectNamed_ExpiresAfterAWeek()
        {
            var registry = CreateRegistry();
            await registry.ExpectNamedAsync("Kitchen");

            _clock.Advance(ScreenRegistry.ExpectedRetention + TimeSpan.FromMinutes(1));
            await registry.RecordAsync("Kitchen", null, null);

            Assert.That((await registry.GetScreensAsync()).Single().Name, Is.Null);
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

        // REGRESSION: at the cap a new screen was ignored, so a family's new iPad never showed up
        // because of old screens nobody had forgotten. The screen seen longest ago makes room.
        [TestCase(true)]
        [TestCase(false)]
        public async Task Record_AtTheCap_TheOldestScreenMakesRoom(bool withDb)
        {
            var registry = CreateRegistry(withDb);
            for (var i = 0; i < ScreenRegistry.MaxScreens; i++)
            {
                await registry.RecordAsync($"screen-{i}", null, null);
                _clock.Advance(TimeSpan.FromSeconds(1));
            }
            // screen-0 is seen again, so screen-1 is now the oldest.
            await registry.RecordAsync("screen-0", null, null);
            _clock.Advance(TimeSpan.FromSeconds(1));

            await registry.RecordAsync("new-ipad", null, null);

            var ids = (await registry.GetScreensAsync()).Select(s => s.ClientIdentifier).ToList();
            Assert.Multiple(async () =>
            {
                Assert.That(ids, Has.Count.EqualTo(ScreenRegistry.MaxScreens));
                Assert.That(ids, Does.Contain("new-ipad").And.Contain("screen-0").And.Not.Contain("screen-1"));
                if (withDb)
                {
                    await using var db = _db.CreateDbContext();
                    Assert.That(await db.Screens.AnyAsync(s => s.ClientIdentifier == "screen-1"), Is.False);
                    Assert.That(await db.Screens.AnyAsync(s => s.ClientIdentifier == "new-ipad"), Is.True);
                }
            });
        }

        // REGRESSION: at the cap the screen seen longest ago was forgotten even when the
        // admin had named it (the bedroom frame, switched off for the summer), while unnamed
        // one-off browsers stayed. Unnamed screens make room first.
        [TestCase(true)]
        [TestCase(false)]
        public async Task Record_AtTheCap_AnUnnamedScreenMakesRoomBeforeANamedOne(bool withDb)
        {
            var registry = CreateRegistry(withDb);
            for (var i = 0; i < ScreenRegistry.MaxScreens; i++)
            {
                await registry.RecordAsync($"screen-{i}", null, null);
                _clock.Advance(TimeSpan.FromSeconds(1));
            }
            await registry.RenameAsync("screen-0", "Bedroom");

            await registry.RecordAsync("new-ipad", null, null);

            var ids = (await registry.GetScreensAsync()).Select(s => s.ClientIdentifier).ToList();
            Assert.That(ids, Does.Contain("screen-0").And.Contain("new-ipad").And.Not.Contain("screen-1"));
        }

        [Test]
        public async Task Record_AtTheCap_EveryScreenNamed_TheOldestNamedOneMakesRoom()
        {
            var registry = CreateRegistry(withDb: false);
            for (var i = 0; i < ScreenRegistry.MaxScreens; i++)
            {
                await registry.RecordAsync($"screen-{i}", null, null);
                await registry.RenameAsync($"screen-{i}", $"Frame {i}");
                _clock.Advance(TimeSpan.FromSeconds(1));
            }

            await registry.RecordAsync("new-ipad", null, null);

            var ids = (await registry.GetScreensAsync()).Select(s => s.ClientIdentifier).ToList();
            Assert.That(ids, Does.Contain("new-ipad").And.Not.Contain("screen-0"));
        }

        /// <summary>The test database, with writes held at a gate until the test lets each one through.</summary>
        private sealed class GatedDb(SqliteTestDb inner) : IDbContextFactory<SettingsDbContext>
        {
            public readonly System.Collections.Concurrent.ConcurrentQueue<TaskCompletionSource> Gates = new();

            public SettingsDbContext CreateDbContext() => inner.CreateDbContext();

            public async Task<SettingsDbContext> CreateDbContextAsync(CancellationToken cancellationToken = default)
            {
                if (Gates.TryDequeue(out var gate))
                {
                    await gate.Task;
                }

                return inner.CreateDbContext();
            }
        }

        // REGRESSION: a heartbeat wrote the copy of the screen it took before a rename, so when its
        // write ran last the database went back to the old name (and the next restart showed it).
        // Every write now saves the screen as it is when the write runs.
        [Test]
        public async Task Rename_IsNotUndoneByAHeartbeatWrittenAroundIt()
        {
            var gated = new GatedDb(_db);
            var registry = new ScreenRegistry(gated, _clock, NullLogger<ScreenRegistry>.Instance);
            await registry.RecordAsync("kitchen", null, null);
            await registry.RenameAsync("kitchen", "Kitchen");
            _clock.Advance(ScreenRegistry.PersistInterval);

            var heartbeatGate = new TaskCompletionSource();
            var renameGate = new TaskCompletionSource();
            gated.Gates.Enqueue(heartbeatGate);
            gated.Gates.Enqueue(renameGate);
            var heartbeat = registry.RecordAsync("kitchen", "iPad", null); // due a write, held at its gate
            var rename = registry.RenameAsync("kitchen", "Hall");         // waits for the heartbeat's write

            heartbeatGate.SetResult();
            await heartbeat;
            async Task<string?> SavedName()
            {
                await using var db = _db.CreateDbContext();
                return (await db.Screens.AsNoTracking().SingleAsync(s => s.ClientIdentifier == "kitchen")).Name;
            }
            Assert.That(await SavedName(), Is.EqualTo("Hall"), "the heartbeat wrote a copy taken before the rename");

            renameGate.SetResult();
            await rename;
            Assert.That(await SavedName(), Is.EqualTo("Hall"));
        }

        // A screen forgotten while a write for it waited isn't written back.
        [Test]
        public async Task Forget_IsNotUndoneByAWaitingWrite()
        {
            var gated = new GatedDb(_db);
            var registry = new ScreenRegistry(gated, _clock, NullLogger<ScreenRegistry>.Instance);
            await registry.RecordAsync("kitchen", null, null);
            await registry.RecordAsync("hall", null, null);
            _clock.Advance(ScreenRegistry.PersistInterval);

            var gate = new TaskCompletionSource();
            gated.Gates.Enqueue(gate);
            var hallWrite = registry.RecordAsync("hall", null, null);      // holds the write lock
            var kitchenWrite = registry.RecordAsync("kitchen", null, null); // waits behind it
            var forget = registry.ForgetAsync("kitchen");
            gate.SetResult();
            await Task.WhenAll(hallWrite, kitchenWrite, forget);

            await using var db = _db.CreateDbContext();
            Assert.That(await db.Screens.Select(s => s.ClientIdentifier).ToListAsync(), Is.EqualTo(new[] { "hall" }));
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
    }
}
