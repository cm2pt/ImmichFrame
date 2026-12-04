using Moq;
using NUnit.Framework;
using ImmichFrame.Core.Api;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Logic.AccountSelection;
using Microsoft.Extensions.Logging.Abstractions;

namespace ImmichFrame.Core.Tests.Logic.AccountSelection
{
    [TestFixture]
    public class TotalAccountImagesSelectionStrategyTests
    {
        private Mock<IAssetAccountTracker> _mockTracker;

        [SetUp]
        public void Setup()
        {
            _mockTracker = new Mock<IAssetAccountTracker>();
            _mockTracker
                .Setup(t => t.RecordAssetLocation(It.IsAny<IAccountImmichFrameLogic>(), It.IsAny<Guid>()))
                .ReturnsAsync(true);
        }

        private TotalAccountImagesSelectionStrategy CreateStrategy(params IAccountImmichFrameLogic[] accounts)
            => new(NullLogger<TotalAccountImagesSelectionStrategy>.Instance, _mockTracker.Object, accounts.ToList());

        private static Mock<IAccountImmichFrameLogic> CreateAccount(long totalAssets, IEnumerable<AssetResponseDto> assets)
        {
            var mock = new Mock<IAccountImmichFrameLogic>();
            mock.Setup(a => a.GetTotalAssets()).ReturnsAsync(totalAssets);
            mock.Setup(a => a.GetAssets()).ReturnsAsync(assets);
            return mock;
        }

        private static AssetResponseDto CreateAsset() => new()
        {
            Id = Guid.NewGuid(),
            OriginalPath = "/path/asset.jpg",
            Type = AssetTypeEnum.IMAGE,
        };

        [Test]
        public async Task GetAssets_NoAccounts_ReturnsEmpty()
        {
            var strategy = CreateStrategy();

            var assets = await strategy.GetAssets();

            Assert.That(assets, Is.Empty);
        }

        [Test]
        public async Task GetAssets_AllAccountsEmpty_ReturnsEmptyWithoutNaN()
        {
            var account1 = CreateAccount(0, Enumerable.Empty<AssetResponseDto>());
            var account2 = CreateAccount(0, Enumerable.Empty<AssetResponseDto>());
            var strategy = CreateStrategy(account1.Object, account2.Object);

            var assets = await strategy.GetAssets();

            Assert.That(assets, Is.Empty);
        }

        [Test]
        public async Task GetAssets_UnevenAccounts_LargestAccountKeepsAllAssets()
        {
            var largeAssets = Enumerable.Range(0, 10).Select(_ => CreateAsset()).ToList();
            var smallAssets = Enumerable.Range(0, 10).Select(_ => CreateAsset()).ToList();
            var largeAccount = CreateAccount(1000, largeAssets);
            var smallAccount = CreateAccount(100, smallAssets);
            var strategy = CreateStrategy(largeAccount.Object, smallAccount.Object);

            var result = (await strategy.GetAssets()).ToList();

            var fromLarge = result.Count(t => ReferenceEquals(t.Item1, largeAccount.Object));
            var fromSmall = result.Count(t => ReferenceEquals(t.Item1, smallAccount.Object));
            Assert.Multiple(() =>
            {
                // The account with the most assets keeps its full batch, smaller ones are scaled.
                Assert.That(fromLarge, Is.EqualTo(10));
                Assert.That(fromSmall, Is.EqualTo(1));
            });
        }

        [Test]
        public async Task GetAssets_RecordsEveryReturnedAssetWithTracker()
        {
            var assets = Enumerable.Range(0, 5).Select(_ => CreateAsset()).ToList();
            var account = CreateAccount(5, assets);
            var strategy = CreateStrategy(account.Object);

            var result = (await strategy.GetAssets()).ToList();

            Assert.That(result, Has.Count.EqualTo(5));
            _mockTracker.Verify(
                t => t.RecordAssetLocation(account.Object, It.IsAny<Guid>()),
                Times.Exactly(5));
        }

        [Test]
        public async Task GetNextAsset_ReturnsAssetAndRecordsLocation()
        {
            var asset = CreateAsset();
            var account = CreateAccount(1, new[] { asset });
            account.Setup(a => a.GetNextAsset()).ReturnsAsync(asset);
            var strategy = CreateStrategy(account.Object);

            var result = await strategy.GetNextAsset();

            Assert.That(result, Is.Not.Null);
            Assert.That(result!.Value.Item2.Id, Is.EqualTo(asset.Id));
            _mockTracker.Verify(t => t.RecordAssetLocation(account.Object, asset.Id), Times.Once);
        }

        [Test]
        public async Task GetAssets_OrderedAccounts_DealTheirShare_WithoutDroppingOrShuffling()
        {
            var big = Enumerable.Range(0, 20).Select(_ => CreateAsset()).ToList();
            var small = Enumerable.Range(0, 5).Select(_ => CreateAsset()).ToList();
            var a = new Mock<IAccountImmichFrameLogic>();
            a.Setup(x => x.GetTotalAssets()).ReturnsAsync(800);
            a.SetupGet(x => x.KeepsOrder).Returns(true);
            a.Setup(x => x.GetAssets(It.IsAny<int>())).ReturnsAsync((int n) => big.Take(n));
            var b = new Mock<IAccountImmichFrameLogic>();
            b.Setup(x => x.GetTotalAssets()).ReturnsAsync(200);
            b.SetupGet(x => x.KeepsOrder).Returns(true);
            b.Setup(x => x.GetAssets(It.IsAny<int>())).ReturnsAsync((int n) => small.Take(n));

            var assets = (await CreateStrategy(a.Object, b.Object).GetAssets()).Select(t => t.Item2).ToList();

            a.Verify(x => x.GetAssets(20), Times.Once);
            b.Verify(x => x.GetAssets(5), Times.Once);
            Assert.That(assets, Has.Count.EqualTo(25), "nothing dealt is dropped");
            Assert.That(assets.Where(big.Contains), Is.EqualTo(big), "each account keeps its order");
            Assert.That(assets.Where(small.Contains), Is.EqualTo(small));
        }

        // REGRESSION: every account got at least one photo per 25-photo batch, so a tiny account
        // cycled its few photos every batch, far above its share.
        [Test]
        public async Task GetAssets_OrderedAccounts_TinyAccountGetsItsShareAcrossBatches()
        {
            var a = new Mock<IAccountImmichFrameLogic>();
            a.Setup(x => x.GetTotalAssets()).ReturnsAsync(9900);
            a.SetupGet(x => x.KeepsOrder).Returns(true);
            a.Setup(x => x.GetAssets(It.IsAny<int>())).ReturnsAsync((int n) => Enumerable.Range(0, n).Select(_ => CreateAsset()));
            var b = new Mock<IAccountImmichFrameLogic>();
            b.Setup(x => x.GetTotalAssets()).ReturnsAsync(100);
            b.SetupGet(x => x.KeepsOrder).Returns(true);
            b.Setup(x => x.GetAssets(It.IsAny<int>())).ReturnsAsync((int n) => Enumerable.Range(0, n).Select(_ => CreateAsset()));
            var strategy = CreateStrategy(a.Object, b.Object);

            var total = 0;
            for (var batch = 0; batch < 8; batch++)
            {
                total += (await strategy.GetAssets()).Count();
            }

            // 1% of 8 × 25 = 2 photos, not 8.
            b.Verify(x => x.GetAssets(1), Times.Exactly(2));
            Assert.That(total, Is.EqualTo(200), "the carried fractions add up to whole batches");
        }

        [Test]
        public async Task PeekAssets_OrderedAccounts_PeekInsteadOfDealing()
        {
            var asset = CreateAsset();
            var a = new Mock<IAccountImmichFrameLogic>();
            a.Setup(x => x.GetTotalAssets()).ReturnsAsync(10);
            a.SetupGet(x => x.KeepsOrder).Returns(true);
            a.Setup(x => x.PeekAssets(It.IsAny<int>())).ReturnsAsync(new[] { asset });

            var peeked = await CreateStrategy(a.Object).PeekAssets();

            Assert.That(peeked.Single().Item2, Is.SameAs(asset));
            a.Verify(x => x.GetAssets(It.IsAny<int>()), Times.Never);
            a.Verify(x => x.GetAssets(), Times.Never);
        }

        // One account that can't be read: a refused key (401) or a server that doesn't answer.
        private static Mock<IAccountImmichFrameLogic> CreateBrokenAccount(bool keepsOrder = false)
        {
            var broken = new ApiException("Unauthorized", 401, "", new Dictionary<string, IEnumerable<string>>(), null);
            var mock = new Mock<IAccountImmichFrameLogic>();
            mock.SetupGet(a => a.KeepsOrder).Returns(keepsOrder);
            mock.Setup(a => a.GetTotalAssets()).ThrowsAsync(broken);
            mock.Setup(a => a.GetAssets()).ThrowsAsync(broken);
            mock.Setup(a => a.GetAssets(It.IsAny<int>())).ThrowsAsync(broken);
            mock.Setup(a => a.PeekAssets(It.IsAny<int>())).ThrowsAsync(broken);
            mock.Setup(a => a.GetNextAsset()).ThrowsAsync(broken);
            return mock;
        }

        // REGRESSION: one account with a wrong key (or an unreachable server) failed every request:
        // the frame and the admin page's Up next showed nothing although the other accounts were fine.
        [Test]
        public async Task GetAssets_ABrokenAccount_IsSkipped_AndTheOthersStillShow()
        {
            var assets = Enumerable.Range(0, 5).Select(_ => CreateAsset()).ToList();
            var good = CreateAccount(5, assets);
            var broken = CreateBrokenAccount();
            var strategy = CreateStrategy(broken.Object, good.Object);

            var result = (await strategy.GetAssets()).ToList();
            var peeked = (await strategy.PeekAssets()).ToList();

            Assert.Multiple(() =>
            {
                Assert.That(result.Select(t => t.Item2), Is.EquivalentTo(assets));
                Assert.That(result.Select(t => t.Item1), Is.All.SameAs(good.Object));
                Assert.That(peeked, Has.Count.EqualTo(5));
            });
        }

        [Test]
        public async Task GetAssets_AnAccountThatFailsFetching_IsSkipped()
        {
            var assets = Enumerable.Range(0, 3).Select(_ => CreateAsset()).ToList();
            var good = CreateAccount(10, assets);
            var flaky = CreateAccount(10, []);
            flaky.Setup(a => a.GetAssets()).ThrowsAsync(new HttpRequestException("connection refused"));
            var strategy = CreateStrategy(flaky.Object, good.Object);

            var result = (await strategy.GetAssets()).ToList();

            Assert.That(result.Select(t => t.Item2), Is.EquivalentTo(assets));
        }

        [Test]
        public async Task GetAssets_OrderedAccounts_ABrokenAccount_IsSkipped()
        {
            var assets = Enumerable.Range(0, 25).Select(_ => CreateAsset()).ToList();
            var good = new Mock<IAccountImmichFrameLogic>();
            good.Setup(x => x.GetTotalAssets()).ReturnsAsync(100);
            good.SetupGet(x => x.KeepsOrder).Returns(true);
            good.Setup(x => x.GetAssets(It.IsAny<int>())).ReturnsAsync((int n) => assets.Take(n));
            good.Setup(x => x.PeekAssets(It.IsAny<int>())).ReturnsAsync((int n) => assets.Take(n));
            var strategy = CreateStrategy(CreateBrokenAccount(keepsOrder: true).Object, good.Object);

            var peeked = (await strategy.PeekAssets()).Select(t => t.Item2).ToList();
            var dealt = (await strategy.GetAssets()).Select(t => t.Item2).ToList();

            Assert.Multiple(() =>
            {
                Assert.That(peeked, Is.EqualTo(assets), "the readable account deals the whole batch");
                Assert.That(dealt, Is.EqualTo(assets));
            });
        }

        [Test]
        public async Task GetNextAsset_ABrokenAccount_IsSkipped()
        {
            var asset = CreateAsset();
            var good = CreateAccount(1, new[] { asset });
            good.Setup(a => a.GetNextAsset()).ReturnsAsync(asset);
            var strategy = CreateStrategy(CreateBrokenAccount().Object, good.Object);

            var result = await strategy.GetNextAsset();

            Assert.That(result!.Value.Item2, Is.SameAs(asset));
        }

        [Test]
        public async Task GetNextAsset_AnAccountThatFailsFetching_GivesWayToAnother()
        {
            var asset = CreateAsset();
            var good = CreateAccount(1, new[] { asset });
            good.Setup(a => a.GetNextAsset()).ReturnsAsync(asset);
            var flaky = CreateAccount(1_000_000, []);
            flaky.Setup(a => a.GetNextAsset()).ThrowsAsync(new TaskCanceledException("timed out"));
            var strategy = CreateStrategy(flaky.Object, good.Object);

            for (var i = 0; i < 5; i++)
            {
                Assert.That((await strategy.GetNextAsset())!.Value.Item2, Is.SameAs(asset));
            }
        }

        [Test]
        public async Task GetNextAsset_NoAccountHasAssets_IsNull()
        {
            var strategy = CreateStrategy(CreateAccount(0, []).Object, CreateAccount(0, []).Object);
            Assert.That(await strategy.GetNextAsset(), Is.Null);
        }

        [Test]
        public void EveryAccountBroken_IsAnError()
        {
            var strategy = CreateStrategy(CreateBrokenAccount().Object, CreateBrokenAccount().Object);

            Assert.Multiple(() =>
            {
                Assert.ThrowsAsync<ApiException>(() => strategy.GetAssets());
                Assert.ThrowsAsync<ApiException>(() => strategy.PeekAssets());
                Assert.ThrowsAsync<ApiException>(() => strategy.GetNextAsset());
            });
        }

        [Test]
        public void EveryAccountBroken_Ordered_IsAnError()
        {
            var strategy = CreateStrategy(CreateBrokenAccount(keepsOrder: true).Object);
            Assert.ThrowsAsync<ApiException>(() => strategy.PeekAssets());
        }

        // One account whose server never answers (a powered-off NAS, a blackholed address): the
        // Immich client's own timeout is HttpClient's default 100 s, and nothing remembers the failure.
        private static Mock<IAccountImmichFrameLogic> CreateSilentAccount()
        {
            var never = new TaskCompletionSource<long>();
            var mock = new Mock<IAccountImmichFrameLogic>();
            mock.Setup(a => a.GetTotalAssets()).Returns(never.Task);
            mock.Setup(a => a.GetAssets()).Returns(new TaskCompletionSource<IEnumerable<AssetResponseDto>>().Task);
            mock.Setup(a => a.GetNextAsset()).Returns(new TaskCompletionSource<AssetResponseDto?>().Task);
            return mock;
        }

        // REGRESSION (review of Q-F1): an unreachable account still stopped the frame. Each request
        // waited for it (75 s on macOS, up to 100 s on Linux, every time) before using the others.
        // A slow account must be given up on after a short deadline and left out of that request.
        [Test]
        public async Task GetAssets_AnAccountThatNeverAnswers_DoesntHoldUpTheOthers()
        {
            var assets = Enumerable.Range(0, 5).Select(_ => CreateAsset()).ToList();
            var good = CreateAccount(5, assets);
            var strategy = CreateStrategy(CreateSilentAccount().Object, good.Object);

            var work = strategy.GetAssets();
            var finished = await Task.WhenAny(work, Task.Delay(TimeSpan.FromSeconds(15)));

            Assert.That(finished, Is.SameAs(work), "GetAssets waited for the silent account");
            Assert.That((await work).Select(t => t.Item2), Is.EquivalentTo(assets));
        }

        [Test]
        public async Task GetNextAsset_AnAccountThatNeverAnswers_DoesntHoldUpTheOthers()
        {
            var asset = CreateAsset();
            var good = CreateAccount(1, new[] { asset });
            good.Setup(a => a.GetNextAsset()).ReturnsAsync(asset);
            var strategy = CreateStrategy(CreateSilentAccount().Object, good.Object);

            var work = strategy.GetNextAsset();
            var finished = await Task.WhenAny(work, Task.Delay(TimeSpan.FromSeconds(15)));

            Assert.That(finished, Is.SameAs(work), "GetNextAsset waited for the silent account");
        }

        // REGRESSION (re-review of F1): an ordered slideshow's deck for a big library takes longer
        // than the deadline to build. With one account it was cut off (502), and the account then
        // rested for 2 minutes although the deck was ready. Nobody can stand in, so it's waited for.
        [Test]
        public async Task GetAssets_OneAccountBuildingAShuffleDeck_IsWaitedFor()
        {
            var assets = Enumerable.Range(0, 3).Select(_ => CreateAsset()).ToList();
            var only = new Mock<IAccountImmichFrameLogic>();
            only.SetupGet(a => a.KeepsOrder).Returns(true);
            only.Setup(a => a.GetTotalAssets()).ReturnsAsync(3);
            only.Setup(a => a.GetAssets(It.IsAny<int>())).Returns(async () =>
            {
                await Task.Delay(400);
                return (IEnumerable<AssetResponseDto>)assets;
            });
            var health = new AccountHealth(NullLogger.Instance) { Deadline = TimeSpan.FromMilliseconds(50) };
            var strategy = new TotalAccountImagesSelectionStrategy(
                NullLogger<TotalAccountImagesSelectionStrategy>.Instance, _mockTracker.Object, [only.Object], health);

            var dealt = (await strategy.GetAssets()).Select(t => t.Item2).ToList();

            Assert.Multiple(() =>
            {
                Assert.That(dealt, Is.EqualTo(assets));
                Assert.That(health.IsResting(only.Object, out _), Is.False);
            });
        }

        // REGRESSION (review of Q-F1): after missing the deadline once, the silent account was asked
        // again by the next request, so every photo still waited the deadline. It rests instead.
        [Test]
        public async Task GetNextAsset_ASilentAccount_IsNotWaitedForAgain()
        {
            var asset = CreateAsset();
            var good = CreateAccount(1, new[] { asset });
            good.Setup(a => a.GetNextAsset()).ReturnsAsync(asset);
            var silent = CreateSilentAccount();
            var health = new AccountHealth(NullLogger.Instance) { Deadline = TimeSpan.FromMilliseconds(200) };
            var strategy = new TotalAccountImagesSelectionStrategy(
                NullLogger<TotalAccountImagesSelectionStrategy>.Instance, _mockTracker.Object,
                [silent.Object, good.Object], health);

            await strategy.GetNextAsset();
            var second = System.Diagnostics.Stopwatch.StartNew();
            var result = await strategy.GetNextAsset();
            second.Stop();

            Assert.Multiple(() =>
            {
                Assert.That(result!.Value.Item2, Is.SameAs(asset));
                Assert.That(second.Elapsed, Is.LessThan(TimeSpan.FromMilliseconds(150)));
                silent.Verify(a => a.GetTotalAssets(), Times.Once);
            });
        }

        // REGRESSION (re-review round 2): two screens asking at the same moment joined one shared
        // "deal" call and got the very same batch, so in an ordered slideshow they showed the same
        // photos at the same time (and, finishing together, kept joining). Each request must get
        // its own batch: the next photos of the deck.
        [Test]
        public async Task GetAssets_Ordered_TwoScreensAtOnce_GetDifferentBatches()
        {
            var deck = Enumerable.Range(0, 100).Select(_ => CreateAsset()).ToList();
            var position = 0;
            var gate = new TaskCompletionSource();
            var account = new Mock<IAccountImmichFrameLogic>();
            account.Setup(a => a.GetTotalAssets()).ReturnsAsync(100);
            account.SetupGet(a => a.KeepsOrder).Returns(true);
            account.Setup(a => a.GetAssets(It.IsAny<int>())).Returns(async (int n) =>
            {
                await gate.Task; // the deck is being dealt: a moment on a real server
                lock (deck)
                {
                    var batch = deck.Skip(position).Take(n).ToList();
                    position += n;
                    return (IEnumerable<AssetResponseDto>)batch;
                }
            });
            var strategy = CreateStrategy(account.Object);

            var kitchen = strategy.GetAssets();
            var bedroom = strategy.GetAssets();
            gate.SetResult();
            var a = (await kitchen).Select(t => t.Item2.Id).ToList();
            var b = (await bedroom).Select(t => t.Item2.Id).ToList();

            Assert.That(a.Intersect(b), Is.Empty, "both screens got the same photos");
        }
    }
}
