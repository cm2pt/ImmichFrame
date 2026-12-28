using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.WebApi.Models;
using ImmichFrame.WebApi.Tests.Mocks;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Moq.Protected;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests
{
    /// <summary>
    /// The same build works with every Immich from 3.2 on. A field that one version leaves out or
    /// empties must not make the whole answer unreadable.
    /// </summary>
    [TestFixture("3.2.0")]
    [TestFixture("3.4.3")]
    [TestFixture("4.0.1")]
    public class ImmichVersionsTests(string version)
    {
        private const string Day = "2025-06-01T10:00:00.000Z";
        private static readonly Guid Photo = Guid.Parse("11111111-1111-4111-8111-111111111111");
        private static readonly Guid Someone = Guid.Parse("22222222-2222-4222-8222-222222222222");

        private readonly Version _immich = Version.Parse(version);
        private readonly GeneralSettings _general = new();
        private readonly ServerAccountSettings _account = new()
        {
            ImmichServerUrl = "http://immich.example", ApiKey = "made-up", Albums = [Photo], ExcludedPeople = [Someone], Rating = 3
        };
        private WebApplicationFactory<Program> _app;
        private string? _search;

        [OneTimeSetUp]
        public void Start()
        {
            var handler = new Mock<HttpMessageHandler>();
            handler.Protected()
                .Setup<Task<HttpResponseMessage>>("SendAsync", ItExpr.IsAny<HttpRequestMessage>(), ItExpr.IsAny<CancellationToken>())
                .Returns(async (HttpRequestMessage request, CancellationToken ct) =>
                {
                    var path = request.RequestUri!.AbsolutePath;
                    if (path == "/api/search/metadata") _search = await request.Content!.ReadAsStringAsync(ct);
                    return Answer(path) is { } answer
                        ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(answer)) }
                        : new HttpResponseMessage(HttpStatusCode.NotFound);
                });

            var settings = new ServerSettings { GeneralSettingsImpl = _general, AccountsImpl = [_account] };
            _app = new WebApplicationFactory<Program>().WithWebHostBuilder(builder => builder.ConfigureTestServices(services => services
                .UseMockHandler(handler)
                .AddSingleton<ISettingsProvider>(new StaticSettingsProvider(settings))
                .AddSingleton<IServerSettings>(settings)
                .AddSingleton<IGeneralSettings>(_general)));
        }

        [OneTimeTearDown]
        public void Stop() => _app.Dispose();

        [TestCase(SlideshowOrders.Random)]
        [TestCase(SlideshowOrders.NewestFirst)]
        public async Task Photos_AreShown(string order)
        {
            _general.SlideshowOrder = order;

            var photo = (await Get("/api/Asset")).AsArray().First()!;

            Assert.That((Guid)photo["id"]!, Is.EqualTo(Photo));
            Assert.That(NamesIn(photo["people"]!), Is.EqualTo(new[] { "Mia" }));
        }

        // Byte for byte: Immich refuses a filter with a field it doesn't know, and before 3.2 it left
        // the filter out and gave every photo.
        [Test]
        public async Task Search_AsksForWhatTheSettingsAllow()
        {
            _general.SlideshowOrder = SlideshowOrders.NewestFirst;
            await Get("/api/Asset");

            Assert.That(_search, Is.EqualTo(
                """{"filter":{"or":[{"albumIds":{"any":["11111111-1111-4111-8111-111111111111"]}}]""" +
                ""","personIds":{"none":["22222222-2222-4222-8222-222222222222"]},"rating":{"gte":3},"trashedAt":{"eq":null}""" +
                ""","type":{"in":["IMAGE"]},"visibility":{"in":["timeline"]}},"orderBy":{"direction":"desc","field":"fileCreatedAt"},"size":1000}"""));
        }

        [Test]
        public async Task Memories_AreShown()
        {
            var logic = ActivatorUtilities.CreateInstance<Core.Logic.PooledImmichFrameLogic>(_app.Services,
                new ServerAccountSettings { ImmichServerUrl = _account.ImmichServerUrl, ApiKey = _account.ApiKey, ShowMemories = true, ShowBirthdayMemories = false });

            Assert.That((await logic.GetAssets()).Select(photo => photo.Id), Is.EqualTo(new[] { Photo }));
        }

        [Test]
        public async Task Captions_HaveNamesAndAlbums()
        {
            Assert.That(NamesIn((await Get($"/api/Asset/{Photo}/AssetInfo"))["people"]!), Is.EqualTo(new[] { "Mia" }));
            Assert.That(NamesIn(new JsonArray((await Get($"/api/Asset/{Photo}/AssetFaces")).AsArray()
                .Select(face => face!["person"]!.DeepClone()).ToArray())), Is.EqualTo(new[] { "Mia" }));
            Assert.That((string?)(await Get($"/api/Asset/{Photo}/AlbumInfo"))[0]!["albumName"], Is.EqualTo("Summer"));
        }

        [Test]
        public async Task AdminPage_ListsWhatTheAccountHas()
        {
            var library = await ImmichAccountLibrary.Load(_account, _app.Services.GetRequiredService<IHttpClientFactory>());

            Assert.That(library.Success, Is.True, library.Message);
            Assert.That(library.UserName, Is.EqualTo("mia@example.com"), "has no name, so the address");
            Assert.That(library.People!.Select(p => p.Name), Is.EqualTo(new[] { "Mia" }));
            Assert.That(library.Albums!.Select(a => a.Name), Is.EqualTo(new[] { "Summer" }));
        }

        private async Task<JsonNode> Get(string path) => JsonNode.Parse(await _app.CreateClient().GetStringAsync(path))!;

        private static IEnumerable<string?> NamesIn(JsonNode people) =>
            people.AsArray().Select(person => (string?)person!["name"]).Where(name => !string.IsNullOrEmpty(name));

        private bool Since(int major, int minor) => _immich >= new Version(major, minor);

        /// <summary>Immich 4 may send null where 3 sends "" (4.0.1 still sends "").</summary>
        private string? Nothing => Since(4, 0) ? null : "";

        /// <summary>What this Immich answers: the fields its own description lists, with made-up values.</summary>
        private object? Answer(string path) => path switch
        {
            "/api/server/version" => new { major = _immich.Major, minor = _immich.Minor, patch = _immich.Build, prerelease = (int?)null },
            "/api/api-keys/me" => new { id = Someone, name = "Frame", createdAt = Day, updatedAt = Day, permissions = new[] { "all" } },
            "/api/users/me" => User(new()
            {
                ["clusterGroupId"] = Someone, ["createdAt"] = Day, ["updatedAt"] = Day, ["deletedAt"] = null, ["isAdmin"] = true,
                ["license"] = null, ["oauthId"] = Nothing, ["quotaSizeInBytes"] = null, ["quotaUsageInBytes"] = 0,
                ["shouldChangePassword"] = false, ["status"] = "active", ["storageLabel"] = null
            }),
            "/api/search/statistics" => new { total = 1 },
            "/api/search/random" => new[] { Asset() },
            "/api/search/metadata" => Since(4, 0)
                ? new { assets = new { count = 1, items = new[] { Asset() }, nextCursor = (string?)null, nextPage = (string?)null } }
                : new
                {
                    albums = new { count = 0, total = 0, items = Array.Empty<object>(), facets = Array.Empty<object>() },
                    assets = new { count = 1, total = 1, items = new[] { Asset() }, facets = Array.Empty<object>(), nextCursor = (string?)null, nextPage = (string?)null }
                },
            "/api/memories" => new[]
            {
                new
                {
                    id = Someone, ownerId = Someone, type = "on_this_day", data = new { year = 2025 }, isSaved = false,
                    createdAt = Day, updatedAt = Day, memoryAt = Day, assets = new[] { Asset() }
                }
            },
            "/api/faces" => People().Select(person => new
            {
                id = Someone, person, imageWidth = 40, imageHeight = 30, sourceType = "machine-learning",
                boundingBoxX1 = 1, boundingBoxX2 = 2, boundingBoxY1 = 1, boundingBoxY2 = 2
            }),
            "/api/people" => new { total = 2, hidden = 0, hasNextPage = false, people = People() },
            "/api/albums" => new[]
            {
                With(Since(4, 0), new() { ["isPinned"] = false }, new()
                {
                    ["id"] = Someone, ["albumName"] = "Summer", ["description"] = Nothing, ["createdAt"] = Day, ["updatedAt"] = Day,
                    ["albumThumbnailAssetId"] = null, ["albumUsers"] = new[] { new { role = "owner", user = User([]) } },
                    ["assetCount"] = 1, ["hasSharedLink"] = false, ["isActivityEnabled"] = true, ["shared"] = false
                })
            },
            "/api/tags" => Array.Empty<object>(),
            _ => path == $"/api/assets/{Photo}" ? Asset() : null
        };

        private static Dictionary<string, object?> With(bool present, Dictionary<string, object?> fields, Dictionary<string, object?> others) =>
            new(present ? others.Concat(fields) : others);

        private Dictionary<string, object?> User(Dictionary<string, object?> others) => With(true, others, new()
        {
            ["id"] = Someone, ["name"] = Nothing, ["email"] = "mia@example.com", ["profileImagePath"] = Nothing,
            ["avatarColor"] = "primary", ["profileChangedAt"] = Day
        });

        /// <summary>Mia, and someone nobody has named.</summary>
        private Dictionary<string, object?>[] People() => new[] { "Mia", Nothing }.Select(name => With(Since(3, 3),
            new() { ["otherPeople"] = Array.Empty<object>(), ["sharedBy"] = Array.Empty<object>(), ["sharedWith"] = Array.Empty<object>() },
            new()
            {
                ["id"] = Someone, ["name"] = name, ["birthDate"] = null, ["thumbnailPath"] = Nothing,
                ["isHidden"] = false, ["isFavorite"] = false, ["updatedAt"] = Day
            })).ToArray();

        private Dictionary<string, object?> Asset() => With(!Since(4, 0), new() { ["resized"] = true }, new()
        {
            ["id"] = Photo, ["type"] = "IMAGE", ["visibility"] = "timeline", ["ownerId"] = Someone, ["owner"] = User([]),
            ["people"] = People(), ["exifInfo"] = new { city = "Quebec" }, ["tags"] = Array.Empty<object>(),
            ["checksum"] = "", ["duration"] = null, ["thumbhash"] = null, ["width"] = 40, ["height"] = 30,
            ["originalFileName"] = "photo.jpg", ["originalPath"] = "/photo.jpg", ["originalMimeType"] = "image/jpeg",
            ["createdAt"] = Day, ["updatedAt"] = Day, ["fileCreatedAt"] = Day, ["fileModifiedAt"] = Day, ["localDateTime"] = Day,
            ["hasMetadata"] = true, ["isArchived"] = false, ["isEdited"] = false, ["isFavorite"] = false, ["isOffline"] = false,
            ["isTrashed"] = false, ["libraryId"] = null, ["livePhotoVideoId"] = null, ["duplicateId"] = null
        });
    }
}
