using ImmichFrame.Core.Api;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Logic;
using ImmichFrame.Core.Logic.AccountSelection;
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
        [Test]
        public async Task TheTotalAndTheSlideshow_ShareOneCallToAHungAccount()
        {
            var hung = new Mock<IAccountImmichFrameLogic>();
            hung.Setup(a => a.GetTotalAssets()).Returns(new TaskCompletionSource<long>().Task);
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
            hung.Verify(a => a.GetTotalAssets(), Times.Once);
        }
    }
}
