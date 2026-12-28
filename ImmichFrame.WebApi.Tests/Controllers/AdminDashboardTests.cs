using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Models;
using ImmichFrame.WebApi.Controllers;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.WebApi.Models;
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
    /// The admin endpoints behind the guided admin page: screens, settings history, info.
    /// Through the real Program.cs pipeline with a SQLite db in a temp config dir.
    /// </summary>
    [TestFixture]
    [NonParallelizable] // manipulates process-wide environment variables
    public class AdminDashboardTests
    {
        private const string AdminPassword = "test-admin-password";

        private string _configDir;
        private WebApplicationFactory<Program> _factory;
        private Mock<HttpMessageHandler> _immich;

        [SetUp]
        public void Setup()
        {
            _configDir = Path.Combine(Path.GetTempPath(), "immichframe-tests", Guid.NewGuid().ToString());
            Directory.CreateDirectory(_configDir);
            Environment.SetEnvironmentVariable("IMMICHFRAME_CONFIG_PATH", _configDir);
            Environment.SetEnvironmentVariable("IMMICHFRAME_ADMIN_PASSWORD", AdminPassword);
            Environment.SetEnvironmentVariable(SettingsSourceParser.EnvVar, "database");

            _immich = new Mock<HttpMessageHandler>().WithServerVersion();
            _factory = new WebApplicationFactory<Program>()
                .WithWebHostBuilder(builder =>
                {
                    builder.ConfigureTestServices(services => services.UseMockHandler(_immich));
                });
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

        private HttpClient CreateAdminClient()
        {
            var client = _factory.CreateClient();
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", AdminPassword);
            return client;
        }

        private static JsonNode SettingsBody(string layout, string? secret = null)
        {
            var body = JsonNode.Parse($$"""
                {
                    "General": { "Layout": "{{layout}}" },
                    "Accounts": [ { "ImmichServerUrl": "http://mock-immich-server.com", "ApiKey": "key123" } ]
                }
                """)!;
            if (secret != null)
            {
                body["General"]!["AuthenticationSecret"] = secret;
            }

            return body;
        }

        [Test]
        public async Task ClientRequests_WithIdentifier_ShowUpAsScreens_AndCanBeRenamedAndForgotten()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();

            var screen = _factory.CreateClient();
            screen.DefaultRequestHeaders.UserAgent.ParseAdd("ImmichFrameTest/1.0");
            (await screen.GetAsync("/api/Config?clientIdentifier=living-room")).EnsureSuccessStatusCode();

            var screens = JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Screens"))!.AsArray();
            Assert.Multiple(() =>
            {
                Assert.That(screens, Has.Count.EqualTo(1));
                Assert.That((string)screens[0]!["clientIdentifier"]!, Is.EqualTo("living-room"));
                Assert.That((string)screens[0]!["userAgent"]!, Is.EqualTo("ImmichFrameTest/1.0"));
            });

            var rename = await admin.PutAsJsonAsync("/api/Admin/Screens/Name?clientIdentifier=living-room", new { Name = "Living room" });
            Assert.That(rename.StatusCode, Is.EqualTo(HttpStatusCode.NoContent));
            var renamed = JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Screens"))!.AsArray();
            Assert.That((string)renamed[0]!["name"]!, Is.EqualTo("Living room"));

            Assert.That((await admin.DeleteAsync("/api/Admin/Screens?clientIdentifier=living-room")).StatusCode, Is.EqualTo(HttpStatusCode.NoContent));
            Assert.That((await admin.DeleteAsync("/api/Admin/Screens?clientIdentifier=living-room")).StatusCode, Is.EqualTo(HttpStatusCode.NotFound));
        }

        // REGRESSION: a screen named with a slash (?client=Kitchen/Left) couldn't be renamed or
        // forgotten: the encoded %2F stayed encoded in the route value.
        [Test]
        // REGRESSION: ids with "/", "%" or only dots were renamed/forgotten through a path segment,
        // which ASP.NET or the browser normalised ("..") or decoded twice ("a%2Fb"): 404/405 forever.
        [TestCase("Kitchen/Left")]
        [TestCase("a%2Fb")]
        [TestCase("..")]
        [TestCase(".")]
        [TestCase("50% off")]
        public async Task Screens_IdWithOddCharacters_CanBeRenamedAndForgotten(string id)
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();
            var screen = _factory.CreateClient();
            var query = Uri.EscapeDataString(id);
            (await screen.GetAsync($"/api/Config?clientIdentifier={query}")).EnsureSuccessStatusCode();

            var rename = await admin.PutAsJsonAsync($"/api/Admin/Screens/Name?clientIdentifier={query}", new { Name = "Kitchen" });
            Assert.That(rename.StatusCode, Is.EqualTo(HttpStatusCode.NoContent));
            Assert.That((await admin.DeleteAsync($"/api/Admin/Screens?clientIdentifier={query}")).StatusCode, Is.EqualTo(HttpStatusCode.NoContent));
            Assert.That(JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Screens"))!.AsArray(), Is.Empty);
        }

        [Test]
        public async Task ClientRequests_WithoutTheSecret_AreNotRecorded()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single", secret: "frame-secret"))).EnsureSuccessStatusCode();

            // Config is anonymous, so this succeeds, but it must not add a screen.
            await _factory.CreateClient().GetAsync("/api/Config?clientIdentifier=intruder");
            var screen = _factory.CreateClient();
            screen.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "frame-secret");
            await screen.GetAsync("/api/Config?clientIdentifier=kitchen");

            var screens = JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Screens"))!.AsArray();
            Assert.That(screens.Select(s => (string)s!["clientIdentifier"]!), Is.EqualTo(new[] { "kitchen" }));
        }

        [Test]
        public async Task ClientRequests_WithAWrongSecret_AreListedAsRejected_UntilTheyGetItRight()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single", secret: "frame-secret"))).EnsureSuccessStatusCode();

            var stale = _factory.CreateClient();
            stale.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "old-secret");
            await stale.GetAsync("/api/Config?clientIdentifier=kitchen");
            await stale.GetAsync("/api/Config?clientIdentifier=kitchen");
            await _factory.CreateClient().GetAsync("/api/Config?clientIdentifier=hallway");

            var rejected = JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Screens/Rejected"))!.AsArray();
            var kitchen = rejected.Single(r => (string)r!["clientIdentifier"]! == "kitchen")!;
            var hallway = rejected.Single(r => (string)r!["clientIdentifier"]! == "hallway")!;
            Assert.Multiple(() =>
            {
                Assert.That(rejected, Has.Count.EqualTo(2));
                Assert.That((int)kitchen["attempts"]!, Is.EqualTo(2));
                Assert.That((bool)kitchen["sentSecret"]!, Is.True);
                Assert.That((bool)hallway["sentSecret"]!, Is.False);
            });

            // The kitchen screen gets the new secret: it leaves the rejected list and becomes a screen.
            stale.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "frame-secret");
            await stale.GetAsync("/api/Config?clientIdentifier=kitchen");
            rejected = JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Screens/Rejected"))!.AsArray();
            Assert.That(rejected.Select(r => (string)r!["clientIdentifier"]!), Is.EqualTo(new[] { "hallway" }));

            Assert.That((await admin.DeleteAsync("/api/Admin/Screens/Rejected?clientIdentifier=hallway")).StatusCode, Is.EqualTo(HttpStatusCode.NoContent));
            Assert.That((await admin.DeleteAsync("/api/Admin/Screens/Rejected?clientIdentifier=hallway")).StatusCode, Is.EqualTo(HttpStatusCode.NotFound));
            Assert.That(JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Screens/Rejected"))!.AsArray(), Is.Empty);
        }

        [Test]
        public async Task PersonThumbnail_IsFetchedWithTheSavedAccountsKey()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();
            var personId = Guid.NewGuid();
            HttpRequestMessage? sent = null;
            _immich.Protected()
                .Setup<Task<HttpResponseMessage>>("SendAsync",
                    ItExpr.Is<HttpRequestMessage>(r => r.RequestUri!.ToString().Contains($"people/{personId}/thumbnail")),
                    ItExpr.IsAny<CancellationToken>())
                .Callback<HttpRequestMessage, CancellationToken>((r, _) => sent = r)
                .ReturnsAsync(() =>
                {
                    var content = new ByteArrayContent(new byte[] { 0xFF, 0xD8, 0xFF });
                    content.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
                    return new HttpResponseMessage(HttpStatusCode.OK) { Content = content };
                });

            var response = await admin.GetAsync($"/api/Admin/Accounts/0/People/{personId}/Thumbnail");

            Assert.Multiple(async () =>
            {
                Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.OK));
                Assert.That(response.Content.Headers.ContentType?.MediaType, Is.EqualTo("image/jpeg"));
                Assert.That(await response.Content.ReadAsByteArrayAsync(), Has.Length.EqualTo(3));
                Assert.That(sent?.Headers.GetValues("x-api-key").Single(), Is.EqualTo("key123"));
            });
        }

        private void ImmichAnswers(string pathPart, Func<HttpResponseMessage> response) =>
            _immich.Protected()
                .Setup<Task<HttpResponseMessage>>("SendAsync",
                    ItExpr.Is<HttpRequestMessage>(r => r.RequestUri!.AbsolutePath.EndsWith(pathPart)),
                    ItExpr.IsAny<CancellationToken>())
                .ReturnsAsync(response);

        private static HttpResponseMessage Json(string json) =>
            new(HttpStatusCode.OK) { Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json") };

        [TestCase("", HttpStatusCode.NoContent)]
        [TestCase("upload/profile/me.jpg", HttpStatusCode.OK)]
        public async Task Avatar_IsTheUsersProfilePicture_WhenTheyHaveOne(string profileImagePath, HttpStatusCode expected)
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();
            var userId = Guid.NewGuid();
            ImmichAnswers("/users/me", () => Json($$"""
                {"id":"{{userId}}","name":"Alex","email":"a@example.com","profileImagePath":"{{profileImagePath}}",
                 "avatarColor":"primary","clusterGroupId":"{{Guid.NewGuid()}}","createdAt":"2026-01-01T00:00:00Z",
                 "updatedAt":"2026-01-01T00:00:00Z","profileChangedAt":"2026-01-01T00:00:00Z","deletedAt":null,
                 "isAdmin":true,"license":null,"oauthId":"","quotaSizeInBytes":null,"quotaUsageInBytes":null,
                 "shouldChangePassword":false,"status":"active","storageLabel":null}
                """));
            ImmichAnswers($"/users/{userId}/profile-image", () =>
            {
                var content = new ByteArrayContent(new byte[] { 1, 2, 3, 4 });
                content.Headers.ContentType = new MediaTypeHeaderValue("image/png");
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = content };
            });

            var response = await admin.GetAsync("/api/Admin/Accounts/0/Avatar");

            Assert.That(response.StatusCode, Is.EqualTo(expected));
        }

        // REGRESSION: an account whose key Immich refuses, or whose server can't be reached, got a
        // 404 or a 502 for its picture, an error in the browser's console on every visit to its
        // page. There's simply no picture to show: the page uses the monogram.
        [Test]
        public async Task Avatar_IsNoContent_WhenImmichRefusesTheKey()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();
            ImmichAnswers("/users/me", () => new HttpResponseMessage(HttpStatusCode.Unauthorized)
            {
                Content = new StringContent("""{"message":"Invalid API key","statusCode":401}""", System.Text.Encoding.UTF8, "application/json")
            });

            var response = await admin.GetAsync("/api/Admin/Accounts/0/Avatar");

            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.NoContent));
        }

        [Test]
        public async Task Avatar_IsNoContent_WhenImmichCantBeReached()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();
            _immich.Protected()
                .Setup<Task<HttpResponseMessage>>("SendAsync",
                    ItExpr.Is<HttpRequestMessage>(r => r.RequestUri!.AbsolutePath.EndsWith("/users/me")),
                    ItExpr.IsAny<CancellationToken>())
                .ThrowsAsync(new HttpRequestException("Connection refused"));

            var response = await admin.GetAsync("/api/Admin/Accounts/0/Avatar");

            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.NoContent));
        }

        // REGRESSION: an account whose key file couldn't be read at startup is left out of the
        // running settings, and its picture was looked up by place among those: the page then got
        // the next account's picture for it, and a 404 for the last account.
        [Test]
        public async Task Avatar_KeyFileUnreadableAtStartup_IsNoContent_AndTheOthersKeepTheirOwn()
        {
            var keyFile = Path.Combine(_configDir, "grandma.key");
            await File.WriteAllTextAsync(keyFile, "filekey456\n");
            var admin = CreateAdminClient();
            var body = JsonNode.Parse($$"""
                {
                    "General": { "Layout": "single" },
                    "Accounts": [
                        { "Name": "Grandma", "ImmichServerUrl": "http://mock-immich-server.com", "ApiKeyFile": {{System.Text.Json.JsonSerializer.Serialize(keyFile)}} },
                        { "Name": "Family", "ImmichServerUrl": "http://mock-immich-server.com", "ApiKey": "key123" }
                    ]
                }
                """)!;
            (await admin.PutAsJsonAsync("/api/Admin/Settings", body)).EnsureSuccessStatusCode();

            // The file goes away, and ImmichFrame starts again without it.
            File.Delete(keyFile);
            _factory.Dispose();
            _factory = new WebApplicationFactory<Program>()
                .WithWebHostBuilder(builder => builder.ConfigureTestServices(services => services.UseMockHandler(_immich)));
            admin = CreateAdminClient();

            var keys = new List<string>();
            var userId = Guid.NewGuid();
            _immich.Protected()
                .Setup<Task<HttpResponseMessage>>("SendAsync",
                    ItExpr.Is<HttpRequestMessage>(r => r.RequestUri!.AbsolutePath.EndsWith("/users/me")),
                    ItExpr.IsAny<CancellationToken>())
                .ReturnsAsync((HttpRequestMessage r, CancellationToken _) =>
                {
                    keys.Add(r.Headers.GetValues("x-api-key").Single());
                    return Json($$"""
                        {"id":"{{userId}}","name":"Alex","email":"a@example.com","profileImagePath":"upload/profile/me.jpg",
                         "avatarColor":"primary","clusterGroupId":"{{Guid.NewGuid()}}","createdAt":"2026-01-01T00:00:00Z",
                         "updatedAt":"2026-01-01T00:00:00Z","profileChangedAt":"2026-01-01T00:00:00Z","deletedAt":null,
                         "isAdmin":true,"license":null,"oauthId":"","quotaSizeInBytes":null,"quotaUsageInBytes":null,
                         "shouldChangePassword":false,"status":"active","storageLabel":null}
                        """);
                });
            ImmichAnswers($"/users/{userId}/profile-image", () =>
            {
                var content = new ByteArrayContent(new byte[] { 1, 2, 3, 4 });
                content.Headers.ContentType = new MediaTypeHeaderValue("image/png");
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = content };
            });

            var grandma = await admin.GetAsync("/api/Admin/Accounts/0/Avatar");
            var family = await admin.GetAsync("/api/Admin/Accounts/1/Avatar");

            Assert.Multiple(() =>
            {
                Assert.That(grandma.StatusCode, Is.EqualTo(HttpStatusCode.NoContent));
                Assert.That(family.StatusCode, Is.EqualTo(HttpStatusCode.OK));
                Assert.That(keys, Is.EqualTo(new[] { "key123" }));
            });
        }

        [Test]
        public async Task Avatar_UnknownAccount_IsNotFound()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();

            Assert.That((await admin.GetAsync("/api/Admin/Accounts/3/Avatar")).StatusCode, Is.EqualTo(HttpStatusCode.NotFound));
        }

        [Test]
        public async Task Thumbnail_UnknownAccount_IsNotFound_AndNeedsThePassword()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();
            var url = $"/api/Admin/Accounts/3/Assets/{Guid.NewGuid()}/Thumbnail";

            Assert.That((await admin.GetAsync(url)).StatusCode, Is.EqualTo(HttpStatusCode.NotFound));
            Assert.That((await _factory.CreateClient().GetAsync(url)).StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized));
        }

        [Test]
        public async Task RejectedScreens_RequireTheAdminPassword()
        {
            var response = await _factory.CreateClient().GetAsync("/api/Admin/Screens/Rejected");
            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized));
        }

        [Test]
        public async Task Screens_RequireTheAdminPassword()
        {
            var response = await _factory.CreateClient().GetAsync("/api/Admin/Screens");

            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.Unauthorized));
        }

        [Test]
        public async Task History_ListsSaves_AndRestoreUndoesOne()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("splitview"))).EnsureSuccessStatusCode();

            var history = JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Settings/History"))!.AsArray();
            var newest = history[0]!;
            Assert.That(newest["changes"]!.AsArray().Select(c => (string)c!), Does.Contain("Layout: single → splitview"));

            var previousVersion = (long)history[1]!["version"]!;
            var restore = await admin.PostAsync($"/api/Admin/Settings/History/{previousVersion}/Restore", null);
            restore.EnsureSuccessStatusCode();

            var settings = JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Settings"))!;
            Assert.That((string)settings["General"]!["layout"]!, Is.EqualTo("single"));
        }

        [Test]
        public async Task Restore_UnknownVersion_Returns404()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();

            var response = await admin.PostAsync("/api/Admin/Settings/History/999/Restore", null);

            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.NotFound));
        }

        [Test]
        public async Task Info_ReportsTheVersion()
        {
            var info = JsonNode.Parse(await CreateAdminClient().GetStringAsync("/api/Admin/Info"))!;

            Assert.Multiple(() =>
            {
                Assert.That((string)info["version"]!, Does.Match(@"^\d+\.\d+"));
                // The fixture sets IMMICHFRAME_ADMIN_PASSWORD, which the admin page must know about.
                Assert.That((bool)info["passwordFromEnvironment"]!, Is.True);
            });
        }

        [Test]
        public async Task Library_WorksForAnUnsavedAccount_AndReportsValidationErrors()
        {
            var admin = CreateAdminClient();

            var response = await admin.PostAsJsonAsync("/api/Admin/Library",
                new { ImmichServerUrl = "http://mock-immich-server.com" }); // no key

            response.EnsureSuccessStatusCode();
            var library = JsonNode.Parse(await response.Content.ReadAsStringAsync())!;
            Assert.Multiple(() =>
            {
                Assert.That((bool)library["success"]!, Is.False);
                Assert.That((string)library["message"]!, Does.StartWith("Enter an API key"));
            });
        }

        // REGRESSION: the same connection problem was listed once per account, naming none.
        [Test]
        public void AccountWarnings_GroupsTheSameProblemAndNamesTheAccounts()
        {
            var accounts = new IAccountSettings[]
            {
                new ServerAccountSettings { Name = "Family" },
                new ServerAccountSettings { Name = "Grandma" },
                new ServerAccountSettings()
            };
            var checks = new[]
            {
                new AccountCheckResult(false, "Can’t connect to nas:2283.", null),
                new AccountCheckResult(false, "Can’t connect to nas:2283.", null),
                new AccountCheckResult(true, "ok", "3.4.1")
            };

            Assert.That(AdminController.AccountWarnings(accounts, checks),
                Is.EqualTo(new[] { "Family and Grandma: Can’t connect to nas:2283." }));
        }

        // The preview's captions use the photo's own description and tags, not invented text.
        [Test]
        public void ToPreview_CarriesTheDescriptionAndTags()
        {
            var asset = new AssetResponseDto
            {
                Id = Guid.NewGuid(),
                OriginalFileName = "IMG_1.jpg",
                ExifInfo = new ExifResponseDto { Description = "At the lake", City = "Montreal" },
                Tags = new List<TagResponseDto>
                {
                    new() { Id = Guid.NewGuid(), Name = "Holidays" }, new() { Id = Guid.NewGuid(), Name = " " }
                }
            };

            var dto = AdminController.ToPreview(asset);

            Assert.Multiple(() =>
            {
                Assert.That(dto.Description, Is.EqualTo("At the lake"));
                Assert.That(dto.Tags, Is.EqualTo(new[] { "Holidays" }));
                Assert.That(dto.City, Is.EqualTo("Montreal"));
            });
        }

        // REGRESSION: the region was left out, so "City, Region, Country" looked the same as "City, Country".
        [Test]
        public void ToPreview_CarriesTheWholePlace()
        {
            var dto = AdminController.ToPreview(new AssetResponseDto
            {
                Id = Guid.NewGuid(),
                ExifInfo = new ExifResponseDto { City = "Bergen", State = "Vestland", Country = "Norway" }
            });

            Assert.That((dto.City, dto.State, dto.Country), Is.EqualTo(("Bergen", "Vestland", "Norway")));
        }

        // "Ages" works out each age from the birthday, as the frame does.
        [Test]
        public void ToPreview_CarriesPeopleWithANameAndTheirBirthday()
        {
            var dto = AdminController.ToPreview(new AssetResponseDto
            {
                Id = Guid.NewGuid(),
                People = new List<PersonResponseDto>
                {
                    new() { Id = Guid.NewGuid(), Name = "Mia", BirthDate = new DateOnly(2017, 9, 8) },
                    new() { Id = Guid.NewGuid(), Name = " " }
                }
            });

            Assert.That(dto.People.Select(p => (p.Name, p.BirthDate)),
                Is.EqualTo(new (string, DateOnly?)[] { ("Mia", new DateOnly(2017, 9, 8)) }));
        }

        // The preview pairs two portraits as the frame does, so it needs each photo's shape as shown.
        [TestCase(null, 4000, 3000, 4000, 3000)]
        [TestCase("1", 4000, 3000, 4000, 3000)]
        [TestCase("6", 4000, 3000, 3000, 4000)]
        [TestCase("8", 4000, 3000, 3000, 4000)]
        public void ToPreview_GivesTheSizeAsShown(string? orientation, int w, int h, int shownW, int shownH)
        {
            var dto = AdminController.ToPreview(new AssetResponseDto
            {
                Id = Guid.NewGuid(),
                ExifInfo = new ExifResponseDto { ExifImageWidth = w, ExifImageHeight = h, Orientation = orientation }
            });

            Assert.Multiple(() =>
            {
                Assert.That(dto.Width, Is.EqualTo(shownW));
                Assert.That(dto.Height, Is.EqualTo(shownH));
            });
        }

        [Test]
        public void ToPreview_NoExif_HasNoSize()
        {
            var dto = AdminController.ToPreview(new AssetResponseDto { Id = Guid.NewGuid() });
            Assert.That(dto.Width, Is.Null);
        }

        [Test]
        public void ToPreview_NoDescription_IsNull()
        {
            var dto = AdminController.ToPreview(new AssetResponseDto
            {
                Id = Guid.NewGuid(),
                ExifInfo = new ExifResponseDto { Description = "" }
            });

            Assert.Multiple(() =>
            {
                Assert.That(dto.Description, Is.Null);
                Assert.That(dto.Tags, Is.Empty);
            });
        }

        // REGRESSION: a tab left open saved over newer settings from another device. The page sends
        // the version it loaded (If-Match); an older one is refused with 409 and the current ETag.
        [Test]
        public async Task Settings_SaveFromAnOlderVersion_IsRefused()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();
            var loaded = await admin.GetAsync("/api/Admin/Settings");
            var etag = loaded.Headers.ETag!.Tag;

            // Saved elsewhere in the meantime.
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("splitview"))).EnsureSuccessStatusCode();

            var stale = new HttpRequestMessage(HttpMethod.Put, "/api/Admin/Settings") { Content = JsonContent.Create(SettingsBody("single")) };
            stale.Headers.TryAddWithoutValidation("If-Match", etag);
            var refused = await admin.SendAsync(stale);
            Assert.That(refused.StatusCode, Is.EqualTo(HttpStatusCode.Conflict));
            Assert.That(refused.Headers.ETag!.Tag, Is.Not.EqualTo(etag));

            var current = new HttpRequestMessage(HttpMethod.Put, "/api/Admin/Settings") { Content = JsonContent.Create(SettingsBody("single")) };
            current.Headers.TryAddWithoutValidation("If-Match", refused.Headers.ETag!.Tag);
            Assert.That((await admin.SendAsync(current)).StatusCode, Is.EqualTo(HttpStatusCode.OK));
        }

        // REGRESSION: a proxy that compresses the answer changes the ETag (nginx: W/"1", Apache:
        // "1-gzip"). That counted as no If-Match at all, so a save from an older page went through.
        [TestCase("W/\"1\"", HttpStatusCode.Conflict)]
        [TestCase("\"1-gzip\"", HttpStatusCode.Conflict)]
        [TestCase("1", HttpStatusCode.Conflict)]
        [TestCase("W/\"2\"", HttpStatusCode.OK)]
        [TestCase("*", HttpStatusCode.OK)]
        [TestCase("\"abc\"", HttpStatusCode.BadRequest)]
        [TestCase("\"1\", \"2\"", HttpStatusCode.BadRequest)]
        [TestCase("\"-2\"", HttpStatusCode.BadRequest)]
        public async Task Settings_IfMatch_AsProxiesSendIt(string ifMatch, HttpStatusCode expected)
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("splitview"))).EnsureSuccessStatusCode();

            var save = new HttpRequestMessage(HttpMethod.Put, "/api/Admin/Settings") { Content = JsonContent.Create(SettingsBody("single")) };
            save.Headers.TryAddWithoutValidation("If-Match", ifMatch);

            Assert.That((await admin.SendAsync(save)).StatusCode, Is.EqualTo(expected));
        }

        // REGRESSION: Restore never checked the version, so it replaced what another device had
        // saved since the page loaded, without a word.
        [Test]
        public async Task Restore_FromAnOlderVersion_IsRefused_AndWithoutIfMatchStillWorks()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("splitview"))).EnsureSuccessStatusCode();

            async Task<HttpResponseMessage> Restore(string? ifMatch)
            {
                var request = new HttpRequestMessage(HttpMethod.Post, "/api/Admin/Settings/History/1/Restore");
                if (ifMatch != null) request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
                return await admin.SendAsync(request);
            }

            var refused = await Restore("\"1\"");
            Assert.That(refused.StatusCode, Is.EqualTo(HttpStatusCode.Conflict));
            Assert.That(refused.Headers.ETag!.Tag, Is.EqualTo("\"2\""));
            Assert.That((await Restore("nonsense")).StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));

            var restored = await Restore("\"2\"");
            Assert.That(restored.StatusCode, Is.EqualTo(HttpStatusCode.OK));
            Assert.That(restored.Headers.ETag!.Tag, Is.EqualTo("\"3\""));
            // The page shows these, without asking again (and maybe getting a newer save).
            var shown = JsonNode.Parse(await restored.Content.ReadAsStringAsync())!["settings"];
            Assert.That((string?)shown?["General"]?["layout"], Is.EqualTo("single"));
            Assert.That((await Restore(null)).StatusCode, Is.EqualTo(HttpStatusCode.OK));
        }

        // REGRESSION: every save checked every account, so each change waited five seconds for a
        // server that was down.
        [Test]
        public async Task Settings_Save_ChecksOnlyAccountsWhoseConnectionChanged()
        {
            var checkedHosts = new List<string>();
            _immich.Protected()
                .Setup<Task<HttpResponseMessage>>("SendAsync",
                    ItExpr.Is<HttpRequestMessage>(r => r.RequestUri!.AbsolutePath.EndsWith("server/version")),
                    ItExpr.IsAny<CancellationToken>())
                .Callback<HttpRequestMessage, CancellationToken>((r, _) => { lock (checkedHosts) checkedHosts.Add(r.RequestUri!.Host); })
                .ThrowsAsync(new HttpRequestException("down"));
            var admin = CreateAdminClient();
            async Task<List<string>> Warnings(Task<HttpResponseMessage> request)
            {
                var response = await request;
                response.EnsureSuccessStatusCode();
                return JsonNode.Parse(await response.Content.ReadAsStringAsync())!["warnings"]!.AsArray().Select(w => (string)w!).ToList();
            }

            var body = SettingsBody("single");
            Assert.That(await Warnings(admin.PutAsJsonAsync("/api/Admin/Settings", body)), Has.Count.EqualTo(1), "a new account is checked");

            checkedHosts.Clear();
            body["General"]!["Layout"] = "splitview";
            body["Accounts"]![0]!["ShowFavorites"] = true;
            Assert.That(await Warnings(admin.PutAsJsonAsync("/api/Admin/Settings", body)), Is.Empty);
            Assert.That(checkedHosts, Is.Empty);

            body["Accounts"]!.AsArray().Add(JsonNode.Parse("""{ "ImmichServerUrl": "http://second", "ApiKey": "k2" }"""));
            var warnings = await Warnings(admin.PutAsJsonAsync("/api/Admin/Settings", body));
            Assert.That(warnings.Single(), Does.StartWith("Account 2: "));
            Assert.That(checkedHosts, Is.EqualTo(new[] { "second" }));

            // Restoring a version with the same accounts checks none of them either.
            checkedHosts.Clear();
            Assert.That(await Warnings(admin.PostAsync("/api/Admin/Settings/History/2/Restore", null)), Is.Empty);
            Assert.That(checkedHosts, Is.Empty);
        }

        // REGRESSION: the same calendar twice (webcal:// and https://) showed its events twice.
        [Test]
        public async Task Settings_DuplicateCalendar_IsRefused()
        {
            var admin = CreateAdminClient();
            var body = SettingsBody("single");
            body["General"]!["Webcalendars"] = new JsonArray("webcal://example.com/a.ics", "https://EXAMPLE.com/a.ics");
            var response = await admin.PutAsJsonAsync("/api/Admin/Settings", body);
            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadRequest));
            Assert.That(await response.Content.ReadAsStringAsync(), Does.Contain("listed twice"));
        }

        // REGRESSION: two screens could both be called "Living room", and the list then had two
        // identical rows (and a "Forget Living room?" that didn't say which).
        [Test]
        public async Task Screens_DuplicateName_IsRefused()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();
            var screen = _factory.CreateClient();
            await screen.GetAsync("/api/Config?clientIdentifier=a");
            await screen.GetAsync("/api/Config?clientIdentifier=b");
            Assert.That((await admin.PutAsJsonAsync("/api/Admin/Screens/Name?clientIdentifier=a", new { Name = "Living room" })).StatusCode, Is.EqualTo(HttpStatusCode.NoContent));
            var twice = await admin.PutAsJsonAsync("/api/Admin/Screens/Name?clientIdentifier=b", new { Name = " living ROOM " });
            Assert.That(twice.StatusCode, Is.EqualTo(HttpStatusCode.Conflict));
            // Said as Add a Screen says it, with the other screen's name as it's listed.
            var detail = (string?)JsonNode.Parse(await twice.Content.ReadAsStringAsync())!["detail"];
            Assert.That(detail, Is.EqualTo("“Living room” is already used by another screen. Choose a different name."));
            // Renaming a screen to its own name is fine.
            Assert.That((await admin.PutAsJsonAsync("/api/Admin/Screens/Name?clientIdentifier=a", new { Name = "Living room" })).StatusCode, Is.EqualTo(HttpStatusCode.NoContent));
        }

        // REGRESSION: "Unnamed iPad" as a name made a named screen look like an unnamed one; a
        // 60-character name was stored although the page caps names at 40.
        [Test]
        public async Task Screens_RenameRules()
        {
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();
            await _factory.CreateClient().GetAsync("/api/Config?clientIdentifier=a");
            var unnamed = await admin.PutAsJsonAsync("/api/Admin/Screens/Name?clientIdentifier=a", new { Name = "Unnamed iPad" });
            Assert.That(unnamed.StatusCode, Is.EqualTo(HttpStatusCode.Conflict));
            Assert.That((string?)JsonNode.Parse(await unnamed.Content.ReadAsStringAsync())!["detail"],
                Is.EqualTo("Names starting with “Unnamed” are reserved. Choose a different name."));
            Assert.That((await admin.PutAsJsonAsync("/api/Admin/Screens/Name?clientIdentifier=a", new { Name = new string('x', 60) })).StatusCode, Is.EqualTo(HttpStatusCode.NoContent));
            var stored = (string)JsonNode.Parse(await admin.GetStringAsync("/api/Admin/Screens"))!.AsArray()[0]!["name"]!;
            Assert.That(stored, Has.Length.EqualTo(40));
        }

        // REGRESSION: cutting at 40 UTF-16 units could leave half an emoji (ending in a joiner).
        [Test]
        public void Truncate_KeepsWholeCharacters()
        {
            var family = "\U0001F468\u200D\U0001F469\u200D\U0001F467"; // 8 UTF-16 units
            var name = "ab" + string.Concat(Enumerable.Repeat(family, 6));
            var cut = ScreenRegistry.Truncate(name, 40)!;
            Assert.That(cut, Is.EqualTo("ab" + string.Concat(Enumerable.Repeat(family, 4))));
        }

        // REGRESSION: an unreachable Immich made the preview answer 500 (a server fault); it's a
        // gateway problem, so 502 with a reason.
        [Test]
        public async Task Preview_ImmichUnreachable_Is502()
        {
            var admin = CreateAdminClient();
            var body = SettingsBody("single");
            body["Accounts"]![0]!["ImmichServerUrl"] = "http://127.0.0.1:9";
            (await admin.PutAsJsonAsync("/api/Admin/Settings", body)).EnsureSuccessStatusCode();

            var response = await admin.GetAsync("/api/Admin/Preview?count=4");
            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadGateway));
            Assert.That(await response.Content.ReadAsStringAsync(), Does.Contain("can’t be reached"));
        }

        // It answers, so "can't be reached" sends people the wrong way.
        [Test]
        public async Task Preview_ImmichTooOld_SaysSo()
        {
            _immich.WithServerVersion(minor: 1);
            var admin = CreateAdminClient();
            (await admin.PutAsJsonAsync("/api/Admin/Settings", SettingsBody("single"))).EnsureSuccessStatusCode();

            var response = await admin.GetAsync("/api/Admin/Preview?count=4");
            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.BadGateway));
            Assert.That(await response.Content.ReadAsStringAsync(), Does.Contain("Immich needs an update. ImmichFrame needs 3.2.0 or newer."));
        }

        // REGRESSION: a preview photo no account can read (Immich's
        // 400 "Not found or no asset.read access") answered 500 and logged an unhandled exception,
        // where the frame's own /api/Asset answers 404.
        [Test]
        public async Task PreviewImage_NoAccountCanReadIt_Is404WithAProblem()
        {
            _immich.Protected()
                .Setup<Task<HttpResponseMessage>>(
                    "SendAsync",
                    ItExpr.Is<HttpRequestMessage>(r => r.RequestUri!.AbsolutePath.Contains("/assets/")),
                    ItExpr.IsAny<CancellationToken>())
                .ReturnsAsync(() => new HttpResponseMessage(HttpStatusCode.BadRequest)
                {
                    Content = new StringContent(
                        "{\"message\":\"Not found or no asset.read access\",\"error\":\"Bad Request\",\"statusCode\":400}",
                        System.Text.Encoding.UTF8, "application/json")
                });
            var admin = CreateAdminClient();
            var body = SettingsBody("single");
            body["Accounts"] = JsonNode.Parse("""
                [
                    { "Name": "Family", "ImmichServerUrl": "http://family.example", "ApiKey": "made-up-family" },
                    { "Name": "Grandma", "ImmichServerUrl": "http://grandma.example", "ApiKey": "made-up-grandma" }
                ]
                """);
            (await admin.PutAsJsonAsync("/api/Admin/Settings", body)).EnsureSuccessStatusCode();

            var response = await admin.GetAsync($"/api/Admin/Preview/{Guid.NewGuid()}/Image");

            Assert.That(response.StatusCode, Is.EqualTo(HttpStatusCode.NotFound));
            Assert.That(response.Content.Headers.ContentType?.MediaType, Is.EqualTo("application/problem+json"));
            var problem = JsonNode.Parse(await response.Content.ReadAsStringAsync())!;
            Assert.Multiple(() =>
            {
                Assert.That((string?)problem["detail"], Is.EqualTo(ImmichProblemsAttribute.NotFoundMessage));
                Assert.That((int?)problem["status"], Is.EqualTo(404));
            });
        }

        [TestCase(0, 1)]
        [TestCase(4, 4)]
        [TestCase(500, AdminController.MaxPreviewCount)]
        public void PreviewCount_IsClamped(int requested, int expected)
        {
            Assert.That(AdminController.ClampPreviewCount(requested), Is.EqualTo(expected));
        }
    }
}
