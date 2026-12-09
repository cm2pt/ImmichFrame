using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Logic.AccountSelection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.Core.Tests.Logic
{
    [TestFixture]
    public class BloomFilterAssetAccountTrackerReviewTests
    {
        // REVIEW round 4 (5721864): the record is now kept per account identity (server + key)
        // across rebuilds, but its size is fixed by the account's photo count when it was first
        // made. An account widened from a small album to its whole library (a common admin edit)
        // keeps the small record, which fills up and then claims every photo. A photo of an
        // account listed after it is then sent to it, Immich refuses it, and the frame gets a 404.
        [Test]
        public async Task AWidenedAccount_DoesNotClaimTheOtherAccountsPhotos()
        {
            var tracker = new BloomFilterAssetAccountTracker(NullLogger<BloomFilterAssetAccountTracker>.Instance);
            var family = Account("http://family.example", "made-up-family", total: 20);
            var grandma = Account("http://grandma.example", "made-up-grandma", total: 5000);
            for (var i = 0; i < 20; i++) await tracker.RecordAssetLocation(family.Object, Guid.NewGuid());

            // The admin widens Family from one album to the whole library: same server and key.
            var familyWide = Account("http://family.example", "made-up-family", total: 5000);
            tracker.KeepOnly([familyWide.Object, grandma.Object]);
            for (var i = 0; i < 2000; i++) await tracker.RecordAssetLocation(familyWide.Object, Guid.NewGuid());

            var grandmas = Enumerable.Range(0, 100).Select(_ => Guid.NewGuid()).ToList();
            foreach (var id in grandmas) await tracker.RecordAssetLocation(grandma.Object, id);
            var misrouted = grandmas.Count(id =>
                !ReferenceEquals(tracker.ForAsset(id, [familyWide.Object, grandma.Object], a => a), grandma.Object));

            Assert.That(misrouted, Is.LessThanOrEqualTo(5), $"{misrouted} of 100 of Grandma's photos were sent to Family");
        }

        private static Mock<IAccountImmichFrameLogic> Account(string server, string key, int total)
        {
            var settings = new Mock<IAccountSettings>();
            settings.SetupGet(s => s.ImmichServerUrl).Returns(server);
            settings.SetupGet(s => s.ApiKey).Returns(key);
            var account = new Mock<IAccountImmichFrameLogic>();
            account.SetupGet(a => a.AccountSettings).Returns(settings.Object);
            account.Setup(a => a.GetTotalAssets()).ReturnsAsync(total);
            return account;
        }
    }
}
