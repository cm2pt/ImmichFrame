using System.Collections.Frozen;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Models;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.Core.Logic;

public class MultiImmichFrameLogicDelegate : IImmichFrameLogic, IReplaceableLogic, IDisposable
{
    private readonly FrozenDictionary<IAccountSettings, IAccountImmichFrameLogic> _accountToDelegate;
    private readonly IServerSettings _serverSettings;
    private readonly IAccountSelectionStrategy _accountSelectionStrategy;
    private readonly ILogger<MultiImmichFrameLogicDelegate> _logger;
    private readonly AccountHealth _health;

    public MultiImmichFrameLogicDelegate(IServerSettings serverSettings,
        Func<IAccountSettings, IAccountImmichFrameLogic> logicFactory, ILogger<MultiImmichFrameLogicDelegate> logger,
        Func<IList<IAccountImmichFrameLogic>, AccountHealth, IAccountSelectionStrategy> strategyFactory,
        AccountHealth? health = null)
    {
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));
        _health = health ?? new AccountHealth(_logger);
        _serverSettings = serverSettings;
        _accountToDelegate = serverSettings.Accounts.ToFrozenDictionary(
            keySelector: a => a,
            elementSelector: logicFactory
        );
        // One record of the accounts' health for everything asking them, so a call in progress is
        // shared and a failure seen by one is known to the other.
        _accountSelectionStrategy = strategyFactory(_accountToDelegate.Values.ToList(), _health);
    }

    public async Task<AssetResponseDto?> GetNextAsset() => (await _accountSelectionStrategy.GetNextAsset())?.ToAsset();


    public async Task<IEnumerable<AssetResponseDto>> GetAssets()
        => KeepOrder((await _accountSelectionStrategy.GetAssets()).Select(it => it.ToAsset()));

    public async Task<IEnumerable<AssetResponseDto>> PeekAssets()
        => KeepOrder((await _accountSelectionStrategy.PeekAssets()).Select(it => it.ToAsset()));

    // In random order a batch is shuffled across accounts; the other orders arrive already
    // interleaved and must stay as they are.
    private IEnumerable<AssetResponseDto> KeepOrder(IEnumerable<AssetResponseDto> assets) =>
        SlideshowOrders.Normalize(_serverSettings.GeneralSettings.SlideshowOrder) == SlideshowOrders.Random
            ? assets.Shuffle()
            : assets.ToList();


    // A photo's details load like its image (see GetAsset): a short deadline while its account rests.
    public Task<AssetResponseDto> GetAssetInfoById(Guid assetId)
        => _accountSelectionStrategy.ForAssetAsync(assetId, (logic, sure) =>
            _health.Load(logic, async () => (await logic.GetAssetInfoById(assetId)).WithAccount(logic), standIn: _accountToDelegate.Count > 1, unclaimed: !sure));

    public Task<IEnumerable<AssetFaceResponseDto>> GetAssetFacesById(Guid assetId)
        => _accountSelectionStrategy.ForAssetAsync(assetId, (logic, sure) =>
            _health.Load(logic, () => logic.GetAssetFacesById(assetId), standIn: _accountToDelegate.Count > 1, unclaimed: !sure));

    public Task<IEnumerable<AlbumResponseDto>> GetAlbumInfoById(Guid assetId)
        => _accountSelectionStrategy.ForAssetAsync(assetId, (logic, sure) =>
            _health.Load(logic, () => logic.GetAlbumInfoById(assetId), standIn: _accountToDelegate.Count > 1, unclaimed: !sure));


    public Task<AssetResponse> GetAsset(Guid assetId, AssetTypeEnum? assetType = null, string? rangeHeader = null)
        => _accountSelectionStrategy.ForAssetAsync(assetId, (logic, sure) =>
            // A copy on the frame's own disk needs no Immich, so it comes even while the account rests.
            // (Of a video, only the picture that /admin shows is there.)
            assetType == AssetTypeEnum.Image && logic.GetCopy(assetId) is { } copy ? Task.FromResult(copy) :
            // A resting account, or a likely wrong try, gets a short deadline: fail fast rather
            // than wait for the HTTP client's timeout. A photo that arrives too late is closed.
            _health.Load(logic, () => logic.GetAsset(assetId, assetType, rangeHeader), late =>
            {
                late.FileStream.Dispose();
                late.Owner?.Dispose();
            }, standIn: _accountToDelegate.Count > 1, unclaimed: !sure,
                photoCame: photo => photo.FileStream is not FileStream)); // not a copy on the frame's own disk

    /// <summary>The settings changed without touching the accounts (the slideshow's order, say).</summary>
    public void SettingsChanged() => _health.ForgetLateAnswers();

    /// <summary>
    /// The photos of the accounts that can be read; an account that fails or doesn't answer in
    /// time is left out for a while (and logged).
    /// </summary>
    public async Task<long> GetTotalAssets()
    {
        var totals = await _health.FromEach(_accountToDelegate.Values, account => account.GetTotalAssets(), "total");
        return totals.Sum(t => t.Result);
    }

    public Task SendWebhookNotification(IWebhookNotification notification) =>
        WebhookHelper.SendWebhookNotification(notification, _serverSettings.GeneralSettings.Webhook);

    public void OnReplaced()
    {
        _health.Retire();
        foreach (var accountLogic in _accountToDelegate.Values)
        {
            (accountLogic as IReplaceableLogic)?.OnReplaced();
        }
    }

    public void Dispose()
    {
        foreach (var accountLogic in _accountToDelegate.Values)
        {
            (accountLogic as IDisposable)?.Dispose();
        }
    }
}

public static class AccountAndAssetExtensions
{
    public static AssetResponseDto ToAsset(this (IAccountImmichFrameLogic, AssetResponseDto) accountAndAsset)
    {
        var (account, asset) = accountAndAsset;
        return asset.WithAccount(account);
    }

    public static AssetResponseDto WithAccount(this AssetResponseDto asset, IAccountImmichFrameLogic account)
    {
        asset.ImmichServerUrl = account.AccountSettings.ImmichServerUrl;
        return asset;
    }
}