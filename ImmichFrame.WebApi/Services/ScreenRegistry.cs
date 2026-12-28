using System.Collections.Concurrent;
using System.Text.RegularExpressions;
using ImmichFrame.WebApi.Database;
using Microsoft.EntityFrameworkCore;

namespace ImmichFrame.WebApi.Services;

public class ScreenDto
{
    public string ClientIdentifier { get; set; } = string.Empty;
    /// <summary>The name given to it, else the one it was opened with (<c>?client=Living%20Room</c>).
    /// Null when it made up its identifier itself.</summary>
    public string? Name { get; set; }
    public DateTime FirstSeenUtc { get; set; }
    public DateTime LastSeenUtc { get; set; }
    public string? UserAgent { get; set; }
    public string? RemoteAddress { get; set; }
}

/// <summary>A screen the frame turned away because it sent a wrong secret, or none.</summary>
public class RejectedScreenDto
{
    public string ClientIdentifier { get; set; } = string.Empty;
    /// <summary>As for <see cref="ScreenDto.Name"/>.</summary>
    public string? Name { get; set; }
    public DateTime FirstRejectedUtc { get; set; }
    public DateTime LastRejectedUtc { get; set; }
    public int Attempts { get; set; }
    /// <summary>False when it sent no secret at all; true when it sent one that didn't match.</summary>
    public bool SentSecret { get; set; }
    public string? UserAgent { get; set; }
    public string? RemoteAddress { get; set; }
}

/// <summary>
/// Remembers the devices showing the frame, keyed by the <c>clientIdentifier</c> they send.
/// Every request updates memory; the database (when there is one) is written at most once per
/// <see cref="PersistInterval"/> per screen, so photo requests stay cheap. In file mode there
/// is no database and screens are kept in memory only, until the next restart.
/// </summary>
public class ScreenRegistry
{
    public static readonly TimeSpan PersistInterval = TimeSpan.FromMinutes(1);

    /// <summary>
    /// A cap on remembered screens, so a misbehaving client cannot fill the database. A new screen
    /// past it takes the place of the one seen longest ago.
    /// </summary>
    public const int MaxScreens = 200;

    /// <summary>A cap on remembered rejections, which are kept in memory only. The one that tried
    /// longest ago makes room for a new one.</summary>
    public const int MaxRejected = 50;

    /// <summary>Rejections older than this are dropped: the screen has given up or been fixed.</summary>
    public static readonly TimeSpan RejectedRetention = TimeSpan.FromDays(7);

    /// <summary>How long after a failed load the stored screens are read again.</summary>
    public static readonly TimeSpan LoadRetryInterval = TimeSpan.FromSeconds(10);

    public const int MaxIdentifierLength = 100;
    private const int MaxUserAgentLength = 300;
    // The same as the admin page's field (maxlength 40).
    internal const int MaxNameLength = 40;

    private readonly IDbContextFactory<SettingsDbContext>? _dbFactory;
    private readonly TimeProvider _time;
    private readonly ILogger<ScreenRegistry> _logger;
    private readonly ConcurrentDictionary<string, Entry> _screens = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, RejectedScreenDto> _rejected = new(StringComparer.Ordinal);
    private readonly SemaphoreSlim _loadLock = new(1, 1);
    private readonly SemaphoreSlim _writeLock = new(1, 1);
    private volatile bool _loaded;
    private DateTime _retryLoadAtUtc = DateTime.MinValue;

    private sealed class Entry
    {
        public required ScreenRecord Record { get; init; }
        public DateTime? PersistedAtUtc { get; set; }
    }

    public ScreenRegistry(IDbContextFactory<SettingsDbContext>? dbFactory, TimeProvider time, ILogger<ScreenRegistry> logger)
    {
        _dbFactory = dbFactory;
        _time = time;
        _logger = logger;
    }

    private DateTime Now => _time.GetUtcNow().UtcDateTime;

    /// <summary>Records a request from a screen. Persists when the screen is new or its last write is older than <see cref="PersistInterval"/>.</summary>
    public async Task RecordAsync(string clientIdentifier, string? userAgent, string? remoteAddress)
    {
        var id = Normalize(clientIdentifier);
        if (id == null)
        {
            return;
        }

        await EnsureLoadedAsync();
        var now = Now;
        userAgent = Truncate(userAgent, MaxUserAgentLength);

        // It has the right secret now.
        _rejected.TryRemove(id, out _);

        if (!_screens.TryGetValue(id, out var entry))
        {
            // Full: the screen seen longest ago makes room. A screen in use now must not be
            // turned away because of old ones that were never forgotten.
            while (_screens.Count >= MaxScreens && OldestScreen() is { } oldest)
            {
                await ForgetAsync(oldest);
            }

            entry = _screens.GetOrAdd(id, _ => new Entry
            {
                Record = new ScreenRecord { ClientIdentifier = id, FirstSeenUtc = now, LastSeenUtc = now }
            });
        }

        bool persist;
        lock (entry)
        {
            entry.Record.LastSeenUtc = now;
            entry.Record.UserAgent = userAgent ?? entry.Record.UserAgent;
            entry.Record.RemoteAddress = remoteAddress ?? entry.Record.RemoteAddress;
            persist = entry.PersistedAtUtc == null || now - entry.PersistedAtUtc.Value >= PersistInterval;
            if (persist)
            {
                entry.PersistedAtUtc = now;
            }
        }

        if (persist)
        {
            await WriteAsync(id, entry);
        }
    }

    /// <summary>
    /// The screen to forget when the list is full: the one seen longest ago among those nobody
    /// has named, since a name is the admin's own work. A named screen goes only when every
    /// screen has a name.
    /// </summary>
    private string? OldestScreen() =>
        _screens
            .Select(e =>
            {
                lock (e.Value)
                {
                    return (Id: e.Key, Named: !string.IsNullOrEmpty(e.Value.Record.Name), e.Value.Record.LastSeenUtc);
                }
            })
            .OrderBy(e => e.Named)
            .ThenBy(e => e.LastSeenUtc)
            .Select(e => e.Id)
            .FirstOrDefault();

    /// <summary>
    /// Records a request turned away for a wrong or missing secret. Kept in memory only, capped
    /// at <see cref="MaxRejected"/>: it's a hint for the admin, not an audit log.
    /// </summary>
    public void RecordRejected(string clientIdentifier, string? userAgent, string? remoteAddress, bool sentSecret)
    {
        var id = Normalize(clientIdentifier);
        if (id == null)
        {
            return;
        }

        var now = Now;
        Prune(now);
        while (!_rejected.ContainsKey(id) && _rejected.Count >= MaxRejected
               && _rejected.Values.MinBy(r => r.LastRejectedUtc) is { } oldest)
        {
            _rejected.TryRemove(oldest.ClientIdentifier, out _);
        }

        var entry = _rejected.GetOrAdd(id, _ => new RejectedScreenDto
        {
            ClientIdentifier = id,
            FirstRejectedUtc = now
        });
        lock (entry)
        {
            entry.LastRejectedUtc = now;
            entry.Attempts++;
            entry.SentSecret = sentSecret;
            entry.UserAgent = Truncate(userAgent, MaxUserAgentLength) ?? entry.UserAgent;
            entry.RemoteAddress = remoteAddress ?? entry.RemoteAddress;
        }
    }

    public async Task<IReadOnlyList<RejectedScreenDto>> GetRejectedAsync()
    {
        await EnsureLoadedAsync();
        Prune(Now);
        var rejected = _rejected.Values
            .Select(r =>
            {
                lock (r)
                {
                    return new RejectedScreenDto
                    {
                        ClientIdentifier = r.ClientIdentifier,
                        FirstRejectedUtc = DateTime.SpecifyKind(r.FirstRejectedUtc, DateTimeKind.Utc),
                        LastRejectedUtc = DateTime.SpecifyKind(r.LastRejectedUtc, DateTimeKind.Utc),
                        Attempts = r.Attempts,
                        SentSecret = r.SentSecret,
                        UserAgent = r.UserAgent,
                        RemoteAddress = r.RemoteAddress
                    };
                }
            })
            .OrderByDescending(r => r.LastRejectedUtc)
            .ToList();

        var screens = KnownScreens();
        var names = DisplayNames(screens.Select(s => (s.ClientIdentifier, s.Name)).Concat(rejected
            .ExceptBy(screens.Select(s => s.ClientIdentifier), r => r.ClientIdentifier)
            .OrderBy(r => r.FirstRejectedUtc)
            .Select(r => (r.ClientIdentifier, (string?)null))));
        foreach (var screen in rejected)
        {
            screen.Name = names[screen.ClientIdentifier];
        }

        return rejected;
    }

    /// <summary>Clears a rejection. It comes back if the screen tries again with a wrong secret.</summary>
    public bool DismissRejected(string clientIdentifier) => _rejected.TryRemove(clientIdentifier, out _);

    private void Prune(DateTime now)
    {
        foreach (var (id, r) in _rejected)
        {
            if (now - r.LastRejectedUtc > RejectedRetention)
            {
                _rejected.TryRemove(id, out _);
            }
        }
    }

    public async Task<IReadOnlyList<ScreenDto>> GetScreensAsync()
    {
        await EnsureLoadedAsync();
        var screens = KnownScreens();
        var names = DisplayNames(screens.Select(s => (s.ClientIdentifier, s.Name)));
        foreach (var screen in screens)
        {
            screen.Name = names[screen.ClientIdentifier];
        }

        return screens.OrderByDescending(s => s.LastSeenUtc).ToList();
    }

    /// <summary>The known screens with only the names given to them, first seen first.</summary>
    private List<ScreenDto> KnownScreens() =>
        _screens.Values
            .Select(e =>
            {
                lock (e)
                {
                    return ToDto(e.Record);
                }
            })
            .OrderBy(s => s.FirstSeenUtc)
            .ThenBy(s => s.ClientIdentifier, StringComparer.Ordinal)
            .ToList();

    /// <summary>
    /// What each screen is called: the name given to it, else the one it was opened with. No two are
    /// the same: a second "Kitchen" is "Kitchen 2".
    /// </summary>
    private static Dictionary<string, string?> DisplayNames(IEnumerable<(string Id, string? Name)> screens)
    {
        var list = screens.ToList();
        var taken = list.Select(s => SettingsService.NameKey(s.Name)).ToHashSet();
        var names = new Dictionary<string, string?>(StringComparer.Ordinal);
        foreach (var (id, given) in list)
        {
            var name = given ?? NameFromIdentifier(id);
            if (given == null && name != null)
            {
                var opened = name;
                for (var n = 2; !taken.Add(SettingsService.NameKey(name)); n++)
                {
                    name = $"{Truncate(opened, MaxNameLength - $" {n}".Length)} {n}";
                }
            }

            names[id] = name;
        }

        return names;
    }

    // What a browser or an app makes up for itself: a GUID, a device's hexadecimal id, a MAC address.
    private static readonly Regex GeneratedIdentifier =
        new(@"^[{(]?(?=.*[0-9])[0-9a-fA-F](?:[-:_]?[0-9a-fA-F]){11,}[)}]?\z");

    /// <summary>A screen's identifier as its name, or null when nobody chose it or it can't be one.</summary>
    private static string? NameFromIdentifier(string identifier)
    {
        var name = SettingsService.CleanName(identifier);
        return GeneratedIdentifier.IsMatch(name) || !name.Any(char.IsLetterOrDigit) || IsReservedName(name)
            ? null
            : Truncate(name, MaxNameLength);
    }

    /// <summary>"Unnamed …" is how a screen without a name is listed, so it isn't a name of its own.</summary>
    internal static bool IsReservedName(string name)
    {
        var key = SettingsService.NameKey(name);
        return key == "unnamed" || key.StartsWith("unnamed ");
    }

    /// <summary>Names a screen. A blank name goes back to the one it was opened with. Returns false for
    /// an unknown screen.</summary>
    public async Task<bool> RenameAsync(string clientIdentifier, string? name)
    {
        await EnsureLoadedAsync();
        if (!_screens.TryGetValue(clientIdentifier, out var entry))
        {
            return false;
        }

        lock (entry)
        {
            // Invisible characters alone aren't a name (as for accounts): the row would be blank.
            var clean = SettingsService.CleanName(name);
            entry.Record.Name = clean.Length == 0 ? null : Truncate(clean, MaxNameLength);
        }

        await WriteAsync(clientIdentifier, entry);
        return true;
    }

    /// <summary>Forgets a screen. It reappears, without the name given to it, the next time it asks for photos.</summary>
    public async Task<bool> ForgetAsync(string clientIdentifier)
    {
        await EnsureLoadedAsync();
        if (!_screens.TryRemove(clientIdentifier, out _))
        {
            return false;
        }

        if (_dbFactory == null)
        {
            return true;
        }

        await _writeLock.WaitAsync();
        try
        {
            await using var db = await _dbFactory.CreateDbContextAsync();
            await db.Screens.Where(s => s.ClientIdentifier == clientIdentifier).ExecuteDeleteAsync();
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Could not delete screen '{id}' from the database: {message}", clientIdentifier, ex.Message);
        }
        finally
        {
            _writeLock.Release();
        }

        return true;
    }

    private async Task EnsureLoadedAsync()
    {
        if (_loaded || Now < _retryLoadAtUtc)
        {
            return;
        }

        await _loadLock.WaitAsync();
        try
        {
            if (_loaded || Now < _retryLoadAtUtc)
            {
                return;
            }

            if (_dbFactory != null)
            {
                try
                {
                    await using var db = await _dbFactory.CreateDbContextAsync();
                    foreach (var record in await db.Screens.AsNoTracking().ToListAsync())
                    {
                        var entry = _screens.GetOrAdd(record.ClientIdentifier, _ => new Entry { Record = record, PersistedAtUtc = record.LastSeenUtc });
                        // Seen since a load that failed: it gets back what's stored.
                        lock (entry)
                        {
                            entry.Record.FirstSeenUtc = record.FirstSeenUtc;
                            entry.Record.Name ??= record.Name;
                        }
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogWarning("Could not load screens from the database, trying again shortly: {message}", ex.Message);
                    _retryLoadAtUtc = Now + LoadRetryInterval;
                    return;
                }
            }

            _loaded = true;
        }
        finally
        {
            _loadLock.Release();
        }
    }

    /// <summary>
    /// Writes a screen as it is now. The record is read under the write lock, not when the write
    /// was asked for: a heartbeat's older copy can't land after a rename and undo it, and a screen
    /// forgotten in the meantime isn't written back. Nothing is written until the stored screens
    /// have been read: this one may have a name there.
    /// </summary>
    private async Task WriteAsync(string id, Entry entry)
    {
        if (_dbFactory == null || !_loaded)
        {
            return;
        }

        await _writeLock.WaitAsync();
        try
        {
            if (!_screens.TryGetValue(id, out var current) || !ReferenceEquals(current, entry))
            {
                return;
            }

            await using var db = await _dbFactory.CreateDbContextAsync();
            ScreenRecord snapshot;
            lock (entry)
            {
                snapshot = Copy(entry.Record);
            }

            var row = await db.Screens.FindAsync(snapshot.ClientIdentifier);
            if (row == null)
            {
                db.Screens.Add(snapshot);
            }
            else
            {
                row.Name = snapshot.Name;
                row.LastSeenUtc = snapshot.LastSeenUtc;
                row.UserAgent = snapshot.UserAgent;
                row.RemoteAddress = snapshot.RemoteAddress;
            }

            await db.SaveChangesAsync();
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Could not save screen '{id}' to the database: {message}", id, ex.Message);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    private static string? Normalize(string? clientIdentifier)
    {
        if (string.IsNullOrWhiteSpace(clientIdentifier))
        {
            return null;
        }

        // Kept as sent (dashes and all), so the admin sees what the screen calls itself;
        // control characters are dropped and the length is capped.
        var cleaned = new string(clientIdentifier.Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (cleaned.Length == 0)
        {
            return null;
        }

        return cleaned.Length > MaxIdentifierLength ? cleaned[..MaxIdentifierLength] : cleaned;
    }

    /// <summary>
    /// At most <paramref name="max"/> UTF-16 units, cut between whole characters (grapheme
    /// clusters): never half an emoji such as 👨‍👩‍👧 left ending in a joiner.
    /// </summary>
    internal static string? Truncate(string? value, int max)
    {
        if (value == null || value.Length <= max) return value;
        var end = 0;
        var elements = System.Globalization.StringInfo.GetTextElementEnumerator(value);
        while (elements.MoveNext())
        {
            var next = elements.ElementIndex + ((string)elements.Current).Length;
            if (next > max) break;
            end = next;
        }
        return value[..end];
    }

    private static ScreenRecord Copy(ScreenRecord r) => new()
    {
        ClientIdentifier = r.ClientIdentifier,
        Name = r.Name,
        FirstSeenUtc = r.FirstSeenUtc,
        LastSeenUtc = r.LastSeenUtc,
        UserAgent = r.UserAgent,
        RemoteAddress = r.RemoteAddress
    };

    private static ScreenDto ToDto(ScreenRecord r) => new()
    {
        ClientIdentifier = r.ClientIdentifier,
        Name = r.Name,
        FirstSeenUtc = DateTime.SpecifyKind(r.FirstSeenUtc, DateTimeKind.Utc),
        LastSeenUtc = DateTime.SpecifyKind(r.LastSeenUtc, DateTimeKind.Utc),
        UserAgent = r.UserAgent,
        RemoteAddress = r.RemoteAddress
    };
}
