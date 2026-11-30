using System.Net.Sockets;
using ImmichFrame.Core.Api;

namespace ImmichFrame.WebApi.Helpers
{
    /// <summary>
    /// Turns what went wrong talking to an Immich server into one plain sentence for the admin
    /// page ("Can't connect to immich:2283. Check the address and that Immich is running."),
    /// instead of the exception's own text.
    /// </summary>
    public static class ImmichErrors
    {
        public static string Describe(Exception ex, string? serverUrl)
        {
            var where = Host(serverUrl);
            for (var e = ex; e != null; e = e.InnerException)
            {
                switch (e)
                {
                    case ApiException { StatusCode: 401 or 403 }:
                        return "Immich didn’t accept the API key. Check that it’s copied in full and still exists in Immich.";
                    case ApiException { StatusCode: 404 }:
                        return $"{where} answered, but it isn’t an Immich server. Check the address; Immich usually listens on port 2283.";
                    case ApiException api when api.StatusCode >= 500:
                        return $"Immich at {where} had a problem ({api.StatusCode}). Try again in a moment.";
                    case ApiException api when api.StatusCode == 200:
                        // A 200 the client couldn't read: something else answered (a login page, a proxy).
                        return $"{where} answered, but it isn’t an Immich server. Check the address; Immich usually listens on port 2283.";
                    case SocketException { SocketErrorCode: SocketError.HostNotFound or SocketError.NoData or SocketError.TryAgain }:
                        return $"Can’t find {where}. Check the server address.";
                    case SocketException:
                        return $"Can’t connect to {where}. Check the address and that Immich is running.";
                    case TaskCanceledException or TimeoutException or OperationCanceledException:
                        return $"{where} didn’t answer in time. Check the address and that Immich is running.";
                    case NotSupportedException or UriFormatException or InvalidOperationException
                        when e.Message.Contains("scheme", StringComparison.OrdinalIgnoreCase)
                             || e.Message.Contains("URI", StringComparison.Ordinal):
                        return "The server address must be a web address, like http://immich:2283.";
                }
            }

            return ex is HttpRequestException
                ? $"Can’t connect to {where}. Check the address and that Immich is running."
                : $"Couldn’t talk to Immich at {where}: {ex.Message}";
        }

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
