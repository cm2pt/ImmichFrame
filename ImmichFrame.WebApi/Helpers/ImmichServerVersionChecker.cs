using ImmichFrame.Core.Api;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;

namespace ImmichFrame.WebApi.Helpers
{
    /// <param name="Message">For people: one plain sentence.</param>
    /// <param name="Detail">For the log: the underlying error, when there was one.</param>
    public record AccountCheckResult(bool Success, string Message, string? Version, string? Detail = null);

    public static class ImmichServerVersionChecker
    {
        private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(5);

        /// <summary>
        /// The minimum Immich server version supported by this version of ImmichFrame.
        /// </summary>
        public const int MinimumSupportedMajorVersion = 3;
        public const int MinimumSupportedMinorVersion = 3;
        public const int MinimumSupportedPatchVersion = 0;

        public static readonly Version MinimumSupportedVersion = new(
            MinimumSupportedMajorVersion,
            MinimumSupportedMinorVersion,
            MinimumSupportedPatchVersion);

        /// <summary>
        /// Checks a single account: is the Immich server reachable and running a supported version, and
        /// does it know the API key?
        /// </summary>
        public static async Task<AccountCheckResult> CheckAccount(IAccountSettings account, IHttpClientFactory httpClientFactory)
        {
            try
            {
                var immichApi = httpClientFactory.CreateImmichApi(account.ImmichServerUrl, account.ApiKey);

                using var cts = new CancellationTokenSource(RequestTimeout);
                var version = await immichApi.GetServerVersionAsync(cts.Token);
                var versionString = $"{version.Major}.{version.Minor}.{version.Patch}";

                if (!IsSupported(version))
                {
                    return new AccountCheckResult(false,
                        $"Immich server {account.ImmichServerUrl} is running v{versionString}, but this version of ImmichFrame requires Immich v{MinimumSupportedVersion} or newer. Please update your Immich server.",
                        versionString);
                }

                // The version is public, so it says nothing about the key.
                if (await KeyRejected(immichApi, cts.Token) is { } rejected)
                {
                    return new AccountCheckResult(false, ImmichErrors.Describe(rejected, account.ImmichServerUrl), versionString,
                        $"Immich server {account.ImmichServerUrl} did not accept the API key (401)");
                }

                return new AccountCheckResult(true,
                    $"Immich server {account.ImmichServerUrl} is running v{versionString}", versionString);
            }
            catch (Exception ex)
            {
                return new AccountCheckResult(false, ImmichErrors.Describe(ex, account.ImmichServerUrl), null,
                    $"Could not determine Immich server version for {account.ImmichServerUrl}: {ex.Message}");
            }
        }

        /// <summary>
        /// Asks for one photo, as the slideshow does (asset.read), so a key limited to the frame's own
        /// permissions passes. Only a 401 means that Immich doesn't know the key: a 403 is a key it does
        /// know, and any other failure says nothing about it.
        /// </summary>
        private static async Task<ApiException?> KeyRejected(ImmichApi immichApi, CancellationToken cancellationToken)
        {
            try
            {
                await immichApi.SearchAssetsAsync(null, null, new MetadataSearchDto { Page = 1, Size = 1 }, cancellationToken);
                return null;
            }
            catch (ApiException ex) when (ex.StatusCode == 401)
            {
                return ex;
            }
            catch (Exception)
            {
                return null;
            }
        }

        /// <summary>
        /// Checks and logs the version of every configured Immich server.
        /// </summary>
        /// <returns>
        /// <c>true</c> only if every configured Immich server was reachable and reported a version of
        /// v<see cref="MinimumSupportedVersion"/> or newer.
        /// </returns>
        public static async Task<bool> CheckServerVersions(IServiceProvider services, ILogger logger)
        {
            IEnumerable<IAccountSettings> accounts;
            try
            {
                accounts = services.GetRequiredService<IServerSettings>().Accounts;
            }
            catch (Exception ex)
            {
                logger.LogCritical("Could not check Immich server versions, config could not be loaded: {Message}", ex.Message);
                return false;
            }

            var httpClientFactory = services.GetRequiredService<IHttpClientFactory>();

            // In parallel: one unreachable server must not add its timeout to all the others
            var results = await Task.WhenAll(accounts.Select(account => CheckAccount(account, httpClientFactory)));

            foreach (var result in results)
            {
                if (result.Success)
                {
                    logger.LogInformation("{Message}", result.Message);
                }
                else
                {
                    logger.LogCritical("{Message}", result.Detail ?? result.Message);
                }
            }

            return results.All(r => r.Success);
        }

        private static bool IsSupported(ServerVersionResponseDto version)
        {
            var numeric = new Version((int)version.Major, (int)version.Minor, (int)version.Patch);
            if (numeric == MinimumSupportedVersion && version.Prerelease != null)
                return false;

            return numeric >= MinimumSupportedVersion;
        }
    }
}
