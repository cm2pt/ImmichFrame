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

        [Test]
        public void NotImmich_SaysSo() => Assert.That(
            ImmichErrors.Describe(Api(404), "http://router"), Does.StartWith("router answered, but it isn’t an Immich server."));

        [Test]
        public void Timeout_SaysItDidntAnswer() => Assert.That(
            ImmichErrors.Describe(new TaskCanceledException(), "https://immich.example.com"),
            Is.EqualTo("immich.example.com didn’t answer in time. Check the address and that Immich is running."));

        // REGRESSION: "immich.local:2283" (no scheme) surfaced as "The 'immich.local' scheme is not supported."
        [Test]
        public void MissingScheme_AsksForAWebAddress() => Assert.That(
            ImmichErrors.Describe(new NotSupportedException("The 'immich.local' scheme is not supported."), "immich.local:2283"),
            Is.EqualTo("The server address must be a web address, like http://immich:2283."));
    }
}
