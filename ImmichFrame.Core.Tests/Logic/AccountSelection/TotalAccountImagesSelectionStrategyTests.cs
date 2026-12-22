using Moq;
using NUnit.Framework;
using ImmichFrame.Core.Api;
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

        /// <summary>An ordered account that deals photos 0, 1, 2… of its library and can be down.</summary>
        private sealed class Account(long total, bool ordered = true) : IAccountImmichFrameLogic
        {
            public List<AssetResponseDto> Photos { get; } = Enumerable.Range(0, (int)total).Select(_ => CreateAsset()).ToList();
            public int Place { get; private set; }
            public Exception? Down { get; set; }
            public Exception? CountDown { get; set; }
            public bool KeepsOrder => ordered;
            public IAccountSettings AccountSettings => null!;

            private T Answer<T>(Func<T> answer, Exception? failure) => failure == null ? answer() : throw failure;

            public async Task<long> GetTotalAssets() { await Task.Yield(); return Answer(() => total, CountDown); }
            public Task<IEnumerable<AssetResponseDto>> GetAssets() => GetAssets(25);
            public async Task<IEnumerable<AssetResponseDto>> GetAssets(int count)
            {
                await Task.Yield();
                return Answer(() => { Place += count; return Photos.Skip(Place - count).Take(count); }, Down);
            }
            public async Task<IEnumerable<AssetResponseDto>> PeekAssets(int count)
            {
                await Task.Yield();
                return Answer(() => Photos.Skip(Place).Take(count), Down);
            }
            public Task<IEnumerable<AssetResponseDto>> PeekAssets() => PeekAssets(25);
            public async Task<AssetResponseDto?> GetNextAsset() => (await GetAssets(1)).FirstOrDefault();

            public Task<AssetResponseDto> GetAssetInfoById(Guid assetId) => throw new NotSupportedException();
            public Task<IEnumerable<AlbumResponseDto>> GetAlbumInfoById(Guid assetId) => throw new NotSupportedException();
            public Task<IEnumerable<AssetFaceResponseDto>> GetAssetFacesById(Guid assetId) => throw new NotSupportedException();
            public Task<ImmichFrame.Core.Models.AssetResponse> GetAsset(Guid id, AssetTypeEnum? assetType = null, string? rangeHeader = null) => throw new NotSupportedException();
            public Task SendWebhookNotification(IWebhookNotification notification) => throw new NotSupportedException();
        }

        private static ApiException Outage(int status = 502) => new("down", status, null, null, null);

        private static List<AssetResponseDto> From(IEnumerable<(IAccountImmichFrameLogic, AssetResponseDto)> batch, Account account) =>
            batch.Where(t => ReferenceEquals(t.Item1, account)).Select(t => t.Item2).ToList();

        // REGRESSION: one account failing threw the batch away after the others had dealt their part,
        // so their photos were used up without ever being shown.
        [TestCase(false)]
        [TestCase(true)]
        public async Task GetAssets_Ordered_AnAccountThatIsDown_CostsTheOthersNothing(bool countFails)
        {
            var healthy = new Account(1000);
            var down = new Account(1000) { Down = Outage(), CountDown = countFails ? Outage() : null };
            var strategy = CreateStrategy(healthy, down);

            var shown = new List<AssetResponseDto>();
            for (var i = 0; i < 10; i++)
            {
                var batch = (await strategy.GetAssets()).ToList();
                Assert.That(batch.Count, Is.InRange(24, 25), "the others fill the batch");
                shown.AddRange(From(batch, healthy));
            }

            Assert.That(shown, Is.EqualTo(healthy.Photos.Take(healthy.Place)), "every photo dealt is shown, in order");
            Assert.That(healthy.Place, Is.EqualTo(250).Within(1));

            down.Down = down.CountDown = null;
            var back = (await strategy.GetAssets()).ToList();
            Assert.That(From(back, down), Has.Count.InRange(12, 13), "it rejoins with its usual part");
            Assert.That(From(back, down)[0], Is.SameAs(down.Photos[0]), "where it was");
        }

        [TestCase(true)]
        [TestCase(false)]
        public void GetAssets_EveryAccountDown_Throws(bool ordered)
        {
            var strategy = CreateStrategy(new Account(10, ordered) { Down = Outage() }, new Account(10, ordered) { CountDown = Outage(401) });

            Assert.ThrowsAsync<ApiException>(() => strategy.GetAssets());
            Assert.ThrowsAsync<ApiException>(() => strategy.GetNextAsset());
        }

        [Test]
        public async Task GetAssets_Random_AnAccountThatIsDown_LeavesAFullBatchToTheOthers()
        {
            var small = new Account(100, ordered: false);
            var strategy = CreateStrategy(new Account(1000, ordered: false) { Down = Outage() }, small,
                new Account(1000, ordered: false) { CountDown = Outage() });

            Assert.That(From(await strategy.GetAssets(), small), Has.Count.EqualTo(25));
            Assert.That((await strategy.GetNextAsset())!.Value.Item1, Is.SameAs(small));
        }

        [Test]
        public async Task PeekAssets_Ordered_AnAccountThatIsDown_ShowsTheOthersOnce()
        {
            var healthy = new Account(1000);
            var strategy = CreateStrategy(healthy, new Account(1000) { Down = Outage() });

            var peeked = From(await strategy.PeekAssets(), healthy);

            Assert.That(peeked, Is.EqualTo(healthy.Photos.Take(peeked.Count)));
            Assert.That(peeked, Has.Count.GreaterThanOrEqualTo(24));
        }

        // ReloadingImmichFrameLogic asks the new instance when a replaced one gives up.
        [TestCase(true)]
        [TestCase(false)]
        public void GetAssets_CalledOff_IsPassedOn(bool ordered)
        {
            var strategy = CreateStrategy(new Account(10, ordered), new Account(10, ordered) { Down = new OperationCanceledException() });

            Assert.That(async () => await strategy.GetAssets(), Throws.InstanceOf<OperationCanceledException>());
        }

        [Test]
        public async Task GetAssets_ATimeout_IsAnAccountThatIsDown()
        {
            var healthy = new Account(100);
            var strategy = CreateStrategy(healthy,
                new Account(100) { Down = new TaskCanceledException("timeout", new TimeoutException()) });

            Assert.That(From(await strategy.GetAssets(), healthy), Is.Not.Empty);
        }

        [Test]
        public async Task Tracker_CountFailing_StillRecordsThePhoto()
        {
            var tracker = new BloomFilterAssetAccountTracker(NullLogger<BloomFilterAssetAccountTracker>.Instance);
            var account = new Account(10) { CountDown = Outage() };
            var id = Guid.NewGuid();

            await tracker.RecordAssetLocation(account, id);

            Assert.That(tracker.ForAsset(id, a => a), Is.SameAs(account));
        }
    }
}
