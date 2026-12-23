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
        /// Checks a single account: is the Immich server reachable and running a supported version,
        /// and can photos be shown with the API key?
        /// </summary>
        public static async Task<AccountCheckResult> CheckAccount(IAccountSettings account, IHttpClientFactory httpClientFactory)
        {
            try
            {
                var httpClient = httpClientFactory.CreateClient(ImmichApiHttpClientExtensions.ImmichApiAccountClient);
                httpClient.UseApiKey(account.ApiKey);
                var immichApi = new ImmichApi(account.ImmichServerUrl, httpClient);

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
                if (await KeyProblem(immichApi, account.ImmichServerUrl, cts.Token) is { } problem)
                {
                    return new AccountCheckResult(false, problem, versionString, $"{account.ImmichServerUrl}: {problem}");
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

        /// <summary>No photo can show without these; the rest only fill lists, captions and memories.</summary>
        private static readonly (Permission Permission, string Name)[] NeededForPhotos =
        [
            (Permission.Asset_read, "asset.read"),
            (Permission.Asset_statistics, "asset.statistics"),
            (Permission.Asset_view, "asset.view")
        ];

        /// <summary>
        /// Why no photo can show with this key: Immich doesn't know it, or it isn't allowed enough.
        /// Null when it's fine, and when Immich gives no clear answer (a proxy in between, or a
        /// permission this version doesn't know).
        /// </summary>
        public static async Task<string?> KeyProblem(ImmichApi immichApi, string serverUrl, CancellationToken cancellationToken)
        {
            try
            {
                var allowed = (await immichApi.GetMyApiKeyAsync(cancellationToken)).Permissions;
                if (allowed.Contains(Permission.All)) return null;

                var missing = NeededForPhotos.Where(p => !allowed.Contains(p.Permission)).Select(p => p.Name).ToList();
                return missing.Count == 0 ? null : ImmichErrors.MissingPermissions(missing);
            }
            catch (ApiException ex) when (ex.StatusCode == 401)
            {
                return ImmichErrors.Describe(ex, serverUrl);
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
