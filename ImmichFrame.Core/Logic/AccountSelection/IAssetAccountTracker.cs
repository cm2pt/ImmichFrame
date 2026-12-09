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
    /// have the photo (400/404), or can't be reached (it rests anyway), the next account that may
    /// hold it is tried. Cancelling <paramref name="ct"/> stops that.
    /// </summary>
    Task<T> ForAssetAsync<T>(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts, Func<IAccountImmichFrameLogic, Task<T>> f,
        Func<IAccountImmichFrameLogic, bool>? last = null, CancellationToken ct = default);

    /// <summary>
    /// The accounts were rebuilt. Each new account starts a record of its own (sized for what it
    /// now shows); the recent records of an account with the same server and key stay as later
    /// lookups, for photos screens queued before the change. Accounts that are gone lose theirs.
    /// </summary>
    void KeepOnly(IEnumerable<IAccountImmichFrameLogic> accounts);
}
