using System.Net;
using ImmichFrame.Core.Interfaces;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.Core.Tests.Services;

[TestFixture]
public class IcalCalendarServiceTests
{
    private sealed class StubHandler(string body) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body) });
    }

    private static string Event(string uid, DateTime start) => $"""
        BEGIN:VEVENT
        UID:{uid}
        DTSTAMP:20260101T000000Z
        DTSTART:{start:yyyyMMdd}T100000
        DTEND:{start:yyyyMMdd}T110000
        SUMMARY:{uid}
        END:VEVENT
        """;

    private static async Task<List<string>> Summaries(int daysAhead)
    {
        var ics = string.Join("\n",
            "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:test",
            Event("today", DateTime.Today), Event("in-three-days", DateTime.Today.AddDays(3)),
            "END:VCALENDAR");
        var factory = new Mock<IHttpClientFactory>();
        factory.Setup(f => f.CreateClient(It.IsAny<string>())).Returns(() => new HttpClient(new StubHandler(ics)));
        var settings = new Mock<IGeneralSettings>();
        settings.SetupGet(s => s.Webcalendars).Returns(new List<string> { "https://calendar.example/family.ics" });
        settings.SetupGet(s => s.CalendarDaysAhead).Returns(daysAhead);

        var service = new IcalCalendarService(settings.Object, NullLogger<IcalCalendarService>.Instance, factory.Object);
        return (await service.GetAppointments()).Select(a => a.Summary).ToList();
    }

    [Test]
    public async Task OneDay_ShowsTodayOnly() =>
        Assert.That(await Summaries(1), Is.EqualTo(new[] { "today" }));

    [Test]
    public async Task FiveDays_IncludesLaterEvents() =>
        Assert.That(await Summaries(5), Is.EquivalentTo(new[] { "today", "in-three-days" }));

    [Test]
    public async Task ZeroOrLess_StillShowsToday() =>
        Assert.That(await Summaries(0), Is.EqualTo(new[] { "today" }));
}

[TestFixture]
public class CalendarLinkTests
{
    // The admin page accepts webcals:// and any capitals; the frame fetched only "webcal://" and
    // failed on the rest.
    [TestCase("webcal://cal.example.test/a.ics", "https://cal.example.test/a.ics")]
    [TestCase("webcals://cal.example.test/a.ics", "https://cal.example.test/a.ics")]
    [TestCase("WebCal://cal.example.test/a.ics", "https://cal.example.test/a.ics")]
    [TestCase("https://cal.example.test/a.ics", "https://cal.example.test/a.ics")]
    public void ToHttp_FetchesEveryCalendarSchemeAsHttps(string link, string expected) =>
        Assert.That(IcalCalendarService.ToHttp(link), Is.EqualTo(expected));
}

// REGRESSION: an event without DTEND (allowed: it ends when it starts, or after its DURATION, or
// a day later when it's all day) threw, so the frame's calendar failed for every calendar and the
// admin page called the calendar "a web page".
[TestFixture]
public class EventsWithoutAnEndTests
{
    private static List<IAppointment> Upcoming(params string[] lines)
    {
        var ics = string.Join("\r\n",
            new[] { "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:test", "BEGIN:VEVENT", "UID:a@example.test", "DTSTAMP:20260101T000000Z" }
                .Concat(lines)
                .Concat(new[] { "SUMMARY:Made up", "END:VEVENT", "END:VCALENDAR" }));
        return IcalCalendarService.Upcoming(Ical.Net.Calendar.Load(ics)!, 3).ToList();
    }

    [Test]
    public void ATimedEvent_EndsWhenItStarts()
    {
        var start = DateTime.Today.AddHours(15);
        var events = Upcoming($"DTSTART:{start:yyyyMMdd'T'HHmmss}");

        Assert.That(events, Has.Count.EqualTo(1));
        Assert.That(events[0].StartTime, Is.EqualTo(start));
        Assert.That(events[0].EndTime, Is.EqualTo(start));
    }

    [Test]
    public void AnAllDayEvent_LastsTheDay()
    {
        var day = DateTime.Today.AddDays(1);
        var events = Upcoming($"DTSTART;VALUE=DATE:{day:yyyyMMdd}");

        Assert.That(events, Has.Count.EqualTo(1));
        Assert.That(events[0].StartTime, Is.EqualTo(day));
        Assert.That(events[0].EndTime, Is.EqualTo(day.AddDays(1)));
    }

    [Test]
    public void AnEventWithADuration_EndsAfterIt()
    {
        var start = DateTime.Today.AddHours(9);
        var events = Upcoming($"DTSTART:{start:yyyyMMdd'T'HHmmss}", "DURATION:PT2H");

        Assert.That(events, Has.Count.EqualTo(1));
        Assert.That(events[0].EndTime, Is.EqualTo(start.AddHours(2)));
    }
}

// REGRESSION: every occurrence of a repeating event came back with the series' first date (the
// event's own DTSTART), so a daily event started in January showed three times on Jan 5; a to-do
// with a start and no due date threw; and an event in another time zone kept its wall-clock time.
[TestFixture]
public class OccurrencesTests
{
    private static List<IAppointment> Upcoming(params string[] lines)
    {
        var ics = string.Join("\r\n",
            new[] { "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:test" }.Concat(lines).Append("END:VCALENDAR"));
        return IcalCalendarService.Upcoming(Ical.Net.Calendar.Load(ics)!, 3).OrderBy(a => a.StartTime).ToList();
    }

    private static string[] Event(params string[] lines) =>
        new[] { "BEGIN:VEVENT", "UID:a@example.test", "DTSTAMP:20260101T000000Z" }
            .Concat(lines).Concat(new[] { "SUMMARY:Made up", "END:VEVENT" }).ToArray();

    private static readonly DateTime Today = DateTime.Today;

    [Test]
    public void ADailyEventFromThePast_GivesEachDayInTheWindow()
    {
        var events = Upcoming(Event("DTSTART:20260105T150000", "DTEND:20260105T160000", "RRULE:FREQ=DAILY"));

        Assert.That(events.Select(e => e.StartTime),
            Is.EqualTo(new[] { Today.AddHours(15), Today.AddDays(1).AddHours(15), Today.AddDays(2).AddHours(15) }));
        Assert.That(events.Select(e => e.EndTime - e.StartTime), Is.All.EqualTo(TimeSpan.FromHours(1)));
        Assert.That(events.Select(e => e.Summary), Is.All.EqualTo("Made up"));
    }

    [Test]
    public void ADailyEventWithoutAnEnd_EndsWhenEachDayStarts()
    {
        var events = Upcoming(Event("DTSTART:20260105T150000", "RRULE:FREQ=DAILY"));

        Assert.That(events.Select(e => e.StartTime),
            Is.EqualTo(new[] { Today.AddHours(15), Today.AddDays(1).AddHours(15), Today.AddDays(2).AddHours(15) }));
        Assert.That(events.Select(e => e.EndTime - e.StartTime), Is.All.EqualTo(TimeSpan.Zero));
    }

    [Test]
    public void ADailyAllDayEventWithoutAnEnd_LastsEachDay()
    {
        var events = Upcoming(Event("DTSTART;VALUE=DATE:20260105", "RRULE:FREQ=DAILY"));

        Assert.That(events.Select(e => e.StartTime), Is.EqualTo(new[] { Today, Today.AddDays(1), Today.AddDays(2) }));
        Assert.That(events.Select(e => e.EndTime), Is.EqualTo(new[] { Today.AddDays(1), Today.AddDays(2), Today.AddDays(3) }));
        // A date has no zone: sent without an offset, so every screen shows the day as written.
        Assert.That(events.SelectMany(e => new[] { e.StartTime.Kind, e.EndTime.Kind }),
            Is.All.EqualTo(DateTimeKind.Unspecified));
    }

    [Test]
    public void AToDo_IsNotAnAppointment()
    {
        var events = Upcoming("BEGIN:VTODO", "UID:t@example.test", "DTSTAMP:20260101T000000Z",
            $"DTSTART:{Today:yyyyMMdd}T150000", "SUMMARY:Made-up task", "END:VTODO");

        Assert.That(events, Is.Empty);
    }

    [Test]
    public void AnEventInAnotherTimeZone_IsShownInTheServersTime()
    {
        var day = Today.AddDays(1);
        var events = Upcoming(Event($"DTSTART;TZID=America/New_York:{day:yyyyMMdd}T150000",
            $"DTEND;TZID=America/New_York:{day:yyyyMMdd}T160000"));
        var newYork = TimeZoneInfo.FindSystemTimeZoneById("America/New_York");
        var start = TimeZoneInfo.ConvertTime(DateTime.SpecifyKind(day.AddHours(15), DateTimeKind.Unspecified), newYork, TimeZoneInfo.Local);

        Assert.That(events, Has.Count.EqualTo(1));
        Assert.That(events[0].StartTime, Is.EqualTo(start));
        Assert.That(events[0].EndTime, Is.EqualTo(start.AddHours(1)));
    }

    [Test]
    public void AUtcEvent_IsShownInTheServersTime()
    {
        var day = Today.AddDays(1);
        var events = Upcoming(Event($"DTSTART:{day:yyyyMMdd}T150000Z", $"DTEND:{day:yyyyMMdd}T160000Z"));
        var start = DateTime.SpecifyKind(day.AddHours(15), DateTimeKind.Utc).ToLocalTime();

        Assert.That(events.Select(e => (e.StartTime, e.StartTime.Kind)), Is.EqualTo(new[] { (start, DateTimeKind.Local) }));
    }

    // REGRESSION: a floating time went out with the server's offset, so a server in UTC showed a
    // floating 15:00 as 16:00 in Berlin (and all-day events as 01:00 - 01:00).
    [Test]
    public void AFloatingTimeOrADate_IsSentWithoutAnOffset_AndAZonedTimeWithOne()
    {
        var day = Today.AddDays(1);
        var floating = Upcoming(Event($"DTSTART:{day:yyyyMMdd}T150000", $"DTEND:{day:yyyyMMdd}T160000")).Single();
        var date = Upcoming(Event($"DTSTART;VALUE=DATE:{day:yyyyMMdd}")).Single();
        var utc = Upcoming(Event($"DTSTART:{day:yyyyMMdd}T150000Z", $"DTEND:{day:yyyyMMdd}T160000Z")).Single();
        var web = new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web);
        string Json(DateTime t) => System.Text.Json.JsonSerializer.Serialize(t, web);

        Assert.Multiple(() =>
        {
            Assert.That(Json(floating.StartTime), Is.EqualTo($"\"{day:yyyy-MM-dd}T15:00:00\""));
            Assert.That(Json(floating.EndTime), Is.EqualTo($"\"{day:yyyy-MM-dd}T16:00:00\""));
            Assert.That(Json(date.StartTime), Is.EqualTo($"\"{day:yyyy-MM-dd}T00:00:00\""));
            Assert.That(Json(date.EndTime), Is.EqualTo($"\"{day.AddDays(1):yyyy-MM-dd}T00:00:00\""));
            Assert.That(Json(utc.StartTime), Does.Match(@"T\d\d:00:00(Z|[+-]\d\d:\d\d)""$"), "a zoned time keeps its offset");
        });
    }
}
