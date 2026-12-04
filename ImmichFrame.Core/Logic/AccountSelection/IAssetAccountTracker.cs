using ImmichFrame.Core.Interfaces;

namespace ImmichFrame.Core.Logic.AccountSelection;

public interface IAssetAccountTracker
{
    ValueTask<bool> RecordAssetLocation(IAccountImmichFrameLogic account, Guid assetId);
    /// <summary>
    /// Runs <paramref name="f"/> on the account that holds the asset. When several might (two
    /// accounts on one server share photos), the ones <paramref name="last"/> marks are tried last.
    /// </summary>
    T ForAsset<T>(Guid assetId, Func<IAccountImmichFrameLogic, T> f, Func<IAccountImmichFrameLogic, bool>? last = null);
}