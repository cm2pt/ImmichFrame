using System;
using System.Linq.Expressions;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Moq.Protected;
using ImmichFrame.WebApi.Models;
using Microsoft.Kiota.Abstractions;
using Microsoft.Kiota.Abstractions.Serialization;
using ImmichFrame.WebApi.Tests.Mocks;
using ImmichFrame.Core.Interfaces; // Added this back
using ImmichFrame.Core.Logic.AccountSelection;
using ImmichFrame.Core.Immich;
using ImmichFrame.Core.Models;
using NUnit.Framework;
using Api = ImmichFrame.Core.Immich.Client.Models;

namespace ImmichFrame.WebApi.Tests.Controllers
{
    [TestFixture]
    public class AssetControllerTests
    {
        private WebApplicationFactory<Program> _factory;
        private Mock<HttpMessageHandler> _mockHttpMessageHandler;

        [SetUp]
        public void Setup()
        {
            _mockHttpMessageHandler = new Mock<HttpMessageHandler>().WithServerVersion();

            _factory = new WebApplicationFactory<Program>()
                .WithWebHostBuilder(builder =>
                {
                    builder.ConfigureTestServices(services =>
                    {
                        services.UseMockHandler(_mockHttpMessageHandler);

                        // Directly instantiate and register settings objects
                        var generalSettings = new GeneralSettings
                        {
                            ShowWeatherDescription = false, // Assuming this corresponds to ShowWeather
                            WeatherIconUrl = "https://openweathermap.org/img/wn/{IconId}.png",
                            ShowClock = true,
                            ClockFormat = "HH:mm",
                            ClockDateFormat = "eee, MMM d",
                            Language = "en",
                            PhotoDateFormat = "MM/dd/yyyy", // Crucial for the NRE
                            ImageLocationFormat = "City,State,Country",
                            DownloadImages = false,
                            RenewImagesDuration = 30,
                            // Ensure all non-nullable string properties that might be used have defaults if not set here
                            PrimaryColor = "#FFFFFF", // Example default
                            SecondaryColor = "#000000", // Example default
                            Style = "none",
                            BaseFontSize = "16px",
                            WeatherApiKey = "",
                            UnitSystem = "imperial",
                            WeatherLatLong = "0,0"
                        };

                        var accountSettings = new ServerAccountSettings
                        {
                            ImmichServerUrl = "http://mock-immich-server.com",
                            ApiKey = "test-api-key",
                            ShowMemories = false,
                            ShowFavorites = true,
                            ShowArchived = false,
                            Albums = new List<Guid>(),
                            ExcludedAlbums = new List<Guid>(),
                            People = new List<Guid>()
                        };

                        var serverSettings = new ServerSettings
                        {
                            GeneralSettingsImpl = generalSettings,
                            AccountsImpl = new List<ServerAccountSettings> { accountSettings }
                        };

                        services.AddSingleton<ISettingsProvider>(new StaticSettingsProvider(serverSettings));
                        services.AddSingleton<IServerSettings>(serverSettings);
                        services.AddSingleton<IGeneralSettings>(generalSettings);
                        // Ensure IAccountSettings can be resolved if needed by MultiImmichFrameLogicDelegate directly
                        // However, PooledImmichFrameLogic receives IAccountSettings via the factory Func
                    });
                });
        }

        // Removed OneTimeSetup that created Settings.json

        [TearDown]
        public void TearDown()
        {
            _factory.Dispose();
        }

        [Test]
        public async Task GetRandomImage_ReturnsImageFromMockServer()
        {
            // Arrange
            var expectedAssetId = Guid.NewGuid();

            // Account selection asks for the match count before the random pick.
            RespondJson("/search/statistics", await ImmichJson(new Api.SearchStatisticsResponseDto { Total = 1 }));

            // Build the mock response from the generated Immich models so the test fails at
            // compile time (not at runtime) if the OpenAPI schema changes.
            RespondJson("/search/random", await ImmichJson(new[] { BuildAssetResponse(expectedAssetId) }));

            var mockImageData = new byte[] { 0xFF, 0xD8, 0xFF, 0xE0 }; // Minimal JPEG
            Respond(req => req.RequestUri!.ToString().Contains("/thumbnail"), () => new HttpResponseMessage
            {
                StatusCode = HttpStatusCode.OK,
                Content = new ByteArrayContent(mockImageData)
            });

            var client = _factory.CreateClient();

            // Act
            var response = await client.GetAsync("/api/Asset/RandomImageAndInfo");

            // Assert
            response.EnsureSuccessStatusCode();
            var content = await response.Content.ReadAsStringAsync();
            Assert.That(content, Is.Not.Empty);

            // The preview is requested with Immich's edits (crop, rotation) applied (#680).
            _mockHttpMessageHandler.Protected().Verify(
                "SendAsync",
                Times.AtLeastOnce(),
                ItExpr.Is<HttpRequestMessage>(req =>
                    req.RequestUri!.AbsolutePath.EndsWith("/thumbnail") &&
                    req.RequestUri.Query.Contains("edited=true") &&
                    req.RequestUri.Query.Contains("size=preview")),
                ItExpr.IsAny<CancellationToken>());
        }

        [Test]
        public async Task GetAssets_ReturnsImmichFrameContract()
        {
            var assetId = Guid.NewGuid();
            var personId = Guid.NewGuid();
            var asset = BuildAssetResponse(assetId);
            asset.People = [new Api.PersonResponseDto { Id = personId, Name = "Alex", BirthDate = new Date(1990, 5, 17) }];
            asset.ExifInfo = new Api.ExifResponseDto { City = "Bern", FNumber = 1.8, ExifImageWidth = 4000, ExifImageHeight = 3000 };
            RespondJson("/search/statistics", await ImmichJson(new Api.SearchStatisticsResponseDto { Total = 1 }));
            RespondJson("/search/random", await ImmichJson(new[] { asset }));

            var client = _factory.CreateClient();

            var json = JsonNode.Parse(await client.GetStringAsync("/api/Asset"))!.AsArray();

            var first = json.Single()!;
            Assert.Multiple(() =>
            {
                Assert.That((string?)first["id"], Is.EqualTo(assetId.ToString()));
                Assert.That((string?)first["type"], Is.EqualTo("image"));
                Assert.That((string?)first["immichServerUrl"], Is.EqualTo("http://mock-immich-server.com"));
                Assert.That((string?)first["people"]![0]!["name"], Is.EqualTo("Alex"));
                Assert.That((string?)first["people"]![0]!["birthDate"], Is.EqualTo("1990-05-17"));
                Assert.That((string?)first["exifInfo"]!["city"], Is.EqualTo("Bern"));
                Assert.That((double?)first["exifInfo"]!["fNumber"], Is.EqualTo(1.8));
                Assert.That(first["thumbhashImage"], Is.Null);
            });
        }

        [Test]
        public async Task GetAssetFaces_ReturnsPersonOfEachFace()
        {
            // Immich v4 declares face.person as "PersonResponseDto or null" (OpenAPI 3.1 anyOf).
            var assetId = Guid.NewGuid();
            var faces = new[]
            {
                new Api.AssetFaceResponseDto
                {
                    Id = Guid.NewGuid(), BoundingBoxX1 = 10, BoundingBoxX2 = 20, BoundingBoxY1 = 30, BoundingBoxY2 = 40,
                    ImageWidth = 100, ImageHeight = 200,
                    Person = new Api.PersonResponseDto { Id = Guid.NewGuid(), Name = "Alex" }
                },
                new Api.AssetFaceResponseDto { Id = Guid.NewGuid(), ImageWidth = 100, ImageHeight = 200 }
            };
            RespondJson("/faces", await ImmichJson(faces));
            await KnowAsset(assetId);

            var client = _factory.CreateClient();

            var json = JsonNode.Parse(await client.GetStringAsync($"/api/Asset/{assetId}/AssetFaces"))!.AsArray();

            Assert.Multiple(() =>
            {
                Assert.That(json, Has.Count.EqualTo(2));
                Assert.That((string?)json[0]!["person"]!["name"], Is.EqualTo("Alex"));
                Assert.That((int?)json[0]!["boundingBoxX2"], Is.EqualTo(20));
                Assert.That((int?)json[0]!["imageHeight"], Is.EqualTo(200));
                Assert.That(json[1]!["person"], Is.Null);
            });
            _mockHttpMessageHandler.Protected().Verify(
                "SendAsync",
                Times.Once(),
                ItExpr.Is<HttpRequestMessage>(req =>
                    req.RequestUri!.AbsolutePath == "/api/faces" &&
                    req.RequestUri.Query == $"?id={assetId}"),
                ItExpr.IsAny<CancellationToken>());
        }

        [Test]
        public async Task GetAsset_VideoAsset_ReturnsVideoStream()
        {
            var videoAssetId = Guid.NewGuid();
            RespondJson($"/assets/{videoAssetId}", await ImmichJson(BuildAssetResponse(videoAssetId, Api.AssetTypeEnum.VIDEO, 5000)),
                exactPath: true);

            var videoBytes = new byte[] { 0x00, 0x00, 0x00, 0x20 };
            Respond(req => req.RequestUri!.AbsolutePath.EndsWith($"/assets/{videoAssetId}/video/playback"), () =>
            {
                var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(videoBytes) };
                response.Content.Headers.ContentType = new MediaTypeHeaderValue("video/mp4");
                return response;
            });
            await KnowAsset(videoAssetId);

            var client = _factory.CreateClient();

            var result = await client.GetAsync($"/api/Asset/{videoAssetId}/Asset");

            result.EnsureSuccessStatusCode();
            Assert.That(result.Content.Headers.ContentType?.MediaType, Is.EqualTo("video/mp4"));
            Assert.That(await result.Content.ReadAsByteArrayAsync(), Is.EqualTo(videoBytes));
        }

        [Test]
        public async Task GetAsset_VideoRange_PassesRangeThroughAndReturnsPartialContent()
        {
            var videoAssetId = Guid.NewGuid();
            var partialBytes = new byte[] { 0x01, 0x02 };
            Respond(req => req.RequestUri!.AbsolutePath.EndsWith($"/assets/{videoAssetId}/video/playback"), () =>
            {
                var response = new HttpResponseMessage(HttpStatusCode.PartialContent) { Content = new ByteArrayContent(partialBytes) };
                response.Content.Headers.ContentType = new MediaTypeHeaderValue("video/mp4");
                response.Content.Headers.ContentRange = new ContentRangeHeaderValue(0, 1, 100);
                return response;
            });
            await KnowAsset(videoAssetId);

            var client = _factory.CreateClient();
            var request = new HttpRequestMessage(HttpMethod.Get, $"/api/Asset/{videoAssetId}/Asset?assetType=video");
            request.Headers.Range = new RangeHeaderValue(0, 1);

            var result = await client.SendAsync(request);
            var body = await result.Content.ReadAsByteArrayAsync();

            Assert.Multiple(() =>
            {
                Assert.That(result.StatusCode, Is.EqualTo(HttpStatusCode.PartialContent));
                Assert.That(result.Content.Headers.ContentRange?.ToString(), Is.EqualTo("bytes 0-1/100"));
                Assert.That(body, Is.EqualTo(partialBytes));
            });
            _mockHttpMessageHandler.Protected().Verify(
                "SendAsync",
                Times.Once(),
                ItExpr.Is<HttpRequestMessage>(req =>
                    req.RequestUri!.AbsolutePath.EndsWith("/video/playback") &&
                    req.Headers.Range != null && req.Headers.Range.ToString() == "bytes=0-1"),
                ItExpr.IsAny<CancellationToken>());
        }

        [Test]
        public async Task GetAsset_VideoRangeNotSatisfiable_Returns416()
        {
            var videoAssetId = Guid.NewGuid();
            Respond(req => req.RequestUri!.AbsolutePath.EndsWith($"/assets/{videoAssetId}/video/playback"),
                () => new HttpResponseMessage(HttpStatusCode.RequestedRangeNotSatisfiable));
            await KnowAsset(videoAssetId);

            var client = _factory.CreateClient();
            var request = new HttpRequestMessage(HttpMethod.Get, $"/api/Asset/{videoAssetId}/Asset?assetType=video");
            request.Headers.Range = new RangeHeaderValue(1000, 2000);

            var result = await client.SendAsync(request);

            Assert.That(result.StatusCode, Is.EqualTo(HttpStatusCode.RequestedRangeNotSatisfiable));
        }

        // Asset lookups by id only work for assets the frame has handed out before: the account
        // tracker records which account an asset came from. Serve the asset once via /api/Asset.
        private async Task KnowAsset(Guid assetId)
        {
            RespondJson("/search/statistics", await ImmichJson(new Api.SearchStatisticsResponseDto { Total = 1 }));
            RespondJson("/search/random", await ImmichJson(new[] { BuildAssetResponse(assetId) }));
            var client = _factory.CreateClient();
            (await client.GetAsync("/api/Asset")).EnsureSuccessStatusCode();
        }

        private void RespondJson(string path, string json, bool exactPath = false) =>
            Respond(
                req => exactPath
                    ? req.RequestUri!.AbsolutePath.EndsWith(path)
                    : req.RequestUri!.ToString().Contains(path),
                () => new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(json, Encoding.UTF8, "application/json")
                });

        private void Respond(Expression<Func<HttpRequestMessage, bool>> match, Func<HttpResponseMessage> response) =>
            _mockHttpMessageHandler.Protected()
                .Setup<Task<HttpResponseMessage>>("SendAsync", ItExpr.Is(match), ItExpr.IsAny<CancellationToken>())
                .ReturnsAsync(response);

        // Immich's wire format, written by the generated client's own serializer.
        private static Task<string> ImmichJson<T>(T value) where T : IParsable =>
            KiotaJsonSerializer.SerializeAsStringAsync(value);

        private static Task<string> ImmichJson<T>(IEnumerable<T> values) where T : IParsable =>
            KiotaJsonSerializer.SerializeAsStringAsync(values);

        // Builds a valid Immich asset from the generated client types. Pass type/duration to
        // reuse this for video assets. Changes to the OpenAPI schema surface here as compile errors.
        private static Api.AssetResponseDto BuildAssetResponse(
            Guid id,
            Api.AssetTypeEnum type = Api.AssetTypeEnum.IMAGE,
            int? duration = null)
        {
            var timestamp = DateTimeOffset.Parse("2023-10-26T10:00:00Z");
            return new Api.AssetResponseDto
            {
                Id = id,
                OwnerId = Guid.NewGuid(),
                Type = type,
                OriginalPath = "/path/to/image.jpg",
                OriginalFileName = "image.jpg",
                Checksum = "testchecksum",
                Thumbhash = "I0cMCQS94XmImZeXmYd3d3g=",
                Visibility = Api.AssetVisibility.Timeline,
                Duration = duration,
                Width = 1920,
                Height = 1080,
                IsFavorite = true,
                HasMetadata = true,
                FileCreatedAt = timestamp,
                FileModifiedAt = timestamp,
                LocalDateTime = timestamp,
                CreatedAt = timestamp,
                UpdatedAt = timestamp,
            };
        }

        // REGRESSION: the record of which account holds which photo listed the accounts of earlier
        // builds, so a photo was loaded through a removed account (one the current build couldn't
        // see resting), and the frame waited for its server's timeout. Only the current accounts
        // are asked, and the photo goes to a current account rather than being refused.
        [Test]
        public async Task APhotoOfARemovedAccount_GoesToACurrentAccount()
        {
            var make = _factory.Services.GetRequiredService<Func<IList<IAccountImmichFrameLogic>, ImmichFrame.Core.Helpers.AccountHealth, IAccountSelectionStrategy>>();
            var photo = new AssetResponseDto { Id = Guid.NewGuid(), Type = AssetTypeEnum.Image };
            var removed = Account("http://old.example", "made-up-old", photo);
            var health = new ImmichFrame.Core.Helpers.AccountHealth(Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance);

            var before = make([removed.Object], health);
            await before.GetNextAsset();
            var other = Account("http://new.example", "made-up-new", photo);
            var after = make([other.Object], health);

            Assert.That(after.ForAsset(photo.Id, a => a), Is.SameAs(other.Object), "routed to an account the new build doesn't have");
        }

        // REGRESSION: with two accounts, a rebuild kept no record of which account dealt a queued
        // photo, so it went to the first account only. The current accounts are walked: a refusal
        // moves on, so the photo still comes from its account.
        [Test]
        public async Task ARebuild_StillLoadsAQueuedPhotoFromTheAccountThatHoldsIt()
        {
            var make = _factory.Services.GetRequiredService<Func<IList<IAccountImmichFrameLogic>, ImmichFrame.Core.Helpers.AccountHealth, IAccountSelectionStrategy>>();
            var photo = new AssetResponseDto { Id = Guid.NewGuid(), Type = AssetTypeEnum.Image };
            var health = new ImmichFrame.Core.Helpers.AccountHealth(Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance);
            var first = Account("http://first.example", "made-up-1", null);
            var grandma = Account("http://second.example", "made-up-2", photo);
            first.Setup(a => a.GetTotalAssets()).ReturnsAsync(0);

            await make([first.Object, grandma.Object], health).GetNextAsset(); // grandma deals the photo
            var firstAgain = Account("http://first.example", "made-up-1", null);
            var grandmaAgain = Account("http://second.example", "made-up-2", null); // an album changed
            var after = make([firstAgain.Object, grandmaAgain.Object], health);

            var refused = new ImmichApiException("Not found or no asset.read access", 400, null);
            var from = await after.ForAssetAsync(photo.Id, a =>
                ReferenceEquals(a, grandmaAgain.Object) ? Task.FromResult("grandma") : Task.FromException<string>(refused));

            Assert.That(from, Is.EqualTo("grandma"));
        }

        private static Mock<IAccountImmichFrameLogic> Account(string server, string key, AssetResponseDto? next)
        {
            var settings = new Mock<IAccountSettings>();
            settings.SetupGet(s => s.ImmichServerUrl).Returns(server);
            settings.SetupGet(s => s.ApiKey).Returns(key);
            var account = new Mock<IAccountImmichFrameLogic>();
            account.SetupGet(a => a.AccountSettings).Returns(settings.Object);
            account.Setup(a => a.GetTotalAssets()).ReturnsAsync(10);
            account.Setup(a => a.GetNextAsset()).ReturnsAsync(next);
            return account;
        }

        // REGRESSION: after any change to an account (an album, people, videos), the accounts are
        // rebuilt with an empty record of where each photo is, so every photo a screen had already
        // queued (up to a whole batch) failed with 500 and the frame showed its error face for a
        // full interval per photo. A photo the current build can't place is looked up in the
        // current accounts.
        [Test]
        public async Task APhotoQueuedBeforeTheAccountsWereRebuilt_StillLoadsFromTheCurrentAccounts()
        {
            var make = _factory.Services.GetRequiredService<Func<IList<IAccountImmichFrameLogic>, ImmichFrame.Core.Helpers.AccountHealth, IAccountSelectionStrategy>>();
            var photo = new AssetResponseDto { Id = Guid.NewGuid(), Type = AssetTypeEnum.Image };
            var old = new Mock<IAccountImmichFrameLogic>();
            old.Setup(a => a.GetTotalAssets()).ReturnsAsync(10);
            old.Setup(a => a.GetNextAsset()).ReturnsAsync(photo);
            var health = new ImmichFrame.Core.Helpers.AccountHealth(Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance);

            var before = make([old.Object], health);
            await before.GetNextAsset(); // the screen queues the photo
            var current = new Mock<IAccountImmichFrameLogic>(); // the same account, rebuilt
            var after = make([current.Object], health);

            IAccountImmichFrameLogic? used = null;
            Assert.DoesNotThrow(() => used = after.ForAsset(photo.Id, a => a),
                "a queued photo was refused after an account setting changed");
            Assert.That(used, Is.SameAs(current.Object));
        }
    }
}
