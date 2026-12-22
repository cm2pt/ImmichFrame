using System.Net;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.WebApi.Models;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers
{
    [TestFixture]
    public class ImmichServerVersionCheckerTests
    {
        private static Task<AccountCheckResult> Check(HttpStatusCode searchAnswer)
        {
            var factory = new Mock<IHttpClientFactory>();
            factory.Setup(f => f.CreateClient(It.IsAny<string>()))
                .Returns(() => new HttpClient(new FakeImmich(searchAnswer)));
            return ImmichServerVersionChecker.CheckAccount(
                new ServerAccountSettings { ImmichServerUrl = "http://immich:2283", ApiKey = "key" }, factory.Object);
        }

        // REGRESSION: only the public version endpoint was asked, so a wrong key read "Added Account 1".
        [Test]
        public async Task RejectedKey_Fails_AndSaysWhy()
        {
            var result = await Check(HttpStatusCode.Unauthorized);
            Assert.Multiple(() =>
            {
                Assert.That(result.Success, Is.False);
                Assert.That(result.Message, Does.StartWith("Immich didn’t accept the API key."));
            });
        }

        // A key with few permissions, or an Immich that can't search right now, isn't a wrong key.
        [TestCase(HttpStatusCode.OK)]
        [TestCase(HttpStatusCode.Forbidden)]
        [TestCase(HttpStatusCode.BadRequest)]
        [TestCase(HttpStatusCode.InternalServerError)]
        public async Task AnythingButA401_Passes(HttpStatusCode searchAnswer) =>
            Assert.That((await Check(searchAnswer)).Success, Is.True);

        private sealed class FakeImmich(HttpStatusCode searchAnswer) : HttpMessageHandler
        {
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            {
                var isVersion = request.RequestUri!.AbsolutePath.EndsWith("server/version");
                return Task.FromResult(new HttpResponseMessage(isVersion ? HttpStatusCode.OK : searchAnswer)
                {
                    Content = new StringContent(isVersion ? """{"major":3,"minor":3,"patch":0,"prerelease":null}""" : """{"message":"no"}""", System.Text.Encoding.UTF8, "application/json")
                });
            }
        }
    }
}
