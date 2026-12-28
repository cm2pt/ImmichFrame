using ImmichFrame.Core.Exceptions;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Immich;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Logic.Pool;
using ImmichFrame.Core.Models;
using Microsoft.Extensions.Logging;
using AssetMediaSize = ImmichFrame.Core.Immich.Client.Models.AssetMediaSize;

namespace ImmichFrame.Core.Logic;

public class PooledImmichFrameLogic : IAccountImmichFrameLogic, IReplaceableLogic, IDisposable
{
    private readonly ILogger<PooledImmichFrameLogic> _logger;
    private readonly IGeneralSettings _generalSettings;
    private readonly IApiCache _apiCache;
    private readonly IAssetPool _pool;
    private readonly IImmichApi _immichApi;
    private readonly string _downloadLocation = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "ImageCache");
    private readonly CancellationTokenSource _replaced = new();
    private bool _warnedAboutDisk;

    public PooledImmichFrameLogic(IAccountSettings accountSettings, IGeneralSettings generalSettings, IHttpClientFactory httpClientFactory, ILogger<PooledImmichFrameLogic> logger)
    {
        _logger = logger;
        _generalSettings = generalSettings;

        var httpClient = httpClientFactory.CreateClient(ImmichApiHttpClientExtensions.ImmichApiAccountClient);
        AccountSettings = accountSettings;

        httpClient.UseApiKey(accountSettings.ApiKey);
        _immichApi = new ImmichApi(accountSettings.ImmichServerUrl, httpClient);

        _apiCache = new ApiCache(RefreshInterval(generalSettings.RefreshAlbumPeopleInterval));
        _pool = BuildPool(accountSettings);
    }

    private static TimeSpan RefreshInterval(int hours)
        => hours > 0 ? TimeSpan.FromHours(hours) : TimeSpan.FromMilliseconds(1);

    public IAccountSettings AccountSettings { get; }

    private IAssetPool BuildPool(IAccountSettings accountSettings)
    {
        var hasSource = accountSettings.ShowFavorites
            || accountSettings.ShowAssetsInAlbums
            || (accountSettings.Albums?.Any() ?? false)
            || (accountSettings.People?.Any() ?? false)
            || (accountSettings.Tags?.Any() ?? false);

        // With every memory type switched off, treat memories as off rather than as an empty source.
        var showMemories = accountSettings.ShowMemories
            && (accountSettings.ShowOnThisDayMemories || accountSettings.ShowBirthdayMemories);

        var pools = new List<IAssetPool>();

        // Memories-only skips the library search. Every other case needs it.
        if (!showMemories || hasSource)
        {
            pools.Add(new AccountSearchPool(_apiCache, _immichApi, accountSettings, () => _generalSettings.SlideshowOrder, replaced: _replaced.Token));
        }

        if (showMemories)
        {
            pools.Add(new MemoryAssetsPool(_immichApi, accountSettings));
        }

        return pools.Count == 1 ? pools[0] : new MultiAssetPool(pools);
    }

    public async Task<AssetResponseDto?> GetNextAsset()
    {
        return (await _pool.GetAssets(1)).FirstOrDefault();
    }

    public const int BatchSize = 25;

    public async Task<IEnumerable<AssetResponseDto>> GetAssets()
    {
        return await _pool.GetAssets(BatchSize);
    }

    public bool KeepsOrder => SlideshowOrders.Normalize(_generalSettings.SlideshowOrder) != SlideshowOrders.Random;

    public Task<IEnumerable<AssetResponseDto>> GetAssets(int count) => _pool.GetAssets(count);

    public Task<IEnumerable<AssetResponseDto>> PeekAssets() => _pool.PeekAssets(BatchSize);

    public Task<IEnumerable<AssetResponseDto>> PeekAssets(int count) => _pool.PeekAssets(count);

    public async Task<AssetResponseDto> GetAssetInfoById(Guid assetId) => await _immichApi.GetAssetInfoAsync(assetId);

    public Task<IEnumerable<AssetFaceResponseDto>> GetAssetFacesById(Guid assetId) =>
        NoneIfNotAllowed(() => _immichApi.GetFacesAsync(assetId));

    public Task<IEnumerable<AlbumResponseDto>> GetAlbumInfoById(Guid assetId) =>
        NoneIfNotAllowed(() => _immichApi.GetAlbumsForAssetAsync(assetId));

    /// <summary>
    /// Faces and album names are extras. A key that may not read them (403) leaves them out: as a
    /// failure it would count as the account's (AccountHealth), and stop its photos too.
    /// </summary>
    private static async Task<IEnumerable<T>> NoneIfNotAllowed<T>(Func<Task<IReadOnlyList<T>>> ask)
    {
        try
        {
            return await ask();
        }
        catch (ImmichApiException ex) when (ex.StatusCode == 403)
        {
            return [];
        }
    }

    public async Task<long> GetTotalAssets() => await _pool.GetAssetCount();

    public async Task<AssetResponse> GetAsset(Guid id, AssetTypeEnum? assetType = null, string? rangeHeader = null)
    {
        if (!assetType.HasValue)
        {
            var assetInfo = await _immichApi.GetAssetInfoAsync(id);
            assetType = assetInfo.Type;
        }

        if (assetType == AssetTypeEnum.Image)
        {
            var (fileName, contentType, fileStream) = await GetImageAsset(id);
            return new AssetResponse
            {
                FileName = fileName,
                ContentType = contentType,
                FileStream = fileStream,
                ContentRange = null,
                IsPartial = false,
                Owner = null,
                ContentLength = null
            };
        }

        if (assetType == AssetTypeEnum.Video)
        {
            return await GetVideoAsset(id, rangeHeader);
        }

        throw new AssetNotFoundException($"Asset {id} is not a supported media type ({assetType}).");
    }

    public AssetResponse? GetCopy(Guid id) =>
        _generalSettings.DownloadImages && ReadFromDisk(CacheName(id, _generalSettings.UseFullResolution)) is { } kept
            ? new AssetResponse { FileName = kept.fileName, ContentType = kept.ContentType, FileStream = kept.fileStream }
            : null;

    /// <summary>The cache name of an image: full-size copies get their own, so the two never mix.</summary>
    public static string CacheName(Guid id, bool fullResolution) => fullResolution ? $"{id}-full" : id.ToString();

    private async Task<(string fileName, string ContentType, Stream fileStream)> GetImageAsset(Guid id)
    {
        var fullResolution = _generalSettings.UseFullResolution;
        var cacheName = CacheName(id, fullResolution);
        if (_generalSettings.DownloadImages && ReadFromDisk(cacheName) is { } kept)
        {
            return kept;
        }

        ImmichFileResponse data;
        try
        {
            data = fullResolution
                ? await _immichApi.GetAssetImageAsync(id, AssetMediaSize.Fullsize)
                : await _immichApi.GetAssetPreviewAsync(id);
        }
        catch (ImmichApiException ex) when (fullResolution && ex.StatusCode is >= 300 and < 400)
        {
            // REGRESSION: with full-size generation off, Immich answers a full-size request with a
            // redirect to the preview, which the client treats as an error.
            data = await _immichApi.GetAssetPreviewAsync(id);
        }

        var contentType = data.ContentType ?? "";

        var ext = contentType.ToLower() switch
        {
            "image/webp" => "webp",
            "image/png" => "png",
            _ => "jpeg"
        };
        var fileName = $"{cacheName}.{ext}";

        if (_generalSettings.DownloadImages)
        {
            var photo = new MemoryStream();
            using (data) await data.Stream.CopyToAsync(photo);
            SaveToDisk(fileName, photo);
            photo.Position = 0;
            return (fileName, contentType, photo);
        }

        return (fileName, contentType, data.Stream);
    }

    private (string fileName, string ContentType, Stream fileStream)? ReadFromDisk(string cacheName)
    {
        try
        {
            if (!Directory.Exists(_downloadLocation)) return null;

            var file = Directory.GetFiles(_downloadLocation)
                .FirstOrDefault(x => Path.GetFileNameWithoutExtension(x) == cacheName);
            if (string.IsNullOrWhiteSpace(file)) return null;

            if (_generalSettings.RenewImagesDuration > (DateTime.UtcNow - File.GetCreationTimeUtc(file)).Days)
            {
                return (Path.GetFileName(file), $"image/{Path.GetExtension(file).TrimStart('.')}", File.OpenRead(file));
            }

            File.Delete(file);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            WarnAboutDisk(ex);
        }

        return null;
    }

    private void SaveToDisk(string fileName, MemoryStream photo)
    {
        // Written under another name first, so half a photo (a full disk) is never served later.
        var unfinished = Path.Combine(_downloadLocation, Path.GetRandomFileName());
        try
        {
            Directory.CreateDirectory(_downloadLocation);
            try
            {
                using (var file = File.Create(unfinished)) photo.WriteTo(file);
                File.Move(unfinished, Path.Combine(_downloadLocation, fileName), overwrite: true);
            }
            catch
            {
                File.Delete(unfinished);
                throw;
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            WarnAboutDisk(ex);
        }
    }

    /// <summary>The copies on disk are an extra: without them each photo comes from Immich, so the
    /// log says it once instead of failing the photo.</summary>
    private void WarnAboutDisk(Exception ex)
    {
        if (_warnedAboutDisk) return;
        _warnedAboutDisk = true;
        _logger.LogWarning("Images can't be kept on disk in {folder}, so they come from Immich each time: {message}", _downloadLocation, ex.Message);
    }

    private async Task<AssetResponse> GetVideoAsset(Guid id, string? rangeHeader = null)
    {
        var videoResponse = await _immichApi.PlayAssetVideoAsync(id, rangeHeader);

        return new AssetResponse
        {
            FileName = $"{id}.mp4",
            ContentType = videoResponse.ContentType ?? "video/mp4",
            FileStream = videoResponse.Stream,
            ContentRange = videoResponse.ContentRange,
            IsPartial = videoResponse.StatusCode == 206,
            Owner = videoResponse,
            ContentLength = videoResponse.ContentLength
        };
    }
    public async Task SendWebhookNotification(IWebhookNotification notification) =>
        await WebhookHelper.SendWebhookNotification(notification, _generalSettings.Webhook);

    public override string ToString() => $"Account Pool [{_immichApi.BaseUrl}]";

    public void OnReplaced() => _replaced.Cancel();

    public void Dispose()
    {
        _replaced.Cancel();
        (_apiCache as IDisposable)?.Dispose();
    }
}
