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
