using System.Net.Sockets;
using ImmichFrame.Core.Api;
using ImmichFrame.WebApi.Helpers;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers
{
    [TestFixture]
    public class ImmichErrorsTests
    {
        private static ApiException Api(int status) =>
            new("failed", status, "", new Dictionary<string, IEnumerable<string>>(), null);

        [Test]
        public void ConnectionRefused_SaysCantConnect() => Assert.That(
            ImmichErrors.Describe(new HttpRequestException("x", new SocketException((int)SocketError.ConnectionRefused)), "http://127.0.0.1:9"),
            Is.EqualTo("Can’t connect to 127.0.0.1:9. Check the address and that Immich is running."));

        [Test]
        public void UnknownHost_SaysCantFind() => Assert.That(
            ImmichErrors.Describe(new HttpRequestException("x", new SocketException((int)SocketError.HostNotFound)), "http://nas:2283"),
            Is.EqualTo("Can’t find nas:2283. Check the server address."));

        [Test]
        public void WrongKey_SaysTheKeyWasRefused() => Assert.That(
            ImmichErrors.Describe(Api(401), "http://immich:2283"), Does.StartWith("Immich didn’t accept the API key."));

        // A key Immich knows but that may not do this isn't a rejected key.
        [Test]
        public void ForbiddenKey_NamesThePermission() => Assert.That(
            ImmichErrors.Describe(Api(403), "http://immich:2283"), Does.StartWith("The API key is missing a permission."));

        [Test]
        public void NotImmich_SaysSo() => Assert.That(
            ImmichErrors.Describe(Api(404), "http://router"), Does.StartWith("router answered, but it isn’t an Immich server."));

        [Test]
        public void Timeout_SaysItDidntAnswer() => Assert.That(
            ImmichErrors.Describe(new TaskCanceledException(), "https://immich.example.com"),
            Is.EqualTo("immich.example.com didn’t answer in time. Check the address and that Immich is running."));

        // REGRESSION: an empty New Account test showed "Either ApiKey or ApiKeyFile must be provided."
        [Test]
        public void NoKey_AsksForOne() => Assert.That(
            ImmichErrors.DescribeSettings(new InvalidOperationException("Either ApiKey or ApiKeyFile must be provided."), null),
            Is.EqualTo("Enter an API key, or turn on Use Key File and give its path."));

        [Test]
        public void MissingKeyFile_NamesThePath() => Assert.That(
            ImmichErrors.DescribeSettings(new FileNotFoundException("x"), "/run/secrets/k"),
            Is.EqualTo("There’s no key file at /run/secrets/k on the ImmichFrame server."));

        // REGRESSION: "immich.local:2283" (no scheme) surfaced as "The 'immich.local' scheme is not supported."
        [Test]
        public void MissingScheme_AsksForAWebAddress() => Assert.That(
            ImmichErrors.Describe(new NotSupportedException("The 'immich.local' scheme is not supported."), "immich.local:2283"),
            Is.EqualTo("The server address must be a web address, like http://immich:2283."));
    }
}
