using System.Security.Cryptography;
using System.Text;
using ImmichFrame.WebApi.Controllers;
using Microsoft.AspNetCore.Routing;

namespace ImmichFrame.WebApi.Helpers
{
    /// <summary>
    /// Lets a screen that has the frame's secret play videos. A browser can't add the secret to its own
    /// request for a video, but it does send cookies. Right before the page shows a video it asks for
    /// the first bytes, with the secret: that answer brings a cookie, which opens videos only.
    /// </summary>
    public static class VideoCookie
    {
        public static void Give(HttpContext context, string secret)
        {
            var request = context.Request;
            if (!IsForAVideo(request)) return;

            context.Response.Cookies.Append(Name(request), Pass(secret), new CookieOptions
            {
                Path = "/api/Asset",
                HttpOnly = true,
                SameSite = SameSiteMode.Strict,
                Secure = IsHttps(request)
            });
        }

        /// <summary>A secret that is sent decides alone, also when it's wrong.</summary>
        public static bool Opens(HttpRequest request, string secret) =>
            IsForAVideo(request)
            && !request.Headers.ContainsKey("Authorization")
            && CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(request.Cookies[Name(request)] ?? ""),
                Encoding.UTF8.GetBytes(Pass(secret)));

        // With this type the server asks Immich for a video, so the id of a photo gives nothing.
        private static bool IsForAVideo(HttpRequest request) =>
            request.HttpContext.GetEndpoint()?.Metadata.GetMetadata<IRouteNameMetadata>()?.RouteName == nameof(AssetController.GetAsset)
            && request.Query["assetType"] is [var type] && string.Equals(type, "video", StringComparison.OrdinalIgnoreCase);

        // A browser has the same cookies for every port of a machine, so two frames on one would overwrite
        // each other's. And http can't replace a cookie from https: with one name it would be left without.
        private static string Name(HttpRequest request) =>
            $"immichframe-video-{(IsHttps(request) ? "https" : "http")}{request.Host.Port}";

        // Behind a proxy that does the https, only the header tells.
        private static bool IsHttps(HttpRequest request) =>
            request.IsHttps
            || request.Headers["X-Forwarded-Proto"].ToString().StartsWith("https", StringComparison.OrdinalIgnoreCase);

        // Made from the secret, so a new secret makes old cookies worthless.
        private static string Pass(string secret) =>
            Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), "immichframe-video"u8));
    }
}
