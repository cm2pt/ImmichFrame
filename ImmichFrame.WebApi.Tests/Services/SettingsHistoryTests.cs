using ImmichFrame.WebApi.Helpers.Config;
using ImmichFrame.WebApi.Models;
using ImmichFrame.WebApi.Services;
using ImmichFrame.WebApi.Tests.Helpers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Services
{
    [TestFixture]
    public class SettingsDiffTests
    {
        [Test]
        public void Describe_ScalarChange_ShowsOldAndNew()
        {
            var changes = SettingsDiff.Describe(
                """{"General":{"Layout":"single","Interval":45},"Accounts":[]}""",
                """{"General":{"Layout":"splitview","Interval":45},"Accounts":[]}""");

            Assert.That(changes, Is.EqualTo(new[] { "Layout: single → splitview" }));
        }

        [Test]
        public void Describe_Secrets_NeverShowTheirValues()
        {
            var changes = SettingsDiff.Describe(
                """{"General":{"AuthenticationSecret":"old-secret","WeatherApiKey":""},"Accounts":[{"ApiKey":"k1"}]}""",
                """{"General":{"AuthenticationSecret":"new-secret","WeatherApiKey":"w"},"Accounts":[{"ApiKey":"k2"}]}""");

            Assert.Multiple(() =>
            {
                Assert.That(changes, Is.EquivalentTo(new[]
                {
                    "AuthenticationSecret changed", "WeatherApiKey set", "Account 1: ApiKey changed"
                }));
                Assert.That(string.Join(" ", changes), Does.Not.Contain("secret").And.Not.Contain("k2"));
            });
        }

        [Test]
        public void Describe_Accounts_AddedRemovedAndListsChanged()
        {
            var changes = SettingsDiff.Describe(
                """{"General":{},"Accounts":[{"ExcludedAlbums":[]},{"ShowFavorites":true}]}""",
                """{"General":{},"Accounts":[{"ExcludedAlbums":["11111111-0000-0000-0000-000000000000"]}]}""");

            Assert.That(changes, Is.EquivalentTo(new[] { "Account 1: ExcludedAlbums changed", "Account 2 removed" }));
        }

        [Test]
        public void Describe_WithValueIds_NumbersSecretsAndListsAndSaysWhenOneComesBack()
        {
            var ids = new SettingsDiff.ValueIds();
            const string v1 = """{"General":{"AuthenticationSecret":"s-1","Webcalendars":["https://a.example/x.ics"]},"Accounts":[]}""";
            const string v2 = """{"General":{"AuthenticationSecret":"s-2","Webcalendars":[]},"Accounts":[]}""";
            ids.Remember(v1);
            var replaced = SettingsDiff.Describe(v1, v2, ids);
            ids.Remember(v2);
            var undone = SettingsDiff.Describe(v2, v1, ids);

            Assert.Multiple(() =>
            {
                Assert.That(replaced, Is.EqualTo(new[] { "AuthenticationSecret changed [1 → 2]", "Webcalendars changed [1 → 0]" }));
                Assert.That(undone, Is.EqualTo(new[] { "AuthenticationSecret changed back [2 → 1]", "Webcalendars changed back [0 → 1]" }));
                Assert.That(string.Join(" ", replaced.Concat(undone)), Does.Not.Contain("s-1").And.Not.Contain("s-2"));
            });
        }

        [Test]
        public void Describe_WithValueIds_AnotherAccountsEqualListIsNotBack()
        {
            var ids = new SettingsDiff.ValueIds();
            const string v1 = """{"General":{},"Accounts":[{"Name":"Family","Albums":["a1"]},{"Name":"Grandma","Albums":[]}]}""";
            const string v2 = """{"General":{},"Accounts":[{"Name":"Family","Albums":["a1"]},{"Name":"Grandma","Albums":["a1"]}]}""";
            ids.Remember(v1);

            Assert.That(SettingsDiff.Describe(v1, v2, ids), Is.EqualTo(new[] { "Account 2 \"Grandma\": Albums changed [0 → 1]" }));
        }

        [Test]
        public void Describe_EmptyStringAndNull_CountAsTheSame()
        {
            var changes = SettingsDiff.Describe(
                """{"General":{"Webhook":null},"Accounts":[]}""",
                """{"General":{"Webhook":""},"Accounts":[{}]}""");

            Assert.That(changes, Is.EqualTo(new[] { "Account 1 added" }));
        }
    }

    [TestFixture]
    public class SettingsHistoryTests
    {
        private SqliteTestDb _db;

        [SetUp]
        public void Setup() => _db = new SqliteTestDb();

        [TearDown]
        public void TearDown() => _db.Dispose();

        private SettingsService CreateService() => new(
            _db,
            new ConfigLoader(NullLogger<ConfigLoader>.Instance),
            NullLogger<SettingsService>.Instance,
            new SettingsServiceOptions(_db.Directory));

        private static ServerSettings Settings(string layout, string adminPassword = "admin-password-1", string? secret = null) => new()
        {
            GeneralSettingsImpl = new GeneralSettings
            {
                Layout = layout,
                AdminPassword = adminPassword,
                AuthenticationSecret = secret
            },
            AccountsImpl = new List<ServerAccountSettings>
            {
                new() { ImmichServerUrl = "http://immich.local", ApiKey = "key123" }
            }
        };

        [Test]
        public async Task Update_KeepsThePreviousVersion_AndSummarisesEachSave()
        {
            var service = CreateService();
            await service.InitializeAsync();
            await service.UpdateAsync(Settings("single"));
            await service.UpdateAsync(Settings("splitview", secret: "s3cret"));

            var history = await service.GetHistoryAsync();

            Assert.Multiple(() =>
            {
                Assert.That(history.Select(h => h.Version), Is.EqualTo(new long[] { 2, 1 }));
                Assert.That(history[0].Changes, Is.EquivalentTo(new[]
                {
                    "Layout: single → splitview", "AuthenticationSecret set [0 → 1]"
                }));
                Assert.That(history[1].Changes, Is.EqualTo(new[] { "First settings" }));
            });
        }

        [Test]
        public async Task Restore_MakesAnOldVersionCurrent_AsANewVersion_KeepingTheAdminPassword()
        {
            var service = CreateService();
            await service.InitializeAsync();
            await service.UpdateAsync(Settings("single", adminPassword: "first-password"));
            await service.UpdateAsync(Settings("splitview", adminPassword: "second-password"));

            var restored = await service.RestoreAsync(1);

            var history = await service.GetHistoryAsync();
            Assert.Multiple(() =>
            {
                Assert.That(restored, Is.Not.Null);
                Assert.That(service.Current.GeneralSettings.Layout, Is.EqualTo("single"));
                Assert.That(service.GetRawSettings().GeneralSettingsImpl!.AdminPassword, Is.EqualTo("second-password"));
                Assert.That(history.First().Version, Is.EqualTo(3));
                Assert.That(history.First().Changes, Is.EqualTo(new[] { "Restored version 1", "Layout: splitview → single" }));
            });
        }

        [Test]
        public async Task Restore_StaysLabelledAfterTheNextSave()
        {
            var service = CreateService();
            await service.InitializeAsync();
            await service.UpdateAsync(Settings("single"));
            await service.UpdateAsync(Settings("splitview"));
            await service.RestoreAsync(1);
            var next = Settings("single");
            next.GeneralSettingsImpl!.Interval = 99;
            await service.UpdateAsync(next);

            var history = await service.GetHistoryAsync();

            Assert.Multiple(() =>
            {
                Assert.That(history[0].Changes, Does.Not.Contain("Restored version 1"));
                Assert.That(history[1].Version, Is.EqualTo(3));
                Assert.That(history[1].Changes.First(), Is.EqualTo("Restored version 1"));
            });
        }

        // An undo saves the settings as they were: History must be able to tell an undone
        // "Turn Off Secret…" or "Create New Secret…" from a secret that is new.
        [Test]
        public async Task History_SaysWhenASecretComesBack()
        {
            var service = CreateService();
            await service.InitializeAsync();
            await service.UpdateAsync(Settings("single", secret: "first-secret"));
            await service.UpdateAsync(Settings("single", secret: "second-secret"));
            await service.UpdateAsync(Settings("single", secret: "first-secret"));
            await service.UpdateAsync(Settings("single"));
            await service.UpdateAsync(Settings("single", secret: "first-secret"));
            await service.UpdateAsync(Settings("single", secret: "third-secret"));

            var history = await service.GetHistoryAsync();

            Assert.That(history.Select(h => string.Join(" | ", h.Changes)), Is.EqualTo(new[]
            {
                "AuthenticationSecret changed [1 → 3]",
                "AuthenticationSecret set back [0 → 1]",
                "AuthenticationSecret removed [1 → 0]",
                "AuthenticationSecret changed back [2 → 1]",
                "AuthenticationSecret changed [1 → 2]",
                "First settings"
            }));
        }

        [Test]
        public async Task Restore_UnknownVersion_ReturnsNull()
        {
            var service = CreateService();
            await service.InitializeAsync();
            await service.UpdateAsync(Settings("single"));

            Assert.That(await service.RestoreAsync(42), Is.Null);
        }

        [Test]
        public async Task Update_ThatChangesNothing_MakesNoVersion()
        {
            var service = CreateService();
            await service.InitializeAsync();
            await service.UpdateAsync(Settings("single"));
            var raised = 0;
            service.SettingsChanged += (_, _) => raised++;

            var saved = await service.UpdateAsync(Settings("single"), expectedVersion: 1);

            Assert.That((saved.Version, service.CurrentVersion), Is.EqualTo((1L, 1L)));
            Assert.That(await service.GetHistoryAsync(), Has.Count.EqualTo(1));
            Assert.That(raised, Is.Zero);
            // A page with older settings is still told, even when it would change nothing.
            Assert.ThrowsAsync<SettingsConflictException>(() => service.UpdateAsync(Settings("single"), expectedVersion: 0));
        }

        [Test]
        public async Task Update_ThatChangesNothing_StillReadsAKeyFileThatChanged()
        {
            var keyFile = Path.Combine(_db.Directory, "immich.key");
            File.WriteAllText(keyFile, "old-key");
            var settings = Settings("single");
            settings.AccountsImpl = [new() { ImmichServerUrl = "http://immich.local", ApiKeyFile = keyFile }];
            var service = CreateService();
            await service.InitializeAsync();
            await service.UpdateAsync(settings);
            var accountsChanged = new List<bool>();
            service.SettingsChanged += (_, e) => accountsChanged.Add(e.AccountsChanged);

            File.WriteAllText(keyFile, "new-key");
            await service.UpdateAsync(service.GetSettingsForAdmin());

            Assert.That(service.Current.Accounts.Single().ApiKey, Is.EqualTo("new-key"));
            Assert.That(accountsChanged, Is.EqualTo(new[] { true }));
            Assert.That(service.CurrentVersion, Is.EqualTo(1));
        }

        [Test]
        public async Task ClearHistory_KeepsOnlyTheSettingsAsTheyAre()
        {
            var service = CreateService();
            await service.InitializeAsync();
            await service.UpdateAsync(Settings("single"));
            await service.UpdateAsync(Settings("splitview"));

            await service.ClearHistoryAsync();

            var history = await service.GetHistoryAsync();
            Assert.Multiple(() =>
            {
                Assert.That(history.Select(h => h.Version), Is.EqualTo(new[] { service.CurrentVersion }));
                Assert.That(service.GetRawSettings().GeneralSettingsImpl!.Layout, Is.EqualTo("splitview"));
            });
        }

        [Test]
        public async Task History_KeepsOnlyTheNewestVersions()
        {
            var service = CreateService();
            await service.InitializeAsync();
            for (var i = 0; i < SettingsService.HistoryLimit + 5; i++)
            {
                var settings = Settings("single");
                settings.GeneralSettingsImpl!.Interval = 10 + i;
                await service.UpdateAsync(settings);
            }

            await using var db = _db.CreateDbContext();
            var history = await service.GetHistoryAsync();
            Assert.Multiple(async () =>
            {
                Assert.That(await db.SettingsHistory.CountAsync(), Is.EqualTo(SettingsService.HistoryLimit));
                Assert.That(history, Has.Count.EqualTo(SettingsService.HistoryLimit + 1));
                Assert.That(history.Last().Changes, Is.EqualTo(new[] { "Oldest kept version" }));
            });
        }
    }
}
