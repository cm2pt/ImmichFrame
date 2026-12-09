using System;
using System.Net;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Moq.Protected;
using ImmichFrame.Core.Api;
using ImmichFrame.WebApi.Models;
using ImmichFrame.WebApi.Tests.Mocks;
using ImmichFrame.Core.Interfaces; // Added this back
using ImmichFrame.Core.Logic.AccountSelection;
using System.Text.Json;
using NUnit.Framework;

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
            var statsJson = JsonSerializer.Serialize(new SearchStatisticsResponseDto { Total = 1 });
            _mockHttpMessageHandler.Protected()
                .Setup<Task<HttpResponseMessage>>(
                    "SendAsync",
                    ItExpr.Is<HttpRequestMessage>(req => req.RequestUri!.ToString().Contains("/search/statistics")),
                    ItExpr.IsAny<CancellationToken>()
                )
                .ReturnsAsync(() => new HttpResponseMessage
                {
                    StatusCode = HttpStatusCode.OK,
                    Content = new StringContent(statsJson)
                });

            // Build the mock response from the generated DTOs so the test fails at
            // compile time (not at runtime) if the OpenAPI schema changes.
            var randomJson = JsonSerializer.Serialize(new[] { BuildAssetResponse(expectedAssetId) });
            _mockHttpMessageHandler.Protected()
                .Setup<Task<HttpResponseMessage>>(
                    "SendAsync",
                    ItExpr.Is<HttpRequestMessage>(req => req.RequestUri!.ToString().Contains("/search/random")),
                    ItExpr.IsAny<CancellationToken>()
                )
                .ReturnsAsync(() => new HttpResponseMessage
                {
                    StatusCode = HttpStatusCode.OK,
                    Content = new StringContent(randomJson)
                });

            // Setup for ViewAssetAsync (thumbnail)
            var mockImageData = new byte[] { 0xFF, 0xD8, 0xFF, 0xE0 }; // Minimal JPEG
            _mockHttpMessageHandler.Protected()
                .Setup<Task<HttpResponseMessage>>(
                    "SendAsync",
                    ItExpr.Is<HttpRequestMessage>(req => req.RequestUri!.ToString().Contains("/thumbnail")),
                    ItExpr.IsAny<CancellationToken>()
                )
                .ReturnsAsync(() => new HttpResponseMessage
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
            // For now, we'll just check if the response is not empty.
            // A more robust check would be to deserialize the response and check the asset ID.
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

        // Builds a valid AssetResponseDto from the generated client types. Only the
        // fields required by the schema are set; pass type/duration to reuse this for
        // video assets. Changes to the OpenAPI schema surface here as compile errors.
        internal static AssetResponseDto BuildAssetResponse(
            Guid id,
            AssetTypeEnum type = AssetTypeEnum.IMAGE,
            int? duration = null)
        {
            var timestamp = DateTimeOffset.Parse("2023-10-26T10:00:00Z");
            return new AssetResponseDto
            {
                Id = id,
                OwnerId = Guid.NewGuid(),
                Type = type,
                OriginalPath = "/path/to/image.jpg",
                OriginalFileName = "image.jpg",
                Checksum = "testchecksum",
                Thumbhash = "I0cMCQS94XmImZeXmYd3d3g=",
                Visibility = AssetVisibility.Timeline,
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

        // TODO: Fix Test
        // [Test]
        // public async Task GetImage_VideoAsset_ReturnsVideoStream()
        // {
        //     // Arrange
        //     var videoAssetId = Guid.NewGuid();
        //     var assetInfoJson = $@"
        //     {{
        //         ""id"": ""{videoAssetId}"",
        //         ""originalFileName"": ""test-video.mp4"",
        //         ""type"": ""VIDEO"",
        //         ""fileCreatedAt"": ""2023-10-26T10:00:00Z"",
        //         ""fileModifiedAt"": ""2023-10-26T10:00:00Z"",
        //         ""duration"": ""0:00:05"",
        //         ""checksum"": ""checksum"",
        //         ""deviceAssetId"": ""deviceAsset"",
        //         ""deviceId"": ""device"",
        //         ""ownerId"": ""owner"",
        //         ""localDateTime"": ""2023-10-26T10:00:00Z"",
        //         ""visibility"": ""timeline"",
        //         ""hasMetadata"": true,
        //         ""isArchived"": false,
        //         ""isOffline"": false,
        //         ""isTrashed"": false,
        //         ""updatedAt"": ""2023-10-26T10:00:00Z""
        //     }}";

        //     _mockHttpMessageHandler.Protected()
        //         .Setup<Task<HttpResponseMessage>>(
        //             "SendAsync",
        //             ItExpr.Is<HttpRequestMessage>(req =>
        //                 req.Method == HttpMethod.Get &&
        //                 req.RequestUri!.ToString().EndsWith($"/assets/{videoAssetId}", StringComparison.OrdinalIgnoreCase)),
        //             ItExpr.IsAny<CancellationToken>()
        //         )
        //         .ReturnsAsync(() => new HttpResponseMessage
        //         {
        //             StatusCode = HttpStatusCode.OK,
        //             Content = new StringContent(assetInfoJson, Encoding.UTF8, "application/json")
        //         });

        //     var videoBytes = new byte[] { 0x00, 0x00, 0x00, 0x20 };
        //     _mockHttpMessageHandler.Protected()
        //         .Setup<Task<HttpResponseMessage>>(
        //             "SendAsync",
        //             ItExpr.Is<HttpRequestMessage>(req =>
        //                 req.Method == HttpMethod.Get &&
        //                 req.RequestUri!.ToString().Contains($"/assets/{videoAssetId}/video/playback", StringComparison.OrdinalIgnoreCase)),
        //             ItExpr.IsAny<CancellationToken>()
        //         )
        //         .ReturnsAsync(() =>
        //         {
        //             var response = new HttpResponseMessage
        //             {
        //                 StatusCode = HttpStatusCode.OK,
        //                 Content = new ByteArrayContent(videoBytes)
        //             };
        //             response.Content.Headers.ContentType = new MediaTypeHeaderValue("video/mp4");
        //             return response;
        //         });

        //     var client = _factory.CreateClient();

        //     // Act
        //     var response = await client.GetAsync($"/api/Asset/{videoAssetId}/Asset?assetType=1");

        //     // Assert
        //     response.EnsureSuccessStatusCode();
        //     Assert.That(response.Content.Headers.ContentType?.MediaType, Is.EqualTo("video/mp4"));
        //     var resultBytes = await response.Content.ReadAsByteArrayAsync();
        //     Assert.That(resultBytes, Is.EqualTo(videoBytes));
        // }

        // REGRESSION (re-review round 2, S3, found live): the record of which account holds which
        // photo listed the accounts of earlier builds, so a photo was loaded through a removed
        // account (one the current build couldn't see resting), and the frame waited for its
        // server's timeout. Only the current accounts are asked; and since round 3 (T1) the photo
        // goes to a current account rather than being refused.
        [Test]
        public async Task APhotoOfARemovedAccount_GoesToACurrentAccount()
        {
            var make = _factory.Services.GetRequiredService<Func<IList<IAccountImmichFrameLogic>, ImmichFrame.Core.Helpers.AccountHealth, IAccountSelectionStrategy>>();
            var photo = new AssetResponseDto { Id = Guid.NewGuid(), Type = AssetTypeEnum.IMAGE };
            var removed = Account("http://old.example", "made-up-old", photo);
            var health = new ImmichFrame.Core.Helpers.AccountHealth(Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance);

            var before = make([removed.Object], health);
            await before.GetNextAsset();
            var other = Account("http://new.example", "made-up-new", photo);
            var after = make([other.Object], health);

            Assert.That(after.ForAsset(photo.Id, a => a), Is.SameAs(other.Object), "routed to an account the new build doesn't have");
        }

        // REGRESSION (review round 3, T1): with two accounts, a rebuild kept no record of which
        // account dealt a queued photo, so it went to the first account only. Since round 7 the
        // current accounts are walked: a refusal moves on, so the photo still comes from its account.
        [Test]
        public async Task ARebuild_StillLoadsAQueuedPhotoFromTheAccountThatHoldsIt()
        {
            var make = _factory.Services.GetRequiredService<Func<IList<IAccountImmichFrameLogic>, ImmichFrame.Core.Helpers.AccountHealth, IAccountSelectionStrategy>>();
            var photo = new AssetResponseDto { Id = Guid.NewGuid(), Type = AssetTypeEnum.IMAGE };
            var health = new ImmichFrame.Core.Helpers.AccountHealth(Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance);
            var first = Account("http://first.example", "made-up-1", null);
            var grandma = Account("http://second.example", "made-up-2", photo);
            first.Setup(a => a.GetTotalAssets()).ReturnsAsync(0);

            await make([first.Object, grandma.Object], health).GetNextAsset(); // grandma deals the photo
            var firstAgain = Account("http://first.example", "made-up-1", null);
            var grandmaAgain = Account("http://second.example", "made-up-2", null); // an album changed
            var after = make([firstAgain.Object, grandmaAgain.Object], health);

            var refused = new ImmichFrame.Core.Api.ApiException("Not found or no asset.read access", 400, "", new Dictionary<string, IEnumerable<string>>(), null);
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

        // REGRESSION (review round 3, T1, found live): after any change to an account (an album, people, videos),
        // the accounts are rebuilt with an empty record of where each photo is, so every photo a
        // screen had already queued (up to a whole batch) failed with 500 and the frame showed its
        // error face for a full interval per photo. On 8859206 those photos still loaded.
        // A photo the current build can't place should be looked up in the current accounts.
        [Test]
        public async Task APhotoQueuedBeforeTheAccountsWereRebuilt_StillLoadsFromTheCurrentAccounts()
        {
            var make = _factory.Services.GetRequiredService<Func<IList<IAccountImmichFrameLogic>, ImmichFrame.Core.Helpers.AccountHealth, IAccountSelectionStrategy>>();
            var photo = new AssetResponseDto { Id = Guid.NewGuid(), Type = AssetTypeEnum.IMAGE };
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
