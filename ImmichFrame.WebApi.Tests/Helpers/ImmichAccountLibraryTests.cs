using System.IO.Pipelines;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using ImmichFrame.Core.Immich.Client.Models;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.WebApi.Models;
using Microsoft.Kiota.Abstractions.Serialization;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers
{
    [TestFixture]
    public class ImmichAccountLibraryTests
    {
        private static readonly Guid AlbumA = Guid.Parse("11111111-1111-1111-1111-111111111111");
        private static readonly Guid AlbumB = Guid.Parse("22222222-2222-2222-2222-222222222222");
        private static readonly Guid Mia = Guid.Parse("33333333-3333-3333-3333-333333333333");
        private static readonly Guid Hidden = Guid.Parse("44444444-4444-4444-4444-444444444444");
        private static readonly Guid Unnamed = Guid.Parse("55555555-5555-5555-5555-555555555555");
        private static readonly Guid Leo = Guid.Parse("66666666-6666-6666-6666-666666666666");
        private static readonly Guid TagHolidays = Guid.Parse("77777777-7777-7777-7777-777777777777");

        /// <summary>Answers Immich API requests by path; records the statistics request bodies.</summary>
        private sealed class FakeImmich : HttpMessageHandler
        {
            public bool FailTags { get; init; }
            public bool Unreachable { get; init; }
            public bool DenyUserRead { get; init; }
            /// <summary>What <c>GET /api-keys/me</c> lists; null answers 404.</summary>
            public string[]? Permissions { get; init; }
            /// <summary>What <c>GET /server/version</c> answers; null answers 404.</summary>
            public string? Version { get; init; }
            /// <summary>The answer that never comes.</summary>
            public string? Hangs { get; init; }
            /// <summary>The answer that begins, and never goes on.</summary>
            public string? StopsHalfway { get; init; }
            /// <summary>Another app: this is its answer to everything.</summary>
            public string? Everything { get; init; }
            public HttpStatusCode EverythingStatus { get; init; } = HttpStatusCode.OK;
            public List<string> StatisticsBodies { get; } = new();

            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            {
                var path = request.RequestUri!.AbsolutePath;
                if (Unreachable)
                {
                    throw new HttpRequestException("Connection refused (immich.local:2283)",
                        new System.Net.Sockets.SocketException((int)System.Net.Sockets.SocketError.ConnectionRefused));
                }
                ct.ThrowIfCancellationRequested();
                if (Hangs != null && path.EndsWith(Hangs)) await Task.Delay(Timeout.Infinite, ct);
                if (StopsHalfway != null && path.EndsWith(StopsHalfway))
                {
                    // As over a network: reading the answer isn't done on the caller's thread.
                    await Task.Yield();
                    return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StreamContent(new Pipe().Reader.AsStream()) };
                }
                string body;
                if (Everything != null)
                {
                    return new HttpResponseMessage(EverythingStatus) { Content = new StringContent(Everything, Encoding.UTF8, "application/json") };
                }
                if (path.EndsWith("/users/me") && DenyUserRead)
                {
                    return new HttpResponseMessage(HttpStatusCode.Forbidden)
                    {
                        Content = new StringContent("""{"message":"Missing required permission: user.read"}""", Encoding.UTF8, "application/json")
                    };
                }
                if (path.EndsWith("/users/me"))
                {
                    body = await Json(new UserAdminResponseDto
                    {
                        Id = Guid.Parse("00000000-0000-0000-0000-000000000001"),
                        Name = "Alex",
                        Email = "alex@example.com",
                        ClusterGroupId = Guid.Empty,
                        OauthId = "",
                        ProfileImagePath = "",
                        Status = UserStatus.Active
                    });
                }
                else if (path.EndsWith("/api-keys/me") && Permissions != null)
                {
                    body = $$"""{"id":"11111111-1111-4111-8111-111111111111","name":"Frame","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z","permissions":{{System.Text.Json.JsonSerializer.Serialize(Permissions)}}}""";
                }
                else if (path.EndsWith("/server/version") && Version != null)
                {
                    body = Version;
                }
                else if (path.EndsWith("/albums"))
                {
                    body = await Json(new[] { Album(AlbumB, "Summer 2025", 1284, true), Album(AlbumA, "Hide from frame", 18, false) });
                }
                else if (path.EndsWith("/people"))
                {
                    var page = System.Web.HttpUtility.ParseQueryString(request.RequestUri.Query)["page"];
                    body = page == "1"
                        ? await Json(new PeopleResponseDto
                        {
                            Total = 4,
                            Hidden = 1,
                            HasNextPage = true,
                            People = [Person(Mia, "Mia", false), Person(Hidden, "Old friend", true), Person(Unnamed, "", false)]
                        })
                        : await Json(new PeopleResponseDto
                        {
                            Total = 4,
                            Hidden = 1,
                            HasNextPage = false,
                            People = [Person(Leo, "Leo", false)]
                        });
                }
                else if (path.EndsWith("/tags"))
                {
                    if (FailTags)
                    {
                        return new HttpResponseMessage(HttpStatusCode.InternalServerError) { Content = new StringContent("boom") };
                    }

                    body = await Json(new[] { new TagResponseDto { Id = TagHolidays, Name = "2025", Value = "Holidays/2025" } });
                }
                else if (path.EndsWith("/search/statistics"))
                {
                    var json = await request.Content!.ReadAsStringAsync(ct);
                    lock (StatisticsBodies) StatisticsBodies.Add(json);
                    var filter = JsonNode.Parse(json)!["filter"]!;
                    var total = filter["isFavorite"] != null ? 412 : filter["or"] != null ? 1302 : 7176;
                    body = $$"""{"total":{{total}}}""";
                }
                else
                {
                    return new HttpResponseMessage(HttpStatusCode.NotFound);
                }

                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(body, Encoding.UTF8, "application/json")
                };
            }
        }

        // As Immich writes it, by the generated client's own serializer.
        private static Task<string> Json<T>(T value) where T : IParsable => KiotaJsonSerializer.SerializeAsStringAsync(value);
        private static Task<string> Json<T>(IEnumerable<T> values) where T : IParsable => KiotaJsonSerializer.SerializeAsStringAsync(values);

        private static AlbumResponseDto Album(Guid id, string name, int count, bool shared) => new()
        {
            Id = id,
            AlbumName = name,
            AssetCount = count,
            Shared = shared,
            Description = ""
        };

        private static PersonResponseDto Person(Guid id, string name, bool hidden) => new()
        {
            Id = id,
            Name = name,
            IsHidden = hidden,
            ThumbnailPath = ""
        };

        private sealed class Factory(HttpMessageHandler handler) : IHttpClientFactory
        {
            public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
        }

        private static ServerAccountSettings Account() => new()
        {
            ImmichServerUrl = "http://immich.local",
            ApiKey = "key",
            ShowFavorites = true,
            Albums = new List<Guid> { AlbumB }
        };

        [Test]
        public async Task Load_MapsAlbumsPeopleTagsAndCounts()
        {
            var immich = new FakeImmich();

            var library = await ImmichAccountLibrary.Load(Account(), new Factory(immich));

            Assert.Multiple(() =>
            {
                Assert.That(library.Success, Is.True, library.Message);
                Assert.That(library.UserName, Is.EqualTo("Alex"));
                Assert.That(library.Albums.Select(a => (a.Name, a.AssetCount, a.Shared)).ToArray(), Is.EqualTo(new[]
                {
                    ("Hide from frame", 18, false), ("Summer 2025", 1284, true)
                }));
                // Named, visible people from every page, sorted by name
                Assert.That(library.People.Select(p => p.Name).ToArray(), Is.EqualTo(new[] { "Leo", "Mia" }));
                Assert.That(library.Tags.Single().Name, Is.EqualTo("Holidays/2025"));
                Assert.That(library.TotalAssets, Is.EqualTo(7176));
                Assert.That(library.FavoriteCount, Is.EqualTo(412));
                Assert.That(library.MatchingAssets, Is.EqualTo(1302));
            });
        }

        /// <summary>
        /// REGRESSION: a read-only key without user.read (the common frame key) made the whole
        /// library report a failure, although only the label was missing.
        /// </summary>
        [Test]
        public async Task Load_KeyWithoutUserRead_StillSucceedsWithoutAName()
        {
            var library = await ImmichAccountLibrary.Load(Account(), new Factory(new FakeImmich { DenyUserRead = true }));

            Assert.Multiple(() =>
            {
                Assert.That(library.Success, Is.True, library.Message);
                Assert.That(library.UserName, Is.Null);
                Assert.That(library.Albums, Has.Count.EqualTo(2));
            });
        }

        // REGRESSION: a key that lists albums but can't show a photo left the account looking fine.
        [Test]
        public async Task Load_KeyThatCantShowPhotos_SaysWhyInsteadOfListing()
        {
            var immich = new FakeImmich { Permissions = ["asset.read", "asset.statistics", "album.read", "person.read", "tag.read"] };

            var library = await ImmichAccountLibrary.Load(Account(), new Factory(immich));

            Assert.Multiple(() =>
            {
                Assert.That(library.Success, Is.False);
                Assert.That(library.Message, Is.EqualTo("The API key is missing the permission asset.view. Add it in Immich, under Account Settings → API Keys."));
                Assert.That(library.Albums, Is.Null);
            });
        }

        // An Immich too old for the photo filter lists everything, and counts the photos the settings
        // rule out: the account looked fine while the frame can't use it. Said before what the key
        // is missing: that wouldn't help yet.
        [Test]
        public async Task AnImmichWithoutThePhotoFilter_SaysWhyInsteadOfListingOrCounting()
        {
            var immich = new FakeImmich { Version = """{"major":3,"minor":1,"patch":0,"prerelease":null}""", Permissions = ["asset.read"] };

            var library = await ImmichAccountLibrary.Load(Account(), new Factory(immich));
            var count = await ImmichAccountLibrary.CountMatching(Account(), new Factory(immich));

            Assert.Multiple(() =>
            {
                Assert.That(library.Success, Is.False);
                Assert.That(library.Message, Is.EqualTo("Immich at immich.local is version 3.1.0. ImmichFrame needs 3.2.0 or newer. Update Immich, then try again."));
                Assert.That(library.Albums, Is.Null);
                Assert.That(count.Count, Is.Null);
                Assert.That(count.Message, Is.EqualTo(library.Message));
            });
        }

        // A version or a key that stays away used up all the time there was for the count.
        [TestCase("/server/version", false)]
        [TestCase("/server/version", true)]
        [TestCase("/api-keys/me", true)]
        public async Task AnAnswerThatNeverComes_LeavesTimeForTheCount(string answer, bool begins)
        {
            var count = await ImmichAccountLibrary.CountMatching(Account(),
                new Factory(new FakeImmich { Hangs = begins ? null : answer, StopsHalfway = begins ? answer : null })).WaitAsync(TimeSpan.FromSeconds(15));

            Assert.That(count.Count, Is.EqualTo(1302));
        }

        // Its answers can be read, without any of the fields in them: it had no photos, and a key
        // without permissions.
        [TestCase(HttpStatusCode.OK, """{"status":"ok"}""")]
        [TestCase(HttpStatusCode.OK, "[]")]
        [TestCase(HttpStatusCode.OK, "<html>Sign in</html>")]
        [TestCase(HttpStatusCode.Unauthorized, """{"message":"Sign in first"}""")]
        public async Task AnotherAppAnswers_SaysItIsntImmichInsteadOfListingOrCounting(HttpStatusCode status, string answer)
        {
            var other = new FakeImmich { Everything = answer, EverythingStatus = status };

            var library = await ImmichAccountLibrary.Load(Account(), new Factory(other));
            var count = await ImmichAccountLibrary.CountMatching(Account(), new Factory(other));

            Assert.Multiple(() =>
            {
                Assert.That(library.Success, Is.False);
                Assert.That(library.Message, Is.EqualTo("immich.local answered, but it isn’t an Immich server. Check the address; Immich usually listens on port 2283."));
                Assert.That(count.Count, Is.Null);
                Assert.That(count.Message, Is.EqualTo(library.Message));
            });
        }

        [Test]
        public async Task Load_OneFailingPart_KeepsTheRest()
        {
            var immich = new FakeImmich { FailTags = true };

            var library = await ImmichAccountLibrary.Load(Account(), new Factory(immich));

            Assert.Multiple(() =>
            {
                Assert.That(library.Success, Is.False);
                Assert.That(library.Message, Does.Contain("tags"));
                Assert.That(library.Albums, Has.Count.EqualTo(2));
                Assert.That(library.People, Has.Count.EqualTo(2));
                Assert.That(library.TotalAssets, Is.EqualTo(7176));
            });
        }

        [Test]
        public async Task Load_AccountWithTags_SkipsTheMatchingCountWhenTagsFail()
        {
            var account = Account();
            account.Tags = new List<string> { "Holidays/2025" };

            var library = await ImmichAccountLibrary.Load(account, new Factory(new FakeImmich { FailTags = true }));

            Assert.That(library.MatchingAssets, Is.Null);
        }

        // REGRESSION: Load's MatchingAssets left out Never-show tags, unlike the slideshow.
        [Test]
        public async Task Load_MatchingCount_LeavesOutNeverShowTags()
        {
            var immich = new FakeImmich();
            var account = Account();
            account.ExcludedTags = new List<string> { "Holidays/2025" };

            await ImmichAccountLibrary.Load(account, new Factory(immich));

            Assert.That(immich.StatisticsBodies.Any(b => b.Contains(TagHolidays.ToString())), Is.True);
        }

        [Test]
        public async Task Load_NeverShowTagsAndFailingTags_SkipsTheMatchingCount()
        {
            var account = Account();
            account.ExcludedTags = new List<string> { "Holidays/2025" };

            var library = await ImmichAccountLibrary.Load(account, new Factory(new FakeImmich { FailTags = true }));

            Assert.That(library.MatchingAssets, Is.Null);
        }

        /// <summary>
        /// REGRESSION: an unreachable server answered with empty lists, which the admin page
        /// showed as "No matches" and "The whole library" instead of "Not connected".
        /// </summary>
        [Test]
        public async Task Load_Unreachable_ListsAreUnknownAndTheMessageIsOneSentence()
        {
            var library = await ImmichAccountLibrary.Load(Account(), new Factory(new FakeImmich { Unreachable = true }));

            Assert.Multiple(() =>
            {
                Assert.That(library.Success, Is.False);
                Assert.That(library.Albums, Is.Null);
                Assert.That(library.People, Is.Null);
                Assert.That(library.Tags, Is.Null);
                Assert.That(library.Message, Is.EqualTo("Can’t connect to immich.local. Check the address and that Immich is running."));
            });
        }

        [Test]
        public async Task Load_OneFailingPart_SaysWhichPart()
        {
            var library = await ImmichAccountLibrary.Load(Account(), new Factory(new FakeImmich { FailTags = true }));

            Assert.Multiple(() =>
            {
                Assert.That(library.Tags, Is.Null);
                Assert.That(library.Albums, Is.Not.Null);
                Assert.That(library.Message, Does.StartWith("Couldn’t read tags: Immich at immich.local had a problem (500)."));
            });
        }

        [Test]
        public async Task CountMatching_CountsWithTheAccountsFilter()
        {
            var immich = new FakeImmich();

            var result = await ImmichAccountLibrary.CountMatching(Account(), new Factory(immich));

            Assert.Multiple(() =>
            {
                Assert.That(result.Count, Is.EqualTo(1302), result.Message);
                Assert.That(immich.StatisticsBodies, Has.Count.EqualTo(1));
            });
        }

        [Test]
        public async Task CountMatching_ExcludedTagIsResolvedToItsId()
        {
            var immich = new FakeImmich();
            var account = Account();
            account.ExcludedTags = new List<string> { "Holidays/2025" };

            await ImmichAccountLibrary.CountMatching(account, new Factory(immich));

            Assert.That(immich.StatisticsBodies.Single(), Does.Contain(TagHolidays.ToString()));
        }

        [Test]
        public async Task CountMatching_OnlyAnUnknownTag_IsZeroWithoutSearching()
        {
            var immich = new FakeImmich();
            var account = new ServerAccountSettings
            {
                ImmichServerUrl = "http://immich.local",
                ApiKey = "key",
                ShowFavorites = false,
                Tags = new List<string> { "No/Such/Tag" }
            };

            var result = await ImmichAccountLibrary.CountMatching(account, new Factory(immich));

            Assert.Multiple(() =>
            {
                Assert.That(result.Count, Is.EqualTo(0));
                Assert.That(immich.StatisticsBodies, Is.Empty);
            });
        }

        [Test]
        public async Task CountMatching_FailingTags_ReportsInsteadOfCounting()
        {
            var account = Account();
            account.Tags = new List<string> { "Holidays/2025" };

            var result = await ImmichAccountLibrary.CountMatching(account, new Factory(new FakeImmich { FailTags = true }));

            Assert.Multiple(() =>
            {
                Assert.That(result.Count, Is.Null);
                Assert.That(result.Message, Does.Contain("Could not count"));
            });
        }
    }
}
