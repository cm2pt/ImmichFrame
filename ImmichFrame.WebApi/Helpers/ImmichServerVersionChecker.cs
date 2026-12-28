using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Immich;
using ImmichFrame.Core.Immich.Client.Models;
using ImmichFrame.Core.Interfaces;

namespace ImmichFrame.WebApi.Helpers
{
    /// <param name="Message">For people: one plain sentence.</param>
    /// <param name="Detail">For the log: the underlying error, when there was one.</param>
    /// <param name="Note">For people: worth knowing although the check passed. Null when there's nothing.</param>
    public record AccountCheckResult(bool Success, string Message, string? Version, string? Detail = null, string? Note = null);

    public static class ImmichServerVersionChecker
    {
        private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(5);

        /// <summary>The newest major version of Immich this version of ImmichFrame was made for.</summary>
        private const int NewestKnownMajorVersion = 4;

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
                // Both at once: one that stays away mustn't use up the other's time.
                var askedVersion = immichApi.GetServerVersionAsync(cts.Token);
                var key = await AskAboutKey(immichApi, account.ImmichServerUrl, cts.Token);
                ImmichServerVersion? version = null;
                try
                {
                    version = await askedVersion;
                }
                catch (Exception) when (key.FromImmich)
                {
                    // Something in between hides the version. The photos don't need it.
                }

                if (version?.TooOld(account.ImmichServerUrl) is { } tooOld)
                {
                    return new AccountCheckResult(false, tooOld, version.ToString());
                }

                // Not refused: a frame that still works shouldn't be stopped.
                var note = version == null
                    ? $"Couldn’t read the version of this Immich. ImmichFrame needs {ImmichVersions.Oldest} or newer."
                    : version.Major > NewestKnownMajorVersion
                        ? $"This version of ImmichFrame was made for Immich {ImmichVersions.OldestMajor} and {NewestKnownMajorVersion}. Some things may not work with Immich {version} yet. Check for a newer ImmichFrame."
                        : null;

                if (key.Problem is { } problem)
                {
                    return new AccountCheckResult(false, problem, version?.ToString(), $"{account.ImmichServerUrl}: {problem}", note);
                }

                return new AccountCheckResult(true,
                    $"Immich server {account.ImmichServerUrl} is running{(version == null ? "" : $" v{version}")}", version?.ToString(), Note: note);
            }
            catch (Exception ex)
            {
                // Immich tells anyone its version: whoever refuses it isn't Immich, and it isn't about the key.
                var message = ex is ImmichApiException { StatusCode: 401 or 403 }
                    ? ImmichErrors.NotImmich(account.ImmichServerUrl)
                    : ImmichErrors.Describe(ex, account.ImmichServerUrl);
                return new AccountCheckResult(false, message, null,
                    $"Could not determine Immich server version for {account.ImmichServerUrl}: {ex.Message}");
            }
        }

        /// <summary>
        /// Why no photo can show: this Immich is too old, its key isn't allowed enough, or it isn't
        /// Immich. Null when neither is so, and when there's no clear answer (a proxy in between).
        /// </summary>
        public static async Task<string?> PhotoProblem(IImmichApi immichApi, string serverUrl, CancellationToken cancellationToken)
        {
            // Its own limit: an answer that stays away mustn't use up the caller's time.
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            limit.CancelAfter(RequestTimeout);
            var asked = AskAboutKey(immichApi, serverUrl, limit.Token);
            var isImmich = true;
            try
            {
                if ((await immichApi.GetServerVersionAsync(limit.Token)).TooOld(serverUrl) is { } tooOld) return tooOld;
            }
            catch (Exception ex)
            {
                // Hidden by something in between, or another app's answer. The key may still tell.
                isImmich = ex is not ImmichApiException { StatusCode: 200 or 401 };
            }

            var key = await asked;
            return isImmich || key.FromImmich ? key.Problem : ImmichErrors.NotImmich(serverUrl);
        }

        /// <summary>No photo can show without these; the rest only fill lists, captions and memories.</summary>
        private static readonly (Permission Permission, string Name)[] NeededForPhotos =
        [
            (Permission.AssetRead, "asset.read"),
            (Permission.AssetStatistics, "asset.statistics"),
            (Permission.AssetView, "asset.view")
        ];

        /// <summary>
        /// Why no photo can show with this key: Immich doesn't know it, or it isn't allowed enough.
        /// Null when it's fine, and when there's no clear answer (a proxy in between).
        /// </summary>
        private static async Task<(bool FromImmich, string? Problem)> AskAboutKey(IImmichApi immichApi, string serverUrl, CancellationToken cancellationToken)
        {
            try
            {
                var allowed = await immichApi.GetMyPermissionsAsync(cancellationToken);
                var missing = allowed.Contains(Permission.All) ? [] : NeededForPhotos.Where(p => !allowed.Contains(p.Permission)).Select(p => p.Name).ToList();
                return (true, missing.Count == 0 ? null : ImmichErrors.MissingPermissions(missing));
            }
            catch (ImmichApiException ex) when (ex.StatusCode == 401)
            {
                // Another app may want a sign-in too, in other words than Immich's.
                return (ex.Response?.Contains("Invalid API key") == true, ImmichErrors.Describe(ex, serverUrl));
            }
            catch (Exception)
            {
                return (false, null);
            }
        }

        /// <summary>
        /// Checks and logs the version of every configured Immich server.
        /// </summary>
        /// <returns>
        /// <c>true</c> only if every configured Immich server was reachable and reported a version of
        /// v<see cref="ImmichVersions.Oldest"/> or newer.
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

                if (result.Note != null) logger.LogWarning("{Message}", result.Note);
            }

            return results.All(r => r.Success);
        }
    }
}
