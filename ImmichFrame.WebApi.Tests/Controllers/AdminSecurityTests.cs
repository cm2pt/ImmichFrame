using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using ImmichFrame.Core.Helpers;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.WebApi.Services;
using ImmichFrame.WebApi.Tests.Mocks;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Moq.Protected;
using NUnit.Framework;
using ImmichFrame.WebApi.Tests.Helpers;

namespace ImmichFrame.WebApi.Tests.Controllers
{
    /// <summary>
    /// Where saved keys may go, key files, failed sign-ins and save versions, through the real
    /// Program.cs pipeline. Every request to an Immich server is recorded, with the key it carried.
    /// </summary>
    [TestFixture]
    [NonParallelizable] // manipulates process-wide environment variables
    public class AdminSecurityTests
    {
        private const string AdminPassword = "test-admin-password";
        private const string FamilyUrl = "http://immich-family.local";
        private const string FamilyKey = "secret-family-key";

        private string _configDir;
        private WebApplicationFactory<Program> _factory;
        private Mock<HttpMessageHandler> _immich;
        private ConcurrentQueue<(Uri Uri, string? Key)> _sent;
        private ManualTimeProvider _clock;

        [SetUp]
        public void Setup()
        {
            _configDir = Path.Combine(Path.GetTempPath(), "immichframe-tests", Guid.NewGuid().ToString());
            Directory.CreateDirectory(_configDir);
            Environment.SetEnvironmentVariable("IMMICHFRAME_CONFIG_PATH", _configDir);
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", AdminPassword);
            Environment.SetEnvironmentVariable(SettingsSourceParser.EnvVar, "database");

            // A listener for every Immich server: records each request and its key, answers the
            // version check, and what the key may do and the Family server's photo searches (with
            // the Family key); refuses everything else.
            _sent = new ConcurrentQueue<(Uri, string?)>();
            _immich = new Mock<HttpMessageHandler>();
            _immich.Protected()
                .Setup<Task<HttpResponseMessage>>("SendAsync", ItExpr.IsAny<HttpRequestMessage>(), ItExpr.IsAny<CancellationToken>())
                .Callback<HttpRequestMessage, CancellationToken>((r, _) =>
                    _sent.Enqueue((r.RequestUri!, r.Headers.TryGetValues("x-api-key", out var k) ? k.Single() : null)))
                .ReturnsAsync((HttpRequestMessage r, CancellationToken _) => Answer(r));

            _clock = new ManualTimeProvider(new DateTimeOffset(2026, 12, 4, 12, 0, 0, TimeSpan.Zero));
            _factory = new WebApplicationFactory<Program>()
                .WithWebHostBuilder(builder =>
                {
                    builder.ConfigureTestServices(services =>
                    {
                        services.UseMockHandler(_immich);
                        services.AddSingleton(new AdminSignInThrottle(_clock));
                    });
                });
        }

        private static readonly Guid FamilyPhoto = Guid.NewGuid();

        private static HttpResponseMessage Answer(HttpRequestMessage request)
        {
            static HttpResponseMessage Json(string json) =>
                new(HttpStatusCode.OK) { Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json") };

            var path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("server/version"))
            {
                return Json($"{{\"major\":{ImmichVersions.OldestMajor},\"minor\":{ImmichVersions.OldestMinor},\"patch\":0,\"prerelease\":null}}");
            }

            var family = request.RequestUri.Host == "immich-family.local"
                && request.Headers.TryGetValues("x-api-key", out var key) && key.Single() == FamilyKey;
            if (family && path.EndsWith("api-keys/me"))
            {
                return Json("""{"id":"11111111-1111-4111-8111-111111111111","name":"Frame","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z","permissions":["all"]}""");
            }

            if (family && path.EndsWith("search/statistics"))
            {
                return Json("""{"total":1}""");
            }

            if (family && path.EndsWith("search/random"))
            {
                return Json($$"""[{"id":"{{FamilyPhoto}}","type":"IMAGE"}]""");
            }

            return new HttpResponseMessage(HttpStatusCode.Unauthorized);
        }

        [TearDown]
        public void TearDown()
        {
            Environment.SetEnvironmentVariable(SettingsSourceParser.EnvVar, "database");
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", null);
            _factory.Dispose();
            Environment.SetEnvironmentVariable("IMMICHFRAME_CONFIG_PATH", null);
            if (Directory.Exists(_configDir))
            {
                Directory.Delete(_configDir, true);
            }
        }

        private HttpClient CreateAdminClient(string password = AdminPassword)
        {
            var client = _factory.CreateClient();
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", password);
            return client;
        }

        /// <summary>Saves a Family account and a weather key; returns the placeholders the page gets.</summary>
        private async Task<(HttpClient Admin, string FamilyPlaceholder, string WeatherPlaceholder)> SaveFamily()
        {
            var admin = CreateAdminClient();
            var body = JsonNode.Parse($$"""
                {
                    "General": { "WeatherApiKey": "secret-weather-key" },
                    "Accounts": [ { "Name": "Family", "ImmichServerUrl": "{{FamilyUrl}}", "ApiKey": "{{FamilyKey}}" } ]
                }
                """)!;
            (await admin.PutAsJsonAsync("/api/Admin/Settings", body)).EnsureSuccessStatusCode();
            var settings = JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Settings"))!;
            return (admin, (string)settings["Accounts"]![0]!["apiKey"]!, (string)settings["General"]!["weatherApiKey"]!);
        }

        // REGRESSION: the connection test, the library and the photo count resolved a placeholder to
        // its key whatever server address came with it: anyone signed in could have the frame send a
        // saved key to a server they control. Now that's a 400 and nothing is sent anywhere.
        [TestCase("/api/Admin/Settings/TestAccount")]
        [TestCase("/api/Admin/Library")]
        [TestCase("/api/Admin/Library/Count")]
        public async Task APlaceholderWithAnotherServer_IsRefused_AndTheKeyNeverLeaves(string endpoint)
        {
            var (admin, placeholder, _) = await SaveFamily();
            _sent.Clear();

            var response = await admin.PostAsJsonAsync(endpoint,
                new { ImmichServerUrl = "http://listener.example:29999", ApiKey = placeholder });

            Assert.Multiple(async () =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
                Assert.That(await response.Content.ReadAsStringAsync(), Does.Contain(SettingsService.KeyForOtherServerMessage));
                Assert.That(_sent.Where(s => s.Uri.Host == "listener.example"), Is.Empty);
                Assert.That(_sent.Where(s => s.Key == FamilyKey && s.Uri.Host != "immich-family.local"), Is.Empty);
            });
        }

        [Test]
        public async Task APlaceholderWithItsOwnServer_IsUsed()
        {
            var (admin, placeholder, _) = await SaveFamily();
            _sent.Clear();

            var response = await admin.PostAsJsonAsync("/api/Admin/Settings/TestAccount",
                new { ImmichServerUrl = FamilyUrl + "/", ApiKey = placeholder });

            response.EnsureSuccessStatusCode();
            var result = JsonNode.Parse(await response.Content.ReadAsStringAsync())!;
            Assert.Multiple(() =>
            {
                Assert.That((bool)result["success"]!, Is.True);
                Assert.That(_sent.Select(s => s.Key), Is.Not.Empty.And.All.EqualTo(FamilyKey));
            });
        }

        // Clear History is for getting rid of old keys: SQLite would leave the deleted versions
        // readable in its files.
        [Test]
        public async Task ClearingTheHistory_LeavesNoOldKeyInTheDatabase()
        {
            var (admin, placeholder, _) = await SaveFamily();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", new { General = new { }, Accounts = Array.Empty<object>() })).EnsureSuccessStatusCode();
            string Database() => string.Concat(Directory.GetFiles(_configDir, "immichframe.db*")
                .Select(file => File.ReadAllText(file, System.Text.Encoding.Latin1)));
            Assert.That(Database(), Does.Contain(FamilyKey));

            var signedOut = await _factory.CreateClient().DeleteAsync("/api/Admin/Settings/History");
            var response = await admin.DeleteAsync("/api/Admin/Settings/History");
            var undo = await admin.PostAsJsonAsync("/api/Admin/Library", new { ImmichServerUrl = FamilyUrl, ApiKey = placeholder });

            Assert.Multiple(() =>
            {
                Assert.That(signedOut.StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized));
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.NoContent));
                Assert.That(Database(), Does.Not.Contain(FamilyKey).And.Not.Contain("secret-weather-key"));
                Assert.That(undo.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
            });
        }

        [Test]
        public async Task SavingAPlaceholderWithANewServerAddress_IsRefused()
        {
            var (admin, placeholder, _) = await SaveFamily();
            _sent.Clear();
            var body = JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Settings"))!;
            body["Accounts"]![0]!["immichServerUrl"] = "http://listener.example:29999";

            var response = await admin.PutAsJsonAsync("/api/Admin/Settings", body);

            Assert.Multiple(async () =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
                Assert.That(await response.Content.ReadAsStringAsync(), Does.Contain("enter the API key again for the new server address"));
                Assert.That(_sent.Where(s => s.Uri.Host == "listener.example"), Is.Empty);
            });
        }

        // REGRESSION: an Immich key's placeholder sent as the weather key went to OpenWeatherMap.
        [TestCase("/api/Admin/Weather/Place")]
        [TestCase("/api/Admin/Weather/Search")]
        public async Task WeatherLookups_TakeOnlyTheWeatherKeysPlaceholder(string endpoint)
        {
            var (admin, familyPlaceholder, _) = await SaveFamily();

            var response = await admin.PostAsJsonAsync(endpoint,
                new { ApiKey = familyPlaceholder, LatLong = "45.51,-73.57", Query = "Montreal" });

            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
        }

        // REGRESSION: the place search used its own static HttpClient, set from outside, so it
        // skipped the app's client factory (and its handlers) and tests had to swap a global.
        // Now it is the named client from IHttpClientFactory: the handler given here answers it.
        [Test]
        public async Task WeatherSearch_UsesTheNamedClientFromTheFactory()
        {
            var (admin, _, weatherPlaceholder) = await SaveFamily();
            _sent.Clear();

            var response = await admin.PostAsJsonAsync("/api/Admin/Weather/Search",
                new { ApiKey = weatherPlaceholder, Query = "Montreal" });

            var search = _sent.Where(s => s.Uri.Host == "api.openweathermap.org").ToList();
            Assert.Multiple(() =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.OK));
                Assert.That(search, Has.Count.EqualTo(1));
                Assert.That(search.Single().Uri.Query, Does.Contain("appid=secret-weather-key"));
            });
            // The handler refuses it (401), and the page gets its plain sentence.
            var body = JsonNode.Parse(await response.Content.ReadAsStringAsync())!;
            Assert.That((string?)body["message"], Does.Contain("didn’t accept this API key"));
        }

        [Test]
        public void TheWeatherSearchClient_HasATenSecondTimeout()
        {
            var factory = _factory.Services.GetRequiredService<IHttpClientFactory>();
            Assert.That(factory.CreateClient(WeatherPlace.HttpClientName).Timeout, Is.EqualTo(TimeSpan.FromSeconds(10)));
        }

        // REGRESSION: "apiKey": null with a key file was refused by model validation (400 "The ApiKey
        // field is required.") before the key file was even read.
        [TestCase("/api/Admin/Settings/TestAccount")]
        [TestCase("/api/Admin/Library")]
        [TestCase("/api/Admin/Library/Count")]
        public async Task ANullKeyWithAKeyFile_IsAccepted(string endpoint)
        {
            var admin = CreateAdminClient();
            var keyFile = Path.Combine(_configDir, "family.key");
            await File.WriteAllTextAsync(keyFile, "file-key\n");
            _sent.Clear();

            var response = await admin.PostAsync(endpoint, new StringContent(
                $$"""{ "immichServerUrl": "{{FamilyUrl}}", "apiKey": null, "apiKeyFile": {{System.Text.Json.JsonSerializer.Serialize(keyFile)}} }""",
                System.Text.Encoding.UTF8, "application/json"));

            Assert.Multiple(() =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.OK));
                Assert.That(_sent.Select(s => s.Key), Is.Not.Empty.And.All.EqualTo("file-key"));
            });
        }

        // REGRESSION: /etc/hosts as the key file made the connection test answer 500 (FormatException
        // from the request header), and a missing file said whether it existed.
        [TestCase("/api/Admin/Settings/TestAccount")]
        [TestCase("/api/Admin/Library")]
        [TestCase("/api/Admin/Library/Count")]
        public async Task AnUnusableKeyFile_IsOnePlainSentence(string endpoint)
        {
            var admin = CreateAdminClient();
            var hosts = Path.Combine(_configDir, "hosts");
            await File.WriteAllTextAsync(hosts, "127.0.0.1 localhost\n::1 localhost\n");

            foreach (var path in new[] { hosts, Path.Combine(_configDir, "missing"), _configDir })
            {
                var response = await admin.PostAsJsonAsync(endpoint, new { ImmichServerUrl = FamilyUrl, ApiKeyFile = path });
                var text = await response.Content.ReadAsStringAsync();
                Assert.Multiple(() =>
                {
                    Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.OK), path);
                    Assert.That(text, Does.Contain(KeyFile.Problem.Replace("’", "\\u2019")).Or.Contain(KeyFile.Problem), path);
                    Assert.That(text, Does.Not.Contain(_configDir), path);
                });
            }
        }

        // REGRESSION: with the admin password, any one-line file ImmichFrame can read could be sent
        // to a server of one's choosing, as the "key" of a connection test.
        [TestCase("/api/Admin/Settings/TestAccount")]
        [TestCase("/api/Admin/Library")]
        [TestCase("/api/Admin/Library/Count")]
        public async Task AKeyFileFromAnotherFolder_IsNeverSent(string endpoint)
        {
            var admin = CreateAdminClient();
            var elsewhere = _configDir + "-elsewhere.txt";
            await File.WriteAllTextAsync(elsewhere, "someone-elses-secret\n");
            _sent.Clear();
            try
            {
                var response = await admin.PostAsJsonAsync(endpoint, new { ImmichServerUrl = FamilyUrl, ApiKeyFile = elsewhere });

                var message = (string?)JsonNode.Parse(await response.Content.ReadAsStringAsync())!["message"];
                Assert.That(message, Is.EqualTo(KeyFile.Problem));
                Assert.That(_sent, Is.Empty);
            }
            finally
            {
                File.Delete(elsewhere);
            }
        }

        // REGRESSION: the PUT's ETag was read after the save, so it could carry a later save's version.
        [Test]
        public async Task ConcurrentSaves_EachAnswerWithTheVersionTheyWrote()
        {
            var admin = CreateAdminClient();
            var bodies = Enumerable.Range(0, 6).Select(i => JsonNode.Parse($$"""
                { "General": { "Interval": {{10 + i}} }, "Accounts": [] }
                """)!).ToList();

            var responses = await Task.WhenAll(bodies.Select(b => admin.PutAsJsonAsync("/api/Admin/Settings", b)));
            var tags = responses.Select(r => r.Headers.ETag!.Tag.Trim('"')).Select(long.Parse).ToList();

            var history = JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Settings/History"))!.AsArray();
            Assert.Multiple(() =>
            {
                Assert.That(responses.Select(r => r.StatusCode), Is.All.EqualTo(HttpStatusCode.OK));
                Assert.That(tags, Is.Unique);
                Assert.That(tags.Max(), Is.EqualTo((long)history[0]!["version"]!));
            });
        }

        // REGRESSION: a wrong admin password could be tried as fast as requests could be sent.
        [Test]
        public async Task WrongPasswords_BackOff_AndTheRightOneResets()
        {
            var wrong = CreateAdminClient("guess");
            for (var i = 0; i < AdminSignInThrottle.FreeFailures; i++)
            {
                Assert.That((await wrong.GetAsync("/api/Admin/Info")).StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized), $"try {i + 1}");
            }

            var refused = await wrong.GetAsync("/api/Admin/Info");
            Assert.Multiple(async () =>
            {
                Assert.That(refused.StatusCode, Is.EqualTo(HttpStatusCode.TooManyRequests));
                Assert.That(refused.Headers.RetryAfter?.Delta, Is.EqualTo(TimeSpan.FromSeconds(5)));
                // REGRESSION: the body said "in a minute" while Retry-After said 5 seconds.
                Assert.That(await refused.Content.ReadAsStringAsync(), Is.EqualTo("Too many tries. Try again in 5 seconds."));
            });
            // Even the right password waits: otherwise guessing would only need to tell 429 from 200.
            Assert.That((await CreateAdminClient().GetAsync("/api/Admin/Info")).StatusCode, Is.EqualTo(HttpStatusCode.TooManyRequests));

            _clock.Advance(TimeSpan.FromSeconds(5));
            Assert.That((await wrong.GetAsync("/api/Admin/Info")).StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized));
            var longer = await wrong.GetAsync("/api/Admin/Info");
            Assert.That(longer.Headers.RetryAfter?.Delta, Is.EqualTo(TimeSpan.FromSeconds(10)));
            Assert.That(await longer.Content.ReadAsStringAsync(), Is.EqualTo("Too many tries. Try again in 10 seconds."));

            _clock.Advance(TimeSpan.FromSeconds(10));
            Assert.That((await CreateAdminClient().GetAsync("/api/Admin/Info")).StatusCode, Is.EqualTo(HttpStatusCode.OK));
            Assert.That((await wrong.GetAsync("/api/Admin/Info")).StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized));
        }

        /// <summary>Makes every request come from <paramref name="peer"/>, as a socket on the LAN would.</summary>
        private sealed class FromPeer(IPAddress peer) : Microsoft.AspNetCore.Hosting.IStartupFilter
        {
            public Action<Microsoft.AspNetCore.Builder.IApplicationBuilder> Configure(Action<Microsoft.AspNetCore.Builder.IApplicationBuilder> next) => app =>
            {
                app.Use((context, nextMiddleware) =>
                {
                    context.Connection.RemoteIpAddress = peer;
                    return nextMiddleware(context);
                });
                next(app);
            };
        }

        // REGRESSION: the throttle counted failures under the address taken from X-Forwarded-For,
        // which any client on the network can send: a new value per try made every wrong password a
        // first failure, and a spoofed value let the right password in during a lockout.
        [Test]
        public async Task ForwardedFor_DoesntEscapeTheThrottle()
        {
            using var lan = _factory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
                services.AddSingleton<Microsoft.AspNetCore.Hosting.IStartupFilter>(new FromPeer(IPAddress.Parse("192.168.1.50")))));
            HttpRequestMessage Admin(string password, string? forwardedFor)
            {
                var request = new HttpRequestMessage(HttpMethod.Get, "/api/Admin/Info");
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", password);
                if (forwardedFor != null) request.Headers.Add("X-Forwarded-For", forwardedFor);
                return request;
            }

            var client = lan.CreateClient();
            for (var i = 0; i < AdminSignInThrottle.FreeFailures; i++)
            {
                Assert.That((await client.SendAsync(Admin("guess", null))).StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized), $"try {i + 1}");
            }

            var rotating = new List<HttpStatusCode>();
            for (var i = 1; i <= 30; i++)
            {
                rotating.Add((await client.SendAsync(Admin($"guess{i}", $"203.0.113.{i}"))).StatusCode);
            }

            var spoofed = await client.SendAsync(Admin(AdminPassword, "198.51.100.7"));

            Assert.Multiple(() =>
            {
                Assert.That(rotating, Is.All.EqualTo(HttpStatusCode.TooManyRequests), "a new X-Forwarded-For per try");
                Assert.That(spoofed.StatusCode, Is.EqualTo(HttpStatusCode.TooManyRequests), "the right password with a spoofed X-Forwarded-For");
            });
        }

        [Test]
        public async Task TheStatusEndpoint_IsNeverThrottled()
        {
            var wrong = CreateAdminClient("guess");
            for (var i = 0; i <= AdminSignInThrottle.FreeFailures; i++)
            {
                await wrong.GetAsync("/api/Admin/Info");
            }

            Assert.That((await wrong.GetAsync("/api/Admin/Status")).StatusCode, Is.EqualTo(HttpStatusCode.OK));
        }

        // REGRESSION: one account with a wrong key (or an unreachable server) stopped the whole frame:
        // the slideshow and the admin page's Up next failed although the other account was fine.
        [Test]
        public async Task ABrokenAccount_DoesntStopThePreviewOrTheFrame()
        {
            var admin = CreateAdminClient();
            var body = JsonNode.Parse($$"""
                {
                    "General": { "Layout": "single" },
                    "Accounts": [
                        { "Name": "Broken", "ImmichServerUrl": "http://immich-broken.local", "ApiKey": "bad-key", "ShowFavorites": true },
                        { "Name": "Family", "ImmichServerUrl": "{{FamilyUrl}}", "ApiKey": "{{FamilyKey}}", "ShowFavorites": true }
                    ]
                }
                """)!;
            (await admin.PutAsJsonAsync("/api/Admin/Settings", body)).EnsureSuccessStatusCode();

            var preview = await admin.GetAsync("/api/Admin/Preview?count=4");
            var frame = await _factory.CreateClient().GetAsync("/api/Asset?clientIdentifier=kitchen");

            Assert.Multiple(async () =>
            {
                Assert.That(preview.StatusCode, Is.EqualTo(HttpStatusCode.OK));
                var previewIds = JsonNode.Parse(await preview.Content.ReadAsStringAsync())!.AsArray().Select(a => (string)a!["id"]!);
                Assert.That(previewIds, Is.EqualTo(new[] { FamilyPhoto.ToString() }));
                Assert.That(frame.StatusCode, Is.EqualTo(HttpStatusCode.OK));
                var frameIds = JsonNode.Parse(await frame.Content.ReadAsStringAsync())!.AsArray().Select(a => (string)a!["id"]!);
                Assert.That(frameIds, Does.Contain(FamilyPhoto.ToString()));
            });
        }

        [Test]
        public async Task EveryAccountBroken_ThePreviewSaysImmichCantBeReached()
        {
            var admin = CreateAdminClient();
            var body = JsonNode.Parse("""
                { "Accounts": [ { "Name": "Broken", "ImmichServerUrl": "http://immich-broken.local", "ApiKey": "bad-key", "ShowFavorites": true } ] }
                """)!;
            (await admin.PutAsJsonAsync("/api/Admin/Settings", body)).EnsureSuccessStatusCode();

            var preview = await admin.GetAsync("/api/Admin/Preview?count=4");

            Assert.That(preview.StatusCode, Is.EqualTo(HttpStatusCode.BadGateway));
        }
    }
}
