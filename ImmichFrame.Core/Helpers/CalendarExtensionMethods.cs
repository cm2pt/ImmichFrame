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

        // In the server's time. A time with a zone (TZID, or UTC) is converted: Ical.Net's
        // AsSystemLocal keeps its wall-clock time ("15:00 New York" as 15:00 here). A floating
        // time or a date is the same everywhere, as written.
        // A time in a named zone is converted to the server's; a floating time or a date is the
        // server's own wall clock, marked local so it's sent with the server's offset.
        private static DateTime Local(IDateTime time) =>
            time.HasTime && !string.IsNullOrEmpty(time.TzId)
                ? time.AsUtc.ToLocalTime()
                : DateTime.SpecifyKind(time.AsSystemLocal, DateTimeKind.Local);
    }
}
