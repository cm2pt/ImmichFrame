using ImmichFrame.Core.Api;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Logic;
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
                NullLogger<MultiImmichFrameLogicDelegate>.Instance, _ => new Mock<IAccountSelectionStrategy>().Object);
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
    }
}
