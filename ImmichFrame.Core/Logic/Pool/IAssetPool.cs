using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Models;

namespace ImmichFrame.Core.Logic.Pool;

public interface IAssetPool
{
    Task<long> GetAssetCount(CancellationToken ct = default);
    Task<IEnumerable<AssetResponseDto>> GetAssets(int requested, CancellationToken ct = default);

    /// <summary>
    /// The assets that would come next, without using them up. Pools that deal in an order
    /// override it; for random pools any sample is as good as the next one.
    /// </summary>
    Task<IEnumerable<AssetResponseDto>> PeekAssets(int requested, CancellationToken ct = default) =>
        GetAssets(requested, ct);

    protected static async Task<IEnumerable<AssetResponseDto>> WaitAssets(
        int requested,
        Func<CancellationToken, Task<AssetResponseDto?>> supplier,
        CancellationToken? cancellationToken = null)
    {
        //allow up to one minute
        var ct = cancellationToken ?? new CancellationTokenSource(TimeSpan.FromMinutes(1)).Token;

        var itemsRead = new List<AssetResponseDto>(requested > 0 ? requested : 0);

        for (var i = 0; i < requested; i++)
        {
            AssetResponseDto? asset;
            try
            {
                asset = await supplier(ct);
            }
            catch (Exception ex) when (itemsRead.Count > 0 && !ct.IsCancellationRequested && !ex.IsCancellation())
            {
                // The photos in hand are used up already, so they're shown. If the trouble lasts, the
                // next request has nothing in hand and reports it.
                break;
            }

            if (asset != null)
            {
                itemsRead.Add(asset);
            }
            else
            {
                break;
            }
        }

        return itemsRead;
    }
}