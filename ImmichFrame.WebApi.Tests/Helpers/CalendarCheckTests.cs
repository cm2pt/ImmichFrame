using System.Net;
using ImmichFrame.WebApi.Helpers;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers
{
    // Made-up calendars served by a fake handler: no test fetches a real calendar.
    [TestFixture]
    public class CalendarCheckTests
    {
        private static string Ics(string? name, params (string Summary, DateTime Start)[] events) =>
            string.Join("\r\n",
                new[] { "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN" }
                    .Concat(name == null ? [] : new[] { $"X-WR-CALNAME:{name}" })
                    .Concat(events.SelectMany(e => new[]
                    {
                        "BEGIN:VEVENT", $"UID:{e.Summary}", "DTSTAMP:20260101T000000Z",
                        $"DTSTART:{e.Start:yyyyMMdd'T'HHmmss}", $"DTEND:{e.Start.AddHours(1):yyyyMMdd'T'HHmmss}",
                        $"SUMMARY:{e.Summary}", "END:VEVENT"
                    }))
                    .Append("END:VCALENDAR"));

        private sealed class FakeServer(HttpStatusCode status, string body = "") : HttpMessageHandler
        {
            public HttpRequestMessage? Last { get; private set; }

            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            {
                Last = request;
                return Task.FromResult(new HttpResponseMessage(status) { Content = new StringContent(body) });
            }
        }

        private static async Task<(CalendarCheckDto Result, FakeServer Server)> Check(string url, FakeServer server, int days = 1)
        {
            using var http = new HttpClient(server);
            return (await CalendarCheck.Check(http, new CalendarCheckRequestDto { Url = url, DaysAhead = days }), server);
        }

        [Test]
        public async Task ACalendar_GivesItsNameAndUpcomingEvents()
        {
            var today = DateTime.Today.AddHours(14);
            var ics = Ics("Swimming club", ("Lesson", today), ("Gala", today.AddDays(3)), ("Last year", today.AddYears(-1)));

            var (oneDay, server) = await Check("webcal://cal.example.test/club.ics", new FakeServer(HttpStatusCode.OK, ics));
            var (fiveDays, _) = await Check("https://cal.example.test/club.ics", new FakeServer(HttpStatusCode.OK, ics), days: 5);

            Assert.Multiple(() =>
            {
                Assert.That(oneDay.Ok, Is.True);
                Assert.That(oneDay.Name, Is.EqualTo("Swimming club"));
                Assert.That(oneDay.Events.Select(e => e.Summary), Is.EqualTo(new[] { "Lesson" }));
                Assert.That(fiveDays.Events.Select(e => e.Summary), Is.EqualTo(new[] { "Lesson", "Gala" }));
                Assert.That(server.Last!.RequestUri!.Scheme, Is.EqualTo("https"), "webcal:// is fetched as https://");
            });
        }

        [Test]
        public async Task ACalendarWithoutAName_IsStillACalendar()
        {
            var (result, _) = await Check("https://cal.example.test/a.ics", new FakeServer(HttpStatusCode.OK, Ics(null)));

            Assert.Multiple(() =>
            {
                Assert.That(result.Ok, Is.True);
                Assert.That(result.Name, Is.Null);
                Assert.That(result.Events, Is.Empty);
            });
        }

        [Test]
        public async Task AUserNameInTheLink_IsSentAsBasicAuth_NotInTheAddress()
        {
            var (_, server) = await Check("https://mum:pa55@cal.example.test/a.ics", new FakeServer(HttpStatusCode.OK, Ics(null)));

            Assert.Multiple(() =>
            {
                Assert.That(server.Last!.Headers.Authorization?.Scheme, Is.EqualTo("Basic"));
                Assert.That(server.Last.RequestUri!.ToString(), Does.Not.Contain("pa55"));
            });
        }

        // The usual mistake: the link to a calendar's web page, not its .ics address. The page's
        // own text never comes back.
        [Test]
        public async Task AWebPage_IsNotACalendar()
        {
            var (result, _) = await Check("https://calendar.example.test/embed?src=family",
                new FakeServer(HttpStatusCode.OK, "<!doctype html><title>Private intranet</title>"));

            Assert.Multiple(() =>
            {
                Assert.That(result.Ok, Is.False);
                Assert.That(result.Message, Does.Contain("not a calendar"));
                Assert.That(result.Message, Does.Not.Contain("intranet"));
            });
        }

        [TestCase(HttpStatusCode.NotFound, "no calendar at that address")]
        [TestCase(HttpStatusCode.Unauthorized, "needs a sign-in")]
        [TestCase(HttpStatusCode.Forbidden, "needs a sign-in")]
        [TestCase(HttpStatusCode.BadGateway, "HTTP 502")]
        public async Task AnErrorAnswer_SaysWhatItMeans(HttpStatusCode status, string says)
        {
            var (result, _) = await Check("https://cal.example.test/nope.ics", new FakeServer(status));

            Assert.Multiple(() =>
            {
                Assert.That(result.Ok, Is.False);
                Assert.That(result.Message, Does.Contain(says));
            });
        }

        [TestCase("ftp://cal.example.test/a.ics")]
        [TestCase("file:///etc/passwd")]
        [TestCase("not a link")]
        [TestCase("")]
        public async Task OnlyWebLinksAreFetched(string url)
        {
            var server = new FakeServer(HttpStatusCode.OK, Ics("x"));
            var (result, _) = await Check(url, server);

            Assert.Multiple(() =>
            {
                Assert.That(result.Ok, Is.False);
                Assert.That(server.Last, Is.Null);
            });
        }

        [Test]
        public async Task ACalendarTooLargeToRead_IsRefused()
        {
            var huge = "BEGIN:VCALENDAR\r\n" + new string('x', CalendarCheck.MaxBytes) + "\r\nEND:VCALENDAR";
            var (result, _) = await Check("https://cal.example.test/huge.ics", new FakeServer(HttpStatusCode.OK, huge));

            Assert.Multiple(() =>
            {
                Assert.That(result.Ok, Is.False);
                Assert.That(result.Message, Does.Contain("too large"));
            });
        }

        [Test]
        public async Task NoAnswer_SaysSo()
        {
            using var http = new HttpClient(new Unreachable());
            var result = await CalendarCheck.Check(http, new CalendarCheckRequestDto { Url = "https://cal.example.test/a.ics" });

            Assert.Multiple(() =>
            {
                Assert.That(result.Ok, Is.False);
                Assert.That(result.Message, Does.Contain("can’t be reached"));
            });
        }

        private sealed class Unreachable : HttpMessageHandler
        {
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
                throw new HttpRequestException("no route");
        }
    }
}
