using ImmichFrame.Core.Exceptions;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Immich;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Models;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.WebApi.Models;
using ImmichFrame.WebApi.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using AssetMediaSize = ImmichFrame.Core.Immich.Client.Models.AssetMediaSize;

namespace ImmichFrame.WebApi.Controllers
{
    public class AdminStatusDto
    {
        /// <summary>What the admin UI should show.</summary>
        public AdminUiState State { get; set; } = AdminUiState.Disabled;
    }

    public class AdminSetupDto
    {
        public string AdminPassword { get; set; } = string.Empty;
    }

    public class SettingsUpdateResultDto
    {
        public List<string> Warnings { get; set; } = new();

        /// <summary>The settings as saved, as GET would return them now (keys as placeholders).</summary>
        public ServerSettings? Settings { get; set; }
    }

    public class AccountTestResultDto
    {
        public bool Success { get; set; }
        public string Message { get; set; } = string.Empty;
        public string? Version { get; set; }

        /// <summary>Worth knowing although it's connected, such as an Immich newer than this version was made for.</summary>
        public string? Note { get; set; }
    }

    public class AdminInfoDto
    {
        public string Version { get; set; } = string.Empty;

        /// <summary>
        /// The admin password comes from IMMICHFRAME_ADMIN_PASSWORD, so changing it in the
        /// admin UI has no effect.
        /// </summary>
        public bool PasswordFromEnvironment { get; set; }
    }

    public class ScreenRenameDto
    {
        public string? Name { get; set; }
    }

    public class AdminPreviewAssetDto
    {
        public Guid Id { get; set; }
        public string? FileName { get; set; }
        public DateTime? TakenAt { get; set; }
        public string? City { get; set; }
        public string? State { get; set; }
        public string? Country { get; set; }
        public List<PersonResponseDto> People { get; set; } = new();
        /// <summary>The photo's own caption and tags, so the preview shows real text.</summary>
        public string? Description { get; set; }
        public List<string> Tags { get; set; } = new();
        public string Type { get; set; } = string.Empty;
        /// <summary>The size as shown, after the EXIF orientation, so the preview pairs portraits as the frame does.</summary>
        public long? Width { get; set; }
        public long? Height { get; set; }
    }

    [ApiController]
    [Route("api/[controller]")]
    [Authorize(AuthenticationSchemes = ImmichFrameAdminAuthenticationHandler.SchemeName)]
    public class AdminController : ControllerBase
    {
        private readonly ILogger<AdminController> _logger;
        private readonly SettingsService _settingsService;
        private readonly AdminAuthService _adminAuthService;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly ScreenRegistry _screenRegistry;
        private readonly IImmichFrameLogic _logic;

        /// <summary>Most assets the "Up next" preview returns.</summary>
        public const int MaxPreviewCount = 12;

        public AdminController(ILogger<AdminController> logger, SettingsService settingsService,
            AdminAuthService adminAuthService, IHttpClientFactory httpClientFactory,
            ScreenRegistry screenRegistry, IImmichFrameLogic logic)
        {
            _logger = logger;
            _settingsService = settingsService;
            _adminAuthService = adminAuthService;
            _httpClientFactory = httpClientFactory;
            _screenRegistry = screenRegistry;
            _logic = logic;
        }

        [HttpGet("Status", Name = "GetAdminStatus")]
        [AllowAnonymous]
        [AllowWhenFileManaged]
        public AdminStatusDto GetStatus()
        {
            return new AdminStatusDto { State = _adminAuthService.State };
        }

        /// <summary>
        /// Claims an unconfigured instance by setting the admin password. Anonymous on
        /// purpose: without it a fresh install has no way into the admin UI. Closes for
        /// good as soon as a password exists, from either the environment or the database.
        /// Any settings imported from a config file are preserved.
        /// </summary>
        [HttpPost("Setup", Name = "SetupAdmin")]
        [AllowAnonymous]
        [ProducesResponseType(typeof(SettingsUpdateResultDto), StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
        public async Task<ActionResult<SettingsUpdateResultDto>> Setup([FromBody] AdminSetupDto setup)
        {
            if (string.IsNullOrWhiteSpace(setup.AdminPassword))
            {
                return Problem(detail: "An admin password is required.", statusCode: StatusCodes.Status400BadRequest);
            }

            SetupResult result;
            try
            {
                result = await _settingsService.TryClaimSetupAsync(
                    setup.AdminPassword, () => _adminAuthService.SetupRequired);
            }
            catch (SettingsNotValidException ex)
            {
                _logger.LogWarning("Rejected setup: {message}", ex.Message);
                return Problem(detail: ex.Message, statusCode: StatusCodes.Status400BadRequest);
            }

            if (result == SetupResult.AlreadyClaimed)
            {
                return Problem(detail: "ImmichFrame is already configured.", statusCode: StatusCodes.Status409Conflict);
            }

            _logger.LogInformation("Admin password set through onboarding.");
            return Ok(new SettingsUpdateResultDto());
        }

        /// <summary>
        /// The settings for editing. Immich API keys and the weather key come as placeholders
        /// ("saved-key:…"), never as the keys themselves; a save that sends a placeholder back
        /// keeps that key, and only for the same server (<see cref="SettingsService.ResolveAccountKey"/>,
        /// <see cref="SettingsService.ResolveWeatherKey"/>). The frame secret stays readable: the
        /// page shows it to set up screens.
        /// </summary>
        [HttpGet("Settings", Name = "GetAdminSettings")]
        public ServerSettings GetSettings()
        {
            // Secrets in the body: keep them out of browser and proxy caches.
            Response.Headers.CacheControl = "no-store";
            Response.Headers.ETag = $"\"{_settingsService.CurrentVersion}\"";
            return _settingsService.GetSettingsForAdmin();
        }

        [HttpPut("Settings", Name = "UpdateAdminSettings")]
        [ProducesResponseType(typeof(SettingsUpdateResultDto), StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
        public async Task<ActionResult<SettingsUpdateResultDto>> UpdateSettings([FromBody] ServerSettings settings)
        {
            if (!TryGetExpectedVersion(out var expected)) return UnreadableIfMatch();

            var before = _settingsService.Current;
            SettingsSaveResult saved;
            try
            {
                saved = await _settingsService.UpdateAsync(settings, expected);
            }
            catch (SettingsNotValidException ex)
            {
                _logger.LogWarning("Rejected settings update: {message}", ex.Message);
                return Problem(detail: ex.Message, statusCode: StatusCodes.Status400BadRequest);
            }
            catch (SettingsConflictException ex)
            {
                return ChangedSomewhereElse(ex);
            }
            // The version this save wrote, not whatever is current by now: another save may have
            // landed since, and the page must not take that one's version as its own.
            Response.Headers.ETag = $"\"{saved.Version}\"";

            return Ok(new SettingsUpdateResultDto
            {
                Warnings = await WarningsFor(saved.Settings, before),
                Settings = saved.ForAdmin
            });
        }

        [HttpPost("Settings/TestAccount", Name = "TestAccount")]
        [ProducesResponseType(typeof(AccountTestResultDto), StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
        public async Task<ActionResult<AccountTestResultDto>> TestAccount([FromBody] ServerAccountSettings account)
        {
            var (problem, refused) = await PrepareAccountAsync(account);
            if (refused != null) return refused;
            if (problem != null)
            {
                return new AccountTestResultDto { Success = false, Message = problem };
            }

            var check = await ImmichServerVersionChecker.CheckAccount(account, _httpClientFactory);
            if (!check.Success) _logger.LogWarning("{message}", check.Detail ?? check.Message);
            return new AccountTestResultDto { Success = check.Success, Message = check.Message, Version = check.Version, Note = check.Note };
        }

        [HttpGet("Info", Name = "GetAdminInfo")]
        public AdminInfoDto GetInfo()
        {
            return new AdminInfoDto
            {
                Version = System.Reflection.Assembly.GetExecutingAssembly().GetName().Version?.ToString() ?? "unknown",
                PasswordFromEnvironment = _adminAuthService.PasswordFromEnvironment
            };
        }

        /// <summary>
        /// What an account can pick from: albums, named people and tags, plus photo counts. Takes
        /// the account settings in the body, so it works for an account that isn't saved yet.
        /// </summary>
        [HttpPost("Library", Name = "GetAccountLibrary")]
        [ProducesResponseType(typeof(AccountLibraryDto), StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
        public async Task<ActionResult<AccountLibraryDto>> GetAccountLibrary([FromBody] ServerAccountSettings account)
        {
            var (problem, refused) = await PrepareAccountAsync(account);
            if (refused != null) return refused;
            if (problem != null)
            {
                return new AccountLibraryDto { Success = false, Message = problem };
            }

            return await ImmichAccountLibrary.Load(account, _httpClientFactory);
        }

        /// <summary>
        /// How many photos these account settings draw from (memories aside), for the live count
        /// under Include. Takes the settings in the body, so unsaved changes count.
        /// </summary>
        [HttpPost("Library/Count", Name = "CountMatchingAssets")]
        [ProducesResponseType(typeof(MatchingCountDto), StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
        public async Task<ActionResult<MatchingCountDto>> CountMatchingAssets([FromBody] ServerAccountSettings account)
        {
            var (problem, refused) = await PrepareAccountAsync(account);
            if (refused != null) return refused;
            if (problem != null)
            {
                return new MatchingCountDto { Message = problem };
            }

            return await ImmichAccountLibrary.CountMatching(account, _httpClientFactory);
        }

        /// <summary>
        /// Readies an account the page sent for a request to its server: the saved key behind a
        /// placeholder, or the key file's content. Returns nothing when it's ready; otherwise the
        /// problem in words, shown at the account, or a 400 when the placeholder's key may not be
        /// used here at all (saved for another server, or no longer saved): a saved key only ever
        /// goes to the server it was saved for.
        /// </summary>
        private async Task<(string? Problem, ActionResult? Refused)> PrepareAccountAsync(ServerAccountSettings account)
        {
            try
            {
                account.ApiKey = await _settingsService.ResolveAccountKeyAsync(account.ApiKey, account.ImmichServerUrl);
            }
            catch (SettingsNotValidException ex)
            {
                return (null, Problem(detail: ex.Message, statusCode: StatusCodes.Status400BadRequest));
            }

            try
            {
                if (!string.IsNullOrWhiteSpace(account.ApiKeyFile) && !await _settingsService.MayUseKeyFileAsync(account.ApiKeyFile))
                    throw new KeyFileException(account.ApiKeyFile);
                account.ValidateAndInitialize(); // reads ApiKeyFile if given
            }
            catch (Exception ex)
            {
                if (ex is KeyFileException keyFile)
                {
                    KeyFile.LogProblem(_logger, Microsoft.Extensions.Logging.LogLevel.Warning, string.IsNullOrWhiteSpace(account.Name) ? account.ImmichServerUrl : account.Name, keyFile.Path);
                }

                return (ImmichErrors.DescribeSettings(ex), null);
            }

            // The key travels in a request header, which can't hold a line break.
            return KeyFile.IsJustAKey(account.ApiKey)
                ? (null, null)
                : ("An API key has no spaces or line breaks. Check that it’s copied in full, and nothing else.", null);
        }

        /// <summary>The place name the frame will show for a weather location (unsaved values work).</summary>
        [HttpPost("Weather/Place", Name = "GetWeatherPlace")]
        [ProducesResponseType(typeof(WeatherPlaceDto), StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
        public async Task<ActionResult<WeatherPlaceDto>> GetWeatherPlace([FromBody] WeatherPlaceRequestDto request)
        {
            var (key, refused) = await WeatherKeyAsync(request.ApiKey);
            if (refused != null) return refused;
            request.ApiKey = key;
            return await WeatherPlace.Lookup(request);
        }

        [HttpPost("Weather/Search", Name = "SearchWeatherPlaces")]
        [ProducesResponseType(typeof(WeatherSearchDto), StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
        public async Task<ActionResult<WeatherSearchDto>> SearchWeatherPlaces([FromBody] WeatherSearchRequestDto request)
        {
            var (key, refused) = await WeatherKeyAsync(request.ApiKey);
            if (refused != null) return refused;
            request.ApiKey = key;
            return await WeatherPlace.Search(_httpClientFactory.CreateClient(WeatherPlace.HttpClientName), request);
        }

        /// <summary>The weather key to use, or a 400 for a placeholder that isn't a saved weather
        /// key (only that one goes to OpenWeatherMap).</summary>
        private async Task<(string? Key, ActionResult? Refused)> WeatherKeyAsync(string? sent)
        {
            var key = await _settingsService.ResolveWeatherKeyAsync(sent);
            return (key, key == null && sent != null
                ? Problem(detail: SettingsService.WeatherKeyChangedMessage, statusCode: StatusCodes.Status400BadRequest)
                : null);
        }

        /// <summary>
        /// Loads a calendar link as the frame would: whether it's a calendar, its name, and its events
        /// for the days asked (unsaved links work, so a calendar is checked before it's added).
        /// </summary>
        [HttpPost("Calendars/Check", Name = "CheckCalendar")]
        [ProducesResponseType(typeof(CalendarCheckDto), StatusCodes.Status200OK)]
        public async Task<ActionResult<CalendarCheckDto>> CheckCalendar([FromBody] CalendarCheckRequestDto request)
        {
            return await CalendarCheck.Check(_httpClientFactory.CreateClient(CalendarCheck.HttpClientName), request, HttpContext.RequestAborted);
        }

        [HttpGet("Screens", Name = "GetScreens")]
        public async Task<IReadOnlyList<ScreenDto>> GetScreens()
        {
            return await _screenRegistry.GetScreensAsync();
        }

        // Screen ids are chosen by the screen (?client=Kitchen/Left, "..", "50%"), so they travel in
        // the query string: a path segment would be normalised ("..") or decoded twice ("%").
        [HttpPut("Screens/Name", Name = "RenameScreen")]
        [ProducesResponseType(StatusCodes.Status204NoContent)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
        public async Task<IActionResult> RenameScreen([FromQuery] string clientIdentifier, [FromBody] ScreenRenameDto rename)
        {
            // Compared as it will be stored (cleaned, at most 40 characters). Two screens with one name
            // can't be told apart (in the list, in "Forget …?"), and "Unnamed …" is how a screen
            // without a name is listed, so neither is a name of its own.
            var name = ScreenRegistry.Truncate(SettingsService.CleanName(rename.Name), ScreenRegistry.MaxNameLength) ?? "";
            var key = SettingsService.NameKey(name);
            if (ScreenRegistry.IsReservedName(name))
            {
                return Problem(detail: "Names starting with “Unnamed” are reserved. Choose a different name.", statusCode: StatusCodes.Status409Conflict);
            }
            var taken = key.Length == 0 ? null : (await _screenRegistry.GetScreensAsync()).FirstOrDefault(s =>
                s.ClientIdentifier != clientIdentifier && SettingsService.NameKey(s.Name) == key);
            if (taken != null)
            {
                return Problem(detail: $"“{SettingsService.CleanName(taken.Name)}” is already used by another screen. Choose a different name.", statusCode: StatusCodes.Status409Conflict);
            }
            return await _screenRegistry.RenameAsync(clientIdentifier, name) ? NoContent() : NotFound();
        }

        [HttpDelete("Screens", Name = "ForgetScreen")]
        [ProducesResponseType(StatusCodes.Status204NoContent)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<IActionResult> ForgetScreen([FromQuery] string clientIdentifier)
        {
            return await _screenRegistry.ForgetAsync(clientIdentifier) ? NoContent() : NotFound();
        }

        /// <summary>Screens turned away in the past week for a wrong or missing frame secret, newest first.</summary>
        [HttpGet("Screens/Rejected", Name = "GetRejectedScreens")]
        public async Task<IReadOnlyList<RejectedScreenDto>> GetRejectedScreens()
        {
            return await _screenRegistry.GetRejectedAsync();
        }

        [HttpDelete("Screens/Rejected", Name = "DismissRejectedScreen")]
        [ProducesResponseType(StatusCodes.Status204NoContent)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public IActionResult DismissRejectedScreen([FromQuery] string clientIdentifier)
        {
            return _screenRegistry.DismissRejected(clientIdentifier) ? NoContent() : NotFound();
        }

        /// <summary>The current settings version and the kept previous ones, newest first.</summary>
        [HttpGet("Settings/History", Name = "GetSettingsHistory")]
        public async Task<List<SettingsHistoryEntryDto>> GetSettingsHistory()
        {
            return await _settingsService.GetHistoryAsync();
        }

        /// <summary>Deletes the previous versions, with the API keys and passwords they hold. The
        /// current settings stay.</summary>
        [HttpDelete("Settings/History", Name = "ClearSettingsHistory")]
        [ProducesResponseType(StatusCodes.Status204NoContent)]
        public async Task<IActionResult> ClearSettingsHistory()
        {
            await _settingsService.ClearHistoryAsync();
            return NoContent();
        }

        /// <summary>
        /// Makes a previous version current again. This is a new save, so it can be undone in turn.
        /// The admin password is kept as it is now.
        /// </summary>
        [HttpPost("Settings/History/{version:long}/Restore", Name = "RestoreSettingsVersion")]
        [ProducesResponseType(typeof(SettingsUpdateResultDto), StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
        public async Task<ActionResult<SettingsUpdateResultDto>> RestoreSettingsVersion(long version)
        {
            if (!TryGetExpectedVersion(out var expected)) return UnreadableIfMatch();

            var before = _settingsService.Current;
            SettingsSaveResult? restored;
            try
            {
                restored = await _settingsService.RestoreAsync(version, expected);
            }
            catch (SettingsConflictException ex)
            {
                return ChangedSomewhereElse(ex);
            }
            catch (SettingsNotValidException ex)
            {
                _logger.LogWarning("Rejected restoring settings version {version}: {message}", version, ex.Message);
                return Problem(detail: ex.Message, statusCode: StatusCodes.Status400BadRequest);
            }

            if (restored == null)
            {
                return Problem(detail: $"Settings version {version} is not in the history.", statusCode: StatusCodes.Status404NotFound);
            }

            Response.Headers.ETag = $"\"{restored.Version}\"";
            return Ok(new SettingsUpdateResultDto
            {
                Warnings = await WarningsFor(restored.Settings, before),
                Settings = restored.ForAdmin
            });
        }

        /// <summary>
        /// A sample of what the frame shows next, drawn from the same pool as the slideshow. In
        /// the ordered slideshows it is exactly what comes next, and looking doesn't use it up.
        /// </summary>
        [HttpGet("Preview", Name = "GetAdminPreview")]
        [ProducesResponseType(typeof(List<AdminPreviewAssetDto>), StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status502BadGateway)]
        public async Task<ActionResult<List<AdminPreviewAssetDto>>> GetAdminPreview(int count = 4)
        {
            count = ClampPreviewCount(count);
            List<AssetResponseDto> assets;
            try
            {
                assets = (await _logic.PeekAssets()).ToList();
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // Immich didn't answer (or refused): a gateway problem, not a fault here.
                _logger.LogWarning(ex, "Admin preview: Immich couldn't be read");
                return Problem(
                    detail: ex is ImmichTooOldException ? ImmichProblemsAttribute.TooOldMessage
                        : ImmichErrors.IsAlbumGone(ex) ? ImmichProblemsAttribute.AlbumGoneMessage
                        : ImmichProblemsAttribute.UnreachableMessage,
                    statusCode: StatusCodes.Status502BadGateway);
            }
            return assets
                .DistinctBy(a => a.Id)
                .Take(count)
                .Select(ToPreview)
                .ToList();
        }

        /// <summary>What the preview needs of a photo: the same fields the frame's captions use.</summary>
        internal static AdminPreviewAssetDto ToPreview(AssetResponseDto a) => new()
        {
            Id = a.Id,
            FileName = a.OriginalFileName,
            TakenAt = a.LocalDateTime == default ? null : a.LocalDateTime.DateTime,
            City = a.ExifInfo?.City,
            State = a.ExifInfo?.State,
            Country = a.ExifInfo?.Country,
            People = (a.People ?? new List<PersonResponseDto>())
                .Where(p => !string.IsNullOrWhiteSpace(p.Name))
                .ToList(),
            Description = string.IsNullOrWhiteSpace(a.ExifInfo?.Description) ? null : a.ExifInfo.Description,
            Tags = (a.Tags ?? new List<TagResponseDto>())
                .Select(t => t.Name)
                .Where(n => !string.IsNullOrWhiteSpace(n))
                .ToList(),
            Type = a.Type.ToString(),
            Width = Turned(a.ExifInfo) ? a.ExifInfo?.ExifImageHeight : a.ExifInfo?.ExifImageWidth,
            Height = Turned(a.ExifInfo) ? a.ExifInfo?.ExifImageWidth : a.ExifInfo?.ExifImageHeight
        };

        // EXIF orientations 5–8 turn the picture a quarter: its width is the stored height (the
        // frame's isPortrait does the same).
        private static bool Turned(ExifResponseDto? exif) =>
            int.TryParse(exif?.Orientation, out var o) && o is >= 5 and <= 8;

        /// <summary>
        /// One line per distinct problem, naming the accounts it affects ("Family and Grandma: Can’t
        /// connect to …"), instead of the same sentence once per account. An account that wasn't
        /// checked has none.
        /// </summary>
        internal static List<string> AccountWarnings(IEnumerable<IAccountSettings> accounts, AccountCheckResult?[] checks) =>
            accounts.Zip(checks, (account, check) => (account, check))
                .Select((pair, i) => (pair.account, pair.check, i))
                .Where(x => x.check is { Success: false })
                .GroupBy(x => x.check!.Message)
                .Select(g =>
                {
                    var names = g
                        .Select(x => (x.account as ServerAccountSettings)?.Name is { Length: > 0 } name
                            ? name.Trim()
                            : $"Account {x.i + 1}")
                        .ToList();
                    var who = names.Count == 1
                        ? names[0]
                        : $"{string.Join(", ", names.Take(names.Count - 1))} and {names[^1]}";
                    return $"{who}: {g.Key}";
                })
                .ToList();

        /// <summary>
        /// Checks after a save that don't block it: saving is allowed while a server can't be
        /// reached (setting up ahead of time), but the admin should know. Only the accounts whose
        /// server or key this save changed: the page saves after every edit, and waiting for a
        /// server that's down each time would hold up all of them.
        /// </summary>
        private async Task<List<string>> WarningsFor(IServerSettings saved, IServerSettings before)
        {
            var known = before.Accounts.OfType<ServerAccountSettings>().ToList();
            var accounts = saved.Accounts.ToList();
            var checks = await Task.WhenAll(accounts.Select(async account =>
                account is ServerAccountSettings a && known.Any(k => SettingsService.SameConnection(k, a))
                    ? null
                    : await ImmichServerVersionChecker.CheckAccount(account, _httpClientFactory)));
            return AccountWarnings(accounts, checks);
        }

        // The ETag this server sends, as it can come back: weakened (W/"5") or marked ("5-gzip") by
        // a proxy that compressed the answer, or without its quotes.
        private static readonly System.Text.RegularExpressions.Regex IfMatchVersion =
            new("^(?:W/)?(\"?)([0-9]{1,18})(?:-{1,2}(?:gzip|br|zstd|deflate))?\\1\\z");

        /// <summary>
        /// If-Match: the version the page loaded. Null without one, or with "*" (any version):
        /// scripts and old pages save as before. False when there is one that can't be read: saving
        /// anyway would drop the check it asked for.
        /// </summary>
        private bool TryGetExpectedVersion(out long? version)
        {
            version = null;
            if (Request.Headers.IfMatch.Count == 0) return true;
            var header = Request.Headers.IfMatch.ToString().Trim();
            if (header == "*") return true;
            var match = IfMatchVersion.Match(header);
            if (!match.Success) return false;
            version = long.Parse(match.Groups[2].Value, System.Globalization.CultureInfo.InvariantCulture);
            return true;
        }

        private ObjectResult UnreadableIfMatch() =>
            Problem(detail: "The If-Match header must be the ETag the settings were loaded with.", statusCode: StatusCodes.Status400BadRequest);

        private ObjectResult ChangedSomewhereElse(SettingsConflictException ex)
        {
            _logger.LogWarning("Refused a settings change made from an older version (now {version})", ex.CurrentVersion);
            Response.Headers.ETag = $"\"{ex.CurrentVersion}\"";
            return Problem(detail: "The settings were changed somewhere else since this page loaded them.", statusCode: StatusCodes.Status409Conflict);
        }

        internal static int ClampPreviewCount(int count) => Math.Clamp(count, 1, MaxPreviewCount);

        /// <summary>A person's face, as Immich shows it, for the admin's people lists.</summary>
        [HttpGet("Accounts/{index:int}/People/{id:guid}/Thumbnail", Name = "GetPersonThumbnail")]
        [Produces("image/jpeg", "image/webp")]
        [ProducesResponseType(typeof(FileStreamResult), StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public Task<IActionResult> GetPersonThumbnail(int index, Guid id) =>
            ProxyThumbnail(index, api => api.GetPersonThumbnailAsync(id, HttpContext.RequestAborted));

        /// <summary>A small thumbnail of one asset (an album's cover), for the admin's album lists.</summary>
        [HttpGet("Accounts/{index:int}/Assets/{id:guid}/Thumbnail", Name = "GetAssetThumbnail")]
        [Produces("image/jpeg", "image/webp")]
        [ProducesResponseType(typeof(FileStreamResult), StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public Task<IActionResult> GetAssetThumbnail(int index, Guid id) =>
            ProxyThumbnail(index, api => api.GetAssetImageAsync(id, AssetMediaSize.Thumbnail, HttpContext.RequestAborted));

        /// <summary>
        /// The Immich user's profile picture for a saved account. 204 No Content when there's no
        /// picture to show: they haven't set one, or Immich can't be reached or doesn't accept the
        /// key (the account's page says why). Either way the page shows a monogram, and an account
        /// that can't connect doesn't add a failed request to every visit of its page.
        /// </summary>
        [HttpGet("Accounts/{index:int}/Avatar", Name = "GetAccountAvatar")]
        [Produces("image/jpeg", "image/png", "image/webp")]
        [ProducesResponseType(typeof(FileStreamResult), StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status204NoContent)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public Task<IActionResult> GetAccountAvatar(int index) =>
            ProxyThumbnail(index, async api =>
            {
                var me = await api.GetMyUserAsync(HttpContext.RequestAborted);
                if (!me.HasProfileImage)
                {
                    throw new ImmichApiException("GET /users/me", StatusCodes.Status404NotFound, null, "No profile image");
                }

                return await api.GetProfileImageAsync(me.Id, HttpContext.RequestAborted);
            }, unavailable: NoContent);

        /// <summary>
        /// Fetches a thumbnail with a saved account's key, so the key never reaches the browser.
        /// Unknown accounts are a 404. Anything Immich won't serve is <paramref name="unavailable"/>
        /// (a 404, or a 502 when Immich can't be reached, unless given); the UI falls back to a
        /// monogram or an empty tile.
        /// </summary>
        private async Task<IActionResult> ProxyThumbnail(int index, Func<IImmichApi, Task<ImmichFileResponse>> fetch,
            Func<IActionResult>? unavailable = null)
        {
            // The page numbers accounts as they are saved. An account whose key file couldn't be
            // read at startup is left out of the running settings, so the saved account is matched
            // to its running copy by who it is, never by place (that would be another account).
            var saved = _settingsService.GetRawSettings().AccountsImpl?.ElementAtOrDefault(index);
            if (saved == null)
            {
                return NotFound();
            }

            var account = RunningAccount(saved);
            if (account == null || string.IsNullOrWhiteSpace(account.ApiKey))
            {
                // No key to ask with (its key file can't be read).
                return unavailable?.Invoke() ?? NotFound();
            }

            var httpClient = _httpClientFactory.CreateClient(ImmichApiHttpClientExtensions.ImmichApiAccountClient);
            httpClient.UseApiKey(account.ApiKey);
            try
            {
                var file = await fetch(new ImmichApi(account.ImmichServerUrl, httpClient));
                HttpContext.Response.RegisterForDispose(file);
                Response.Headers.CacheControl = "private, max-age=3600";
                return File(file.Stream, file.ContentType ?? "image/jpeg");
            }
            catch (ImmichApiException ex)
            {
                _logger.LogDebug("Thumbnail not served by Immich ({status})", ex.StatusCode);
                return unavailable?.Invoke() ?? NotFound();
            }
            catch (Exception ex) when (ex is HttpRequestException or IOException or TaskCanceledException or TimeoutException)
            {
                // Immich didn't answer: the page shows initials or an empty tile, nothing to log
                // as an error here.
                _logger.LogDebug("Thumbnail not served: Immich unreachable ({message})", ex.Message);
                return unavailable?.Invoke() ?? StatusCode(StatusCodes.Status502BadGateway);
            }
        }

        /// <summary>The running copy of a saved account: the same server, and the same key or key file.</summary>
        private IAccountSettings? RunningAccount(ServerAccountSettings saved) =>
            _settingsService.Current.Accounts.FirstOrDefault(a =>
                a.ImmichServerUrl == saved.ImmichServerUrl
                && (string.IsNullOrWhiteSpace(saved.ApiKeyFile)
                    ? a.ApiKey == saved.ApiKey
                    : a.ApiKeyFile == saved.ApiKeyFile));

        /// <summary>
        /// The image of a preview asset. Fetched with the admin password, so the UI loads it as a
        /// blob. A photo no account can read is a 404, an Immich that can't be reached a 502, as on
        /// the frame's own /api/Asset (ImmichProblems), not a 500.
        /// </summary>
        [HttpGet("Preview/{id}/Image", Name = "GetAdminPreviewImage")]
        [ImmichProblems]
        [Produces("image/jpeg", "image/webp")]
        [ProducesResponseType(typeof(FileStreamResult), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetAdminPreviewImage(Guid id)
        {
            var asset = await _logic.GetAsset(id, AssetTypeEnum.Image);
            if (asset.Owner != null)
            {
                HttpContext.Response.RegisterForDispose(asset.Owner);
            }

            Response.Headers.CacheControl = "private, max-age=300";
            return File(asset.FileStream, asset.ContentType, asset.FileName);
        }
    }
}
