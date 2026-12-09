using ImmichFrame.Core.Interfaces;

namespace ImmichFrame.Core.Logic.AccountSelection;

/// <summary>
/// Finds the account a photo belongs to. The record of which account dealt it is only a hint
/// for which account to try first; correctness comes from trying every current account in turn.
/// </summary>
public interface IAssetAccountTracker
{
    /// <summary>Notes that the account (of the current build) dealt the asset.</summary>
    ValueTask<bool> RecordAssetLocation(IAccountImmichFrameLogic account, Guid assetId);

    /// <summary>
    /// Runs <paramref name="f"/> on <paramref name="accounts"/> (the current ones), each at most
    /// once, until one succeeds: first those whose record claims the asset, then the others;
    /// within each, the ones <paramref name="last"/> marks (resting accounts) are tried last.
    /// </summary>
    T ForAsset<T>(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts, Func<IAccountImmichFrameLogic, T> f,
        Func<IAccountImmichFrameLogic, bool>? last = null);

    /// <summary>
    /// Like <see cref="ForAsset{T}"/> for a load, in the same order: the next account is tried
    /// only when the one tried doesn't have the photo (400/404) or fails as an account (refused
    /// key, timeout, unreachable: it rests anyway). Other errors, and cancelling
    /// <paramref name="ct"/>, stop the walk. When nobody gives it, the caller gets the failure of an
    /// account that couldn't be reached if there was one (it may hold the photo), else the last "not here".
    /// </summary>
    /// <remarks><paramref name="f"/> also gets whether the try is a sure one: this build's record claims
    /// the asset for that account, or no account is left to try after it. Any other try is a likely
    /// wrong one (it may take a short deadline, since another account can still stand in).</remarks>
    Task<T> ForAssetAsync<T>(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts, Func<IAccountImmichFrameLogic, bool, Task<T>> f,
        Func<IAccountImmichFrameLogic, bool>? last = null, CancellationToken ct = default);

    /// <inheritdoc cref="ForAssetAsync{T}(Guid, IReadOnlyCollection{IAccountImmichFrameLogic}, Func{IAccountImmichFrameLogic, bool, Task{T}}, Func{IAccountImmichFrameLogic, bool}?, CancellationToken)"/>
    Task<T> ForAssetAsync<T>(Guid assetId, IReadOnlyCollection<IAccountImmichFrameLogic> accounts, Func<IAccountImmichFrameLogic, Task<T>> f,
        Func<IAccountImmichFrameLogic, bool>? last = null, CancellationToken ct = default);

    /// <summary>
    /// The accounts were rebuilt: only these accounts' records are kept (each new account starts
    /// its own, sized from its photo count). Photos dealt before are found by the walk.
    /// </summary>
    void KeepOnly(IEnumerable<IAccountImmichFrameLogic> accounts);
}
