using ImmichFrame.WebApi.Services;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Services
{
    [TestFixture]
    public class SettingsDiffAccountTests
    {
        private const string Both = """
            {"General":{},"Accounts":[
              {"Name":"Family","ImmichServerUrl":"http://immich:2283","ApiKey":"k1","ShowFavorites":true},
              {"Name":"Grandma","ImmichServerUrl":"http://immich:2283","ApiKey":"k2","ShowFavorites":false}]}
            """;

        // REGRESSION: removing the first account read as "Grandma: Name: Family → Grandma",
        // Server address and API key changed (accounts were compared by position).
        [Test]
        public void RemovingTheFirstAccount_SaysSoByName()
        {
            const string onlyGrandma = """
                {"General":{},"Accounts":[
                  {"Name":"Grandma","ImmichServerUrl":"http://immich:2283","ApiKey":"k2","ShowFavorites":false}]}
                """;

            var changes = SettingsDiff.Describe(Both, onlyGrandma);

            Assert.That(changes, Is.EqualTo(new[] { "Account 1 \"Family\" removed" }));
        }

        [Test]
        public void ARename_IsOneChangeOnThatAccount()
        {
            var renamed = Both.Replace("\"Family\"", "\"Kids\"");

            var changes = SettingsDiff.Describe(Both, renamed);

            Assert.That(changes, Is.EqualTo(new[] { "Account 1 \"Kids\": Name: Family → Kids" }));
        }

        [Test]
        public void AnUnnamedAccount_KeepsItsNumber()
        {
            const string before = """{"General":{},"Accounts":[{"ImmichServerUrl":"http://a","ApiKey":"k","ShowVideos":false}]}""";
            const string after = """{"General":{},"Accounts":[{"ImmichServerUrl":"http://a","ApiKey":"k","ShowVideos":true}]}""";

            Assert.That(SettingsDiff.Describe(before, after), Is.EqualTo(new[] { "Account 1: ShowVideos: false → true" }));
        }

        [Test]
        public void RemovingAnUnnamedAccount_NamesItsServer()
        {
            const string before = """{"General":{},"Accounts":[{"ImmichServerUrl":"http://a.example","ApiKey":"k"},{"ImmichServerUrl":"http://photos.example:2283","ApiKey":"k2"}]}""";
            const string after = """{"General":{},"Accounts":[{"ImmichServerUrl":"http://a.example","ApiKey":"k"}]}""";

            Assert.That(SettingsDiff.Describe(before, after), Is.EqualTo(new[] { "Account 2 \"photos.example:2283\" removed" }));
        }
    }
}
