using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Immich;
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

    private static BloomFilterAssetAccountTracker Tracker() => new(NullLogger<BloomFilterAssetAccountTracker>.Instance);

    private static ImmichApiException Api(int status) => new("Immich", status, null);

    /// <summary>A load where only <paramref name="owner"/> has the photo; the others refuse it (400), as Immich does.</summary>
    private static Func<IAccountImmichFrameLogic, Task<string>> OnlyIn(IAccountImmichFrameLogic owner, List<IAccountImmichFrameLogic> asked) =>
        async a => { asked.Add(a); await Task.Yield(); return a == owner ? "photo" : throw Api(400); };

    // REGRESSION: ForAsset caught a wrong account's refusal only when it was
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

    // The photo is already dealt when it's recorded: a count that fails then must not lose it.
    [Test]
    public async Task TheCountFailing_StillRecordsThePhoto()
    {
        var tracker = Tracker();
        var id = Guid.NewGuid();
        var other = Account("http://family.example", "made-up-1");
        var account = Account("http://grandma.example", "made-up-2");
        account.Setup(a => a.GetTotalAssets()).ThrowsAsync(Api(502));

        await tracker.RecordAssetLocation(account.Object, id);

        Assert.That(tracker.ForAsset(id, [other.Object, account.Object], a => a), Is.SameAs(account.Object));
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

    // REGRESSION: only "not here" was handed on. An account whose key was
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

    // the caller's own cancellation still stops the walk.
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

    // The record is the hint: the account whose record claims the photo is asked first, alone.
    [Test]
    public async Task TheAccountThatDealtAPhoto_IsAskedFirst()
    {
        var tracker = Tracker();
        var id = Guid.NewGuid();
        var family = Account("http://family.example", "made-up-1");
        var grandma = Account("http://grandma.example", "made-up-2");
        tracker.KeepOnly([family.Object, grandma.Object]);
        await tracker.RecordAssetLocation(grandma.Object, id);
        var asked = new List<IAccountImmichFrameLogic>();

        var from = await tracker.ForAssetAsync(id, [family.Object, grandma.Object], OnlyIn(grandma.Object, asked));

        Assert.Multiple(() =>
        {
            Assert.That(from, Is.EqualTo("photo"));
            Assert.That(asked, Is.EqualTo(new[] { grandma.Object }));
        });
    }

    // REGRESSION: records of earlier builds were kept for a
    // while and then dropped (a window, a count), and a photo outside them went to the first account
    // only. Now a photo dealt before any number of rebuilds, with the admin's preview dealing after
    // each, is found by walking the current accounts, and served by its own.
    [Test]
    public async Task APhotoDealtBeforeSixRebuildsWithPreviews_IsServedByItsOwnAccount()
    {
        var tracker = Tracker();
        var queued = Guid.NewGuid();
        await tracker.RecordAssetLocation(Account("http://grandma.example", "made-up-2").Object, queued);

        Mock<IAccountImmichFrameLogic> family = null!, grandma = null!, friends = null!;
        for (var build = 0; build < 6; build++)
        {
            family = Account("http://family.example", "made-up-1");
            grandma = Account("http://grandma.example", "made-up-2");
            friends = Account("http://friends.example", "made-up-3");
            tracker.KeepOnly([family.Object, grandma.Object, friends.Object]);
            foreach (var a in new[] { family, grandma, friends })
                for (var i = 0; i < 4; i++) await tracker.RecordAssetLocation(a.Object, Guid.NewGuid()); // the preview
        }

        var asked = new List<IAccountImmichFrameLogic>();
        var from = await tracker.ForAssetAsync(queued, [family.Object, grandma.Object, friends.Object], OnlyIn(grandma.Object, asked));

        Assert.Multiple(() =>
        {
            Assert.That(from, Is.EqualTo("photo"));
            Assert.That(asked, Is.EqualTo(new[] { family.Object, grandma.Object }), "walked in account order, stopping at its owner");
        });
    }

    // Build 1 deals A, build 2 deals B, build 3: both are found (by the walk).
    [Test]
    public async Task ThreeBuilds_FindBothEarlierBuildsPhotos()
    {
        var tracker = Tracker();
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        var grandma1 = Account("http://grandma.example", "made-up-2");
        tracker.KeepOnly([Account("http://family.example", "made-up-1").Object, grandma1.Object]);
        await tracker.RecordAssetLocation(grandma1.Object, a);
        var grandma2 = Account("http://grandma.example", "made-up-2");
        tracker.KeepOnly([Account("http://family.example", "made-up-1").Object, grandma2.Object]);
        await tracker.RecordAssetLocation(grandma2.Object, b);

        var family3 = Account("http://family.example", "made-up-1");
        var grandma3 = Account("http://grandma.example", "made-up-2");
        tracker.KeepOnly([family3.Object, grandma3.Object]);
        IReadOnlyCollection<IAccountImmichFrameLogic> now = [family3.Object, grandma3.Object];

        Assert.Multiple(async () =>
        {
            Assert.That(await tracker.ForAssetAsync(a, now, OnlyIn(grandma3.Object, [])), Is.EqualTo("photo"), "build 1's photo");
            Assert.That(await tracker.ForAssetAsync(b, now, OnlyIn(grandma3.Object, [])), Is.EqualTo("photo"), "build 2's photo");
        });
    }

    // A photo nobody has: each account is asked once, then the last refusal is the answer (a 404).
    [Test]
    public async Task APhotoNobodyHas_AsksEachAccountOnce()
    {
        var tracker = Tracker();
        var accounts = new[] { Account("http://a.example", "made-up-1"), Account("http://b.example", "made-up-2"), Account("http://c.example", "made-up-3") }
            .Select(m => m.Object).ToList();
        tracker.KeepOnly(accounts);
        var asked = new List<IAccountImmichFrameLogic>();

        var refused = Assert.ThrowsAsync<ImmichApiException>(() => tracker.ForAssetAsync(Guid.NewGuid(), accounts, OnlyIn(null!, asked)));

        Assert.Multiple(() =>
        {
            Assert.That(refused!.StatusCode, Is.EqualTo(400));
            Assert.That(asked, Is.EqualTo(accounts));
        });
    }

    // When the account that may hold a photo can't be reached and the others don't have it, the
    // caller hears that Immich couldn't be reached (a 504), not "not found".
    [Test]
    public async Task NobodyGivesIt_AndOneCouldntBeReached_TheCallerGetsThatFailure()
    {
        var tracker = Tracker();
        var id = Guid.NewGuid();
        var grandma = Account("http://grandma.example", "made-up-2");
        var family = Account("http://family.example", "made-up-1");
        tracker.KeepOnly([family.Object, grandma.Object]);
        await tracker.RecordAssetLocation(grandma.Object, id);

        Assert.ThrowsAsync<TimeoutException>(() => tracker.ForAssetAsync<string>(id, [family.Object, grandma.Object],
            async a => { await Task.Yield(); throw a == grandma.Object ? new TimeoutException() : Api(400); }));
    }

    // In the walk, resting accounts come last.
    [Test]
    public async Task TheWalk_AsksRestingAccountsLast()
    {
        var tracker = Tracker();
        var family = Account("http://family.example", "made-up-1");
        var grandma = Account("http://grandma.example", "made-up-2");
        var friends = Account("http://friends.example", "made-up-3");
        tracker.KeepOnly([family.Object, grandma.Object, friends.Object]);
        var asked = new List<IAccountImmichFrameLogic>();

        await tracker.ForAssetAsync(Guid.NewGuid(), [family.Object, grandma.Object, friends.Object], OnlyIn(friends.Object, asked),
            last: a => a == family.Object);

        Assert.That(asked, Is.EqualTo(new[] { grandma.Object, friends.Object }));
    }

    // REGRESSION: every load got the short deadline once another account could
    // stand in, so a healthy but slow Immich (disks waking, a busy NAS: 10 s to the first byte)
    // failed every photo and was rested. A photo its record places is waited for, as upstream does.
    [Test]
    public async Task AClaimedPhotoFromASlowHealthyAccount_IsWaitedFor_AndTheAccountDoesntRest()
    {
        var tracker = Tracker();
        var health = new AccountHealth(NullLogger.Instance) { Deadline = TimeSpan.FromMilliseconds(100) };
        var id = Guid.NewGuid();
        var family = Account("http://family.example", "made-up-1");
        var slow = Account("http://slow.example", "made-up-2");
        tracker.KeepOnly([family.Object, slow.Object]);
        await tracker.RecordAssetLocation(slow.Object, id);
        var asked = new List<IAccountImmichFrameLogic>();

        var from = await tracker.ForAssetAsync(id, [family.Object, slow.Object], (a, sure) =>
        {
            asked.Add(a);
            return health.Load(a, async () => { await Task.Delay(400); return a == slow.Object ? "slow" : throw Api(400); },
                standIn: true, unclaimed: !sure);
        }, last: a => health.IsResting(a, out _));

        Assert.Multiple(() =>
        {
            Assert.That(from, Is.EqualTo("slow"));
            Assert.That(asked, Is.EqualTo(new[] { slow.Object }));
            Assert.That(health.IsResting(slow.Object, out _), Is.False, "a slow but healthy account was rested");
        });
    }

    // REGRESSION: a photo queued before an account save has no record,
    // so every try was a "wrong try" with the short deadline, even the last one, where no other
    // account is left to stand in. With two accounts and a slow owner (> 8 s), queued photos failed
    // and the owner was rested. The last try is waited for.
    [Test]
    public async Task AQueuedPhoto_FromASlowOwnerTriedLast_IsWaitedFor_AndNothingRests()
    {
        var tracker = Tracker();
        var health = new AccountHealth(NullLogger.Instance) { Deadline = TimeSpan.FromMilliseconds(100) };
        var id = Guid.NewGuid();
        await tracker.RecordAssetLocation(Account("http://slow.example", "made-up-2").Object, id); // dealt by the build before
        var family = Account("http://family.example", "made-up-1");
        var slow = Account("http://slow.example", "made-up-2");
        tracker.KeepOnly([family.Object, slow.Object]); // an account save: no record of it now
        var asked = new List<IAccountImmichFrameLogic>();

        var load = tracker.ForAssetAsync(id, [family.Object, slow.Object], (a, sure) =>
        {
            asked.Add(a);
            return health.Load(a, async () => { await Task.Delay(a == slow.Object ? 400 : 0); return a == slow.Object ? "slow" : throw Api(400); },
                standIn: true, unclaimed: !sure);
        }, last: a => health.IsResting(a, out _));
        var finished = await Task.WhenAny(load, Task.Delay(TimeSpan.FromSeconds(5)));

        Assert.That(finished, Is.SameAs(load));
        Assert.Multiple(async () =>
        {
            Assert.That(await load, Is.EqualTo("slow"));
            Assert.That(asked, Is.EqualTo(new[] { family.Object, slow.Object }));
            Assert.That(health.IsResting(slow.Object, out _), Is.False, "the slow owner was rested");
            Assert.That(health.IsResting(family.Object, out _), Is.False, "a refusal rested the other account");
        });
    }

    // REGRESSION: a photo is looked for account after account, and a load from an
    // account that hangs but doesn't rest yet waited for the HTTP client's 100 s before the walk
    // moved on. With another account to stand in, the load gets the deadline.
    [Test]
    public async Task AWrongTryOnAHungAccount_CostsAtMostTheDeadline()
    {
        var tracker = Tracker();
        var health = new AccountHealth(NullLogger.Instance) { Deadline = TimeSpan.FromMilliseconds(200) };
        var hung = Account("http://hung.example", "made-up-1");
        var grandma = Account("http://grandma.example", "made-up-2");
        tracker.KeepOnly([hung.Object, grandma.Object]);
        var never = new TaskCompletionSource<string>();

        var load = tracker.ForAssetAsync(Guid.NewGuid(), [hung.Object, grandma.Object],
            (a, sure) => health.Load(a, () => a == hung.Object ? never.Task : Task.FromResult("grandma"), standIn: true, unclaimed: !sure),
            last: a => health.IsResting(a, out _));
        var finished = await Task.WhenAny(load, Task.Delay(TimeSpan.FromSeconds(5)));

        Assert.That(finished, Is.SameAs(load), "the walk waited for the hung account");
        Assert.Multiple(async () =>
        {
            Assert.That(await load, Is.EqualTo("grandma"));
            Assert.That(health.IsResting(hung.Object, out _), Is.True, "the hung account rests now");
        });
    }
}
