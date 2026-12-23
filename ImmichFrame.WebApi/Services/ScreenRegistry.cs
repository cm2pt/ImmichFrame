using System.Collections.Concurrent;
using ImmichFrame.WebApi.Database;
using Microsoft.EntityFrameworkCore;

namespace ImmichFrame.WebApi.Services;

public class ScreenDto
{
    public string ClientIdentifier { get; set; } = string.Empty;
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
    /// <summary>The name given to it, when it was a known screen before its secret went stale.</summary>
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

    /// <summary>A cap on remembered rejections, which are kept in memory only.</summary>
    public const int MaxRejected = 50;

    /// <summary>Rejections older than this are dropped: the screen has given up or been fixed.</summary>
    public static readonly TimeSpan RejectedRetention = TimeSpan.FromDays(7);

    /// <summary>A cap on names waiting for their screen (see <see cref="ExpectNamedAsync"/>).</summary>
    public const int MaxExpected = 50;

    /// <summary>A name handed out in a link waits this long for its screen to open the link.</summary>
    public static readonly TimeSpan ExpectedRetention = TimeSpan.FromDays(7);

    public const int MaxIdentifierLength = 100;
    private const int MaxUserAgentLength = 300;
    // The same as the admin page's field (maxlength 40).
    internal const int MaxNameLength = 40;

    private readonly IDbContextFactory<SettingsDbContext>? _dbFactory;
    private readonly TimeProvider _time;
    private readonly ILogger<ScreenRegistry> _logger;
    private readonly ConcurrentDictionary<string, Entry> _screens = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, RejectedScreenDto> _rejected = new(StringComparer.Ordinal);
    // Identifiers the admin page put in a link as the screen's name (?client=Kitchen), with when.
    private readonly ConcurrentDictionary<string, DateTime> _expected = new(StringComparer.Ordinal);
    private readonly SemaphoreSlim _loadLock = new(1, 1);
    private readonly SemaphoreSlim _writeLock = new(1, 1);
    private volatile bool _loaded;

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

        // A link from Add a Screen calls the screen by the name typed there: that's its name. A
        // screen's first requests come in parallel, so whichever takes the name gives it to the one
        // entry they share, and writes it.
        var expectedName = !_expected.IsEmpty && _expected.TryRemove(id, out var expectedAt) && now - expectedAt <= ExpectedRetention
            ? FreeName(id, id)
            : null;

        bool persist;
        lock (entry)
        {
            var named = expectedName != null && string.IsNullOrEmpty(entry.Record.Name);
            if (named)
            {
                entry.Record.Name = expectedName;
            }

            entry.Record.LastSeenUtc = now;
            entry.Record.UserAgent = userAgent ?? entry.Record.UserAgent;
            entry.Record.RemoteAddress = remoteAddress ?? entry.Record.RemoteAddress;
            persist = named || entry.PersistedAtUtc == null || now - entry.PersistedAtUtc.Value >= PersistInterval;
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
    /// Remembers that the admin page gave out a link that calls a screen by this identifier
    /// (Add a Screen's Name field becomes <c>?client=Kitchen</c>), so the screen takes it as its
    /// name when it first shows up, instead of being listed as "Unnamed". A screen already known
    /// without a name takes it now. Kept in memory for <see cref="ExpectedRetention"/>, at most
    /// <see cref="MaxExpected"/>: a hint, like the rejections.
    /// </summary>
    public async Task ExpectNamedAsync(string clientIdentifier)
    {
        var id = Normalize(clientIdentifier);
        if (id == null)
        {
            return;
        }

        await EnsureLoadedAsync();
        if (_screens.TryGetValue(id, out var known))
        {
            bool unnamed;
            lock (known)
            {
                unnamed = string.IsNullOrEmpty(known.Record.Name);
            }

            if (unnamed && FreeName(id, id) is { } name)
            {
                await RenameAsync(id, name);
            }

            return;
        }

        var now = Now;
        foreach (var (key, at) in _expected)
        {
            if (now - at > ExpectedRetention) _expected.TryRemove(key, out _);
        }

        // Full: the name given out longest ago makes room.
        while (!_expected.ContainsKey(id) && _expected.Count >= MaxExpected
               && _expected.OrderBy(e => e.Value).Select(e => e.Key).FirstOrDefault() is { } oldest)
        {
            _expected.TryRemove(oldest, out _);
        }

        _expected[id] = now;
    }

    /// <summary>
    /// <paramref name="name"/> as a screen's name (cleaned, at most 40 characters), or null when
    /// it can't be one: blank, "Unnamed …" (how screens without a name are listed), or another
    /// screen's name.
    /// </summary>
    private string? FreeName(string clientIdentifier, string name)
    {
        var clean = Truncate(SettingsService.CleanName(name), MaxNameLength) ?? "";
        var key = SettingsService.NameKey(clean);
        if (key.Length == 0 || key == "unnamed" || key.StartsWith("unnamed "))
        {
            return null;
        }

        foreach (var (id, entry) in _screens)
        {
            if (id == clientIdentifier) continue;
            lock (entry)
            {
                if (SettingsService.NameKey(entry.Record.Name) == key) return null;
            }
        }

        return clean;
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
        if (!_rejected.ContainsKey(id) && _rejected.Count >= MaxRejected)
        {
            return;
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
        return _rejected.Values
            .Select(r =>
            {
                lock (r)
                {
                    string? name = null;
                    if (_screens.TryGetValue(r.ClientIdentifier, out var known))
                    {
                        lock (known)
                        {
                            name = known.Record.Name;
                        }
                    }

                    return new RejectedScreenDto
                    {
                        ClientIdentifier = r.ClientIdentifier,
                        Name = name,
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
        return _screens.Values
            .Select(e =>
            {
                lock (e)
                {
                    return ToDto(e.Record);
                }
            })
            .OrderByDescending(s => s.LastSeenUtc)
            .ToList();
    }

    /// <summary>Names a screen. A blank name clears it. Returns false for an unknown screen.</summary>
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

    /// <summary>Forgets a screen. It reappears, unnamed, the next time it asks for photos.</summary>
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
        if (_loaded)
        {
            return;
        }

        await _loadLock.WaitAsync();
        try
        {
            if (_loaded)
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
                        _screens.TryAdd(record.ClientIdentifier, new Entry { Record = record, PersistedAtUtc = record.LastSeenUtc });
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogWarning("Could not load screens from the database, keeping them in memory only: {message}", ex.Message);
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
    /// forgotten in the meantime isn't written back.
    /// </summary>
    private async Task WriteAsync(string id, Entry entry)
    {
        if (_dbFactory == null)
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
