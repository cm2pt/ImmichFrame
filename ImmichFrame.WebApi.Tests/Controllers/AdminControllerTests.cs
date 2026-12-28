using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using ImmichFrame.WebApi.Controllers;
using ImmichFrame.WebApi.Database;
using ImmichFrame.WebApi.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using ImmichFrame.WebApi.Tests.Mocks;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Controllers
{
    /// <summary>
    /// End-to-end tests through the real Program.cs pipeline, including the real
    /// SettingsService with a SQLite db in a temp config dir.
    /// </summary>
    [TestFixture]
    [NonParallelizable] // manipulates process-wide environment variables
    public class AdminControllerTests
    {
        private const string AdminPassword = "test-admin-password";

        private string _configDir;
        private WebApplicationFactory<Program> _factory;

        [SetUp]
        public void Setup()
        {
            _configDir = Path.Combine(Path.GetTempPath(), "immichframe-tests", Guid.NewGuid().ToString());
            Directory.CreateDirectory(_configDir);
            Environment.SetEnvironmentVariable("IMMICHFRAME_CONFIG_PATH", _configDir);
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", AdminPassword);
            // Pin database so a local docker/.env with file cannot flip the suite.
            Environment.SetEnvironmentVariable(SettingsSourceParser.EnvVar, "database");

            var versionHandler = new Mock<HttpMessageHandler>().WithServerVersion();
            _factory = new WebApplicationFactory<Program>()
                .WithWebHostBuilder(builder =>
                {
                    builder.ConfigureTestServices(services => services.UseMockHandler(versionHandler));
                });
        }

        [TearDown]
        public void TearDown()
        {
            // Pin before disposing the unused factory: host build reads these variables.
            // "database", not unset — DotEnv must not be able to replace it with file.
            Environment.SetEnvironmentVariable(SettingsSourceParser.EnvVar, "database");
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", null);
            _factory.Dispose();
            Environment.SetEnvironmentVariable("IMMICHFRAME_CONFIG_PATH", null);
            if (Directory.Exists(_configDir))
            {
                Directory.Delete(_configDir, true);
            }
        }

        private HttpClient CreateAdminClient(string? password = AdminPassword)
        {
            var client = _factory.CreateClient();
            if (password != null)
            {
                client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", password);
            }

            return client;
        }

        private static JsonNode ValidSettingsBody() => JsonNode.Parse("""
            {
                "General": { "Interval": 42 },
                "Accounts": [ { "ImmichServerUrl": "http://mock-immich-server.com", "ApiKey": "key123" } ]
            }
            """)!;

        [Test]
        public async Task GetStatus_IsAnonymousAndReportsSetupDone()
        {
            var client = _factory.CreateClient(); // no auth header

            var response = await client.GetAsync("/api/Admin/Status");

            response.EnsureSuccessStatusCode();
            var json = JsonNode.Parse(await response.Content.ReadAsStringAsync())!;
            Assert.That((string)json["state"]!, Is.EqualTo("login"));
        }

        [Test]
        public async Task GetSettings_WithoutPassword_Returns401()
        {
            var client = CreateAdminClient(password: null);

            var response = await client.GetAsync("/api/Admin/Settings");

            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized));
        }

        [Test]
        public async Task GetSettings_WithWrongPassword_Returns401()
        {
            var client = CreateAdminClient("wrong-password");

            var response = await client.GetAsync("/api/Admin/Settings");

            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized));
        }

        [Test]
        public async Task WithoutAnyPassword_Returns401AndStatusReportsSetupRequired()
        {
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", null);
            var client = CreateAdminClient();

            var settingsResponse = await client.GetAsync("/api/Admin/Settings");
            var statusResponse = await client.GetAsync("/api/Admin/Status");

            Assert.Multiple(async () =>
            {
                Assert.That(settingsResponse.StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized));
                statusResponse.EnsureSuccessStatusCode();
                var json = JsonNode.Parse(await statusResponse.Content.ReadAsStringAsync())!;
                Assert.That((string)json["state"]!, Is.EqualTo("setup"));
            });
        }

        [Test]
        public async Task Setup_WithoutAnyPassword_ClaimsInstanceAnonymously()
        {
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", null);
            var client = _factory.CreateClient(); // no auth header

            var setupResponse = await client.PostAsJsonAsync("/api/Admin/Setup",
                new { AdminPassword = "chosen-in-onboarding" });
            setupResponse.EnsureSuccessStatusCode();

            var statusResponse = await client.GetAsync("/api/Admin/Status");
            var json = JsonNode.Parse(await statusResponse.Content.ReadAsStringAsync())!;
            Assert.That((string)json["state"]!, Is.EqualTo("login"));

            var authed = CreateAdminClient("chosen-in-onboarding");
            var settingsResponse = await authed.GetAsync("/api/Admin/Settings");
            Assert.That(settingsResponse.StatusCode, Is.EqualTo(HttpStatusCode.OK));
        }

        [Test]
        public async Task ConfiguredWithoutPassword_ReportsDisabledAndRefusesSetup()
        {
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", null);
            // An imported config makes this instance somebody's, even without a password.
            await File.WriteAllTextAsync(Path.Combine(_configDir, "Settings.json"),
                """
                {
                    "General": { "Interval": 99 },
                    "Accounts": [ { "ImmichServerUrl": "http://mock-immich-server.com", "ApiKey": "key123" } ]
                }
                """);

            using var factory = new WebApplicationFactory<Program>()
                .WithWebHostBuilder(builder => builder.ConfigureTestServices(
                    services => services.UseMockHandler(new Mock<HttpMessageHandler>().WithServerVersion())));
            var client = factory.CreateClient();

            var statusResponse = await client.GetAsync("/api/Admin/Status");
            var json = JsonNode.Parse(await statusResponse.Content.ReadAsStringAsync())!;

            var setupResponse = await client.PostAsJsonAsync("/api/Admin/Setup",
                new { AdminPassword = "hijack-attempt" });

            Assert.Multiple(() =>
            {
                Assert.That((string)json["state"]!, Is.EqualTo("disabled"));
                Assert.That(setupResponse.StatusCode, Is.EqualTo(HttpStatusCode.Conflict));
            });
        }

        [Test]
        public async Task Setup_WhenAlreadySetUp_Returns409()
        {
            var client = _factory.CreateClient(); // env password is set by Setup()

            var response = await client.PostAsJsonAsync("/api/Admin/Setup",
                new { AdminPassword = "hijack-attempt" });

            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.Conflict));
        }

        [Test]
        public async Task Setup_WithEmptyPassword_Returns400()
        {
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", null);
            var client = _factory.CreateClient();

            var response = await client.PostAsJsonAsync("/api/Admin/Setup", new { AdminPassword = "  " });

            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
        }

        // REGRESSION: first-time setup accepted a 3-character admin password.
        [TestCase("abc")]
        [TestCase("seven77")]
        public async Task Setup_WithAShortPassword_Returns400AndStaysOpen(string password)
        {
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", null);
            var client = _factory.CreateClient();

            var response = await client.PostAsJsonAsync("/api/Admin/Setup", new { AdminPassword = password });
            var detail = (string?)JsonNode.Parse(await response.Content.ReadAsStringAsync())!["detail"];
            var status = JsonNode.Parse(await client.GetStringAsync("/api/Admin/Status"))!;

            Assert.Multiple(() =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
                Assert.That(detail, Is.EqualTo("Use at least 8 characters."));
                Assert.That((string)status["state"]!, Is.EqualTo("setup"), "a refused password doesn't claim the instance");
            });
        }

        // REGRESSION: "       a" was accepted at setup, but the sign-in check trims the
        // password it's sent, so nothing could sign in afterwards: the instance was locked. And an
        // accented password can't be sent by a browser at all (fetch sends Latin-1 bytes, which the
        // server refuses).
        [TestCase("       a", "A password can’t start or end with a space.")]
        [TestCase("eight888 ", "A password can’t start or end with a space.")]
        [TestCase("\teight888", "A password can’t start or end with a space.")]
        [TestCase("pässwörter", "A password can only use unaccented letters, numbers, spaces and symbols.")]
        [TestCase("password🙂", "A password can only use unaccented letters, numbers, spaces and symbols.")]
        public async Task Setup_APasswordThatCouldNeverSignIn_Returns400(string password, string message)
        {
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", null);
            var client = _factory.CreateClient();

            var response = await client.PostAsJsonAsync("/api/Admin/Setup", new { AdminPassword = password });
            var detail = (string?)JsonNode.Parse(await response.Content.ReadAsStringAsync())!["detail"];

            Assert.Multiple(() =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
                Assert.That(detail, Is.EqualTo(message));
            });
        }

        // Every password setup accepts can sign in afterwards.
        [TestCase("eight888")]
        [TestCase("with spaces inside")]
        [TestCase("~!@#$%^&*()_+{}|:\"<>?`-=[]\\;',./")]
        public async Task Setup_AnAcceptedPassword_SignsIn(string password)
        {
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", null);
            var client = _factory.CreateClient();

            var setup = await client.PostAsJsonAsync("/api/Admin/Setup", new { AdminPassword = password });
            var signedIn = await CreateAdminClient(password).GetAsync("/api/Admin/Info");

            Assert.Multiple(() =>
            {
                Assert.That(setup.StatusCode, Is.EqualTo(HttpStatusCode.OK));
                Assert.That(signedIn.StatusCode, Is.EqualTo(HttpStatusCode.OK));
            });
        }

        // REGRESSION: the page kept a key it typed while the server's copy came back as a
        // placeholder after a conflict, so a merge took them for two accounts. The save answers
        // with what GET would return now, placeholders included.
        [Test]
        public async Task PutSettings_AnswersWithTheSettingsAsGetReturnsThem()
        {
            var client = CreateAdminClient();

            var response = await client.PutAsJsonAsync("/api/Admin/Settings", ValidSettingsBody());
            response.EnsureSuccessStatusCode();
            var saved = JsonNode.Parse(await response.Content.ReadAsStringAsync())!["settings"]!;
            var get = JsonNode.Parse(await (await client.GetAsync("/api/Admin/Settings")).Content.ReadAsStringAsync())!;

            Assert.Multiple(() =>
            {
                Assert.That((string?)saved["Accounts"]![0]!["apiKey"], Does.StartWith("saved-key:"));
                Assert.That(saved.ToJsonString(), Is.EqualTo(get.ToJsonString()));
            });
        }

        // REGRESSION: the same through a settings save: a new password with a space at
        // either end locked the admin out.
        [Test]
        public async Task PutSettings_ANewPasswordWithASpaceAtTheEnd_Returns400()
        {
            var client = CreateAdminClient();
            var body = ValidSettingsBody();
            body["General"]!["AdminPassword"] = "long-enough ";

            var response = await client.PutAsJsonAsync("/api/Admin/Settings", body);
            var detail = (string?)JsonNode.Parse(await response.Content.ReadAsStringAsync())!["detail"];

            Assert.Multiple(() =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
                Assert.That(detail, Is.EqualTo("A password can’t start or end with a space."));
            });
        }

        // Change Password goes through a settings save: it refuses what setup refuses, in the same
        // words, so a password that could never sign in can't be set there either.
        [TestCase("pässwörter", "A password can only use unaccented letters, numbers, spaces and symbols.")]
        [TestCase("password🙂", "A password can only use unaccented letters, numbers, spaces and symbols.")]
        [TestCase(" pässwordé ", "A password can’t start or end with a space.")]
        public async Task PutSettings_ANewPasswordThatCouldNeverSignIn_Returns400(string password, string message)
        {
            var client = CreateAdminClient();
            var body = ValidSettingsBody();
            body["General"]!["AdminPassword"] = password;

            var response = await client.PutAsJsonAsync("/api/Admin/Settings", body);
            var detail = (string?)JsonNode.Parse(await response.Content.ReadAsStringAsync())!["detail"];

            Assert.Multiple(() =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
                Assert.That(detail, Is.EqualTo(message));
            });
        }

        [Test]
        public async Task Setup_WithEightCharacters_IsAccepted()
        {
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", null);
            var client = _factory.CreateClient();

            var response = await client.PostAsJsonAsync("/api/Admin/Setup", new { AdminPassword = "eight888" });

            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.OK));
        }

        // REGRESSION: a settings save could change the admin password to a short one.
        [Test]
        public async Task PutSettings_ANewShortAdminPassword_Returns400()
        {
            var client = CreateAdminClient();
            var body = ValidSettingsBody();
            body["General"]!["AdminPassword"] = "abc";

            var response = await client.PutAsJsonAsync("/api/Admin/Settings", body);
            var detail = (string?)JsonNode.Parse(await response.Content.ReadAsStringAsync())!["detail"];

            Assert.Multiple(() =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
                Assert.That(detail, Is.EqualTo("The admin password is too short. Use at least 8 characters."));
            });
        }

        [Test]
        public async Task PutAndGetSettings_RoundTrips()
        {
            var client = CreateAdminClient();

            var putResponse = await client.PutAsJsonAsync("/api/Admin/Settings", ValidSettingsBody());
            putResponse.EnsureSuccessStatusCode();

            var getResponse = await client.GetAsync("/api/Admin/Settings");
            getResponse.EnsureSuccessStatusCode();
            var json = JsonNode.Parse(await getResponse.Content.ReadAsStringAsync())!;

            Assert.Multiple(() =>
            {
                Assert.That((int)json["General"]!["interval"]!, Is.EqualTo(42));
                // The key never comes back: a placeholder stands in for it.
                Assert.That((string)json["Accounts"]![0]!["apiKey"]!, Does.StartWith("saved-key:"));
                Assert.That(json.ToJsonString(), Does.Not.Contain("key123"));
            });

            // Saving what the page got keeps the real key: the frame still reads with it.
            json["General"]!["interval"] = 43;
            var again = await client.PutAsync("/api/Admin/Settings",
                new StringContent(json.ToJsonString(), System.Text.Encoding.UTF8, "application/json"));
            again.EnsureSuccessStatusCode();
            var service = _factory.Services.GetRequiredService<ImmichFrame.WebApi.Services.SettingsService>();
            Assert.That(service.GetRawSettings().AccountsImpl.Single().ApiKey, Is.EqualTo("key123"));
        }

        [Test]
        public async Task PutSettings_Invalid_Returns400()
        {
            var client = CreateAdminClient();

            var body = JsonNode.Parse("""
                {
                    "General": { "Interval": 42 },
                    "Accounts": [ { "ImmichServerUrl": "http://mock-immich-server.com" } ]
                }
                """);
            var response = await client.PutAsJsonAsync("/api/Admin/Settings", body);

            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
        }

        [Test]
        public async Task PutSettings_IsReflectedByClientConfig_WithoutRestart()
        {
            var adminClient = CreateAdminClient();
            var configClient = _factory.CreateClient();

            var before = JsonNode.Parse(await configClient.GetStringAsync("/api/Config"))!;
            Assert.That((int)before["interval"]!, Is.Not.EqualTo(42));

            var putResponse = await adminClient.PutAsJsonAsync("/api/Admin/Settings", ValidSettingsBody());
            putResponse.EnsureSuccessStatusCode();

            var after = JsonNode.Parse(await configClient.GetStringAsync("/api/Config"))!;
            Assert.That((int)after["interval"]!, Is.EqualTo(42));
        }

        // A screen keeps the photos it still has over a reload, but not when others were chosen.
        [Test]
        public async Task ClientConfig_TellsScreensWhenOtherPhotosOrAnotherOrderAreChosen()
        {
            var adminClient = CreateAdminClient();
            var configClient = _factory.CreateClient();
            async Task<string?> PhotosVersionAfter(Action<JsonNode> change)
            {
                var body = ValidSettingsBody();
                change(body);
                (await adminClient.PutAsJsonAsync("/api/Admin/Settings", body)).EnsureSuccessStatusCode();
                return (string?)JsonNode.Parse(await configClient.GetStringAsync("/api/Config"))!["photosVersion"];
            }

            var first = await PhotosVersionAfter(_ => { });
            var looks = await PhotosVersionAfter(b => b["General"]!["ShowClock"] = false);
            var name = await PhotosVersionAfter(b => b["Accounts"]![0]!["Name"] = "Grandma");
            var key = await PhotosVersionAfter(b => b["Accounts"]![0]!["ApiKey"] = "another-key");
            var order = await PhotosVersionAfter(b => b["General"]!["SlideshowOrder"] = "oldest");
            var photos = await PhotosVersionAfter(b => b["Accounts"]![0]!["ShowFavorites"] = true);
            var back = await PhotosVersionAfter(_ => { });

            Assert.Multiple(() =>
            {
                Assert.That(first, Is.Not.Null.And.Not.Empty);
                Assert.That(looks, Is.EqualTo(first), "a look");
                Assert.That(name, Is.EqualTo(first), "an account's name");
                Assert.That(key, Is.EqualTo(first), "a key: nothing about it is given away");
                Assert.That(order, Is.Not.EqualTo(first), "the order");
                Assert.That(photos, Is.Not.EqualTo(first).And.Not.EqualTo(order), "the photos");
                Assert.That(back, Is.EqualTo(first), "the first choice again");
            });
        }

        [Test]
        public async Task FileSource_DisablesAdminAndDoesNotTouchDatabase()
        {
            await File.WriteAllTextAsync(Path.Combine(_configDir, "Settings.json"), """
                {
                    "General": { "Interval": 17 },
                    "Accounts": [ { "ImmichServerUrl": "http://mock-immich-server.com", "ApiKey": "key123" } ]
                }
                """);
            var dbPath = Path.Combine(_configDir, "immichframe.db");
            var original = new byte[] { 1, 2, 3, 4 };
            await File.WriteAllBytesAsync(dbPath, original);

            Environment.SetEnvironmentVariable(SettingsSourceParser.EnvVar, "file");
            using var factory = new WebApplicationFactory<Program>()
                .WithWebHostBuilder(builder => builder.ConfigureTestServices(
                    services => services.UseMockHandler(new Mock<HttpMessageHandler>().WithServerVersion())));
            var client = factory.CreateClient();
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", AdminPassword);

            var status = await client.GetAsync("/api/Admin/Status");
            var statusJson = JsonNode.Parse(await status.Content.ReadAsStringAsync())!;
            var get = await client.GetAsync("/api/Admin/Settings");
            var put = await client.PutAsJsonAsync("/api/Admin/Settings", ValidSettingsBody());
            var setup = await client.PostAsJsonAsync("/api/Admin/Setup", new { AdminPassword = "hijack" });
            var config = JsonNode.Parse(await client.GetStringAsync("/api/Config"))!;

            Assert.Multiple(() =>
            {
                Assert.That((string)statusJson["state"]!, Is.EqualTo("file"));
                Assert.That(get.StatusCode, Is.EqualTo(HttpStatusCode.Forbidden));
                Assert.That(put.StatusCode, Is.EqualTo(HttpStatusCode.Forbidden));
                Assert.That(setup.StatusCode, Is.EqualTo(HttpStatusCode.Forbidden));
                Assert.That((int)config["interval"]!, Is.EqualTo(17));
                Assert.That(File.ReadAllBytes(dbPath), Is.EqualTo(original));
                Assert.That(factory.Services.GetService<IDbContextFactory<SettingsDbContext>>(), Is.Null);
            });
        }

        [Test]
        public async Task TestAccount_ReturnsSuccessForReachableServer()
        {
            var client = CreateAdminClient();

            var body = JsonNode.Parse("""
                { "ImmichServerUrl": "http://mock-immich-server.com", "ApiKey": "key123" }
                """);
            var response = await client.PostAsJsonAsync("/api/Admin/Settings/TestAccount", body);

            response.EnsureSuccessStatusCode();
            var json = JsonNode.Parse(await response.Content.ReadAsStringAsync())!;
            Assert.That((bool)json["success"]!, Is.True);
        }

        // The page only says "Couldn’t talk to Immich", so the log has to tell why.
        [Test]
        public async Task TestAccount_LogsWhyItFailed()
        {
            var log = new Mock<ILogger<AdminController>>();
            using var factory = _factory.WithWebHostBuilder(builder => builder.ConfigureTestServices(services => services
                .UseMockHandler(new Mock<HttpMessageHandler>().WithServerVersion(minor: -1))
                .AddSingleton(log.Object)));
            var client = factory.CreateClient();
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", AdminPassword);

            var response = await client.PostAsJsonAsync("/api/Admin/Settings/TestAccount",
                new { ImmichServerUrl = "http://mock-immich-server.com", ApiKey = "key123" });

            Assert.That(await response.Content.ReadAsStringAsync(), Does.Contain("talk to Immich").And.Not.Contain("minor"));
            log.Verify(l => l.Log(LogLevel.Warning, It.IsAny<EventId>(),
                It.Is<It.IsAnyType>((text, _) => text.ToString()!.Contains("minor ('-1') must be a non-negative value")), null,
                It.IsAny<Func<It.IsAnyType, Exception?, string>>()), Times.Once);
        }
    }
}
