using System.Net.Http.Headers;
using System.Text;
using Ical.Net;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.WebApi.Helpers;
using Microsoft.Extensions.Logging;

public class IcalCalendarService : ICalendarService
{
    private readonly IGeneralSettings _serverSettings;
    private readonly ILogger<IcalCalendarService> _logger;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ApiCache _appointmentCache = new(TimeSpan.FromMinutes(15));

    public IcalCalendarService(IGeneralSettings serverSettings, ILogger<IcalCalendarService> logger, IHttpClientFactory httpClientFactory)
    {
        _logger = logger;
        _serverSettings = serverSettings;
        _httpClientFactory = httpClientFactory;
    }

    /// <summary>The most days ahead a frame shows: a month of events is already a long list.</summary>
    public const int MaxDaysAhead = 31;

    public async Task<List<IAppointment>> GetAppointments()
    {
        var days = Math.Clamp(_serverSettings.CalendarDaysAhead, 1, MaxDaysAhead);
        return await _appointmentCache.GetOrAddAsync($"appointments_{days}", async () =>
        {
            var appointments = new List<IAppointment>();

            List<(string? auth, string url)> cals = _serverSettings.Webcalendars.Select<string, (string? auth, string url)?>(x =>
            {
                var link = SplitCredentials(x);
                if (link == null)
                {
                    _logger.LogError($"Invalid calendar URL: '{x}'");
                }
                return link;
            }).Where(x => x != null).Select(x => x!.Value).ToList();

            var icals = await GetCalendars(cals);

            foreach (var ical in icals)
            {
                var calendar = Calendar.Load(ical);

                appointments.AddRange(Upcoming(calendar, days));
            }

            return appointments;
        });
    }

    /// <summary>
    /// A calendar link as it's fetched: webcal:// (and webcals://) is https://, and a user name
    /// and password in the link become Basic authentication. Null when it isn't a link.
    /// </summary>
    public static (string? auth, string url)? SplitCredentials(string link)
    {
        try
        {
            var uri = new Uri(ToHttp(link));
            if (!string.IsNullOrEmpty(uri.UserInfo))
            {
                var url = uri.GetComponents(UriComponents.AbsoluteUri & ~UriComponents.UserInfo, UriFormat.UriEscaped);
                return (Uri.UnescapeDataString(uri.UserInfo), url);
            }
            return (null, link);
        }
        catch (UriFormatException)
        {
            return null;
        }
    }

    /// <summary>webcal:// and webcals:// are https:// for anything but a calendar app.</summary>
    public static string ToHttp(string link) =>
        System.Text.RegularExpressions.Regex.Replace(link, "^webcals?://", "https://", System.Text.RegularExpressions.RegexOptions.IgnoreCase);

    /// <summary>
    /// A calendar's events from the start of today, for <paramref name="days"/> days, as the frame
    /// shows them: each occurrence of a repeating event at its own time. To-dos and journal entries
    /// aren't appointments.
    /// </summary>
    public static IEnumerable<IAppointment> Upcoming(Calendar calendar, int days) =>
        calendar.GetOccurrences(DateTime.Today, DateTime.Today.AddDays(Math.Clamp(days, 1, MaxDaysAhead)))
            .Where(x => x.Source is Ical.Net.CalendarComponents.CalendarEvent)
            .Select(x => x.ToAppointment());

    public async Task<List<string>> GetCalendars(IEnumerable<(string? auth, string url)> calendars)
    {
        var icals = new List<string>();
        var client = _httpClientFactory.CreateClient();

        foreach (var calendar in calendars)
        {
            _logger.LogDebug($"Loading calendar: {(calendar.auth != null ? "[authenticated]" : "no auth")} - {calendar.url}");

            string httpUrl = ToHttp(calendar.url);

            using var request = new HttpRequestMessage(HttpMethod.Get, httpUrl);

            if (!string.IsNullOrEmpty(calendar.auth))
            {
                var byteArray = Encoding.UTF8.GetBytes(calendar.auth);
                request.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(byteArray));
            }

            using var response = await client.SendAsync(request);
            if (response.IsSuccessStatusCode)
            {
                icals.Add(await response.Content.ReadAsStringAsync());
            }
            else
            {
                _logger.LogError($"Failed to load calendar data from '{httpUrl}' (Status: {response.StatusCode})");
            }
        }

        return icals;
    }
}