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

    private static BloomFilterAssetAccountTracker Tracker() => new(NullLogger<BloomFilterAssetAccountTracker>.Instance);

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

    // Only "not here" is handed on: an account that can't be reached isn't a reason to ask the next.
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

        Assert.ThrowsAsync<HttpRequestException>(() => tracker.ForAssetAsync<string>(id, [family.Object, grandma.Object],
            async a => { asked.Add(a); await Task.Yield(); throw new HttpRequestException("refused"); }));

        Assert.That(asked, Is.EqualTo(new[] { family.Object }));
    }

    // U1: the record of the build before is only a second lookup, for one rebuild.
    [Test]
    public async Task ThePreviousBuildsRecord_ServesQueuedPhotos_UntilTheNextRebuild()
    {
        var tracker = Tracker();
        var id = Guid.NewGuid();
        await tracker.RecordAssetLocation(Account("http://grandma.example", "made-up-2").Object, id);

        var family1 = Account("http://family.example", "made-up-1");
        var grandma1 = Account("http://grandma.example", "made-up-2");
        tracker.KeepOnly([family1.Object, grandma1.Object]);
        var afterOne = tracker.ForAsset(id, [family1.Object, grandma1.Object], a => a);

        var family2 = Account("http://family.example", "made-up-1");
        var grandma2 = Account("http://grandma.example", "made-up-2");
        tracker.KeepOnly([family2.Object, grandma2.Object]);
        var afterTwo = tracker.ForAsset(id, [family2.Object, grandma2.Object], a => a);

        Assert.Multiple(() =>
        {
            Assert.That(afterOne, Is.SameAs(grandma1.Object), "a queued photo lost its account after one rebuild");
            Assert.That(afterTwo, Is.SameAs(family2.Object), "two rebuilds later the old record is gone: one try on the first account");
        });
    }
}
