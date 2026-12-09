using ImmichFrame.Core.Api;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Logic.AccountSelection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.Core.Tests.Logic.AccountSelection;

[TestFixture]
public class BloomFilterAssetAccountTrackerTests
{
    private static Mock<IAccountImmichFrameLogic> Account(string server, string key, int total = 100)
    {
        var settings = new Mock<IAccountSettings>();
        settings.SetupGet(s => s.ImmichServerUrl).Returns(server);
        settings.SetupGet(s => s.ApiKey).Returns(key);
        var account = new Mock<IAccountImmichFrameLogic>();
        account.SetupGet(a => a.AccountSettings).Returns(settings.Object);
        account.Setup(a => a.GetTotalAssets()).ReturnsAsync(total);
        return account;
    }

    private static BloomFilterAssetAccountTracker Tracker(TimeProvider? time = null) =>
        new(NullLogger<BloomFilterAssetAccountTracker>.Instance, time);

    private static ApiException Api(int status) => new("Immich", status, "", new Dictionary<string, IEnumerable<string>>(), null!);

    // REGRESSION (review round 4, U1): ForAsset caught a wrong account's refusal only when it was
    // thrown at once, but a load fails later (its task), so a photo two records claimed was never
    // handed on: the frame got a 404 although the next account had it.
    [Test]
    public async Task ALoad_TheFirstAccountDoesntHave_IsHandedOnToTheNext()
    {
        var tracker = Tracker();
        var id = Guid.NewGuid();
        var family = Account("http://family.example", "made-up-1");
        var grandma = Account("http://grandma.example", "made-up-2");
        await tracker.RecordAssetLocation(family.Object, id); // a false positive, say
        await tracker.RecordAssetLocation(grandma.Object, id);

        var from = await tracker.ForAssetAsync(id, [family.Object, grandma.Object],
            async a => { await Task.Yield(); return a == family.Object ? throw Api(400) : "grandma"; });

        Assert.That(from, Is.EqualTo("grandma"));
    }

    // Only "not here" or the account's own failure is handed on; anything else is a bug and stops.
    [Test]
    public async Task ALoad_ThatFailsOtherwise_IsNotHandedOn()
    {
        var tracker = Tracker();
        var id = Guid.NewGuid();
        var family = Account("http://family.example", "made-up-1");
        var grandma = Account("http://grandma.example", "made-up-2");
        await tracker.RecordAssetLocation(family.Object, id);
        await tracker.RecordAssetLocation(grandma.Object, id);
        var asked = new List<IAccountImmichFrameLogic>();

        Assert.ThrowsAsync<InvalidOperationException>(() => tracker.ForAssetAsync<string>(id, [family.Object, grandma.Object],
            async a => { asked.Add(a); await Task.Yield(); throw new InvalidOperationException("a bug"); }));

        Assert.That(asked, Is.EqualTo(new[] { family.Object }));
    }

    // REGRESSION (review round 5, V2): only "not here" was handed on. An account whose key was
    // refused (401/403), that timed out or couldn't be reached failed the photo although the
    // next account that may hold it was fine; that account rests anyway.
    [TestCaseSource(nameof(AccountFailures))]
    public async Task ALoad_TheAccountFails_IsHandedOnToTheNext(Exception failure)
    {
        var tracker = Tracker();
        var id = Guid.NewGuid();
        var family = Account("http://family.example", "made-up-1");
        var grandma = Account("http://grandma.example", "made-up-2");
        await tracker.RecordAssetLocation(family.Object, id);
        await tracker.RecordAssetLocation(grandma.Object, id);

        var from = await tracker.ForAssetAsync(id, [family.Object, grandma.Object],
            async a => { await Task.Yield(); return a == family.Object ? throw failure : "grandma"; });

        Assert.That(from, Is.EqualTo("grandma"));
    }

    private static IEnumerable<Exception> AccountFailures() =>
    [
        Api(401), Api(403), new TimeoutException(), new TaskCanceledException(), new HttpRequestException("refused"),
    ];

    // V2: the caller's own cancellation still stops the search.
    [Test]
    public async Task ALoad_TheCallerCancelled_IsNotHandedOn()
    {
        var tracker = Tracker();
        var id = Guid.NewGuid();
        var family = Account("http://family.example", "made-up-1");
        var grandma = Account("http://grandma.example", "made-up-2");
        await tracker.RecordAssetLocation(family.Object, id);
        await tracker.RecordAssetLocation(grandma.Object, id);
        using var cts = new CancellationTokenSource();
        var asked = new List<IAccountImmichFrameLogic>();

        Assert.CatchAsync<OperationCanceledException>(() => tracker.ForAssetAsync<string>(id, [family.Object, grandma.Object],
            async a => { asked.Add(a); await cts.CancelAsync(); cts.Token.ThrowIfCancellationRequested(); return "never"; },
            ct: cts.Token));

        Assert.That(asked, Is.EqualTo(new[] { family.Object }));
    }

    // REGRESSION (review round 5, V1): only the build before was kept, so two rebuilds before a
    // new batch lost the queued photos' account (the patch's TwoQuickRebuilds test, too).
    [Test]
    public async Task EarlierBuildsRecords_ServeQueuedPhotos_AfterSeveralRebuilds()
    {
        var clock = new Clock();
        var tracker = Tracker(clock);
        var id = Guid.NewGuid();
        await tracker.RecordAssetLocation(Account("http://grandma.example", "made-up-2").Object, id);

        Mock<IAccountImmichFrameLogic> family = null!, grandma = null!;
        for (var build = 0; build < 3; build++)
        {
            clock.Advance(TimeSpan.FromSeconds(1));
            family = Account("http://family.example", "made-up-1");
            grandma = Account("http://grandma.example", "made-up-2");
            tracker.KeepOnly([family.Object, grandma.Object]);
        }

        Assert.That(tracker.ForAsset(id, [family.Object, grandma.Object], a => a), Is.SameAs(grandma.Object));
    }

    // REGRESSION (review round 5, V1): build 1 deals A, build 2 deals B, then a save: with only
    // the build before kept, A's account was lost.
    [Test]
    public async Task ThreeBuilds_FindBothEarlierBuildsPhotos()
    {
        var clock = new Clock();
        var tracker = Tracker(clock);
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();

        var family1 = Account("http://family.example", "made-up-1");
        var grandma1 = Account("http://grandma.example", "made-up-2");
        tracker.KeepOnly([family1.Object, grandma1.Object]);
        await tracker.RecordAssetLocation(grandma1.Object, a);

        clock.Advance(TimeSpan.FromMinutes(5));
        var family2 = Account("http://family.example", "made-up-1");
        var grandma2 = Account("http://grandma.example", "made-up-2");
        tracker.KeepOnly([family2.Object, grandma2.Object]);
        await tracker.RecordAssetLocation(grandma2.Object, b);

        clock.Advance(TimeSpan.FromMinutes(5));
        var family3 = Account("http://family.example", "made-up-1");
        var grandma3 = Account("http://grandma.example", "made-up-2");
        tracker.KeepOnly([family3.Object, grandma3.Object]);
        IReadOnlyCollection<IAccountImmichFrameLogic> now = [family3.Object, grandma3.Object];

        Assert.Multiple(() =>
        {
            Assert.That(tracker.ForAsset(a, now, x => x), Is.SameAs(grandma3.Object), "build 1's photo");
            Assert.That(tracker.ForAsset(b, now, x => x), Is.SameAs(grandma3.Object), "build 2's photo");
        });
    }

    // V1: a record is kept for the window after it was last written, then dropped.
    [Test]
    public async Task ARecord_IsDropped_OnceTheWindowHasPassed()
    {
        var clock = new Clock();
        var tracker = Tracker(clock);
        var id = Guid.NewGuid();
        await tracker.RecordAssetLocation(Account("http://grandma.example", "made-up-2").Object, id);

        var family = Account("http://family.example", "made-up-1");
        var grandma = Account("http://grandma.example", "made-up-2");
        tracker.KeepOnly([family.Object, grandma.Object]);
        clock.Advance(BloomFilterAssetAccountTracker.Window - TimeSpan.FromMinutes(1));
        var inside = tracker.ForAsset(id, [family.Object, grandma.Object], a => a);
        clock.Advance(TimeSpan.FromMinutes(2));
        var outside = tracker.ForAsset(id, [family.Object, grandma.Object], a => a);

        Assert.Multiple(() =>
        {
            Assert.That(inside, Is.SameAs(grandma.Object), "inside the window");
            Assert.That(outside, Is.SameAs(family.Object), "past the window: one try on the first account");
        });
    }

    // V1: an identity keeps at most RecordsPerAccount records; the oldest go first.
    [Test]
    public async Task AnAccount_KeepsOnlyItsNewestRecords()
    {
        var clock = new Clock();
        var tracker = Tracker(clock);
        var first = Guid.NewGuid();
        var last = Guid.NewGuid();
        Mock<IAccountImmichFrameLogic> family = null!, grandma = null!;
        for (var build = 0; build <= BloomFilterAssetAccountTracker.RecordsPerAccount; build++)
        {
            clock.Advance(TimeSpan.FromSeconds(1));
            family = Account("http://family.example", "made-up-1");
            grandma = Account("http://grandma.example", "made-up-2");
            tracker.KeepOnly([family.Object, grandma.Object]);
            await tracker.RecordAssetLocation(grandma.Object, build == 0 ? first : Guid.NewGuid());
        }

        await tracker.RecordAssetLocation(grandma.Object, last);
        IReadOnlyCollection<IAccountImmichFrameLogic> now = [family.Object, grandma.Object];

        Assert.Multiple(() =>
        {
            Assert.That(tracker.ForAsset(first, now, a => a), Is.SameAs(family.Object), "the oldest record was dropped");
            Assert.That(tracker.ForAsset(last, now, a => a), Is.SameAs(grandma.Object));
        });
    }

    // V1: a record is never used for another identity, and goes when its key changes.
    [Test]
    public async Task AChangedKey_DropsTheOldRecords()
    {
        var clock = new Clock();
        var tracker = Tracker(clock);
        var id = Guid.NewGuid();
        await tracker.RecordAssetLocation(Account("http://grandma.example", "made-up-2").Object, id);

        var family = Account("http://family.example", "made-up-1");
        var grandmaNewKey = Account("http://grandma.example", "made-up-3");
        tracker.KeepOnly([family.Object, grandmaNewKey.Object]);
        var withNewKey = tracker.ForAsset(id, [family.Object, grandmaNewKey.Object], a => a);

        var grandmaOldKey = Account("http://grandma.example", "made-up-2");
        tracker.KeepOnly([family.Object, grandmaOldKey.Object]);
        var keyBack = tracker.ForAsset(id, [family.Object, grandmaOldKey.Object], a => a);

        Assert.Multiple(() =>
        {
            Assert.That(withNewKey, Is.SameAs(family.Object), "the old key's record isn't used for the new key");
            Assert.That(keyBack, Is.SameAs(family.Object), "the old key's records went when its key changed");
        });
    }

    private sealed class Clock : TimeProvider
    {
        private DateTimeOffset _now = new(2026, 1, 1, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan by) => _now += by;
    }
}
