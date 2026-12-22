using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ImmichFrame.Core.Exceptions;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.WebApi.Database;
using ImmichFrame.WebApi.Helpers.Config;
using ImmichFrame.WebApi.Models;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace ImmichFrame.WebApi.Services;

public class SettingsHistoryEntryDto
{
    public long Version { get; set; }
    public DateTime SavedAtUtc { get; set; }

    /// <summary>What this save changed compared with the version before it. Secret values never appear.</summary>
    public List<string> Changes { get; set; } = new();
}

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

    /// <summary>How many previous settings documents are kept for undo. The page saves every change by
    /// itself, so this covers an evening of trying things out, not just a few sittings.</summary>
    public const int HistoryLimit = 200;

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
            _logger.LogCritical("Existing configuration is invalid and was not imported: {message}. Fix the configuration and restart.", ex.Message);
            _raw = raw;
            _current = ValidateOrSafeMode(raw);
            return;
        }

        var source = DetectImportSource();
        db.SettingsDocuments.Add(new SettingsDocument
        {
            Id = 1,
            Json = Serialize(raw),
            UpdatedAtUtc = DateTime.UtcNow,
            ImportedFrom = source,
            Version = 1
        });
        await db.SaveChangesAsync();

        _raw = raw;
        _version = 1;
        _current = validated;
        _logger.LogInformation("Imported existing configuration ({source}) into the database. The database is now the source of truth; later changes to the file are ignored.", source);
        _logger.LogInformation(
            "To keep {source} as the source of truth and disable the admin UI, set {env}=file and restart. The config directory can then be read-only.",
            source, SettingsSourceParser.EnvVar);
    }

    /// <param name="expectedVersion">The version the change was made from (the admin page's
    /// If-Match); a save from an older version is refused with <see cref="SettingsConflictException"/>.</param>
    public async Task<IServerSettings> UpdateAsync(ServerSettings raw, long? expectedVersion = null)
    {
        EnsureMutable();
        await _updateLock.WaitAsync();
        try
        {
            CheckVersion(expectedVersion);
            await ResolveSavedKeysAsync(raw);
            CheckAdminInput(raw, _raw);
            return await PersistAsync(raw, NormalizeAndValidate(raw, keepBroken: true));
        }
        finally
        {
            _updateLock.Release();
        }
    }

    private void CheckVersion(long? expectedVersion)
    {
        if (expectedVersion is { } expected && expected != _version)
            throw new SettingsConflictException(_version);
    }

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
    /// versions being restored load as before. And only what the save changes: an odd value that
    /// came from one of those stays as it is, and mustn't stop anything else from being saved.
    /// </summary>
    internal static void CheckAdminInput(ServerSettings raw, ServerSettings saved)
    {
        var accounts = raw.AccountsImpl?.ToList() ?? [];
        var savedAccounts = saved.AccountsImpl?.ToList() ?? [];
        // By value, not by place: accounts can be added, removed or moved in the same save.
        bool AccountChanged<T>(ServerAccountSettings account, Func<ServerAccountSettings, T> of) =>
            !savedAccounts.Any(a => EqualityComparer<T>.Default.Equals(of(a), of(account)));
        for (var i = 0; i < accounts.Count; i++)
        {
            var account = accounts[i];
            var name = CleanName(account.Name) is { Length: > 0 } clean ? clean : $"Account {i + 1}";
            if (!IsWebLink(account.ImmichServerUrl) && AccountChanged(account, a => a.ImmichServerUrl))
                throw new SettingsNotValidException($"{name}: the server address must be a web address, like http://immich:2283.");
            var keyChanged = AccountChanged(account, a => (a.ApiKey, a.ApiKeyFile));
            if (keyChanged && !string.IsNullOrWhiteSpace(account.ApiKeyFile) && !File.Exists(account.ApiKeyFile))
                throw new SettingsNotValidException($"{name}: there’s no key file at {account.ApiKeyFile} on the ImmichFrame server.");
            if (keyChanged && !string.IsNullOrWhiteSpace(account.ApiKey) && !string.IsNullOrWhiteSpace(account.ApiKeyFile))
                throw new SettingsNotValidException($"{name}: use either an API key or a key file, not both.");
            // The key goes into a request header: a file with more than the key (several lines, a
            // config file) would save and then break every request to Immich.
            if (keyChanged && !string.IsNullOrWhiteSpace(account.ApiKeyFile))
            {
                var key = ReadKeyFile(account.ApiKeyFile)
                    ?? throw new SettingsNotValidException($"{name}: ImmichFrame can’t read the key file at {account.ApiKeyFile}. Check its permissions.");
                if (!IsJustAKey(key))
                    throw new SettingsNotValidException($"{name}: the key file at {account.ApiKeyFile} must hold just the API key, on one line.");
            }
            if (account.ImagesFromDays is < 1 or > 36500 && AccountChanged(account, a => a.ImagesFromDays))
                throw new SettingsNotValidException($"{name}: “Taken in the last” must be a whole number of days from 1 to 36,500.");
            if (account.Rating is < 0 or > 5 && AccountChanged(account, a => a.Rating))
                throw new SettingsNotValidException($"{name}: the minimum rating must be 0 to 5 stars.");
            if (account.ImagesFromDate is { } from && account.ImagesUntilDate is { } until && from > until
                && AccountChanged(account, a => (a.ImagesFromDate, a.ImagesUntilDate)))
                throw new SettingsNotValidException($"{name}: the start date is after the end date.");
        }

        var names = accounts
            .Where(a => NameKey(a.Name).Length > 0)
            .GroupBy(a => NameKey(a.Name), StringComparer.Ordinal)
            .FirstOrDefault(g => g.Count() > 1 && g.Count() > savedAccounts.Count(a => NameKey(a.Name) == g.Key));
        if (names != null)
        {
            var shown = CleanName(names.First().Name);
            throw new SettingsNotValidException($"Two accounts are called {shown}: give each its own name.");
        }

        var general = raw.GeneralSettingsImpl;
        if (general == null) return;
        var before = saved.GeneralSettings;
        bool Changed<T>(Func<IGeneralSettings, T> of) => !EqualityComparer<T>.Default.Equals(of(before), of(general));
        // Named as the admin page names the row (admin-editor.svelte.ts generalProblems, which
        // checks the same things).
        void Range(Func<IGeneralSettings, double> of, double min, double max, string row, string unit, bool whole = true)
        {
            var value = of(general);
            if ((value < min || value > max || (whole && value != Math.Floor(value))) && Changed(of))
                throw new SettingsNotValidException(
                    $"“{row}” must be {(whole ? "a whole" : "a")} number of {unit} from {min.ToString("N0", CultureInfo.InvariantCulture)} to {max.ToString("N0", CultureInfo.InvariantCulture)}.");
        }
        void OneOf(Func<IGeneralSettings, string?> of, string what, params string[] allowed)
        {
            if (!allowed.Contains(of(general)) && Changed(of))
                throw new SettingsNotValidException($"{what} must be one of: {string.Join(", ", allowed)}.");
        }
        void Text(Func<IGeneralSettings, string?> of, Func<string, bool> usable, string message)
        {
            if (of(general) is { } value && !string.IsNullOrWhiteSpace(value) && !usable(value) && Changed(of))
                throw new SettingsNotValidException(message);
        }

        Range(g => g.Interval, 1, 86400, "Time on each photo", "seconds");
        Range(g => g.TransitionDuration, 0, 60, "Change between photos", "seconds", whole: false);
        Range(g => g.RenewImagesDuration, 0, 3650, "Download again after", "days");
        // 0: albums and people are read again for every request.
        Range(g => g.RefreshAlbumPeopleInterval, 0, 8760, "Refresh albums and people", "hours");
        Range(g => g.CalendarDaysAhead, 0, IcalCalendarService.MaxDaysAhead, "Show events for", "days");
        OneOf(g => g.Layout, "The layout", "single", "splitview");
        OneOf(g => g.Style, "The style behind the clock and captions", "none", "solid", "transition", "blur");
        OneOf(g => g.SlideshowOrder, "The order", SlideshowOrders.Random, SlideshowOrders.Shuffle,
            SlideshowOrders.OldestFirst, SlideshowOrders.NewestFirst);
        if (general.UnitSystem != null) OneOf(g => g.UnitSystem, "The units", "metric", "imperial");
        Text(g => g.BaseFontSize, IsTextSize, "The text size must be a CSS size, like 17px.");
        Text(g => g.Language, IsLanguage, "The language isn’t one the frame can show.");
        Text(g => g.WeatherIconUrl, v => IsWebLink(v.Replace("{IconId}", "x")), "The weather icon address must be a web address.");
        CheckCalendars(general.Webcalendars ?? [], before.Webcalendars ?? []);
        Text(g => g.PrimaryColor, IsColour, "The text color isn’t a color, like #ffffff.");
        Text(g => g.SecondaryColor, IsColour, "The box color isn’t a color, like #ffffff.");
        const string unreadable = "can’t be read: letters must be date codes, other text in 'quotes'.";
        Text(g => g.ClockFormat, IsDateFnsPattern, $"The time format {unreadable}");
        Text(g => g.ClockDateFormat, IsDateFnsPattern, $"The date format {unreadable}");
        Text(g => g.PhotoDateFormat, IsDateFnsPattern, $"The date taken format {unreadable}");
        Text(g => g.Webhook, IsWebLink, "The webhook must be a web address, like https://example.com/hook.");
        Text(g => g.WeatherLatLong, IsLatLong, "The weather location must be latitude, longitude, like 38.72, -9.14.");
    }

    private static void CheckCalendars(List<string> calendars, List<string> saved)
    {
        // webcal:// is https:// for a calendar app, so "webcal://x" and "https://x" are one calendar
        // (listed twice, its events would show twice).
        foreach (var calendar in calendars)
        {
            var asHttp = WebcalAsHttps(calendar ?? "");
            if (!IsWebLink(asHttp) && !saved.Contains(calendar!))
                throw new SettingsNotValidException($"The calendar “{calendar}” isn’t a link (https:// or webcal://).");
            int Times(List<string> list) => list.Count(c => CalendarKey(c ?? "") == CalendarKey(asHttp));
            if (Times(calendars) is > 1 and var times && times > Times(saved))
                throw new SettingsNotValidException($"The calendar “{calendar}” is listed twice.");
        }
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
        var longTokens = Regex.Matches(pattern, @"P+p+|P+|p+|''|'(''|[^'])+('|\z)|.", RegexOptions.Singleline);
        var rest = string.Concat(longTokens.Select(m => m.Value[0] is 'P' or 'p' ? "" : m.Value));
        foreach (Match m in Regex.Matches(rest, @"[yYQqMLwIdDecihHKkms]o|([A-Za-z0-9_])\1*|''|'(''|[^'])+('|\z)|.", RegexOptions.Singleline))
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

    private static readonly Regex WebLink = new(
        @"^[Hh][Tt][Tt][Pp][Ss]?://([^\s\u0085\uFEFF\\/?#@]+@)?([A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*|\[[0-9A-Fa-f:.]+\])(:([0-9]{1,5}))?([/?#][^\s\u0085\uFEFF\\]*)?\z",
        RegexOptions.CultureInvariant);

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
    internal static string CalendarKey(string url) =>
        Regex.Replace(WebcalAsHttps(url), "^([A-Za-z]+://)([^/?#]*)",
            m => m.Groups[1].Value.ToLowerInvariant() + m.Groups[2].Value.ToLowerInvariant());

    private static string WebcalAsHttps(string url) => Regex.Replace(url, "^[Ww][Ee][Bb][Cc][Aa][Ll][Ss]?://", "https://");

    /// <summary>
    /// A key file's content, trimmed; null when it can't be read (permissions, gone since the
    /// existence check, not a regular file, or too big to be a key). Never throws: an unreadable
    /// file is the admin's to fix, and must say so rather than fail every save with a 500.
    /// </summary>
    internal static string? ReadKeyFile(string path)
    {
        try
        {
            var info = new FileInfo(path);
            if (!info.Exists || info.Attributes.HasFlag(FileAttributes.Directory) || info.Length > 4096)
                return null;
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var reader = new StreamReader(stream);
            var buffer = new char[4097];
            var read = reader.ReadBlock(buffer, 0, buffer.Length);
            return read > 4096 ? null : new string(buffer, 0, read).Trim();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            return null;
        }
    }

    /// <summary>An API key as a header can carry it: some text, no spaces or control characters.</summary>
    internal static bool IsJustAKey(string key) =>
        key.Length > 0 && !key.Any(c => char.IsControl(c) || char.IsWhiteSpace(c));

    /// <summary>A CSS font size, which is what the frame hands it to: "17px", "1.5vw", "large", "calc(…)".</summary>
    internal static bool IsTextSize(string value) =>
        value.All(char.IsAscii) && Regex.IsMatch(value,
            @"^(([0-9]+(\.[0-9]+)?|\.[0-9]+)(px|rem|em|%|pt|pc|in|cm|mm|q|ex|ch|[sld]?v[wh]|[sld]?vmin|[sld]?vmax)"
            + @"|(xx-|x-)?(small|large)|xxx-large|medium|smaller|larger|(calc|clamp|min|max)\([^;{}]+\))\z",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    // What OpenWeatherMap calls languages date-fns names differently (Czech is its "cz"): the weather
    // follows them, and the frame's dates stay in English.
    private static readonly HashSet<string> WeatherLanguages = new("al cz kr la no sp ua".Split(' '), StringComparer.Ordinal);

    /// <summary>A language the frame has: "pt", "ptBR", "pt-BR" or OpenWeatherMap's "pt_br"
    /// (one separator, after the language), or one only the weather has.</summary>
    internal static bool IsLanguage(string value) =>
        Languages.Contains(value) || WeatherLanguages.Contains(value)
        || (Regex.Match(value, @"^([a-z]{2,3})[-_]([A-Za-z]{2,})\z") is { Success: true } m
            && Languages.Contains(m.Groups[1].Value + (m.Groups[2].Length == 2
                ? m.Groups[2].Value.ToUpperInvariant()
                : char.ToUpperInvariant(m.Groups[2].Value[0]) + m.Groups[2].Value[1..].ToLowerInvariant())));

    /// <summary>A colour the frame can paint: #rgb(a) / #rrggbb(aa), a CSS colour function, or a CSS colour name.</summary>
    internal static bool IsColour(string v)
    {
        return Regex.IsMatch(v, @"^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\z")
               || Regex.IsMatch(v, @"^([rR][gG][bB][aA]?|[hH][sS][lL][aA]?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)\z")
               || (Regex.IsMatch(v, @"^[A-Za-z]+\z") && ColourNames.Contains(v));
    }

    /// <summary>"38.72,-9.14" or "38.72, -9.14": two numbers, within the ranges a place can have.</summary>
    internal static bool IsLatLong(string value)
    {
        var parts = value.Split(',').Select(p => p.Trim(' ', '\t')).ToArray();
        // The same format the page accepts (no exponents, no thousands separators).
        if (parts.Length != 2 || parts.Any(p => !Regex.IsMatch(p, @"^[+-]?[0-9]+(\.[0-9]+)?\z")))
            return false;
        return double.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out var lat)
               && double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var lon)
               && lat is >= -90 and <= 90 && lon is >= -180 and <= 180;
    }

    /// <param name="keepBroken">An account that already couldn't be used (its key file is gone) and
    /// that this save leaves alone doesn't stop the save: it goes on as it was running, or stays out
    /// as after a restart (<see cref="ValidateOrSafeMode"/>).</param>
    private ServerSettings NormalizeAndValidate(ServerSettings raw, bool keepBroken = false)
    {
        Normalize(raw);
        var validated = Clone(raw);
        try
        {
            validated.GeneralSettings.Validate();
            var accounts = new List<ServerAccountSettings>();
            foreach (var (account, asSent) in validated.AccountsImpl.Zip(raw.AccountsImpl))
            {
                try
                {
                    account.ValidateAndInitialize();
                    accounts.Add(account);
                }
                catch (Exception ex) when (keepBroken && _raw.AccountsImpl.Any(a => SameConnection(a, asSent)))
                {
                    _logger.LogWarning("Account '{url}' can't be used as it is: {message}", account.ImmichServerUrl, ex.Message);
                    if (_current.Accounts.OfType<ServerAccountSettings>().FirstOrDefault(a =>
                            a.ImmichServerUrl == account.ImmichServerUrl && a.ApiKeyFile == account.ApiKeyFile) is { } running)
                    {
                        account.ApiKey = running.ApiKey;
                        accounts.Add(account);
                    }
                }
            }

            validated.AccountsImpl = accounts;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // Reading a key file failed (restoring a version whose file has changed since): say so in
            // words, not .NET's "Access to the path … is denied."
            throw new SettingsNotValidException("ImmichFrame can’t read an account’s key file. Check the file and its permissions.", ex);
        }
        catch (Exception ex)
        {
            throw new SettingsNotValidException(ex.Message, ex);
        }

        return validated;
    }

    /// <summary>Whether two accounts reach Immich the same way: the address, and the key or key file.</summary>
    internal static bool SameConnection(ServerAccountSettings a, ServerAccountSettings b) =>
        a.ImmichServerUrl == b.ImmichServerUrl && a.ApiKey == b.ApiKey && a.ApiKeyFile == b.ApiKeyFile;

    /// <summary>Writes the settings and publishes them; settings that are the saved ones already make
    /// no new version. Caller must hold <see cref="_updateLock"/>.</summary>
    private async Task<IServerSettings> PersistAsync(ServerSettings raw, ServerSettings validated, long? restoredFrom = null)
    {
        await using var db = await RequireDbFactory().CreateDbContextAsync();
        var row = await db.SettingsDocuments.FindAsync(1);
        if (row == null)
        {
            row = new SettingsDocument { Id = 1 };
            db.SettingsDocuments.Add(row);
        }

        // An account's Name is only the admin page's label: renaming one mustn't rebuild the
        // slideshow (that would restart an oldest/newest-first round). Compared as they run, key
        // files read, so a key file that changed or came back counts.
        var accountsChanged = AccountsForComparison((ServerSettings)_current) != AccountsForComparison(validated)
            || _current.GeneralSettings.RefreshAlbumPeopleInterval != validated.GeneralSettings.RefreshAlbumPeopleInterval;
        var generalChanged = Serialize(_raw.GeneralSettingsImpl) != Serialize(raw.GeneralSettingsImpl);

        if (row.Version == 0 || Serialize(raw) != Serialize(_raw))
        {
            await WriteAsync(db, row, raw, restoredFrom);
        }
        else if (!accountsChanged)
        {
            return _current;
        }

        _raw = Clone(raw);
        _current = validated;
        _isUnconfigured = false;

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

        return validated;
    }

    private async Task WriteAsync(SettingsDbContext db, SettingsDocument row, ServerSettings raw, long? restoredFrom)
    {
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
        _version = row.Version;
        await TrimHistoryAsync(db);
    }

    private static async Task TrimHistoryAsync(SettingsDbContext db)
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

        var result = new List<SettingsHistoryEntryDto>();
        for (var i = 0; i < versions.Count; i++)
        {
            var (version, savedAt, json, restoredFrom) = versions[i];
            var previous = i + 1 < versions.Count ? versions[i + 1].Json : null;
            List<string> changes;
            if (previous != null)
            {
                changes = SettingsDiff.Describe(previous, json);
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

            result.Add(new SettingsHistoryEntryDto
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
    /// <param name="expectedVersion">As for <see cref="UpdateAsync"/>.</param>
    public async Task<IServerSettings?> RestoreAsync(long version, long? expectedVersion = null)
    {
        EnsureMutable();
        await _updateLock.WaitAsync();
        try
        {
            CheckVersion(expectedVersion);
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
            return await PersistAsync(raw, validated, restoredFrom: version);
        }
        finally
        {
            _updateLock.Release();
        }
    }

    /// <summary>The raw settings for editing: secrets included, ApiKeyFile unresolved.</summary>
    public ServerSettings GetRawSettings() => Clone(_raw);

    /// <summary>
    /// A saved account's server and key, by its place in the list the admin page shows (the raw
    /// settings: in safe mode <see cref="Current"/> leaves invalid accounts out, which would shift
    /// every later one). Null for an unknown index or an account without a usable key.
    /// </summary>
    public (string ServerUrl, string ApiKey)? AdminAccount(int index)
    {
        var account = _raw.AccountsImpl?.ElementAtOrDefault(index);
        if (account == null || string.IsNullOrWhiteSpace(account.ImmichServerUrl)) return null;
        var key = !string.IsNullOrWhiteSpace(account.ApiKeyFile) ? ReadKeyFile(account.ApiKeyFile) : account.ApiKey;
        return string.IsNullOrWhiteSpace(key) ? null : (account.ImmichServerUrl, key);
    }

    /// <summary>
    /// What the admin page gets instead of a saved key: "saved-key:" and a fingerprint of it (the
    /// first 16 hex digits of its SHA-256), which says which key it is without giving it away.
    /// A save, a connection test or a weather lookup that sends it back gets the real key in its
    /// place, matched by fingerprint, so reordering, renaming or moving accounts can't lose one.
    /// </summary>
    public const string SavedKeyPrefix = "saved-key:";

    internal static string Fingerprint(string key) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(key)))[..16]
            .ToLowerInvariant();

    public static bool IsSavedKey([System.Diagnostics.CodeAnalysis.NotNullWhen(true)] string? value) => value?.StartsWith(SavedKeyPrefix, StringComparison.Ordinal) == true;

    internal static string MaskKey(string key) => SavedKeyPrefix + Fingerprint(key);

    /// <summary>The settings for the admin page: as <see cref="GetRawSettings"/>, with each Immich
    /// API key and the weather key replaced by its placeholder.</summary>
    public ServerSettings GetSettingsForAdmin()
    {
        var settings = Clone(_raw);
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
    /// For a connection test or a library lookup: a placeholder only stands for the key of an
    /// account on that same server, so a saved key can't be sent to an address typed into the
    /// request. Null when no account on that server has it (moved, or not saved any more).
    /// </summary>
    public string? ResolveSavedKeyFor(string? value, string? serverUrl) =>
        ResolveFrom(value, (_raw.AccountsImpl ?? [])
            .Where(a => SameServer(a.ImmichServerUrl, serverUrl))
            .Select(a => a.ApiKey));

    /// <summary>For the weather lookups: a placeholder only stands for the saved weather key.</summary>
    public string? ResolveSavedWeatherKey(string? value) =>
        ResolveFrom(value, [_raw.GeneralSettingsImpl?.WeatherApiKey]);

    internal static bool SameServer(string? a, string? b) =>
        !string.IsNullOrWhiteSpace(a) && !string.IsNullOrWhiteSpace(b)
        && string.Equals(a.Trim().TrimEnd('/'), b.Trim().TrimEnd('/'), StringComparison.OrdinalIgnoreCase);

    private static string? ResolveFrom(string? value, IEnumerable<string?> keys)
    {
        if (!IsSavedKey(value)) return value;
        var fingerprint = value[SavedKeyPrefix.Length..];
        return keys.FirstOrDefault(k => !string.IsNullOrEmpty(k) && Fingerprint(k) == fingerprint);
    }

    private static IEnumerable<string?> SavedKeys(ServerSettings settings) =>
        (settings.AccountsImpl ?? []).Select(a => a.ApiKey)
            .Append(settings.GeneralSettingsImpl?.WeatherApiKey);

    /// <summary>
    /// The keys of the kept previous versions. Undo sends back the page's earlier document, whose
    /// placeholders can stand for a key that only an older version still holds (an account removed,
    /// a key replaced): those resolve from here.
    /// </summary>
    private async Task<List<string?>> HistoryKeysAsync()
    {
        if (_dbFactory == null) return [];
        await using var db = await _dbFactory.CreateDbContextAsync();
        var documents = await db.SettingsHistory.AsNoTracking().Select(h => h.Json).ToListAsync();
        var keys = new List<string?>();
        foreach (var json in documents)
        {
            try
            {
                keys.AddRange(SavedKeys(Deserialize(json)));
            }
            catch (Exception ex) when (ex is JsonException or SettingsNotValidException)
            {
                // An unreadable old version holds no key anyone can be asking for.
            }
        }
        return keys;
    }

    private async Task ResolveSavedKeysAsync(ServerSettings raw)
    {
        var current = SavedKeys(_raw).ToList();
        List<string?>? history = null;
        async Task<string?> Resolve(string value) =>
            ResolveFrom(value, current) ?? ResolveFrom(value, history ??= await HistoryKeysAsync());

        foreach (var account in raw.AccountsImpl ?? new List<ServerAccountSettings>())
        {
            if (!IsSavedKey(account.ApiKey)) continue;
            account.ApiKey = await Resolve(account.ApiKey)
                ?? throw new SettingsNotValidException(
                    $"{(string.IsNullOrWhiteSpace(account.Name) ? "An account" : CleanName(account.Name))}: its saved API key was changed somewhere else. Reload the page, then try again.");
        }
        if (raw.GeneralSettingsImpl is { } general
            && IsSavedKey(general.WeatherApiKey))
        {
            general.WeatherApiKey = await Resolve(general.WeatherApiKey)
                ?? throw new SettingsNotValidException(
                    "The saved weather key was changed somewhere else. Reload the page, then try again.");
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
            _logger.LogCritical("Stored settings failed validation: {message}. Starting with the valid subset — fix the configuration via the admin UI.", ex.Message);
        }

        var safe = Clone(raw);
        var validAccounts = new List<ServerAccountSettings>();
        foreach (var account in safe.AccountsImpl)
        {
            try
            {
                account.ValidateAndInitialize();
                validAccounts.Add(account);
            }
            catch (Exception ex)
            {
                _logger.LogCritical("Skipping invalid account '{url}': {message}", account.ImmichServerUrl, ex.Message);
            }
        }

        safe.AccountsImpl = validAccounts;
        return safe;
    }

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
