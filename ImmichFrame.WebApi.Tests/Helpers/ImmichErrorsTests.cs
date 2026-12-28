using System.Net.Sockets;
using System.Security.Authentication;
using ImmichFrame.Core.Immich;
using ImmichFrame.WebApi.Helpers;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers
{
    [TestFixture]
    public class ImmichErrorsTests
    {
        private static ImmichApiException Api(int status) => new("failed", status, null);

        [Test]
        public void ConnectionRefused_SaysCantConnect() => Assert.That(
            ImmichErrors.Describe(new HttpRequestException("x", new SocketException((int)SocketError.ConnectionRefused)), "http://10.0.0.5:2283"),
            Is.EqualTo("Can’t connect to 10.0.0.5:2283. Check the address and that Immich is running."));

        // The address people see in their browser on the server itself; in a container it's the container's own.
        [TestCase("localhost")]
        [TestCase("127.0.0.1")]
        public void Localhost_SaysWhatItMeansInDocker(string host)
        {
            var expected = $"Can’t connect to {host}:2283. Check that Immich is running. In Docker, {host} is ImmichFrame itself: " +
                           "use the address you open Immich with on another device.";
            var refused = new SocketException((int)SocketError.ConnectionRefused);

            Assert.That(ImmichErrors.Describe(new HttpRequestException("x", refused), $"http://{host}:2283"), Is.EqualTo(expected));
            Assert.That(ImmichErrors.Describe(new HttpRequestException("x"), $"http://{host}:2283"), Is.EqualTo(expected));
        }

        [Test]
        public void UnknownHost_SaysCantFind() => Assert.That(
            ImmichErrors.Describe(new HttpRequestException("x", new SocketException((int)SocketError.HostNotFound)), "http://nas:2283"),
            Is.EqualTo("Can’t find nas:2283. Check the server address."));

        [Test]
        public void WrongKey_SaysTheKeyWasRefused() => Assert.That(
            ImmichErrors.Describe(Api(401), "http://immich:2283"), Does.StartWith("Immich didn’t accept the API key."));

        // REGRESSION: a key Immich knows but doesn't allow enough was called "not accepted".
        [Test]
        public void MissingPermission_IsNamed() => Assert.That(
            ImmichErrors.Describe(new ImmichApiException("failed", 403,
                """{"message":"Missing required permission: asset.statistics","error":"Forbidden","statusCode":403}"""), "http://immich:2283"),
            Is.EqualTo("The API key is missing the permission asset.statistics. Add it in Immich, under Account Settings → API Keys."));

        [Test]
        public void ForbiddenByAProxy_SaysTheKeyWasRefused() => Assert.That(
            ImmichErrors.Describe(Api(403), "http://immich:2283"), Does.StartWith("Immich didn’t accept the API key."));

        [Test]
        public void NotImmich_SaysSo() => Assert.That(
            ImmichErrors.Describe(Api(404), "http://router"), Does.StartWith("router answered, but it isn’t an Immich server."));

        // REGRESSION: the address the browser shows with Immich open ends in one of its pages, and got
        // "it isn't an Immich server. Immich usually listens on port 2283".
        [TestCase(200, "http://nas:2283/photos", "http://nas:2283")]
        [TestCase(200, "http://nas:2283/auth/login?continue=%2Fphotos", "http://nas:2283")]
        [TestCase(404, "https://me:secret@photos.example.com/api", "https://photos.example.com")]
        public void AddressWithAPage_SaysWhatToEnter(int status, string address, string enter) => Assert.That(
            ImmichErrors.Describe(Api(status), address),
            Is.EqualTo($"Immich isn’t at that exact address. Enter only its first part, {enter}."));

        // REGRESSION: a certificate ImmichFrame doesn't trust, and https on a port without it, got
        // "Check the address and that Immich is running", when both were fine.
        [Test]
        public void NoSecureConnection_SaysSo() => Assert.That(
            ImmichErrors.Describe(new HttpRequestException("x", new AuthenticationException("The remote certificate is invalid")), "https://nas"),
            Is.EqualTo("Can’t make a secure connection to nas: ImmichFrame doesn’t trust its certificate, or it has no https. " +
                       "On your own network, use its http:// address."));

        [Test]
        public void Timeout_SaysItDidntAnswer() => Assert.That(
            ImmichErrors.Describe(new TaskCanceledException(), "https://immich.example.com"),
            Is.EqualTo("immich.example.com didn’t answer in time. Check the address and that Immich is running."));

        // REGRESSION: an answer that broke off showed "The response ended prematurely, with at least 79
        // additional bytes expected. (ResponseEnded)".
        [Test]
        public void AnswerThatBreaksOff_SaysCantConnect() => Assert.That(
            ImmichErrors.Describe(new HttpIOException(HttpRequestError.ResponseEnded, "The response ended prematurely."), "http://immich:2283"),
            Is.EqualTo("Can’t connect to immich:2283. Check the address and that Immich is running."));

        // REGRESSION: a version that makes no sense showed "minor ('-1') must be a non-negative value.
        // (Parameter 'minor')".
        [Test]
        public void AnythingElse_StaysInPlainWords() => Assert.That(
            ImmichErrors.Describe(new ArgumentOutOfRangeException("minor"), "http://immich:2283"),
            Is.EqualTo("Couldn’t talk to Immich at immich:2283. Check the address and that Immich is running."));

        // REGRESSION: an album that was deleted in Immich stops the whole search, and the page blamed the address.
        [Test]
        public void AlbumThatIsGone_IsNamedAsTheCause() => Assert.That(
            ImmichErrors.Describe(new ImmichApiException("POST /search/statistics", 400,
                """{"message":"Not found or no album.read access","error":"Bad Request","statusCode":400}"""), "http://immich:2283"),
            Is.EqualTo(ImmichErrors.AlbumGone));

        [Test]
        public void Redirect_AsksForTheFinalAddress() => Assert.That(
            ImmichErrors.Describe(Api(301), "http://photos.example.com"),
            Is.EqualTo("photos.example.com sends on to another address. Enter that one here; often it’s the same with https://."));

        // REGRESSION: an empty New Account test showed "Either ApiKey or ApiKeyFile must be provided."
        // (and later named a "Use Key File" switch the page doesn't have).
        [Test]
        public void NoKey_AsksForOne() => Assert.That(
            ImmichErrors.DescribeSettings(new InvalidOperationException("Either ApiKey or ApiKeyFile must be provided.")),
            Is.EqualTo("Enter an API key, or choose Use a key file instead and give its path."));

        // REGRESSION: a key file problem named the path and said whether it existed.
        [Test]
        public void KeyFileProblem_IsThePlainSentence() => Assert.That(
            ImmichErrors.DescribeSettings(new KeyFileException("/run/secrets/immich.key")), Is.EqualTo(KeyFile.Problem));

        // REGRESSION: "immich.local:2283" (no scheme) surfaced as "The 'immich.local' scheme is not supported."
        [Test]
        public void MissingScheme_AsksForAWebAddress() => Assert.That(
            ImmichErrors.Describe(new NotSupportedException("The 'immich.local' scheme is not supported."), "immich.local:2283"),
            Is.EqualTo("The server address must be a web address, like http://10.0.0.5:2283."));
    }
}
