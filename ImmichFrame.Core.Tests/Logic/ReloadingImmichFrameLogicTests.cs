using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Logic;
using ImmichFrame.Core.Models;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.Core.Tests.Logic;

[TestFixture]
public class ReloadingImmichFrameLogicTests
{
    private class FakeSettingsProvider : ISettingsProvider
    {
        public IServerSettings Current { get; set; } = Mock.Of<IServerSettings>();
        public event EventHandler<SettingsChangedEventArgs>? SettingsChanged;

        public void Raise(bool accountsChanged) => SettingsChanged?.Invoke(this, new SettingsChangedEventArgs
        {
            NewSettings = Current,
            AccountsChanged = accountsChanged,
            GeneralChanged = true
        });
    }

    private class DisposableLogicMock : Mock<IImmichFrameLogic>
    {
        public DisposableLogicMock() : base(MockBehavior.Loose)
        {
            As<IDisposable>();
        }

        public bool IsDisposed
        {
            get
            {
                try
                {
                    As<IDisposable>().Verify(d => d.Dispose(), Times.AtLeastOnce);
                    return true;
                }
                catch (MockException)
                {
                    return false;
                }
            }
        }
    }

    private FakeSettingsProvider _provider;
    private List<DisposableLogicMock> _created;
    private ReloadingImmichFrameLogic _logic;

    [SetUp]
    public void Setup()
    {
        _provider = new FakeSettingsProvider();
        _created = new List<DisposableLogicMock>();
        _logic = new ReloadingImmichFrameLogic(_provider, () =>
        {
            var mock = new DisposableLogicMock();
            _created.Add(mock);
            return mock.Object;
        }, NullLogger<ReloadingImmichFrameLogic>.Instance, disposeGraceDelay: TimeSpan.Zero);
    }

    [TearDown]
    public void TearDown() => _logic.Dispose();

    [Test]
    public void Constructor_BuildsInnerOnce()
    {
        Assert.That(_created, Has.Count.EqualTo(1));
    }

    [Test]
    public async Task AccountsChanged_SwapsInnerAndDisposesOld()
    {
        _provider.Raise(accountsChanged: true);

        Assert.That(_created, Has.Count.EqualTo(2));

        await _logic.GetTotalAssets();
        _created[0].Verify(l => l.GetTotalAssets(), Times.Never);
        _created[1].Verify(l => l.GetTotalAssets(), Times.Once);

        // Old instance is disposed after the (zero) grace delay
        await WaitUntil(() => _created[0].IsDisposed);
    }

    [Test]
    public async Task GeneralOnlyChange_KeepsInner()
    {
        _provider.Raise(accountsChanged: false);

        Assert.That(_created, Has.Count.EqualTo(1));
        await _logic.GetTotalAssets();
        _created[0].Verify(l => l.GetTotalAssets(), Times.Once);
    }

    private class SlowLogic : Mock<IImmichFrameLogic>
    {
        public readonly TaskCompletionSource<IEnumerable<AssetResponseDto>> Building = new();

        public SlowLogic()
        {
            Setup(l => l.PeekAssets()).Returns(Building.Task);
            As<IReplaceableLogic>().Setup(l => l.OnReplaced()).Callback(() => Building.TrySetCanceled());
        }
    }

    // REGRESSION: each account change left the previous one reading the whole library for a deck
    // nobody would see. It's told to stop, and whoever waited for it gets the new one's answer.
    [Test]
    public async Task AccountsChanged_GivesUpTheOldBuild_AndAsksTheNewInstance()
    {
        var expected = new[] { new AssetResponseDto { Id = Guid.NewGuid() } };
        var slow = new SlowLogic();
        var fresh = new Mock<IImmichFrameLogic>();
        fresh.Setup(l => l.PeekAssets()).ReturnsAsync(expected);
        var inners = new Queue<IImmichFrameLogic>([slow.Object, fresh.Object]);
        using var logic = new ReloadingImmichFrameLogic(_provider, inners.Dequeue, NullLogger<ReloadingImmichFrameLogic>.Instance);

        var peek = logic.PeekAssets();
        _provider.Raise(accountsChanged: true);

        Assert.That(await peek.WaitAsync(TimeSpan.FromSeconds(5)), Is.EqualTo(expected));
    }

    [Test]
    public void Dispose_DisposesCurrentInnerAndUnsubscribes()
    {
        _logic.Dispose();

        Assert.That(_created[0].IsDisposed, Is.True);

        // Raising after dispose must not rebuild
        _provider.Raise(accountsChanged: true);
        Assert.That(_created, Has.Count.EqualTo(1));
    }

    private static async Task WaitUntil(Func<bool> condition, int timeoutMs = 2000)
    {
        var start = DateTime.UtcNow;
        while (!condition())
        {
            if ((DateTime.UtcNow - start).TotalMilliseconds > timeoutMs)
            {
                Assert.Fail("Condition was not met in time");
            }

            await Task.Delay(10);
        }
    }

    // REGRESSION: a photo batch dealt in the old slideshow order, kept
    // because it came late, was shown after the order changed. A settings change that leaves the
    // accounts alone keeps the logic but drops what was kept.
    [Test]
    public async Task ASettingsChangeWithoutAccounts_DropsLateAnswers()
    {
        var provider = new FakeSettingsProvider();
        var account = new Mock<IAccountImmichFrameLogic>();
        var accountSettings = new Mock<IAccountSettings>().Object;
        var settings = new Mock<IServerSettings>();
        settings.SetupGet(s => s.Accounts).Returns([accountSettings]);
        var health = new ImmichFrame.Core.Helpers.AccountHealth(NullLogger.Instance) { Deadline = TimeSpan.FromMilliseconds(50) };
        var inner = new MultiImmichFrameLogicDelegate(settings.Object, _ => account.Object,
            NullLogger<MultiImmichFrameLogicDelegate>.Instance, (_, _) => Mock.Of<IAccountSelectionStrategy>(), health);
        using var logic = new ReloadingImmichFrameLogic(provider, () => inner, NullLogger<ReloadingImmichFrameLogic>.Instance);

        var late = new TaskCompletionSource<int>();
        var calls = 0;
        Func<Task<int>> deal = () => ++calls == 1 ? late.Task : Task.FromResult(2);
        Assert.ThrowsAsync<TimeoutException>(() => health.Ask(account.Object, "deal", deal, withDeadline: true));
        late.SetResult(1);
        await Task.Delay(20);

        provider.Raise(accountsChanged: false);

        Assert.That(await health.Ask(account.Object, "deal", deal, withDeadline: true), Is.EqualTo(2));
    }
}
