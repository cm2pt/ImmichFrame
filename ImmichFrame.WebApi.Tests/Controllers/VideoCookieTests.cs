using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using ImmichFrame.WebApi.Services;
using ImmichFrame.WebApi.Tests.Mocks;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Moq;
using Moq.Protected;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Controllers
{
    /// <summary>
    /// REGRESSION: on a frame with a secret, every video was skipped at a plain http address. A
    /// browser can't add the secret to its own request for a video, and the service worker that adds
    /// it only runs on https. Through the real Program.cs pipeline.
    /// </summary>
    [TestFixture]
    [NonParallelizable] // manipulates process-wide environment variables
    public class VideoCookieTests
    {
        private const string Secret = "frame-secret";
        private const string AdminPassword = "test-admin-password";
        private static readonly string Asset = $"/api/Asset/{Guid.NewGuid()}";
        private static readonly string Video = $"{Asset}/Asset?clientIdentifier=kitchen&assetType=video";

        private string _configDir;
        private WebApplicationFactory<Program> _factory;

        [SetUp]
        public async Task Setup()
        {
            _configDir = Path.Combine(Path.GetTempPath(), "immichframe-tests", Guid.NewGuid().ToString());
            Directory.CreateDirectory(_configDir);
            Environment.SetEnvironmentVariable("IMMICHFRAME_CONFIG_PATH", _configDir);
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", AdminPassword);
            Environment.SetEnvironmentVariable(SettingsSourceParser.EnvVar, "database");

            var immich = new Mock<HttpMessageHandler>().WithServerVersion();
            immich.Protected()
                .Setup<Task<HttpResponseMessage>>("SendAsync",
                    ItExpr.Is<HttpRequestMessage>(r => r.RequestUri!.AbsolutePath.EndsWith("/video/playback")),
                    ItExpr.IsAny<CancellationToken>())
                .ReturnsAsync(() =>
                {
                    var part = new ByteArrayContent([1, 2]);
                    part.Headers.ContentType = new MediaTypeHeaderValue("video/mp4");
                    part.Headers.ContentRange = new ContentRangeHeaderValue(0, 1, 100);
                    return new HttpResponseMessage(HttpStatusCode.PartialContent) { Content = part };
                });
            _factory = new WebApplicationFactory<Program>()
                .WithWebHostBuilder(builder => builder.ConfigureTestServices(services => services.UseMockHandler(immich)));
            await SetSecret(Secret);
        }

        [TearDown]
        public void TearDown()
        {
            _factory.Dispose();
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", null);
            Environment.SetEnvironmentVariable("IMMICHFRAME_CONFIG_PATH", null);
            Directory.Delete(_configDir, true);
        }

        private async Task SetSecret(string? secret)
        {
            var body = new JsonObject
            {
                ["General"] = new JsonObject { ["AuthenticationSecret"] = secret },
                ["Accounts"] = new JsonArray(new JsonObject { ["ImmichServerUrl"] = "http://mock-immich-server.com", ["ApiKey"] = "key123" })
            };
            using var request = new HttpRequestMessage(HttpMethod.Put, "/api/Admin/Settings") { Content = JsonContent.Create(body) };
            (await Send(request, AdminPassword)).EnsureSuccessStatusCode();
        }

        private Task<HttpResponseMessage> Get(string path, string? bearer = null, string? cookie = null, string? proto = null)
        {
            var request = new HttpRequestMessage(HttpMethod.Get, path);
            request.Headers.Range = new RangeHeaderValue(0, 1);
            if (cookie != null) request.Headers.Add("Cookie", cookie);
            if (proto != null) request.Headers.Add("X-Forwarded-Proto", proto);
            return Send(request, bearer);
        }

        private Task<HttpResponseMessage> Send(HttpRequestMessage request, string? bearer)
        {
            if (bearer != null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
            return _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false }).SendAsync(request);
        }

        private static string? SetCookie(HttpResponseMessage response) =>
            response.Headers.TryGetValues("Set-Cookie", out var cookies) ? cookies.Single() : null;

        // What the page does right before it shows a video: it asks for the first bytes, with the secret.
        private async Task<string> CookieOfAScreenWithTheSecret()
        {
            var cookie = SetCookie(await Get(Video, Secret));
            Assert.That(cookie, Is.Not.Null, "a video asked for with the right secret gave no cookie");
            return cookie!.Split(';')[0];
        }

        [Test]
        public async Task ABrowsersOwnRequestForAVideo_IsLetInByTheCookie_AndCanSeek()
        {
            var response = await Get(Video, cookie: await CookieOfAScreenWithTheSecret());

            Assert.Multiple(() =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.PartialContent));
                Assert.That(response.Content.Headers.ContentType?.MediaType, Is.EqualTo("video/mp4"));
                Assert.That(response.Content.Headers.ContentRange?.ToString(), Is.EqualTo("bytes 0-1/100"));
                Assert.That(response.Headers.CacheControl?.Private, Is.True, "a shared cache could give it to anyone");
            });
        }

        [TestCase("http://localhost", null, false)]
        [TestCase("https://localhost", null, true)]
        [TestCase("http://localhost", "https", true)] // behind a proxy that does the https
        public async Task TheCookie_GivesNothingAway(string address, string? proto, bool secure)
        {
            var cookie = SetCookie(await Get(address + Video, Secret, proto: proto));

            Assert.That(cookie, Is.Not.Null);
            Assert.Multiple(() =>
            {
                Assert.That(cookie, Does.Not.Contain(Secret));
                Assert.That(cookie, Does.Contain("httponly").IgnoreCase);
                Assert.That(cookie, Does.Contain("samesite=strict").IgnoreCase);
                Assert.That(cookie, Does.Contain("path=/api/Asset;"));
                Assert.That(cookie!.Contains("; secure", StringComparison.OrdinalIgnoreCase), Is.EqualTo(secure));
            });
        }

        [Test]
        public async Task OnlyAVideo_BringsTheCookie()
        {
            Assert.That(SetCookie(await Get("/api/Calendar?assetType=video", Secret)), Is.Null);
        }

        // A browser has the same cookies for every port of a machine, and http can't replace one from https.
        [TestCase("http://nas:8080", "http://nas:8081")]
        [TestCase("https://nas", "http://nas")]
        public async Task EveryAddress_HasACookieOfItsOwn(string one, string other)
        {
            var first = SetCookie(await Get(one + Video, Secret));
            var second = SetCookie(await Get(other + Video, Secret));

            Assert.That(first?.Split('=')[0], Is.Not.Null.And.Not.EqualTo(second?.Split('=')[0]));
        }

        [Test]
        public async Task TheCookie_OpensNothingButVideos()
        {
            var cookie = await CookieOfAScreenWithTheSecret();

            var answers = new Dictionary<string, HttpStatusCode>();
            foreach (var path in new[]
                     {
                         $"{Asset}/Asset", $"{Asset}/Asset?assetType=image",
                         $"{Asset}/Asset?assetType=image&assetType=video", $"{Asset}/Asset?assetType=video&assetType=image",
                         $"{Asset}/Asset?assetType=&assetType=video", $"{Asset}/Asset?assetType&assetType=video",
                         $"{Asset}/Image?assetType=video", $"{Asset}/AssetInfo?assetType=video",
                         $"{Asset}/AssetFaces?assetType=video", $"{Asset}/AlbumInfo?assetType=video",
                         "/api/Asset?assetType=video", "/api/Asset/RandomImageAndInfo?assetType=video",
                         "/api/Weather?assetType=video", "/api/Calendar?assetType=video", "/api/Admin/Settings?assetType=video"
                     })
            {
                answers[path] = (await Get(path, cookie: cookie)).StatusCode;
            }

            Assert.That(answers.Where(a => a.Value != HttpStatusCode.Unauthorized), Is.Empty);
        }

        [Test]
        public async Task AVideo_StaysClosed_WithoutTheRightSecretOrCookie()
        {
            var good = await CookieOfAScreenWithTheSecret();
            var name = good.Split('=')[0];

            foreach (var response in new[]
                     {
                         await Get(Video), await Get(Video, "wrong"), await Get(Video, cookie: $"{name}={Secret}"),
                         await Get(Video, cookie: $"{name}="), await Get(Video, "wrong", good)
                     })
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized));
                Assert.That(SetCookie(response), Is.Null);
            }
        }

        [Test]
        public async Task ANewSecret_MakesOldCookiesWorthless()
        {
            var old = await CookieOfAScreenWithTheSecret();
            await SetSecret("new-secret");

            Assert.That((await Get(Video, cookie: old)).StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized));
        }

        // Its requests carry no secret, so the admin page would have listed it as turned away.
        [Test]
        public async Task AScreenThatPlaysAVideo_IsAScreen_NotTurnedAway()
        {
            var cookie = await CookieOfAScreenWithTheSecret();
            await Get(Video.Replace("kitchen", "hallway"), cookie: cookie);

            var screens = await (await Get("/api/Admin/Screens", AdminPassword)).Content.ReadAsStringAsync();
            var turnedAway = await (await Get("/api/Admin/Screens/Rejected", AdminPassword)).Content.ReadAsStringAsync();
            Assert.Multiple(() =>
            {
                Assert.That(screens, Does.Contain("hallway"));
                Assert.That(JsonNode.Parse(turnedAway)!.AsArray(), Is.Empty);
            });
        }

        [Test]
        public async Task WithoutASecret_ThereIsNoCookie()
        {
            await SetSecret(null);

            var response = await Get(Video);

            Assert.Multiple(() =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.PartialContent));
                Assert.That(SetCookie(response), Is.Null);
            });
        }
    }
}
