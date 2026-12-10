using Ical.Net.CalendarComponents;
using Ical.Net.DataTypes;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Models;

namespace ImmichFrame.WebApi.Helpers
{
    public static class CalendarExtensionMethods
    {
        /// <summary>
        /// One occurrence of an event, at its own time: a repeating event's occurrences each have
        /// their own date, which the event's DTSTART (the series' first) doesn't.
        /// </summary>
        public static IAppointment ToAppointment(this Occurrence occurrence)
        {
            var calEvent = occurrence.Source as CalendarEvent;
            var start = Local(occurrence.Period.StartTime);
            return new Appointment
            {
                Summary = calEvent?.Summary ?? "",
                Description = calEvent?.Description ?? "",
                StartTime = start,
                Duration = occurrence.Period.Duration,
                EndTime = End(occurrence.Period, start),
                Location = calEvent?.Location ?? ""
            };
        }

        // An event may leave out DTEND (RFC 5545 3.6.1). Its period then ends after its DURATION,
        // which for an all-day event is the day (Ical.Net leaves the period's end at its start), or
        // when it starts.
        private static DateTime End(Period period, DateTime start)
        {
            var end = period.EndTime == null ? start : Local(period.EndTime);
            return end > start ? end : start + period.Duration;
        }

        // A time in a zone (TZID, or UTC) is an instant: converted to the server's time and sent with
        // its offset (Ical.Net's AsSystemLocal would keep its wall clock, "15:00 New York" as 15:00
        // here). A floating time or a date reads the same everywhere: it carries no zone, so it's
        // sent without an offset and each screen shows it as written.
        private static DateTime Local(IDateTime time) =>
            time.HasTime && (time.IsUtc || !string.IsNullOrEmpty(time.TzId))
                ? time.AsUtc.ToLocalTime()
                : DateTime.SpecifyKind(time.Value, DateTimeKind.Unspecified);
    }
}
