using System.Net;
using System.Net.Http.Headers;
using System.Text;
using Ical.Net;

namespace ImmichFrame.WebApi.Helpers
{
    public class CalendarCheckRequestDto
    {
        /// <summary>The calendar's link, as it's saved (https://, webcal://, with or without a user name).</summary>
        public string? Url { get; set; }

        /// <summary>How many days of events to return, as "Show events for" (1 to 31).</summary>
        public int DaysAhead { get; set; } = 1;
    }

    public class CalendarEventDto
    {
        public DateTime StartTime { get; set; }
        public DateTime EndTime { get; set; }
        public string Summary { get; set; } = string.Empty;
    }

    public class CalendarCheckDto
    {
        /// <summary>The link gave a calendar the frame can read.</summary>
        public bool Ok { get; set; }

        /// <summary>The calendar's own name (X-WR-CALNAME), when it has one.</summary>
        public string? Name { get; set; }

        /// <summary>Why the frame can't use it, in the page's words; empty when it can.</summary>
        public string Message { get; set; } = string.Empty;

        /// <summary>Its events from today for DaysAhead days, first ones first (at most <see cref="CalendarCheck.MaxEvents"/>).</summary>
        public List<CalendarEventDto> Events { get; set; } = new();
    }

    /// <summary>
    /// Loads a calendar link the way the frame does, so the admin page can say whether it works
    /// before it's added, name it, and preview its real events. It fetches only what the frame
    /// itself would fetch once the link is saved, and never returns what the server answered,
    /// only whether it's a calendar, its name and its events.
    /// </summary>
    public static class CalendarCheck
    {
        /// <summary>The named client for calendar checks (registered in Program.cs; tests give it their own handler).</summary>
        public const string HttpClientName = "CalendarCheck";

        /// <summary>The time a calendar may take before the page says it didn't answer.</summary>
        public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(10);

        /// <summary>Redirects followed, as a calendar host may send one or two (http to https, a CDN).</summary>
        public const int MaxRedirects = 5;

        /// <summary>A calendar larger than this isn't read: years of events are a few megabytes at most.</summary>
        public const int MaxBytes = 10 * 1024 * 1024;

        public const int MaxEvents = 20;

        /// <summary>
        /// Checks the link within the client's timeout (<see cref="Timeout"/> for the named client),
        /// which here covers the whole body as well as the answer; <paramref name="aborted"/> stops
        /// it when the page goes away.
        /// </summary>
        public static async Task<CalendarCheckDto> Check(HttpClient http, CalendarCheckRequestDto request,
            CancellationToken aborted = default)
        {
            var link = (request.Url ?? string.Empty).Trim();
            var split = IcalCalendarService.SplitCredentials(link);
            if (split is not { } calendar
                || !Uri.TryCreate(IcalCalendarService.ToHttp(calendar.url), UriKind.Absolute, out var uri)
                || (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
            {
                return Failed("That isn’t a calendar link. It starts with https:// or webcal://.");
            }

            string text;
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(aborted);
            limit.CancelAfter(http.Timeout);
            try
            {
                using var message = new HttpRequestMessage(HttpMethod.Get, uri);
                if (!string.IsNullOrEmpty(calendar.auth))
                {
                    message.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(Encoding.UTF8.GetBytes(calendar.auth)));
                }

                using var response = await http.SendAsync(message, HttpCompletionOption.ResponseHeadersRead, limit.Token);
                if (!response.IsSuccessStatusCode)
                {
                    return Failed(DescribeStatus(response.StatusCode));
                }

                if (response.Content.Headers.ContentLength > MaxBytes)
                {
                    return Failed(TooLarge);
                }

                var read = await ReadAtMost(await response.Content.ReadAsStreamAsync(limit.Token), MaxBytes, limit.Token);
                if (read == null)
                {
                    return Failed(TooLarge);
                }

                text = read;
            }
            catch (OperationCanceledException) when (!aborted.IsCancellationRequested)
            {
                return Failed(NoAnswer);
            }
            catch (Exception ex) when (ex is TimeoutException or IOException && !aborted.IsCancellationRequested)
            {
                return Failed(NoAnswer);
            }
            // A redirect to somewhere that isn't a web address (file://) fails before any request.
            catch (Exception ex) when (ex is HttpRequestException or UriFormatException or InvalidOperationException or NotSupportedException)
            {
                return Failed("The calendar’s server can’t be reached. Check the link.");
            }

            return Read(text, request.DaysAhead);
        }

        /// <summary>What the frame makes of a calendar's text: its name and its events, or why it isn't one.</summary>
        internal static CalendarCheckDto Read(string text, int daysAhead)
        {
            // A sign-in page or a calendar's web view is HTML: the usual mistake is pasting the link
            // to the calendar's page instead of its .ics address.
            if (!text.Contains("BEGIN:VCALENDAR", StringComparison.OrdinalIgnoreCase))
            {
                return Failed(NotACalendar);
            }

            Calendar? calendar;
            try
            {
                calendar = Calendar.Load(text);
            }
            catch (Exception)
            {
                calendar = null;
            }

            if (calendar == null)
            {
                return Failed(NotACalendar);
            }

            List<CalendarEventDto> events;
            try
            {
                events = IcalCalendarService.Upcoming(calendar, daysAhead)
                    .OrderBy(a => a.StartTime)
                    .Take(MaxEvents)
                    .Select(a => new CalendarEventDto { StartTime = a.StartTime, EndTime = a.EndTime, Summary = a.Summary ?? string.Empty })
                    .ToList();
            }
            catch (Exception)
            {
                return Failed(NotACalendar);
            }

            var name = calendar.Properties["X-WR-CALNAME"]?.Value?.ToString()?.Trim();
            return new CalendarCheckDto
            {
                Ok = true,
                Name = string.IsNullOrEmpty(name) ? null : name,
                Events = events
            };
        }

        private const string NotACalendar =
            "That link opens a web page, not a calendar. Use the calendar’s .ics address (its secret or public iCal link).";

        private const string NoAnswer = "The calendar’s server didn’t answer in time. Try again later.";

        private const string TooLarge = "That calendar is too large to load.";

        internal static string DescribeStatus(HttpStatusCode status) => status switch
        {
            HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden =>
                "The calendar needs a sign-in. Use its secret iCal address, or put the user name and password in the link.",
            HttpStatusCode.NotFound or HttpStatusCode.Gone =>
                "There’s no calendar at that address. Check the link.",
            _ => $"The calendar’s server answered with an error (HTTP {(int)status}). Try again later."
        };

        private static CalendarCheckDto Failed(string message) => new() { Ok = false, Message = message };

        /// <summary>The stream as text, or null when it's longer than <paramref name="max"/> bytes.</summary>
        private static async Task<string?> ReadAtMost(Stream stream, int max, CancellationToken cancel)
        {
            await using var _ = stream;
            using var buffer = new MemoryStream();
            var chunk = new byte[81920];
            int count;
            while ((count = await stream.ReadAsync(chunk, cancel)) > 0)
            {
                if (buffer.Length + count > max) return null;
                buffer.Write(chunk, 0, count);
            }

            return Encoding.UTF8.GetString(buffer.GetBuffer(), 0, (int)buffer.Length);
        }
    }
}
