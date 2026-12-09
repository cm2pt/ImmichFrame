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
    /// Like <see cref="ForAsset{T}"/> for a load: when the account tried answers that it doesn't
    /// have the photo (400/404), the next account that may hold it is tried.
    /// </summary>
    Task<T> ForAssetAsync<T>(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts, Func<IAccountImmichFrameLogic, Task<T>> f,
        Func<IAccountImmichFrameLogic, bool>? last = null);

    /// <summary>
    /// The accounts were rebuilt. Each new account starts a record of its own (sized for what it
    /// now shows); the record an account with the same server and key had in the build before is
    /// kept as a second lookup, for photos a screen queued before the change, until the next rebuild.
    /// </summary>
    void KeepOnly(IEnumerable<IAccountImmichFrameLogic> accounts);
}
