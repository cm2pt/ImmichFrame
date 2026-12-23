using System.Text.Json;
using System.Text.Json.Nodes;
using ImmichFrame.Core.Exceptions;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.WebApi.Database;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.WebApi.Helpers.Config;
using ImmichFrame.WebApi.Models;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace ImmichFrame.WebApi.Services;

public class SettingsHistoryEntryDto
{
    public long Version { get; set; }
    public DateTime SavedAtUtc { get; set; }

    /// <summary>
    /// What this save changed compared with the version before it. Secret values never appear;
    /// secret and list lines end with their values' numbers, and "back" when the value is an
    /// earlier one (see <see cref="SettingsDiff"/>).
    /// </summary>
    public List<string> Changes { get; set; } = new();
}

/// <summary>A save that went through: the settings now in use, and the version it was saved as.</summary>
/// <param name="ForAdmin">What the admin page would now read (<see cref="SettingsService.GetSettingsForAdmin"/>):
/// keys as placeholders, so the page knows which placeholder stands for a key it typed.</param>
public record SettingsSaveResult(IServerSettings Settings, long Version, ServerSettings ForAdmin);

public record SettingsServiceOptions(string ConfigPath, SettingsSource Source = SettingsSource.Database);

/// <summary>Outcome of an anonymous onboarding attempt.</summary>
public enum SetupResult
{
    /// <summary>This request set the initial admin password.</summary>
    Claimed,

    /// <summary>Somebody else got there first; the instance is already configured.</summary>
    AlreadyClaimed
}

/// <summary>
/// Owns the runtime settings. In database mode the SQLite database is the source of truth
/// and an existing file config is imported once on first run. In file mode the config file
/// is the source of truth, read once at startup. <see cref="Current"/> always holds a
/// validated, immutable-after-publication snapshot; updates swap the reference and raise
/// <see cref="SettingsChanged"/>.
/// </summary>
public class SettingsService : ISettingsProvider
{
    private readonly IDbContextFactory<SettingsDbContext>? _dbFactory;
    private readonly ConfigLoader _configLoader;
    private readonly ILogger<SettingsService> _logger;
    private readonly SettingsServiceOptions _options;
    private readonly SemaphoreSlim _updateLock = new(1, 1);

    /// <summary>How many previous settings documents are kept for undo.</summary>
    public const int HistoryLimit = 50;

    /// <summary>SQLITE_CANTOPEN: the database file could not be opened, almost always a permission problem.</summary>
    private const int SQLITE_CANTOPEN = 14;

    private volatile IServerSettings _current = EmptySettings();
    // The raw (pre-Validate) form: ApiKeyFile stays unresolved so it round-trips to the admin UI and DB
    private ServerSettings _raw = EmptySettings();
    // The saved document's version (0 before the first save): the admin page sends the one it
    // loaded with each save, so a tab left open can't overwrite a newer save from elsewhere.
    private long _version;

    /// <summary>The version of the saved settings, as the admin page's If-Match carries it.</summary>
    public long CurrentVersion => _version;
    private volatile bool _isUnconfigured;

    /// <summary>
    /// This instance has never been configured: no database row, and no config file to
    /// import either. Only then may anonymous onboarding claim it. Defaults to false so
    /// an uninitialized service never opens onboarding by accident.
    /// </summary>
    public bool IsUnconfigured => _isUnconfigured;

    /// <summary>Config file is the source of truth. No database is registered.</summary>
    public bool IsFileManaged => _options.Source == SettingsSource.File;

    public SettingsService(IDbContextFactory<SettingsDbContext>? dbFactory, ConfigLoader configLoader,
        ILogger<SettingsService> logger, SettingsServiceOptions options)
    {
        _dbFactory = dbFactory;
        _configLoader = configLoader;
        _logger = logger;
        _options = options;
    }

    public IServerSettings Current => _current;
    public event EventHandler<SettingsChangedEventArgs>? SettingsChanged;

    public async Task InitializeAsync()
    {
        if (IsFileManaged)
        {
            LoadFromFile();
            return;
        }

        try
        {
            Directory.CreateDirectory(_options.ConfigPath);
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or IOException)
        {
            throw ConfigPathNotWritable(ex);
        }

        await using var db = await RequireDbFactory().CreateDbContextAsync();
        try
        {
            await db.Database.MigrateAsync();
        }
        catch (SqliteException ex) when (ex.SqliteErrorCode == SQLITE_CANTOPEN)
        {
            throw ConfigPathNotWritable(ex);
        }

        var row = await db.SettingsDocuments.FindAsync(1);
        if (row != null)
        {
            LogIgnoredFileConfig();
            var raw = Deserialize(row.Json);
            _raw = raw;
            _version = row.Version;
            _current = ValidateOrSafeMode(raw);
            _logger.LogInformation("Loaded settings from database (last updated {updatedAt:u})", row.UpdatedAtUtc);
            return;
        }

        await ImportOrBootstrap(db);
    }

    /// <summary>
    /// Read the config file and stop. No directory creation, no database, no
    /// <see cref="SettingsChanged"/> — a file change needs a restart.
    /// </summary>
    private void LoadFromFile()
    {
        var dbPath = Path.Combine(_options.ConfigPath, "immichframe.db");
        if (File.Exists(dbPath))
        {
            _logger.LogWarning(
                "Ignoring {db}: {env}=file makes the config file the source of truth. Switching back to database mode will use this database again and ignore the file.",
                dbPath, SettingsSourceParser.EnvVar);
        }

        var files = _configLoader.ListSettingsFiles(_options.ConfigPath);
        if (files.Count == 0)
        {
            throw new ImmichFrameException(
                $"{SettingsSourceParser.EnvVar}=file requires a readable Settings.json, Settings.yml or Settings.yaml in '{_options.ConfigPath}'.");
        }

        if (files.Count > 1)
        {
            throw new ImmichFrameException(
                $"{SettingsSourceParser.EnvVar}=file allows exactly one settings file in '{_options.ConfigPath}', found: {string.Join(", ", files.Select(Path.GetFileName))}.");
        }

        var file = files[0];
        ServerSettings raw;
        try
        {
            raw = _configLoader.LoadSettingsFile(file, strict: true);
        }
        catch (Exception ex)
        {
            throw InvalidFile(file, ex);
        }

        Normalize(raw);
        var validated = Clone(raw);
        try
        {
            validated.Validate();
        }
        catch (Exception ex)
        {
            throw InvalidFile(file, ex);
        }

        _raw = raw;
        _current = validated;
        _logger.LogInformation(
            "Loaded settings from {file}. The file is the source of truth; the admin UI is disabled. Restart to apply changes.",
            file);
    }

    private static ImmichFrameException InvalidFile(string file, Exception ex)
    {
        return new ImmichFrameException(
            $"Configuration in '{file}' is invalid: {ex.Message}. Fix the file and restart.",
            ex);
    }

    private void EnsureMutable()
    {
        if (IsFileManaged)
        {
            throw new InvalidOperationException("Settings are managed by the configuration file.");
        }
    }

    private IDbContextFactory<SettingsDbContext> RequireDbFactory()
    {
        return _dbFactory ?? throw new InvalidOperationException(
            $"{SettingsSourceParser.EnvVar}=file does not register a settings database.");
    }

    private ImmichFrameException ConfigPathNotWritable(Exception inner)
    {
        var message = $"Cannot open the settings database in '{_options.ConfigPath}'. " +
            "The config directory has to exist and be writable by the user ImmichFrame runs as " +
            "(uid 1000 in the official Docker image). For a bind mount, fix it on the host with " +
            "'chown -R 1000:1000 /path/to/config'. A read-only mount does not work in database mode. " +
            $"Set {SettingsSourceParser.EnvVar}=file to keep the config file as the source of truth instead.";
        _logger.LogError(inner, "{message}", message);
        return new ImmichFrameException(message, inner);
    }

    private async Task ImportOrBootstrap(SettingsDbContext db)
    {
        ServerSettings raw;
        try
        {
            raw = _configLoader.LoadConfigRaw(_options.ConfigPath);
        }
        catch (ImmichFrameException)
        {
            _logger.LogWarning("No configuration found (file or database). Starting with defaults — use the admin UI to configure ImmichFrame.");
            _raw = EmptySettings();
            _current = _raw;
            _isUnconfigured = true;
            return;
        }

        Normalize(raw);

        // Only lock the config into the DB if it is actually valid; otherwise the old
        // fix-the-file-and-restart workflow must keep working.
        var validated = Clone(raw);
        try
        {
            validated.Validate();
        }
        catch (Exception ex)
        {
            _logger.LogCritical("Existing configuration is invalid and was not imported: {message}. Fix the configuration and restart.", ex.Message.TrimEnd('.', ' '));
            _raw = raw;
            _current = ValidateOrSafeMode(raw);
            return;
        }

        db.SettingsDocuments.Add(new SettingsDocument
        {
            Id = 1,
            Json = Serialize(raw),
            UpdatedAtUtc = DateTime.UtcNow,
            ImportedFrom = DetectImportSource(),
            Version = 1
        });
        await db.SaveChangesAsync();

        _raw = raw;
        _version = 1;
        _current = validated;
        var source = DetectImportSource();
        _logger.LogInformation("Imported existing configuration ({source}) into the database. The database is now the source of truth; later changes to the file are ignored.", source);
        _logger.LogInformation(
            "To keep {source} as the source of truth and disable the admin UI, set {env}=file and restart. The config directory can then be read-only.",
            source, SettingsSourceParser.EnvVar);
    }

    /// <param name="expectedVersion">The version the change was made from (the admin page's
    /// If-Match); a save from an older version is refused with <see cref="SettingsConflictException"/>.</param>
    /// <returns>The settings and the version this save wrote (read under the lock, so a save
    /// that lands right after can't be mistaken for this one).</returns>
    public async Task<SettingsSaveResult> UpdateAsync(ServerSettings raw, long? expectedVersion = null)
    {
        EnsureMutable();
        // An older version is a conflict before anything else: its saved-key placeholders may
        // stand for keys changed or removed since, which would otherwise be refused as invalid.
        // (Checked again under the lock, for a save that lands in between.)
        if (expectedVersion is { } stale && stale != _version)
            throw new SettingsConflictException(_version);
        ResolveSavedKeys(raw);
        CheckAdminInput(raw, _logger);
        var validated = NormalizeAndValidate(raw);

        await _updateLock.WaitAsync();
        try
        {
            if (expectedVersion is { } expected && expected != _version)
                throw new SettingsConflictException(_version);
            // Only a new password is checked: one saved before this rule (or sent back unchanged
            // by the page) must not block every other save.
            var password = raw.GeneralSettingsImpl?.AdminPassword;
            if (!string.IsNullOrEmpty(password) && password != _raw.GeneralSettingsImpl?.AdminPassword
                && AdminPasswordProblem(password, AdminPasswordTooShortChangeMessage) is { } problem)
                throw new SettingsNotValidException(problem);
            return await PersistAsync(raw, validated);
        }
        finally
        {
            _updateLock.Release();
        }
    }

    /// <summary>The fewest characters an admin password set here may have (an environment password isn't checked).</summary>
    public const int MinAdminPasswordLength = 8;

    /// <summary>The setup screen's answer to a password that's too short.</summary>
    public const string AdminPasswordTooShortMessage = "Use at least 8 characters.";

    /// <summary>A settings save's answer to a new admin password that's too short.</summary>
    public const string AdminPasswordTooShortChangeMessage = "The admin password is too short. Use at least 8 characters.";

    /// <summary>The answer to a password with a space at either end, which could never sign in.</summary>
    public const string AdminPasswordSpaceMessage = "A password can’t start or end with a space.";

    /// <summary>The answer to a password with characters a browser can't send in a request header.</summary>
    public const string AdminPasswordCharactersMessage =
        "A password can only use unaccented letters, numbers, spaces and symbols.";

    /// <summary>
    /// What's wrong with an admin password set here, or null. Every password accepted must be
    /// able to sign in: the admin page sends it in the Authorization header, which the server
    /// trims and a browser can only fill with plain ASCII (fetch refuses anything past U+00FF,
    /// and the server refuses the Latin-1 bytes it sends for accented letters).
    /// </summary>
    internal static string? AdminPasswordProblem(string password, string tooShortMessage)
    {
        if (password.Length > 0 && (char.IsWhiteSpace(password[0]) || char.IsWhiteSpace(password[^1])))
            return AdminPasswordSpaceMessage;
        if (password.Any(c => c is < ' ' or > '~'))
            return AdminPasswordCharactersMessage;
        return IsLongEnoughAdminPassword(password) ? null : tooShortMessage;
    }

    /// <summary>
    /// At least <see cref="MinAdminPasswordLength"/> characters as a person counts them: an
    /// emoji or an accented letter made of several code points is one.
    /// </summary>
    internal static bool IsLongEnoughAdminPassword(string? password) =>
        password != null && new System.Globalization.StringInfo(password).LengthInTextElements >= MinAdminPasswordLength;

    /// <summary>
    /// Claims a never-configured instance by writing the initial admin password. The
    /// <paramref name="setupRequired"/> check runs under the same lock as the write, so
    /// two concurrent onboarding requests cannot both succeed; the loser gets
    /// <see cref="SetupResult.AlreadyClaimed"/>.
    /// </summary>
    public async Task<SetupResult> TryClaimSetupAsync(string adminPassword, Func<bool> setupRequired)
    {
        EnsureMutable();
        await _updateLock.WaitAsync();
        try
        {
            if (!setupRequired())
            {
                return SetupResult.AlreadyClaimed;
            }

            if (AdminPasswordProblem(adminPassword, AdminPasswordTooShortMessage) is { } problem)
            {
                throw new SettingsNotValidException(problem);
            }

            var raw = Clone(_raw);
            raw.GeneralSettingsImpl ??= new GeneralSettings();
            raw.GeneralSettingsImpl.AdminPassword = adminPassword;

            var validated = NormalizeAndValidate(raw);
            await PersistAsync(raw, validated);
            return SetupResult.Claimed;
        }
        finally
        {
            _updateLock.Release();
        }
    }

    /// <summary>
    /// What the admin page may not save: values the frame can't use (a server address that isn't
    /// a web address, a date window of zero or negative days, unreadable weather coordinates, a
    /// webhook that isn't a web address). Only for saves from the page: config files and older
    /// versions being restored load as before.
    /// </summary>
    internal static void CheckAdminInput(ServerSettings raw, ILogger? logger = null)
    {
        static bool IsWebAddress(string? value) => IsWebLink(value);

        var accounts = raw.AccountsImpl?.ToList() ?? [];
        for (var i = 0; i < accounts.Count; i++)
        {
            var account = accounts[i];
            var name = CleanName(account.Name) is { Length: > 0 } clean ? clean : $"Account {i + 1}";
            if (!IsWebAddress(account.ImmichServerUrl))
                throw new SettingsNotValidException($"{name}: the server address must be a web address, like http://immich:2283.");
            if (!string.IsNullOrWhiteSpace(account.ApiKey) && !string.IsNullOrWhiteSpace(account.ApiKeyFile))
                throw new SettingsNotValidException($"{name}: use either an API key or a key file, not both.");
            // The key goes into a request header: a file with more than the key (several lines, a
            // config file) would save and then break every request to Immich. One message for
            // every problem, so a save can't tell which files exist on the server.
            if (!string.IsNullOrWhiteSpace(account.ApiKeyFile) && !KeyFile.TryRead(account.ApiKeyFile, out _))
            {
                if (logger != null) KeyFile.LogProblem(logger, LogLevel.Warning, name, account.ApiKeyFile);
                throw new SettingsNotValidException($"{name}: {KeyFile.Problem}");
            }
            // A typed key with a line break would save, then fail building the slideshow.
            if (!string.IsNullOrEmpty(account.ApiKey) && !KeyFile.IsJustAKey(account.ApiKey))
                throw new SettingsNotValidException($"{name}: an API key has no spaces or line breaks. Check that it’s copied in full, and nothing else.");
            if (account.ImagesFromDays is < 1 or > 36500)
                throw new SettingsNotValidException($"{name}: “Taken in the last” must be a whole number of days from 1 to 36,500.");
            if (account.Rating is < 0 or > 5)
                throw new SettingsNotValidException($"{name}: the minimum rating must be 0 to 5 stars.");
            if (account.ImagesFromDate is { } from && account.ImagesUntilDate is { } until && from > until)
                throw new SettingsNotValidException($"{name}: the start date is after the end date.");
        }

        var names = accounts
            .Where(a => NameKey(a.Name).Length > 0)
            .GroupBy(a => NameKey(a.Name), StringComparer.Ordinal)
            .FirstOrDefault(g => g.Count() > 1);
        if (names != null)
        {
            var shown = CleanName(names.First().Name);
            throw new SettingsNotValidException($"Two accounts are called {shown}: give each its own name.");
        }

        var general = raw.GeneralSettingsImpl;
        if (general == null) return;
        // Named as the admin page names the row (admin-editor.svelte.ts generalProblems).
        void Range(double value, double min, double max, string row, string unit, bool whole = true)
        {
            if (value < min || value > max || (whole && value != Math.Floor(value)))
                throw new SettingsNotValidException(
                    $"“{row}” must be {(whole ? "a whole" : "a")} number of {unit} from {min.ToString("N0", System.Globalization.CultureInfo.InvariantCulture)} to {max.ToString("N0", System.Globalization.CultureInfo.InvariantCulture)}.");
        }
        void OneOf(string? value, string what, params string[] allowed)
        {
            if (!allowed.Contains(value))
                throw new SettingsNotValidException($"{what} must be one of: {string.Join(", ", allowed)}.");
        }

        Range(general.Interval, 1, 86400, "Time on each photo", "seconds");
        Range(general.TransitionDuration, 0, 60, "Change between photos", "seconds", whole: false);
        Range(general.RenewImagesDuration, 0, 3650, "Download again after", "days");
        Range(general.RefreshAlbumPeopleInterval, 1, 8760, "Refresh albums and people", "hours");
        // The frame shows 1 to 31 days of events (IcalCalendarService.MaxDaysAhead): no more is saved.
        Range(general.CalendarDaysAhead, 1, global::IcalCalendarService.MaxDaysAhead, "Show events for", "days");
        OneOf(general.Layout, "The layout", "single", "splitview");
        OneOf(general.Style, "The style behind the clock and captions", "none", "solid", "transition", "blur");
        OneOf(general.SlideshowOrder, "The order", SlideshowOrders.Random, SlideshowOrders.Shuffle,
            SlideshowOrders.OldestFirst, SlideshowOrders.NewestFirst);
        if (general.UnitSystem != null) OneOf(general.UnitSystem, "The units", "metric", "imperial");
        if (!string.IsNullOrWhiteSpace(general.BaseFontSize) && !IsTextSize(general.BaseFontSize))
            throw new SettingsNotValidException("The text size must be a CSS size, like 17px.");
        if (!IsLanguage(general.Language ?? ""))
            throw new SettingsNotValidException("The language isn’t one the frame can show.");
        if (!string.IsNullOrWhiteSpace(general.WeatherIconUrl) && !IsWebAddress(general.WeatherIconUrl.Replace("{IconId}", "x")))
            throw new SettingsNotValidException("The weather icon address must be a web address.");
        // webcal:// is https:// for a calendar app, so "webcal://x" and "https://x" are one calendar
        // (listed twice, its events would show twice).
        var calendarsSeen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var calendar in general.Webcalendars ?? [])
        {
            var asHttp = System.Text.RegularExpressions.Regex.Replace(calendar ?? "", "^[Ww][Ee][Bb][Cc][Aa][Ll][Ss]?://", "https://");
            if (!IsWebAddress(asHttp))
                throw new SettingsNotValidException($"The calendar “{calendar}” isn’t a link (https:// or webcal://).");
            if (!calendarsSeen.Add(CalendarKey(asHttp)))
                throw new SettingsNotValidException($"The calendar “{calendar}” is listed twice.");
        }
        foreach (var (colour, what) in new[] { (general.PrimaryColor, "The text color"), (general.SecondaryColor, "The box color") })
        {
            if (!string.IsNullOrWhiteSpace(colour) && !IsColour(colour))
                throw new SettingsNotValidException($"{what} isn’t a color, like #ffffff.");
        }
        foreach (var (pattern, what) in new[]
                 {
                     (general.ClockFormat, "The time format"),
                     (general.ClockDateFormat, "The date format"),
                     (general.PhotoDateFormat, "The date taken format")
                 })
        {
            if (!string.IsNullOrEmpty(pattern) && !IsDateFnsPattern(pattern))
                throw new SettingsNotValidException($"{what} can’t be read: letters must be date codes, other text in 'quotes'.");
        }
        if (!string.IsNullOrWhiteSpace(general.Webhook) && !IsWebAddress(general.Webhook))
            throw new SettingsNotValidException("The webhook must be a web address, like https://example.com/hook.");
        if (!string.IsNullOrWhiteSpace(general.WeatherLatLong) && !IsLatLong(general.WeatherLatLong))
            throw new SettingsNotValidException("The weather location must be latitude, longitude, like 38.72, −9.14.");
    }

    /// <summary>
    /// Whether date-fns, which formats the frame's clock and dates, can read a pattern: every
    /// unquoted letter is one of its codes (an unclosed quote runs to the end), and no token it refuses without
    /// extra options (D, DD, YY, YYYY) is used. A pattern it can't read would leave the frame blank.
    /// </summary>
    internal static bool IsDateFnsPattern(string pattern)
    {
        // date-fns's own steps (format.js): long tokens (P, p) first, which always expand to
        // valid patterns; then the format tokens, where an unquoted letter must be one of its
        // formatters and D, DD, YY and YYYY throw without extra options.
        const string formatters = "GyYRuQqMLwIdDEeciabBhHKkmsSXxOztT";
        var longTokens = System.Text.RegularExpressions.Regex.Matches(pattern, @"P+p+|P+|p+|''|'(''|[^'])+('|\z)|.", System.Text.RegularExpressions.RegexOptions.Singleline);
        var rest = string.Concat(longTokens.Select(m => m.Value[0] is 'P' or 'p' ? "" : m.Value));
        foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(rest, @"[yYQqMLwIdDecihHKkms]o|([A-Za-z0-9_])\1*|''|'(''|[^'])+('|\z)|.", System.Text.RegularExpressions.RegexOptions.Singleline))
        {
            var token = m.Value;
            var first = token[0];
            if (token == "''" || first == '\'') continue;
            if (formatters.Contains(first))
            {
                if (token is "D" or "DD" or "YY" or "YYYY") return false;
                continue;
            }
            if (char.IsAsciiLetter(first)) return false;
        }
        return true;
    }

    // The same lists as the admin page's admin-rules.ts: CSS colour names, and the locales the
    // frame's date formatting (date-fns) has.
    private static readonly HashSet<string> ColourNames = new("aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent".Split(' '), StringComparer.OrdinalIgnoreCase);
    private static readonly HashSet<string> Languages = new("af ar arDZ arEG arMA arSA arTN az be beTarask bg bn bs ca ckb cs cy da de deAT el en enAU enCA enGB enIE enIN enNZ enUS enZA eo es et eu faIR fi fr frCA frCH fy gd gl gu he hi hr ht hu hy id is it itCH ja jaHira ka kk km kn ko lb lt lv mk mn ms mt nb nl nlBE nn oc pl pt ptBR ro ru se sk sl sq sr srLatn sv ta te th tr ug uk uz uzCyrl vi zhCN zhHK zhTW".Split(' '), StringComparer.Ordinal);

    private static readonly System.Text.RegularExpressions.Regex WebLink = new(
        @"^[Hh][Tt][Tt][Pp][Ss]?://([^\s\u0085\uFEFF\\/?#@]+@)?([A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*|\[[0-9A-Fa-f:.]+\])(:([0-9]{1,5}))?([/?#][^\s\u0085\uFEFF\\]*)?\z",
        System.Text.RegularExpressions.RegexOptions.CultureInvariant);

    /// <summary>
    /// A web address the frame and the page both read the same way (admin-rules.ts isWebLink):
    /// http(s)://, a host of letters, digits, "-" and "_" in dot-separated labels (or [IPv6]),
    /// an optional port, then a path without spaces or backslashes.
    /// </summary>
    internal static bool IsWebLink(string? value)
    {
        if (value is null) return false;
        var m = WebLink.Match(value);
        return m.Success
            && (!m.Groups[5].Success || int.Parse(m.Groups[5].Value) <= 65535)
            && Uri.TryCreate(value, UriKind.Absolute, out _);
    }

    /// <summary>
    /// How two account names are compared (admin-rules.ts nameKey does the same): NFKC,
    /// invisible (format) characters dropped, trimmed, case ignored.
    /// </summary>
    internal static string NameKey(string? name) =>
        CleanName((name ?? "").Normalize(System.Text.NormalizationForm.FormKC)).ToLowerInvariant();

    /// <summary>
    /// Characters that never show and change nothing a person sees (admin-rules.ts has the same
    /// list): zero-width space, word joiner and other invisible operators, soft hyphen, BOM,
    /// bidirectional controls, the language tag. Not the zero-width joiner and non-joiner (they hold
    /// emoji like 👩‍👧 together and shape Persian), nor the tag characters subdivision flags use.
    /// </summary>
    private static bool Invisible(int c) =>
        c is 0x00AD or 0x061C or 0x180E or 0x200B or 0x200E or 0x200F or 0xFEFF or 0xE0001
        || c is >= 0x202A and <= 0x202E
        || c is >= 0x2060 and <= 0x2064
        || c is >= 0x2066 and <= 0x2069;

    /// <summary>
    /// A name as it's shown and saved (admin-rules.ts cleanName does the same): invisible
    /// characters dropped, then trimmed. Walks code points, not UTF-16 units, so a character
    /// outside the basic plane is judged as one.
    /// </summary>
    internal static string CleanName(string? name)
    {
        var kept = new System.Text.StringBuilder();
        foreach (var rune in (name ?? "").EnumerateRunes())
        {
            if (!Invisible(rune.Value))
                kept.Append(rune.ToString());
        }
        return kept.ToString().Trim();
    }

    // The shared rules below are written with ASCII classes and \z on purpose: .NET's \d and \w
    // match any script's digits and letters, $ matches before a final newline, and a
    // case-insensitive [a-z] matches the Kelvin sign. The page's JavaScript does none of that.

    /// <summary>One calendar however its link is written (admin-editor.svelte.ts calendarKey): webcal://
    /// is https://, and the scheme and host name ignore case.</summary>
    internal static string CalendarKey(string url)
    {
        var asHttp = System.Text.RegularExpressions.Regex.Replace(url, "^[Ww][Ee][Bb][Cc][Aa][Ll][Ss]?://", "https://");
        return System.Text.RegularExpressions.Regex.Replace(asHttp, "^([A-Za-z]+://)([^/?#]*)",
            m => m.Groups[1].Value.ToLowerInvariant() + m.Groups[2].Value.ToLowerInvariant());
    }

    /// <summary>A CSS size the frame can use: "17px", "1.2rem", "110%".</summary>
    internal static bool IsTextSize(string value) =>
        System.Text.RegularExpressions.Regex.IsMatch(value, @"^[0-9]+(\.[0-9]+)?(px|rem|em|%)\z");

    /// <summary>A language the frame has a locale for: "pt", "ptBR" or "pt-BR" (one hyphen, after the language).</summary>
    internal static bool IsLanguage(string value) =>
        Languages.Contains(value)
        || (System.Text.RegularExpressions.Regex.IsMatch(value, @"^[a-z]{2,3}-[A-Za-z]+\z") && Languages.Contains(value.Replace("-", "")));

    /// <summary>A colour the frame can paint: #rgb(a) / #rrggbb(aa), rgb()/hsl(), or a CSS colour name.</summary>
    internal static bool IsColour(string value)
    {
        var v = value;
        return System.Text.RegularExpressions.Regex.IsMatch(v, @"^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\z")
               || System.Text.RegularExpressions.Regex.IsMatch(v, @"^([rR][gG][bB][aA]?|[hH][sS][lL][aA]?)\([^)]*\)\z")
               || (System.Text.RegularExpressions.Regex.IsMatch(v, @"^[A-Za-z]+\z") && ColourNames.Contains(v));
    }

    /// <summary>"38.72,-9.14" or "38.72, -9.14": two numbers, within the ranges a place can have.</summary>
    internal static bool IsLatLong(string value)
    {
        var parts = value.Split(',').Select(p => p.Trim(' ', '\t')).ToArray();
        // The same format the page accepts (no exponents, no thousands separators).
        if (parts.Length != 2 || parts.Any(p => !System.Text.RegularExpressions.Regex.IsMatch(p, @"^[+-]?[0-9]+(\.[0-9]+)?\z")))
            return false;
        return parts.Length == 2
               && double.TryParse(parts[0], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var lat)
               && double.TryParse(parts[1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var lon)
               && lat is >= -90 and <= 90 && lon is >= -180 and <= 180;
    }

    private ServerSettings NormalizeAndValidate(ServerSettings raw)
    {
        Normalize(raw);
        var validated = Clone(raw);
        try
        {
            validated.Validate();
        }
        catch (KeyFileException ex)
        {
            // Restoring a version whose key file has changed since.
            var accounts = raw.AccountsImpl?.ToList() ?? [];
            var index = accounts.FindIndex(a => a.ApiKeyFile == ex.Path);
            KeyFile.LogProblem(_logger, LogLevel.Warning, index < 0 ? "An account" : LogName(accounts[index], index), ex.Path);
            throw new SettingsNotValidException("ImmichFrame can’t read an account’s key file. Check the file and its permissions.", ex);
        }
        catch (Exception ex)
        {
            throw new SettingsNotValidException(ex.Message, ex);
        }

        return validated;
    }

    /// <summary>Writes the settings and publishes them. Caller must hold <see cref="_updateLock"/>.</summary>
    private async Task<SettingsSaveResult> PersistAsync(ServerSettings raw, ServerSettings validated, long? restoredFrom = null)
    {
        await using var db = await RequireDbFactory().CreateDbContextAsync();
        var row = await db.SettingsDocuments.FindAsync(1);
        if (row == null)
        {
            row = new SettingsDocument { Id = 1 };
            db.SettingsDocuments.Add(row);
        }

        var now = DateTime.UtcNow;
        if (row.Version > 0)
        {
            // Keep the document being replaced, so this save can be undone.
            db.SettingsHistory.Add(new SettingsHistoryEntry
            {
                Version = row.Version,
                Json = row.Json,
                SavedAtUtc = row.UpdatedAtUtc,
                CreatedAtUtc = now,
                RestoredFromVersion = row.RestoredFromVersion
            });
        }

        row.Json = Serialize(raw);
        row.UpdatedAtUtc = now;
        row.RestoredFromVersion = restoredFrom;
        row.Version++;
        await db.SaveChangesAsync();

        // Saved: what is served switches now, before anything else can fail.
        var old = _raw;
        _version = row.Version;
        _raw = Clone(raw);
        _current = validated;
        _isUnconfigured = false;
        // An account's Name is only the admin page's label: renaming one mustn't rebuild the
        // slideshow (that would restart an oldest/newest-first round).
        var accountsChanged = AccountsForComparison(old) != AccountsForComparison(raw)
            || old.GeneralSettings.RefreshAlbumPeopleInterval != validated.GeneralSettings.RefreshAlbumPeopleInterval;
        var generalChanged = Serialize(old.GeneralSettingsImpl) != Serialize(raw.GeneralSettingsImpl);

        await TrimHistoryAsync(db);

        _logger.LogInformation("Settings updated (accounts changed: {accountsChanged})", accountsChanged);
        // The settings are saved by now: a listener that fails (rebuilding the slideshow) is logged,
        // not reported as a failed save.
        try
        {
            SettingsChanged?.Invoke(this, new SettingsChangedEventArgs
            {
                NewSettings = validated,
                AccountsChanged = accountsChanged,
                GeneralChanged = generalChanged
            });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Settings were saved, but applying them failed");
        }

        return new SettingsSaveResult(validated, row.Version, MaskedForAdmin(raw));
    }

    /// <summary>
    /// Drops history beyond <see cref="HistoryLimit"/>. Best effort: it runs after the save is
    /// committed, so a failure is logged and the next save tries again.
    /// </summary>
    private async Task TrimHistoryAsync(SettingsDbContext db)
    {
        try
        {
            var stale = await db.SettingsHistory
                .OrderByDescending(h => h.Version)
                .Skip(HistoryLimit)
                .Select(h => h.Id)
                .ToListAsync();
            if (stale.Count > 0)
            {
                await db.SettingsHistory.Where(h => stale.Contains(h.Id)).ExecuteDeleteAsync();
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Settings were saved, but trimming the old versions failed; the next save tries again");
        }
    }

    /// <summary>
    /// The current version followed by the kept previous versions, newest first, each with a
    /// summary of what that save changed.
    /// </summary>
    public async Task<List<SettingsHistoryEntryDto>> GetHistoryAsync()
    {
        EnsureMutable();
        await using var db = await RequireDbFactory().CreateDbContextAsync();
        var versions = new List<(long Version, DateTime SavedAtUtc, string Json, long? RestoredFrom)>();
        var row = await db.SettingsDocuments.AsNoTracking().FirstOrDefaultAsync(d => d.Id == 1);
        if (row != null)
        {
            versions.Add((row.Version, row.UpdatedAtUtc, row.Json, row.RestoredFromVersion));
        }

        versions.AddRange((await db.SettingsHistory.AsNoTracking()
                .OrderByDescending(h => h.Version)
                .ToListAsync())
            .Select(h => (h.Version, h.SavedAtUtc, h.Json, h.RestoredFromVersion)));

        // Described oldest first, so a secret or list that changes back to an earlier value is
        // said to (an undone "Create New Secret…" isn't a second new secret).
        var ids = new SettingsDiff.ValueIds();
        var result = new List<SettingsHistoryEntryDto>();
        for (var i = versions.Count - 1; i >= 0; i--)
        {
            var (version, savedAt, json, restoredFrom) = versions[i];
            var previous = i + 1 < versions.Count ? versions[i + 1].Json : null;
            List<string> changes;
            if (previous != null)
            {
                changes = SettingsDiff.Describe(previous, json, ids);
            }
            else if (version <= 1)
            {
                changes = new List<string> { row?.ImportedFrom != null ? $"Imported from {row.ImportedFrom}" : "First settings" };
            }
            else
            {
                // Older versions were trimmed: there is nothing left to compare against.
                changes = new List<string> { "Oldest kept version" };
            }

            if (restoredFrom is long from)
            {
                changes.Insert(0, $"Restored version {from}");
            }

            ids.Remember(json);
            result.Insert(0, new SettingsHistoryEntryDto
            {
                Version = version,
                SavedAtUtc = DateTime.SpecifyKind(savedAt, DateTimeKind.Utc),
                Changes = changes
            });
        }

        return result;
    }

    /// <summary>
    /// Makes a previous version current again, as a new save (so the restore can be undone too).
    /// The admin password is not rolled back, so restoring cannot lock the admin out.
    /// Returns null when the version is unknown.
    /// </summary>
    public async Task<IServerSettings?> RestoreAsync(long version)
    {
        EnsureMutable();
        await _updateLock.WaitAsync();
        try
        {
            await using var db = await RequireDbFactory().CreateDbContextAsync();
            var current = await db.SettingsDocuments.AsNoTracking().FirstOrDefaultAsync(d => d.Id == 1);
            if (current?.Version == version)
            {
                return _current;
            }

            var entry = await db.SettingsHistory.AsNoTracking().FirstOrDefaultAsync(h => h.Version == version);
            if (entry == null)
            {
                return null;
            }

            var raw = Deserialize(entry.Json);
            raw.GeneralSettingsImpl!.AdminPassword = _raw.GeneralSettingsImpl?.AdminPassword;
            var validated = NormalizeAndValidate(raw);
            _logger.LogInformation("Restoring settings version {version}", version);
            return (await PersistAsync(raw, validated, restoredFrom: version)).Settings;
        }
        finally
        {
            _updateLock.Release();
        }
    }

    /// <summary>The raw settings for editing: secrets included, ApiKeyFile unresolved.</summary>
    public ServerSettings GetRawSettings() => Clone(_raw);

    /// <summary>
    /// What the admin page gets instead of a saved key: "saved-key:" and a fingerprint of it (the
    /// first 16 hex digits of its SHA-256), which says which key it is without giving it away.
    /// A save, a connection test or a weather lookup that sends it back gets the real key in its
    /// place, matched by fingerprint, so reordering, renaming or moving accounts can't lose one.
    /// An Immich key is only ever sent to the server it was saved for, and the weather key only
    /// to OpenWeatherMap: otherwise anyone who can change an account's address could have the
    /// frame send a saved key to a server of their choosing.
    /// </summary>
    public const string SavedKeyPrefix = "saved-key:";

    /// <summary>The answer for a saved Immich key sent with a different server address.</summary>
    public const string KeyForOtherServerMessage = "Enter the API key again for the new server address.";

    /// <summary>The answer for a placeholder whose key is no longer saved.</summary>
    public const string KeyChangedMessage = "This account’s saved API key was changed somewhere else. Reload the page, then try again.";

    /// <summary>The answer for a weather key placeholder that isn't the saved weather key.</summary>
    public const string WeatherKeyChangedMessage = "The saved weather key was changed somewhere else. Reload the page, then try again.";

    internal static string Fingerprint(string key) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(key)))[..16]
            .ToLowerInvariant();

    internal static string MaskKey(string key) => SavedKeyPrefix + Fingerprint(key);

    private static bool IsPlaceholder(string? value) =>
        value?.StartsWith(SavedKeyPrefix, StringComparison.Ordinal) == true;

    /// <summary>The settings for the admin page: as <see cref="GetRawSettings"/>, with each Immich
    /// API key and the weather key replaced by its placeholder.</summary>
    public ServerSettings GetSettingsForAdmin() => MaskedForAdmin(_raw);

    private static ServerSettings MaskedForAdmin(ServerSettings raw)
    {
        var settings = Clone(raw);
        foreach (var account in settings.AccountsImpl)
        {
            if (!string.IsNullOrEmpty(account.ApiKey)) account.ApiKey = MaskKey(account.ApiKey);
        }
        if (settings.GeneralSettingsImpl is { } general && !string.IsNullOrEmpty(general.WeatherApiKey))
        {
            general.WeatherApiKey = MaskKey(general.WeatherApiKey);
        }
        return settings;
    }

    /// <summary>
    /// A server address as it is compared for a saved key: scheme, host and port as the request
    /// will use them (case and a default port ignored), and the path without a trailing slash.
    /// </summary>
    internal static string ServerKey(string? url)
    {
        var text = (url ?? string.Empty).Trim();
        if (!Uri.TryCreate(text, UriKind.Absolute, out var uri))
            return text;
        return $"{uri.Scheme}://{uri.UserInfo}@{uri.IdnHost}:{uri.Port}{uri.AbsolutePath.TrimEnd('/')}{uri.Query}";
    }

    private enum SavedKeyMatch { Found, OtherServer, Unknown }

    private static (SavedKeyMatch Match, string? Key) FindAccountKey(ServerSettings saved, string placeholder, string? serverUrl)
    {
        var fingerprint = placeholder[SavedKeyPrefix.Length..];
        var withKey = saved.AccountsImpl
            .Where(a => !string.IsNullOrEmpty(a.ApiKey) && Fingerprint(a.ApiKey) == fingerprint)
            .ToList();
        if (withKey.Count == 0)
            return (SavedKeyMatch.Unknown, null);
        var server = ServerKey(serverUrl);
        var match = withKey.FirstOrDefault(a => ServerKey(a.ImmichServerUrl) == server);
        return match == null ? (SavedKeyMatch.OtherServer, null) : (SavedKeyMatch.Found, match.ApiKey);
    }

    /// <summary>
    /// The Immich API key to use for a request to <paramref name="serverUrl"/>: a typed key as it
    /// is, or the saved key behind a placeholder, but only one saved for that same server.
    /// </summary>
    /// <exception cref="SettingsNotValidException">The placeholder's key was saved for another
    /// server, or isn't saved any more.</exception>
    public string ResolveAccountKey(string? value, string? serverUrl)
    {
        if (!IsPlaceholder(value)) return value ?? string.Empty;
        var (match, key) = FindAccountKey(_raw, value!, serverUrl);
        return match switch
        {
            SavedKeyMatch.Found => key!,
            SavedKeyMatch.OtherServer => throw new SettingsNotValidException(KeyForOtherServerMessage),
            _ => throw new SettingsNotValidException(KeyChangedMessage)
        };
    }

    /// <summary>The weather key to use: a typed key as it is, or the saved weather key behind its
    /// placeholder. Null for a placeholder of anything else (an Immich key, a key no longer saved).</summary>
    public string? ResolveWeatherKey(string? value)
    {
        if (!IsPlaceholder(value)) return value;
        var saved = _raw.GeneralSettingsImpl?.WeatherApiKey;
        return !string.IsNullOrEmpty(saved) && Fingerprint(saved) == value![SavedKeyPrefix.Length..] ? saved : null;
    }

    private void ResolveSavedKeys(ServerSettings raw)
    {
        var saved = _raw;
        foreach (var account in raw.AccountsImpl ?? new List<ServerAccountSettings>())
        {
            if (!IsPlaceholder(account.ApiKey)) continue;
            var name = string.IsNullOrWhiteSpace(account.Name) ? "An account" : CleanName(account.Name);
            var (match, key) = FindAccountKey(saved, account.ApiKey, account.ImmichServerUrl);
            account.ApiKey = match switch
            {
                SavedKeyMatch.Found => key!,
                SavedKeyMatch.OtherServer => throw new SettingsNotValidException(
                    $"{name}: enter the API key again for the new server address."),
                _ => throw new SettingsNotValidException(
                    $"{name}: its saved API key was changed somewhere else. Reload the page, then try again.")
            };
        }
        if (raw.GeneralSettingsImpl is { } general && IsPlaceholder(general.WeatherApiKey))
        {
            general.WeatherApiKey = ResolveWeatherKey(general.WeatherApiKey)
                ?? throw new SettingsNotValidException(WeatherKeyChangedMessage);
        }
    }

    private ServerSettings ValidateOrSafeMode(ServerSettings raw)
    {
        var clone = Clone(raw);
        try
        {
            clone.Validate();
            return clone;
        }
        catch (Exception ex)
        {
            _logger.LogCritical("Stored settings failed validation: {message}. Starting with the valid subset — fix the configuration via the admin UI.", ex.Message.TrimEnd('.', ' '));
        }

        var safe = Clone(raw);
        var validAccounts = new List<ServerAccountSettings>();
        foreach (var (account, index) in safe.AccountsImpl.Select((a, i) => (a, i)))
        {
            try
            {
                account.ValidateAndInitialize();
                validAccounts.Add(account);
            }
            catch (KeyFileException ex)
            {
                KeyFile.LogProblem(_logger, LogLevel.Critical, $"Skipping account {LogName(account, index)}", ex.Path);
            }
            catch (Exception ex)
            {
                _logger.LogCritical("Skipping invalid account '{url}': {message}", account.ImmichServerUrl, ex.Message);
            }
        }

        safe.AccountsImpl = validAccounts;
        return safe;
    }

    /// <summary>An account as the server log names it: its name, or its place and server address.</summary>
    private static string LogName(ServerAccountSettings account, int index) =>
        CleanName(account.Name) is { Length: > 0 } name ? name : $"Account {index + 1} ({account.ImmichServerUrl})";

    private void LogIgnoredFileConfig()
    {
        var ignored = _configLoader.ListSettingsFiles(_options.ConfigPath)
            .Select(Path.GetFileName)
            .ToList();
        if (ignored.Any())
        {
            _logger.LogInformation(
                "Config file(s) {files} exist but are ignored: settings were already imported into the database, which is the source of truth. Use the admin UI to change settings, or set {env}=file to make the file the source of truth instead.",
                string.Join(", ", ignored), SettingsSourceParser.EnvVar);
        }
    }

    private string DetectImportSource()
    {
        var file = _configLoader.ListSettingsFiles(_options.ConfigPath).FirstOrDefault();
        return file == null ? "an unknown source" : Path.GetFileName(file);
    }

    private static ServerSettings EmptySettings() => new()
    {
        GeneralSettingsImpl = new GeneralSettings(),
        AccountsImpl = new List<ServerAccountSettings>()
    };

    private static void Normalize(ServerSettings settings)
    {
        settings.GeneralSettingsImpl ??= new GeneralSettings();
        settings.AccountsImpl ??= new List<ServerAccountSettings>();
        // Invisible characters (zero-width spaces…) are never part of a name: a name made only of
        // them would show as a blank title and blank history lines.
        foreach (var account in settings.AccountsImpl)
        {
            var name = CleanName(account.Name);
            account.Name = name.Length == 0 ? null : name;
        }
        // A text setting of only spaces is skipped by the checks as "not set", so it's stored as
        // not set: kept as "  ", the admin page would read it as a value and refuse it on every save.
        // (Not the admin password: whitespace there is the person's own business.)
        foreach (var property in typeof(GeneralSettings).GetProperties())
        {
            if (property.PropertyType != typeof(string) || !property.CanWrite
                || property.Name == nameof(GeneralSettings.AdminPassword))
                continue;
            if (property.GetValue(settings.GeneralSettingsImpl) is string value && string.IsNullOrWhiteSpace(value))
                property.SetValue(settings.GeneralSettingsImpl, null);
        }
    }

    internal static string Serialize(object? value) => JsonSerializer.Serialize(value);

    private static string AccountsForComparison(ServerSettings settings) =>
        Serialize((settings.AccountsImpl ?? []).Select(account =>
        {
            var node = JsonSerializer.SerializeToNode(account)!.AsObject();
            node.Remove(nameof(ServerAccountSettings.Name));
            return node;
        }));

    private static ServerSettings Deserialize(string json)
    {
        var settings = JsonSerializer.Deserialize<ServerSettings>(json)
            ?? throw new SettingsNotValidException("Stored settings could not be parsed");
        Normalize(settings);
        return settings;
    }

    private static ServerSettings Clone(ServerSettings settings)
    {
        return Deserialize(JsonSerializer.Serialize(settings));
    }
}

/// <summary>The settings were saved from somewhere else since this change was made from them.</summary>
public class SettingsConflictException(long currentVersion) : Exception("The settings were changed somewhere else.")
{
    public long CurrentVersion { get; } = currentVersion;
}
