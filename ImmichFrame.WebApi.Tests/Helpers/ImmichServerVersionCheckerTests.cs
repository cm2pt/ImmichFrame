using System.Net;
using System.Text;
using ImmichFrame.Core.Helpers;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.WebApi.Models;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers
{
    [TestFixture]
    public class ImmichServerVersionCheckerTests
    {
        /// <summary>An Immich that tells anyone its version, as the real one does, and answers
        /// <c>GET /api-keys/me</c> with what the test gives.</summary>
        private sealed class FakeImmich(HttpStatusCode status, string key) : HttpMessageHandler
        {
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) =>
                Task.FromResult(request.RequestUri!.AbsolutePath.EndsWith("/server/version")
                    ? Json(HttpStatusCode.OK, """{"major":3,"minor":3,"patch":5,"prerelease":null}""")
                    : request.RequestUri.AbsolutePath.EndsWith("/api-keys/me")
                        ? Json(status, key)
                        : new HttpResponseMessage(HttpStatusCode.NotFound));

            private static HttpResponseMessage Json(HttpStatusCode status, string body) =>
                new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        }

        private static string Key(params string[] permissions) => $$"""
            {"id":"11111111-1111-4111-8111-111111111111","name":"Frame","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z","permissions":[{{string.Join(",", permissions.Select(p => $"\"{p}\""))}}]}
            """;

        private static Task<AccountCheckResult> Check(HttpStatusCode status, string key)
        {
            var factory = new Mock<IHttpClientFactory>();
            factory.Setup(f => f.CreateClient(ImmichApiHttpClientExtensions.ImmichApiAccountClient))
                .Returns(() => new HttpClient(new FakeImmich(status, key)));
            return ImmichServerVersionChecker.CheckAccount(
                new ServerAccountSettings { ImmichServerUrl = "http://immich:2283", ApiKey = "key" }, factory.Object);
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

        [TestCase("all")]
        [TestCase("asset.read", "asset.statistics", "asset.view")]
        public async Task CheckAccount_KeyThatShowsPhotos_Passes(params string[] permissions)
        {
            Assert.That((await Check(HttpStatusCode.OK, Key(permissions))).Success, Is.True);
        }

        // Only a clear answer counts against a key: a newer Immich may list a permission this
        // version doesn't know.
        [TestCase(HttpStatusCode.OK, "asset.imagined")]
        [TestCase(HttpStatusCode.NotFound, "asset.read")]
        [TestCase(HttpStatusCode.BadGateway, "asset.read")]
        public async Task CheckAccount_NoClearAnswerAboutTheKey_Passes(HttpStatusCode status, string permission)
        {
            Assert.That((await Check(status, Key(permission))).Success, Is.True);
        }
    }
}
