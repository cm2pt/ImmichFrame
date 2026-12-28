using System.IO.Pipelines;
using System.Net;
using System.Text;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.WebApi.Models;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers
{
    [TestFixture]
    public class ImmichServerVersionCheckerTests
    {
        /// <summary>An Immich that tells anyone its version, as the real one does, and answers
        /// <c>GET /api-keys/me</c> with what the test gives. Without a version, that answer begins and
        /// never goes on.</summary>
        private sealed class FakeImmich(HttpStatusCode status, string key, string? version, HttpStatusCode versionStatus) : HttpMessageHandler
        {
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            {
                // As over a network: reading the answer isn't done on the caller's thread.
                await Task.Yield();
                return request.RequestUri!.AbsolutePath.EndsWith("/server/version")
                    ? version == null
                        ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new StreamContent(new Pipe().Reader.AsStream()) }
                        : Json(versionStatus, version)
                    : request.RequestUri.AbsolutePath.EndsWith("/api-keys/me")
                        ? Json(status, key)
                        : new HttpResponseMessage(HttpStatusCode.NotFound);
            }

            private static HttpResponseMessage Json(HttpStatusCode status, string body) =>
                new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        }

        private static string Key(params string[] permissions) => $$"""
            {"id":"11111111-1111-4111-8111-111111111111","name":"Frame","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z","permissions":[{{string.Join(",", permissions.Select(p => $"\"{p}\""))}}]}
            """;

        private static string Running(string version)
        {
            var number = Version.Parse(version);
            return $$"""{"major":{{number.Major}},"minor":{{number.Minor}},"patch":{{number.Build}},"prerelease":null}""";
        }

        private static readonly ServerAccountSettings Account = new() { ImmichServerUrl = "http://immich:2283", ApiKey = "key" };

        private static IHttpClientFactory Immich(HttpStatusCode status, string key, string? version, HttpStatusCode versionStatus = HttpStatusCode.OK)
        {
            var factory = new Mock<IHttpClientFactory>();
            factory.Setup(f => f.CreateClient(ImmichApiHttpClientExtensions.ImmichApiAccountClient))
                .Returns(() => new HttpClient(new FakeImmich(status, key, version, versionStatus)));
            return factory.Object;
        }

        private static Task<AccountCheckResult> Check(HttpStatusCode status, string key, string version = "3.3.5") =>
            ImmichServerVersionChecker.CheckAccount(Account, Immich(status, key, Running(version)));

        // The client reads any JSON, so another app shows by its answer having no version. One that wants
        // a sign-in everywhere was taken for an Immich that doesn't know the key, but Immich tells
        // anyone its version.
        [TestCase(HttpStatusCode.OK, """{"status":"ok"}""")]
        [TestCase(HttpStatusCode.OK, "[]")]
        [TestCase(HttpStatusCode.OK, "<html>Sign in</html>")]
        [TestCase(HttpStatusCode.Unauthorized, """{"message":"Sign in first"}""")]
        [TestCase(HttpStatusCode.Forbidden, "")]
        [TestCase(HttpStatusCode.NotFound, "")]
        public async Task CheckAccount_AnotherAppAnswers_SaysItIsntImmich(HttpStatusCode status, string answer)
        {
            var check = await ImmichServerVersionChecker.CheckAccount(Account, Immich(status, answer, answer, status));

            Assert.That(check.Success, Is.False);
            Assert.That(check.Message, Does.StartWith("immich:2283 answered, but it isn’t an Immich server."));
        }

        private const string HiddenVersionNote = "Couldn’t read the version of this Immich. ImmichFrame needs 3.2.0 or newer.";

        // REGRESSION: with something in between that hides only the version, the page blamed the key or
        // the address of an account whose photos were on the screen.
        [TestCase(HttpStatusCode.Forbidden, "")]
        [TestCase(HttpStatusCode.NotFound, "")]
        [TestCase(HttpStatusCode.BadGateway, "")]
        [TestCase(HttpStatusCode.OK, "<html>Sign in</html>")]
        [TestCase(HttpStatusCode.OK, null)] // begins, and never goes on
        public async Task CheckAccount_OnlyTheVersionIsHidden_PassesWithANote(HttpStatusCode status, string? answer)
        {
            var check = await ImmichServerVersionChecker.CheckAccount(Account, Immich(HttpStatusCode.OK, Key("all"), answer, status))
                .WaitAsync(TimeSpan.FromSeconds(10));

            Assert.That(check.Success, Is.True, check.Message);
            Assert.That(check.Version, Is.Null);
            Assert.That(check.Note, Is.EqualTo(HiddenVersionNote));
        }

        // What Immich itself says about the key comes first then, too.
        [Test]
        public async Task CheckAccount_TheVersionIsHiddenAndTheKeyIsWrong_BlamesTheKey()
        {
            var immich = Immich(HttpStatusCode.Unauthorized, """{"message":"Invalid API key","error":"Unauthorized","statusCode":401}""", "", HttpStatusCode.Forbidden);

            Assert.That((await ImmichServerVersionChecker.CheckAccount(Account, immich)).Message, Does.StartWith("Immich didn’t accept the API key."));
        }

        // Its headers were in time, and the check went on waiting for the rest without end.
        [Test]
        public async Task CheckAccount_AnswerThatStopsHalfway_SaysItDidntAnswerInTime()
        {
            var check = await ImmichServerVersionChecker.CheckAccount(Account, Immich(HttpStatusCode.NotFound, "", null))
                .WaitAsync(TimeSpan.FromSeconds(10));

            Assert.That(check.Message, Does.StartWith("immich:2283 didn’t answer in time."));
        }

        // REGRESSION: the version is public, so a wrong key passed the check.
        [Test]
        public async Task CheckAccount_WrongKey_Fails()
        {
            var check = await Check(HttpStatusCode.Unauthorized, """{"message":"Invalid API key"}""");

            Assert.That(check.Success, Is.False);
            Assert.That(check.Message, Does.StartWith("Immich didn’t accept the API key."));
        }

        // REGRESSION: a key with the five permissions the page called enough was added as Ready,
        // and then showed no photos.
        [Test]
        public async Task CheckAccount_KeyThatCantShowPhotos_NamesWhatIsMissing()
        {
            var check = await Check(HttpStatusCode.OK, Key("asset.read", "album.read", "person.read", "memory.read", "tag.read"));

            Assert.That(check.Success, Is.False);
            Assert.That(check.Message, Is.EqualTo(
                "The API key is missing the permissions asset.statistics and asset.view. Add them in Immich, under Account Settings → API Keys."));
        }

        // The update to Immich 4 takes "asset.replace" off every key, which can leave one with nothing.
        [Test]
        public async Task CheckAccount_KeyWithoutAnyPermission_NamesWhatIsMissing()
        {
            Assert.That((await Check(HttpStatusCode.OK, Key())).Message, Does.StartWith(
                "The API key is missing the permissions asset.read, asset.statistics and asset.view."));
        }

        [TestCase("all")]
        [TestCase("asset.read", "asset.statistics", "asset.view")]
        [TestCase("asset.read", "asset.statistics", "asset.view", "passkey.read")]
        public async Task CheckAccount_KeyThatShowsPhotos_Passes(params string[] permissions)
        {
            Assert.That((await Check(HttpStatusCode.OK, Key(permissions))).Success, Is.True);
        }

        // REGRESSION: one permission this version doesn't know (Immich 3.4 brought "passkey.read") made
        // the whole list unreadable, and nothing was said about what the key lacks. It must not be
        // taken for "all" either, the first in the client's list.
        [Test]
        public async Task CheckAccount_PermissionThisVersionDoesntKnow_CountsForNothing()
        {
            var check = await Check(HttpStatusCode.OK, Key("asset.read", "asset.statistics", "passkey.read"));

            Assert.That(check.Success, Is.False);
            Assert.That(check.Message, Does.StartWith("The API key is missing the permission asset.view."));
        }

        // Only a clear answer counts against a key.
        [TestCase(HttpStatusCode.NotFound, "")]
        [TestCase(HttpStatusCode.BadGateway, "")]
        [TestCase(HttpStatusCode.OK, "<html>Sign in</html>")]
        public async Task CheckAccount_NoClearAnswerAboutTheKey_Passes(HttpStatusCode status, string answer)
        {
            Assert.That((await Check(status, answer)).Success, Is.True);
        }

        // Before 3.2 there is no photo filter: Immich leaves it unread and gives photos the settings rule out.
        [Test]
        public async Task CheckAccount_ImmichWithoutThePhotoFilter_Fails()
        {
            var check = await Check(HttpStatusCode.OK, Key("all"), "3.1.0");

            Assert.That(check.Success, Is.False);
            Assert.That(check.Message, Does.Contain("ImmichFrame needs 3.2.0 or newer."));
        }

        private const string Immich5Note =
            "This version of ImmichFrame was made for Immich 3 and 4. Some things may not work with Immich 5.0.0 yet. Check for a newer ImmichFrame.";

        [TestCase("5.0.0", Immich5Note)]
        [TestCase("4.0.1", null)]
        [TestCase("3.12.0", null)]
        [TestCase("3.2.0", null)]
        public async Task CheckAccount_NewerMajorVersion_PassesWithANote(string version, string? note)
        {
            var check = await Check(HttpStatusCode.OK, Key("all"), version);

            Assert.That(check.Success, Is.True);
            Assert.That(check.Note, Is.EqualTo(note));
        }

        // A refused key may be the newer version's doing.
        [Test]
        public async Task CheckAccount_NewerMajorVersionAndKeyProblem_SaysBoth()
        {
            var check = await Check(HttpStatusCode.Unauthorized, """{"message":"Invalid API key"}""", "5.0.0");

            Assert.That(check.Success, Is.False);
            Assert.That(check.Note, Is.EqualTo(Immich5Note));
        }

        // The admin page isn't the only place: a frame set up by a config file has just its log.
        [Test]
        public async Task CheckServerVersions_NewerMajorVersion_WarnsInTheLog()
        {
            var log = new Mock<ILogger>();
            var services = new ServiceCollection()
                .AddSingleton(Mock.Of<IServerSettings>(s => s.Accounts == new[] { Account }))
                .AddSingleton(Immich(HttpStatusCode.OK, Key("all"), Running("5.0.0")))
                .BuildServiceProvider();

            Assert.That(await ImmichServerVersionChecker.CheckServerVersions(services, log.Object), Is.True);

            log.Verify(l => l.Log(LogLevel.Warning, It.IsAny<EventId>(),
                It.Is<It.IsAnyType>((text, _) => text.ToString() == Immich5Note), null,
                It.IsAny<Func<It.IsAnyType, Exception?, string>>()), Times.Once);
        }
    }
}
