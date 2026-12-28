using ImmichFrame.Core.Immich;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Logic;
using ImmichFrame.Core.Logic.AccountSelection;
using ImmichFrame.Core.Models;
using Microsoft.Extensions.Logging;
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
                .ThrowsAsync(new ImmichApiException("Unauthorized", 401, null));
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
            Assert.ThrowsAsync<ImmichApiException>(() => Create(Broken(), Broken()).GetTotalAssets());
        }

        // Replaced by new settings, the accounts stop reading. That's not an account that fails, so
        // the log doesn't say so.
        [Test]
        public async Task Replaced_TellsTheAccounts_AndLogsNoFailure()
        {
            var building = new TaskCompletionSource<long>();
            var account = new Mock<IAccountImmichFrameLogic>();
            account.Setup(a => a.GetTotalAssets()).Returns(building.Task);
            account.As<IReplaceableLogic>().Setup(a => a.OnReplaced()).Callback(() => building.SetCanceled());
            var log = new Mock<ILogger<MultiImmichFrameLogicDelegate>>();
            var settings = new Mock<IServerSettings>();
            settings.SetupGet(s => s.Accounts).Returns([new Mock<IAccountSettings>().Object]);
            var logic = new MultiImmichFrameLogicDelegate(settings.Object, _ => account.Object, log.Object,
                (_, _) => new Mock<IAccountSelectionStrategy>().Object);

            var total = logic.GetTotalAssets();
            ((IReplaceableLogic)logic).OnReplaced();

            Assert.That(async () => await total.WaitAsync(TimeSpan.FromSeconds(5)), Throws.InstanceOf<OperationCanceledException>());
            Assert.That(log.Invocations.Where(i => i.Method.Name == nameof(ILogger.Log)), Is.Empty);
        }

        // REGRESSION: the photo total and the slideshow each kept their own record of
        // the accounts, so a hung account was asked once by each and its rest wasn't shared.
        // REGRESSION: with dealing no longer shared, requests at once must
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
        private static Setup Real(params Mock<IAccountImmichFrameLogic>[] logics) =>
            Real(new AccountHealth(NullLogger.Instance) { Deadline = TimeSpan.FromMilliseconds(100) }, logics);

        private static Setup Real(AccountHealth health, params Mock<IAccountImmichFrameLogic>[] logics)
        {
            var accounts = logics.Select(_ => new Mock<IAccountSettings>().Object).ToList();
            var byAccount = accounts.Zip(logics).ToDictionary(p => p.First, p => p.Second.Object);
            var settings = new Mock<IServerSettings>();
            settings.SetupGet(s => s.Accounts).Returns(accounts);
            settings.SetupGet(s => s.GeneralSettings).Returns(new Mock<IGeneralSettings>().Object);
            var tracker = new BloomFilterAssetAccountTracker(NullLogger<BloomFilterAssetAccountTracker>.Instance);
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

        // REGRESSION: a photo both accounts hold (two accounts on one server)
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

            var photo = await logic.GetAsset(id, AssetTypeEnum.Image);

            Assert.Multiple(() =>
            {
                Assert.That(photo.FileName, Is.EqualTo("healthy.jpg"));
                resting.Verify(a => a.GetAsset(It.IsAny<Guid>(), It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>()), Times.Never);
            });
        }

        // REGRESSION: with two accounts, every photo load got the 8 s deadline,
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

            var photo = await logic.GetAsset(id, AssetTypeEnum.Image);
            var again = await logic.GetAsset(id, AssetTypeEnum.Image);

            Assert.Multiple(() =>
            {
                Assert.That(photo.FileName, Is.EqualTo("slow.jpg"));
                Assert.That(again.FileName, Is.EqualTo("slow.jpg"), "the first slow answer rested the account");
                other.Verify(a => a.GetAsset(It.IsAny<Guid>(), It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>()), Times.Never);
            });
        }

        // REGRESSION: a photo only a hanging account holds waited for the HTTP client's timeout. A
        // resting account's photo fails after the short deadline; the other account is then asked
        // too, and its refusal doesn't hide the timeout.
        [Test]
        public async Task GetAsset_FromARestingAccount_FailsFast()
        {
            var id = Guid.NewGuid();
            var resting = Failing();
            resting.Setup(a => a.GetAsset(id, It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>())).Returns(new TaskCompletionSource<AssetResponse>().Task);
            var healthy = Account(10);
            healthy.Setup(a => a.GetAssets()).ReturnsAsync(Enumerable.Empty<AssetResponseDto>());
            healthy.Setup(a => a.GetAsset(id, It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>()))
                .ThrowsAsync(new ImmichApiException("Not found or no asset.read access", 400, null));
            var (logic, tracker) = Real(resting, healthy);
            await logic.GetAssets();
            await tracker.RecordAssetLocation(resting.Object, id);

            var load = logic.GetAsset(id, AssetTypeEnum.Image);
            var finished = await Task.WhenAny(load, Task.Delay(TimeSpan.FromSeconds(5)));

            Assert.Multiple(() =>
            {
                Assert.That(finished, Is.SameAs(load), "waited for the resting account");
                Assert.That(load.Exception?.InnerException, Is.TypeOf<TimeoutException>());
                healthy.Verify(a => a.GetAsset(id, It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>()), Times.Once);
            });
        }

        private sealed class Clock : TimeProvider
        {
            public DateTimeOffset Now = new(2026, 1, 1, 12, 0, 0, TimeSpan.Zero);
            public override DateTimeOffset GetUtcNow() => Now;
        }

        // REGRESSION: a photo that Immich never sends rests the account when all the others are copies on
        // the frame's own disk. While it was asked for again, the copies were refused as well, and the
        // frame stood still for minutes.
        [Test]
        public async Task GetAsset_OfACopyOnTheDisk_IsGiven_WhileAnotherPhotoHangs()
        {
            Guid hung = Guid.NewGuid(), kept = Guid.NewGuid();
            var account = Account(10);
            account.Setup(a => a.GetAsset(hung, It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>())).Returns(new TaskCompletionSource<AssetResponse>().Task);
            account.Setup(a => a.GetCopy(kept)).Returns(() => Photo("kept.jpg"));
            var health = new AccountHealth(NullLogger.Instance) { Deadline = TimeSpan.FromMilliseconds(100) };
            var (logic, _) = Real(health, account);
            Assert.ThrowsAsync<TaskCanceledException>(() => health.Load<int>(account.Object, () => Task.FromException<int>(new TaskCanceledException("HttpClient.Timeout"))));
            Assert.ThrowsAsync<TimeoutException>(() => logic.GetAsset(hung, AssetTypeEnum.Image));

            Assert.That((await logic.GetAsset(kept, AssetTypeEnum.Image)).FileName, Is.EqualTo("kept.jpg"));
        }

        // /admin shows a video as a picture, which is kept on the disk under the same name.
        [TestCase(AssetTypeEnum.Video)]
        [TestCase(null)]
        public async Task GetAsset_OfAVideo_IsNotItsPictureOnTheDisk(AssetTypeEnum? type)
        {
            var id = Guid.NewGuid();
            var account = Account(10);
            account.Setup(a => a.GetAsset(id, type, It.IsAny<string?>())).ReturnsAsync(Photo("video.mp4"));
            account.Setup(a => a.GetCopy(id)).Returns(() => Photo("picture.jpg"));

            Assert.That((await Real(account).Logic.GetAsset(id, type)).FileName, Is.EqualTo("video.mp4"));
        }

        // REGRESSION: an account whose photo storage was gone never rested. Whatever else came from it
        // counted as another photo: albums, people and faces, which are in Immich's database, and
        // copies on the frame's own disk.
        [TestCase("nothing", true)]
        [TestCase("a photo", false)]
        [TestCase("a copy", true)]
        [TestCase("albums", true)]
        [TestCase("people", true)]
        [TestCase("faces", true)]
        public async Task GetAsset_ThatNeverComes_RestsTheAccount_UnlessImmichSentAnotherPhoto(string meanwhile, bool rests)
        {
            Guid hung = Guid.NewGuid(), other = Guid.NewGuid();
            var never = new TaskCompletionSource<AssetResponse>();
            var copy = Path.GetTempFileName();
            var account = Account(10);
            account.SetupGet(a => a.AccountSettings).Returns(new Mock<IAccountSettings>().Object);
            account.Setup(a => a.GetAsset(hung, It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>())).Returns(never.Task);
            account.Setup(a => a.GetAsset(other, It.IsAny<AssetTypeEnum?>(), It.IsAny<string?>())).ReturnsAsync(() => meanwhile == "a copy"
                ? new AssetResponse { FileName = "a.jpg", ContentType = "image/jpeg", FileStream = File.OpenRead(copy) }
                : Photo("a.jpg"));
            account.Setup(a => a.GetAlbumInfoById(other)).ReturnsAsync([]);
            account.Setup(a => a.GetAssetInfoById(other)).ReturnsAsync(new AssetResponseDto { Id = other });
            account.Setup(a => a.GetAssetFacesById(other)).ReturnsAsync([]);
            var clock = new Clock();
            var health = new AccountHealth(NullLogger.Instance, clock);
            var (logic, _) = Real(health, account);

            var load = logic.GetAsset(hung, AssetTypeEnum.Image);
            clock.Now += TimeSpan.FromSeconds(50);
            switch (meanwhile)
            {
                case "a photo" or "a copy": (await logic.GetAsset(other, AssetTypeEnum.Image)).FileStream.Dispose(); break;
                case "albums": await logic.GetAlbumInfoById(other); break;
                case "people": await logic.GetAssetInfoById(other); break;
                case "faces": await logic.GetAssetFacesById(other); break;
            }
            never.SetException(new TaskCanceledException("HttpClient.Timeout"));

            Assert.ThrowsAsync<TaskCanceledException>(() => load);
            Assert.That(health.IsResting(account.Object, out _), Is.EqualTo(rests));
            File.Delete(copy);
        }
    }
}
