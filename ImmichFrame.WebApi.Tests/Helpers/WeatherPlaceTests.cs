using ImmichFrame.WebApi.Helpers;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers
{
    [TestFixture]
    public class WeatherPlaceTests
    {
        [TestCase("40.731,-73.935", 40.731, -73.935)]
        [TestCase(" 40.731 , -73.935 ", 40.731, -73.935)]
        [TestCase("-33.9,151.2", -33.9, 151.2)]
        public void TryParseLatLong_ReadsDotDecimals(string value, double lat, double lon)
        {
            Assert.That(WeatherPlace.TryParseLatLong(value, out var la, out var lo), Is.True);
            Assert.Multiple(() =>
            {
                Assert.That(la, Is.EqualTo(lat).Within(1e-9));
                Assert.That(lo, Is.EqualTo(lon).Within(1e-9));
            });
        }

        [TestCase(null)]
        [TestCase("")]
        [TestCase("45.5")]
        [TestCase("45,5,-73")]
        [TestCase("abc,def")]
        [TestCase("91,0")]
        [TestCase("0,181")]
        public void TryParseLatLong_RejectsBadInput(string? value)
        {
            Assert.That(WeatherPlace.TryParseLatLong(value, out _, out _), Is.False);
        }

        // The example in the message says "like" and writes west with a real minus (U+2212), as the
        // admin page does; what the parser reads is still the plain hyphen (tests above).
        [Test]
        public async Task Lookup_WithBadCoordinates_GivesAnExampleWithARealMinus()
        {
            var result = await WeatherPlace.Lookup(new WeatherPlaceRequestDto { ApiKey = "made-up-key", LatLong = "somewhere" });
            Assert.That(result.Message, Is.EqualTo("Enter latitude and longitude, like 45.51, \u221273.57."));
        }

        [Test]
        public async Task Lookup_WithoutKey_DoesNotCallOut()
        {
            var result = await WeatherPlace.Lookup(new WeatherPlaceRequestDto { LatLong = "45.5,-73.6" });
            Assert.Multiple(() =>
            {
                Assert.That(result.Name, Is.Null);
                Assert.That(result.Message, Does.Contain("API key"));
            });
        }

        [Test]
        public async Task Lookup_BadCoordinates_ExplainsTheFormat()
        {
            var result = await WeatherPlace.Lookup(new WeatherPlaceRequestDto { ApiKey = "k", LatLong = "Montreal" });
            Assert.That(result.Message, Does.Contain("latitude and longitude"));
        }

        // REGRESSION: a refused key showed "OpenWeatherMap didn't answer: Response status code does
        // not indicate success: 401 (Unauthorized)." — .NET's text, and wrong ("didn't answer").
        [Test]
        public void Describe_UsesThePagesWords()
        {
            Assert.That(WeatherPlace.Describe(new HttpRequestException("x", null, System.Net.HttpStatusCode.Unauthorized)),
                Does.StartWith("OpenWeatherMap didn’t accept this API key."));
            Assert.That(WeatherPlace.Describe(new HttpRequestException("x", null, System.Net.HttpStatusCode.BadGateway)),
                Does.Contain("HTTP 502"));
            Assert.That(WeatherPlace.Describe(new TaskCanceledException()), Does.Contain("didn’t answer in time"));
            Assert.That(WeatherPlace.Describe(new HttpRequestException("no route")), Does.Contain("can’t be reached"));
        }

        // REGRESSION: every failed lookup counted as a refused key, so a rate limit (429), an
        // OpenWeatherMap outage (5xx) or no answer at all made the page say "Key not accepted".
        [TestCase(System.Net.HttpStatusCode.Unauthorized, true)]
        [TestCase(System.Net.HttpStatusCode.TooManyRequests, false)]
        [TestCase(System.Net.HttpStatusCode.BadGateway, false)]
        [TestCase(System.Net.HttpStatusCode.ServiceUnavailable, false)]
        [TestCase(System.Net.HttpStatusCode.Forbidden, false)]
        public void IsRefused_OnlyFor401(System.Net.HttpStatusCode status, bool refused)
        {
            Assert.That(WeatherPlace.IsRefused(new HttpRequestException("x", null, status)), Is.EqualTo(refused));
        }

        [Test]
        public void IsRefused_NotForTimeoutsOrNoConnection()
        {
            Assert.Multiple(() =>
            {
                Assert.That(WeatherPlace.IsRefused(new TaskCanceledException()), Is.False);
                Assert.That(WeatherPlace.IsRefused(new TimeoutException()), Is.False);
                Assert.That(WeatherPlace.IsRefused(new HttpRequestException("no route")), Is.False);
            });
        }

        [Test]
        public async Task Lookup_WithoutKey_IsNeitherFailedNorRefused()
        {
            var result = await WeatherPlace.Lookup(new WeatherPlaceRequestDto { LatLong = "45.5,-73.6" });
            Assert.Multiple(() =>
            {
                Assert.That(result.Failed, Is.False);
                Assert.That(result.Refused, Is.False);
            });
        }

        [Test]
        public void ParsePlaces_UsesTheFramesLanguageAndDotDecimals()
        {
            var culture = System.Globalization.CultureInfo.CurrentCulture;
            try
            {
                // A comma-decimal server culture must not leak into the coordinates.
                System.Globalization.CultureInfo.CurrentCulture = new System.Globalization.CultureInfo("fr-CA");
                const string json = """
                    [
                      {"name":"Montreal","local_names":{"fr":"Montréal","en":"Montreal"},"lat":45.5031824,"lon":-73.5698065,"country":"CA"},
                      {"name":"Montreal","local_names":{"fr":"Montréal"},"lat":45.50,"lon":-73.57,"country":"CA"},
                      {"name":"Montreal","lat":46.43,"lon":-90.24,"country":"US","state":"Wisconsin"},
                      {"name":"","lat":1,"lon":2},
                      {"name":"No coordinates"}
                    ]
                    """;
                var places = WeatherPlace.ParsePlaces(json, "fr");
                Assert.That(places, Has.Count.EqualTo(2));
                Assert.Multiple(() =>
                {
                    Assert.That(places[0].Name, Is.EqualTo("Montréal"));
                    Assert.That(places[0].LatLong, Is.EqualTo("45.5032,-73.5698"));
                    Assert.That(places[1].Region, Is.EqualTo("Wisconsin"));
                    Assert.That(places[1].Country, Is.EqualTo("US"));
                });
            }
            finally
            {
                System.Globalization.CultureInfo.CurrentCulture = culture;
            }
        }

        [Test]
        public async Task Search_WithoutKeyOrQuery_DoesNotCallOut()
        {
            var handler = new StatusHandler(System.Net.HttpStatusCode.OK);
            using var http = new HttpClient(handler);
            var noKey = await WeatherPlace.Search(http, new WeatherSearchRequestDto { Query = "Montreal" });
            var shortQuery = await WeatherPlace.Search(http, new WeatherSearchRequestDto { ApiKey = "k", Query = " M " });
            Assert.Multiple(() =>
            {
                Assert.That(noKey.Places, Is.Empty);
                Assert.That(noKey.Failed, Is.False);
                Assert.That(shortQuery.Places, Is.Empty);
                Assert.That(shortQuery.Failed, Is.False);
                Assert.That(handler.Calls, Is.Zero);
            });
        }

        [Test]
        public async Task Search_RefusedKey_IsAPlainProblem()
        {
            using var http = new HttpClient(new StatusHandler(System.Net.HttpStatusCode.Unauthorized));
            var result = await WeatherPlace.Search(http, new WeatherSearchRequestDto { ApiKey = "bad", Query = "Montreal" });
            Assert.Multiple(() =>
            {
                Assert.That(result.Failed, Is.True);
                Assert.That(result.Message, Does.Contain("didn’t accept this API key"));
            });
        }

        private sealed class StatusHandler(System.Net.HttpStatusCode status) : HttpMessageHandler
        {
            public int Calls { get; private set; }

            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            {
                Calls++;
                return Task.FromResult(new HttpResponseMessage(status));
            }
        }
    }
}
