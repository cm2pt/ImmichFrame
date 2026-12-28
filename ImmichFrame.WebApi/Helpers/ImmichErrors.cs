using System.Net.Sockets;
using System.Security.Authentication;
using System.Text.RegularExpressions;
using ImmichFrame.Core.Immich;

namespace ImmichFrame.WebApi.Helpers
{
    /// <summary>
    /// Turns what went wrong talking to an Immich server into one plain sentence for the admin
    /// page ("Can't connect to nas:2283. Check the address and that Immich is running."),
    /// instead of the exception's own text.
    /// </summary>
    public static partial class ImmichErrors
    {
        public static string Describe(Exception ex, string? serverUrl)
        {
            var where = Host(serverUrl);
            for (var e = ex; e != null; e = e.InnerException)
            {
                switch (e)
                {
                    case ImmichApiException { StatusCode: 403 } api when MissingPermission().Match(api.Response ?? "") is { Success: true } match:
                        return MissingPermissions([match.Groups[1].Value]);
                    case ImmichApiException { StatusCode: 401 or 403 }:
                        return "Immich didn’t accept the API key. Check that it’s copied in full and still exists in Immich.";
                    case ImmichApiException { StatusCode: 404 }:
                        return NotImmich(serverUrl);
                    case ImmichApiException when IsAlbumGone(e):
                        return AlbumGone;
                    case ImmichApiException { StatusCode: >= 300 and < 400 }:
                        return $"{where} sends on to another address. Enter that one here; often it’s the same with https://.";
                    case ImmichApiException api when api.StatusCode >= 500:
                        return $"Immich at {where} had a problem ({api.StatusCode}). Try again in a moment.";
                    case ImmichApiException api when api.StatusCode == 200:
                        // A 200 the client couldn't read: something else answered (a login page, a proxy).
                        return NotImmich(serverUrl);
                    case AuthenticationException:
                        return $"Can’t make a secure connection to {where}: ImmichFrame doesn’t trust its certificate, or it has no https. On your own network, use its http:// address.";
                    case SocketException { SocketErrorCode: SocketError.HostNotFound or SocketError.NoData or SocketError.TryAgain }:
                        return $"Can’t find {where}. Check the server address.";
                    case SocketException or IOException:
                        return CantConnect(serverUrl);
                    case TaskCanceledException or TimeoutException or OperationCanceledException:
                        return $"{where} didn’t answer in time. Check the address and that Immich is running.";
                    case NotSupportedException or UriFormatException or InvalidOperationException
                        when e.Message.Contains("scheme", StringComparison.OrdinalIgnoreCase)
                             || e.Message.Contains("URI", StringComparison.Ordinal):
                        return "The server address must be a web address, like http://10.0.0.5:2283.";
                }
            }

            return ex is HttpRequestException
                ? CantConnect(serverUrl)
                : $"Couldn’t talk to Immich at {where}. Check the address and that Immich is running.";
        }

        /// <summary>One picked or left-out album that Immich no longer has makes it refuse the whole search.</summary>
        public const string AlbumGone = "An album chosen here is gone from Immich, or no longer shared with this account. Take it off the list to see photos again.";

        public static bool IsAlbumGone(Exception ex) =>
            ex is ImmichApiException { StatusCode: 400 } api && api.Response?.Contains("album.read") == true;

        private static string CantConnect(string? serverUrl) =>
            Uri.TryCreate(serverUrl, UriKind.Absolute, out var uri) && uri.IsLoopback
                ? $"Can’t connect to {Host(serverUrl)}. Check that Immich is running. In Docker, {uri.Host} is ImmichFrame itself: use the address you open Immich with on another device."
                : $"Can’t connect to {Host(serverUrl)}. Check the address and that Immich is running.";

        public static string NotImmich(string? serverUrl) =>
            // Copied from the browser with Immich open, it ends in one of its pages (…/photos).
            Uri.TryCreate(serverUrl, UriKind.Absolute, out var uri) && uri.AbsolutePath.Length > 1
                ? $"Immich isn’t at that exact address. Enter only its first part, {uri.Scheme}://{Host(serverUrl)}."
                : $"{Host(serverUrl)} answered, but it isn’t an Immich server. Check the address; Immich usually listens on port 2283.";

        /// <summary>A key Immich knows, but that isn't allowed to do what's needed.</summary>
        public static string MissingPermissions(IReadOnlyList<string> names) => names.Count == 1
            ? $"The API key is missing the permission {names[0]}. Add it in Immich, under Account Settings → API Keys."
            : $"The API key is missing the permissions {string.Join(", ", names.SkipLast(1))} and {names[^1]}. Add them in Immich, under Account Settings → API Keys.";

        [GeneratedRegex(@"Missing required permission: ([\w.]+)")]
        private static partial Regex MissingPermission();

        /// <summary>
        /// An account's settings that can't be used as they are (no key, an unreadable key file),
        /// in the admin page's words rather than the config validator's. A key file problem is
        /// always <see cref="KeyFile.Problem"/>: never whether the file exists, nor .NET's text.
        /// </summary>
        public static string DescribeSettings(Exception ex) => ex switch
        {
            KeyFileException => KeyFile.Problem,
            _ when ex.Message.StartsWith("Either ApiKey or ApiKeyFile", StringComparison.Ordinal) =>
                "Enter an API key, or choose Use a key file instead and give its path.",
            _ when ex.Message.StartsWith("Cannot specify both", StringComparison.Ordinal) =>
                "Use an API key or a key file, not both.",
            _ => ex.Message
        };

        /// <summary>The address as people type it ("immich:2283"), or the raw text if it doesn't parse.</summary>
        private static string Host(string? serverUrl)
        {
            if (string.IsNullOrWhiteSpace(serverUrl)) return "the server";
            return Uri.TryCreate(serverUrl, UriKind.Absolute, out var uri) && !string.IsNullOrEmpty(uri.Host)
                ? uri.IsDefaultPort ? uri.Host : $"{uri.Host}:{uri.Port}"
                : serverUrl;
        }
    }
}
