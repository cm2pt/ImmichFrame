using Ical.Net.CalendarComponents;
using Ical.Net.DataTypes;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Models;

namespace ImmichFrame.WebApi.Helpers
{
    public static class CalendarExtensionMethods
    {
        public static IAppointment ToAppointment(this Occurrence occurrence)
        {
            if (occurrence.Source.GetType() == typeof(CalendarEvent)) {
                return ((CalendarEvent)occurrence.Source).ToAppointment();
            }

            return new Appointment
            {
                //Summary = occurrence.Period.Duration.Summary,
                //Description = occurrence.Source.Description,
                StartTime = occurrence.Period.StartTime.AsSystemLocal,
                Duration = occurrence.Period.Duration,
                EndTime = occurrence.Period.EndTime.AsSystemLocal,
                Location = ""
            };
        }
        public static IAppointment ToAppointment(this CalendarEvent calEvent)
        {
            var start = calEvent.Start.AsSystemLocal;
            return new Appointment
            {
                Summary = calEvent.Summary,
                Description = calEvent.Description,
                StartTime = start,
                Duration = calEvent.Duration,
                EndTime = calEvent.End?.AsSystemLocal ?? EndWithoutDtEnd(calEvent, start),
                Location = calEvent.Location
            };
        }

        // An event may leave out DTEND (RFC 5545 3.6.1): it then lasts its DURATION, or the day
        // when it's all day, or ends when it starts.
        private static DateTime EndWithoutDtEnd(CalendarEvent calEvent, DateTime start) =>
            calEvent.Duration > TimeSpan.Zero ? start + calEvent.Duration
            : calEvent.IsAllDay ? start.AddDays(1)
            : start;
    }
}
