using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Models;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.Core.Logic;

/// <summary>
/// Delegates to an inner <see cref="IImmichFrameLogic"/> that is rebuilt whenever the
/// account settings change, so account changes apply without a restart. The previous
/// instance is disposed after a grace delay to let in-flight requests finish; only a deck it's
/// still building is given up at once, and the request that wanted it asks the new instance.
/// </summary>
public class ReloadingImmichFrameLogic : IImmichFrameLogic, IDisposable
{
    private static readonly TimeSpan DefaultDisposeGraceDelay = TimeSpan.FromSeconds(60);

    private readonly Func<IImmichFrameLogic> _innerFactory;
    private readonly ISettingsProvider _settingsProvider;
    private readonly ILogger<ReloadingImmichFrameLogic> _logger;
    private readonly TimeSpan _disposeGraceDelay;
    private readonly object _swapLock = new();
    private volatile IImmichFrameLogic _inner;
    private bool _disposed;

    public ReloadingImmichFrameLogic(ISettingsProvider settingsProvider, Func<IImmichFrameLogic> innerFactory,
        ILogger<ReloadingImmichFrameLogic> logger, TimeSpan? disposeGraceDelay = null)
    {
        _settingsProvider = settingsProvider;
        _innerFactory = innerFactory;
        _logger = logger;
        _disposeGraceDelay = disposeGraceDelay ?? DefaultDisposeGraceDelay;
        _inner = innerFactory();
        _settingsProvider.SettingsChanged += OnSettingsChanged;
    }

    private void OnSettingsChanged(object? sender, SettingsChangedEventArgs args)
    {
        if (!args.AccountsChanged)
        {
            // Same accounts, so the same logic; but photos dealt before the change (in the old
            // order, say) must not be shown after it.
            (_inner as MultiImmichFrameLogicDelegate)?.SettingsChanged();
            return;
        }

        IImmichFrameLogic? old;
        lock (_swapLock)
        {
            if (_disposed)
                return;

            _logger.LogInformation("Account settings changed, rebuilding asset logic");
            old = Interlocked.Exchange(ref _inner, _innerFactory());
        }

        (old as IReplaceableLogic)?.OnReplaced();

        if (old is IDisposable disposable)
        {
            var delay = _disposeGraceDelay;
            _ = Task.Run(async () =>
            {
                await Task.Delay(delay);
                DisposeInner(disposable);
            });
        }
    }

    private void DisposeInner(IDisposable disposable)
    {
        try
        {
            disposable.Dispose();
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to dispose previous asset logic");
        }
    }

    /// <summary>Runs on the current instance, and again on the next one if it was replaced and gave up.</summary>
    private async Task<T> OnCurrent<T>(Func<IImmichFrameLogic, Task<T>> call)
    {
        while (true)
        {
            var inner = _inner;
            try
            {
                return await call(inner);
            }
            catch (OperationCanceledException) when (!ReferenceEquals(inner, _inner))
            {
            }
        }
    }

    public Task<AssetResponseDto?> GetNextAsset() => OnCurrent(logic => logic.GetNextAsset());

    public Task<IEnumerable<AssetResponseDto>> GetAssets() => OnCurrent(logic => logic.GetAssets());

    public Task<IEnumerable<AssetResponseDto>> PeekAssets() => OnCurrent(logic => logic.PeekAssets());

    public Task<AssetResponseDto> GetAssetInfoById(Guid assetId) => _inner.GetAssetInfoById(assetId);

    public Task<IEnumerable<AssetFaceResponseDto>> GetAssetFacesById(Guid assetId) => _inner.GetAssetFacesById(assetId);

    public Task<IEnumerable<AlbumResponseDto>> GetAlbumInfoById(Guid assetId) => _inner.GetAlbumInfoById(assetId);

    public Task<AssetResponse> GetAsset(Guid assetId, AssetTypeEnum? assetType = null, string? rangeHeader = null)
        => _inner.GetAsset(assetId, assetType, rangeHeader);

    public Task<long> GetTotalAssets() => _inner.GetTotalAssets();

    public Task SendWebhookNotification(IWebhookNotification notification) => _inner.SendWebhookNotification(notification);

    public void Dispose()
    {
        _settingsProvider.SettingsChanged -= OnSettingsChanged;

        IImmichFrameLogic? current;
        lock (_swapLock)
        {
            if (_disposed)
                return;

            _disposed = true;
            current = _inner;
        }

        if (current is IDisposable disposable)
        {
            DisposeInner(disposable);
        }
    }
}
