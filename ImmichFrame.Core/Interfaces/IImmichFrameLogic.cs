using ImmichFrame.Core.Models;


namespace ImmichFrame.Core.Interfaces
{
    public interface IImmichFrameLogic
    {
        public Task<AssetResponseDto?> GetNextAsset();
        public Task<IEnumerable<AssetResponseDto>> GetAssets();
        /// <summary>The assets that would come next, without using them up.</summary>
        public Task<IEnumerable<AssetResponseDto>> PeekAssets() => GetAssets();
        public Task<AssetResponseDto> GetAssetInfoById(Guid assetId);
        public Task<IEnumerable<AssetFaceResponseDto>> GetAssetFacesById(Guid assetId);
        public Task<IEnumerable<AlbumResponseDto>> GetAlbumInfoById(Guid assetId);
        public Task<AssetResponse> GetAsset(Guid id, AssetTypeEnum? assetType = null, string? rangeHeader = null);
        public Task<long> GetTotalAssets();
        public Task SendWebhookNotification(IWebhookNotification notification);
    }

    public interface IAccountImmichFrameLogic : IImmichFrameLogic
    {
        public IAccountSettings AccountSettings { get; }

        /// <summary>True when the slideshow deals in an order that a shuffle would break.</summary>
        public bool KeepsOrder => false;

        public Task<IEnumerable<AssetResponseDto>> GetAssets(int count) => GetAssets();

        public Task<IEnumerable<AssetResponseDto>> PeekAssets(int count) => GetAssets(count);

        /// <summary>The copy of a photo on the frame's own disk, if there is one.</summary>
        public AssetResponse? GetCopy(Guid id) => null;

    }

    /// <summary>Logic that can stop its long reads once new settings have replaced it.</summary>
    public interface IReplaceableLogic
    {
        /// <summary>Another instance took over: gives up reading the library (those requests end as
        /// cancelled). Everything else keeps working for the requests still running.</summary>
        void OnReplaced();
    }

    public interface IAccountSelectionStrategy
    {
        Task<(IAccountImmichFrameLogic, AssetResponseDto)?> GetNextAsset();
        Task<IEnumerable<(IAccountImmichFrameLogic, AssetResponseDto)>> GetAssets();
        Task<IEnumerable<(IAccountImmichFrameLogic, AssetResponseDto)>> PeekAssets() => GetAssets();
        T ForAsset<T>(Guid assetId, Func<IAccountImmichFrameLogic, T> f);

        /// <summary>For a load: when the account tried doesn't have the photo, the next one that may is tried.</summary>
        Task<T> ForAssetAsync<T>(Guid assetId, Func<IAccountImmichFrameLogic, Task<T>> f) => ForAsset(assetId, f);

        /// <summary>
        /// Like <see cref="ForAssetAsync{T}(Guid, Func{IAccountImmichFrameLogic, Task{T}})"/>; <paramref name="f"/> also
        /// gets whether the try is a sure one (the record claims the asset for that account, or it's the last left).
        /// </summary>
        Task<T> ForAssetAsync<T>(Guid assetId, Func<IAccountImmichFrameLogic, bool, Task<T>> f) => ForAsset(assetId, a => f(a, true));
    }
}
