using ImmichFrame.Core.Interfaces;

namespace ImmichFrame.Core.Logic.AccountSelection;

public interface IAssetAccountTracker
{
    ValueTask<bool> RecordAssetLocation(IAccountImmichFrameLogic account, Guid assetId);

    /// <summary>
    /// Runs <paramref name="f"/> on the one of <paramref name="accounts"/> (the current ones) that
    /// holds the asset. When several might (two accounts on one server share photos), the ones
    /// <paramref name="last"/> marks are tried last. When none is known to hold it, <paramref name="f"/>
    /// runs once on the first current account, in that same order.
    /// </summary>
    T ForAsset<T>(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts, Func<IAccountImmichFrameLogic, T> f,
        Func<IAccountImmichFrameLogic, bool>? last = null);

    /// <summary>
    /// The accounts were rebuilt: forgets the photos of accounts that are gone. An account that is
    /// still there (the same server and API key) keeps its record, so photos a screen queued
    /// before the change still load.
    /// </summary>
    void KeepOnly(IEnumerable<IAccountImmichFrameLogic> accounts);
}
