using ImmichFrame.WebApi.Services;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Services
{
    /// <summary>
    /// A saved key goes only to the server it was saved for (D-F1). These pin which addresses count
    /// as that server: the same destination written differently does, anything that could reach
    /// another host, port or scheme doesn't.
    /// </summary>
    [TestFixture]
    public class ServerKeyTests
    {
        [TestCase("http://immich:2283", "http://immich:2283/")]
        [TestCase("http://immich:2283", "HTTP://IMMICH:2283")]
        [TestCase("http://immich", "http://immich:80")]
        [TestCase("https://immich", "https://immich:443/")]
        [TestCase("http://immich:2283/x/..", "http://immich:2283")]
        public void TheSameServer_WrittenDifferently_Matches(string saved, string sent) =>
            Assert.That(SettingsService.ServerKey(sent), Is.EqualTo(SettingsService.ServerKey(saved)));

        [TestCase("http://immich:2283", "https://immich:2283")]
        [TestCase("http://immich:2283", "http://immich:2284")]
        [TestCase("http://immich:2283", "http://immich.:2283")]
        [TestCase("http://immich:2283", "http://immich:2283@evil:2283")]
        [TestCase("http://immich:2283", "http://evil:2283#@immich:2283")]
        [TestCase("http://immich:2283", "http://evil:2283\\@immich:2283")]
        [TestCase("http://immich:2283", "http://user@immich:2283")]
        [TestCase("http://immich:2283", "http://[::1]:2283")]
        [TestCase("http://immich:2283", "//immich:2283")]
        [TestCase("http://immich:2283", "immich:2283")]
        public void AnotherDestination_DoesntMatch(string saved, string sent) =>
            Assert.That(SettingsService.ServerKey(sent), Is.Not.EqualTo(SettingsService.ServerKey(saved)));
    }
}
