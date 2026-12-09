using ImmichFrame.Core.Api;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Logic;
using ImmichFrame.Core.Logic.AccountSelection;
using ImmichFrame.Core.Models;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.Core.Tests.Logic
{
    [TestFixture]
    public class MultiImmichFrameLogicDelegateTests
    {
        private static MultiImmichFrameLogicDelegate Create(params Mock<IAccountImmichFrameLogic>[] logics)
        {
            var accounts = logics.Select(_ => new Mock<IAccountSettings>().Object).ToList();
            var byAccount = accounts.Zip(logics).ToDictionary(p => p.First, p => p.Second.Object);
            var settings = new Mock<IServerSettings>();
            settings.SetupGet(s => s.Accounts).Returns(accounts);
            return new MultiImmichFrameLogicDelegate(settings.Object, a => byAccount[a],
                NullLogger<MultiImmichFrameLogicDelegate>.Instance, (_, _) => new Mock<IAccountSelectionStrategy>().Object);
        }

        private static Mock<IAccountImmichFrameLogic> Account(long total)
        {
            var mock = new Mock<IAccountImmichFrameLogic>();
            mock.Setup(a => a.GetTotalAssets()).ReturnsAsync(total);
            return mock;
        }

        private static Mock<IAccountImmichFrameLogic> Broken()
        {
            var mock = new Mock<IAccountImmichFrameLogic>();
            mock.Setup(a => a.GetTotalAssets())
                .ThrowsAsync(new ApiException("Unauthorized", 401, "", new Dictionary<string, IEnumerable<string>>(), null));
            return mock;
        }

        // REGRESSION: one account with a wrong key made the photo total fail for every account.
        [Test]
        public async Task GetTotalAssets_CountsTheAccountsThatCanBeRead()
        {
            Assert.That(await Create(Account(10), Broken(), Account(5)).GetTotalAssets(), Is.EqualTo(15));
        }

        [Test]
        public void GetTotalAssets_EveryAccountBroken_IsAnError()
        {
            Assert.ThrowsAsync<ApiException>(() => Create(Broken(), Broken()).GetTotalAssets());
        }

        // REGRESSION (re-review, R4): the photo total and the slideshow each kept their own record of
        // the accounts, so a hung account was asked once by each and its rest wasn't shared.
        // REGRESSION (re-review round 2, S1): with dealing no longer shared, requests at once must
        // still reach a hung account only once: its calls of every kind go one at a time.
        [Test]
        public async Task TheTotalAndTheSlideshow_ShareOneCallToAHungAccount()
        {
            var hung = new Mock<IAccountImmichFrameLogic>();
            hung.Setup(a => a.GetTotalAssets()).Returns(new TaskCompletionSource<long>().Task);
            hung.Setup(a => a.GetAssets()).Returns(new TaskCompletionSource<IEnumerable<AssetResponseDto>>().Task);
            var good = Account(5);
            good.Setup(a => a.GetAssets()).ReturnsAsync(Enumerable.Empty<AssetResponseDto>());
            var accounts = new[] { new Mock<IAccountSettings>().Object, new Mock<IAccountSettings>().Object };
            var byAccount = new Dictionary<IAccountSettings, IAccountImmichFrameLogic> { [accounts[0]] = hung.Object, [accounts[1]] = good.Object };
            var settings = new Mock<IServerSettings>();
            settings.SetupGet(s => s.Accounts).Returns(accounts);
            settings.SetupGet(s => s.GeneralSettings).Returns(new Mock<IGeneralSettings>().Object);
            var shared = new AccountHealth(NullLogger.Instance) { Deadline = TimeSpan.FromMilliseconds(100) };
            AccountHealth? given = null;
            var logic = new MultiImmichFrameLogicDelegate(settings.Object, a => byAccount[a],
                NullLogger<MultiImmichFrameLogicDelegate>.Instance, (list, health) =>
                {
                    given = health;
                    return new TotalAccountImagesSelectionStrategy(NullLogger<TotalAccountImagesSelectionStrategy>.Instance,
                        new Mock<IAssetAccountTracker>().Object, list, health);
                }, shared);

            await Task.WhenAll(Enumerable.Range(0, 15).SelectMany(_ => new Task[] { logic.GetTotalAssets(), logic.GetAssets() }));

            Assert.That(given, Is.SameAs(shared), "the delegate hands its health to the strategy");
            var calls = hung.Invocations.Count(i => i.Method.Name is nameof(IAccountImmichFrameLogic.GetTotalAssets) or nameof(IAccountImmichFrameLogic.GetAssets));
            Assert.That(calls, Is.EqualTo(1), "the hung account was reached more than once");
        }

        private sealed record Setup(MultiImmichFrameLogicDelegate Logic, BloomFilterAssetAccountTracker Tracker);

        /// <summary>The delegate with the real strategy and tracker, and a short deadline.</summary>
        private static Setup Real(params Mock<IAccountImmichFrameLogic>[] logics)
        {
            var accounts = logics.Select(_ => new Mock<IAccountSettings>().Object).ToList();
            var byAccount = accounts.Zip(logics).ToDictionary(p => p.First, p => p.Second.Object);
            var settings = new Mock<IServerSettings>();
            settings.SetupGet(s => s.Accounts).Returns(accounts);
            settings.SetupGet(s => s.GeneralSettings).Returns(new Mock<IGeneralSettings>().Object);
            var tracker = new BloomFilterAssetAccountTracker(NullLogger<BloomFilterAssetAccountTracker>.Instance);
            var health = new AccountHealth(NullLogger.Instance) { Deadline = TimeSpan.FromMilliseconds(100) };
            var logic = new MultiImmichFrameLogicDelegate(settings.Object, a => byAccount[a],
                NullLogger<MultiImmichFrameLogicDelegate>.Instance,
                (list, h) => new TotalAccountImagesSelectionStrategy(NullLogger<TotalAccountImagesSelectionStrategy>.Instance, tracker, list, h),
                health);
            return new Setup(logic, tracker);
        }

        private static AssetResponse Photo(string name) =>
            new() { FileName = name, ContentType = "image/jpeg", FileStream = new MemoryStream([1, 2, 3]) };

        /// <summary>An account whose photo batches fail: after one try it rests.</summary>
        private static Mock<IAccountImmichFrameLogic> Failing()
        {
            var mock = Account(10);
            mock.Setup(a => a.GetAssets()).ThrowsAsync(new HttpRequestException("reset"));
            return mock;
        }

        // REGRESSION (re-review round 2, S3): a photo both accounts hold (two accounts on one server)
        // was loaded from the account that hung, and the frame waited 100 s for it. The one that
        // answers is tried first.
        [Test]
        public async Task GetAsset_APhotoTwoAccountsHold_ComesFromTheOneThatIsntResting()
        {
            var id = Guid.NewGuid();
            var resting = Failing();
            resting.Setup(a => a.GetAsset(id, It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>())).Returns(new TaskCompletionSource<AssetResponse>().Task);
            var healthy = Account(10);
            healthy.Setup(a => a.GetAssets()).ReturnsAsync(Enumerable.Empty<AssetResponseDto>());
            healthy.Setup(a => a.GetAsset(id, It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>())).ReturnsAsync(Photo("healthy.jpg"));
            var (logic, tracker) = Real(resting, healthy);
            await logic.GetAssets(); // the failing account now rests
            await tracker.RecordAssetLocation(resting.Object, id);
            await tracker.RecordAssetLocation(healthy.Object, id);

            var photo = await logic.GetAsset(id, AssetTypeEnum.IMAGE);

            Assert.Multiple(() =>
            {
                Assert.That(photo.FileName, Is.EqualTo("healthy.jpg"));
                resting.Verify(a => a.GetAsset(It.IsAny<Guid>(), It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>()), Times.Never);
            });
        }

        // REGRESSION (review round 7, X1): with two accounts, every photo load got the 8 s deadline,
        // so a slow but healthy Immich failed every photo and rested. A claimed photo is waited for.
        [Test]
        public async Task GetAsset_AClaimedPhotoFromASlowHealthyAccount_IsWaitedFor()
        {
            var id = Guid.NewGuid();
            var other = Account(10);
            other.Setup(a => a.GetAssets()).ReturnsAsync(Enumerable.Empty<AssetResponseDto>());
            var slow = Account(10);
            slow.Setup(a => a.GetAssets()).ReturnsAsync(Enumerable.Empty<AssetResponseDto>());
            slow.Setup(a => a.GetAsset(id, It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>()))
                .Returns(async () => { await Task.Delay(400); return Photo("slow.jpg"); }); // deadline is 100 ms
            var (logic, tracker) = Real(other, slow);
            await logic.GetAssets();
            await tracker.RecordAssetLocation(slow.Object, id);

            var photo = await logic.GetAsset(id, AssetTypeEnum.IMAGE);
            var again = await logic.GetAsset(id, AssetTypeEnum.IMAGE);

            Assert.Multiple(() =>
            {
                Assert.That(photo.FileName, Is.EqualTo("slow.jpg"));
                Assert.That(again.FileName, Is.EqualTo("slow.jpg"), "the first slow answer rested the account");
                other.Verify(a => a.GetAsset(It.IsAny<Guid>(), It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>()), Times.Never);
            });
        }

        // REGRESSION (re-review round 2, S3): a photo only a hanging account holds waited for the
        // HTTP client's timeout; a resting account's photo now fails after the short deadline. (Since
        // round 7 the other account is then asked too; its refusal doesn't hide the timeout.)
        [Test]
        public async Task GetAsset_FromARestingAccount_FailsFast()
        {
            var id = Guid.NewGuid();
            var resting = Failing();
            resting.Setup(a => a.GetAsset(id, It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>())).Returns(new TaskCompletionSource<AssetResponse>().Task);
            var healthy = Account(10);
            healthy.Setup(a => a.GetAssets()).ReturnsAsync(Enumerable.Empty<AssetResponseDto>());
            healthy.Setup(a => a.GetAsset(id, It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>()))
                .ThrowsAsync(new ApiException("Not found or no asset.read access", 400, "", new Dictionary<string, IEnumerable<string>>(), null));
            var (logic, tracker) = Real(resting, healthy);
            await logic.GetAssets();
            await tracker.RecordAssetLocation(resting.Object, id);

            var load = logic.GetAsset(id, AssetTypeEnum.IMAGE);
            var finished = await Task.WhenAny(load, Task.Delay(TimeSpan.FromSeconds(5)));

            Assert.Multiple(() =>
            {
                Assert.That(finished, Is.SameAs(load), "waited for the resting account");
                Assert.That(load.Exception?.InnerException, Is.TypeOf<TimeoutException>());
                healthy.Verify(a => a.GetAsset(id, It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>()), Times.Once);
            });
        }
    }
}
