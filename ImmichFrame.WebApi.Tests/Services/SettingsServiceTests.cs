using ImmichFrame.Core.Interfaces;
using ImmichFrame.WebApi.Database;
using ImmichFrame.WebApi.Helpers.Config;
using ImmichFrame.WebApi.Models;
using ImmichFrame.WebApi.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Services
{
    [TestFixture]
    public class SettingsServiceTests
    {
        private string _configDir;
        private ILoggerFactory _loggerFactory;

        [SetUp]
        public void Setup()
        {
            _configDir = Path.Combine(Path.GetTempPath(), "immichframe-tests", Guid.NewGuid().ToString());
            Directory.CreateDirectory(_configDir);
            _loggerFactory = LoggerFactory.Create(builder => builder.AddConsole());
        }

        [TearDown]
        public void TearDown()
        {
            _loggerFactory.Dispose();
            if (Directory.Exists(_configDir))
            {
                Directory.Delete(_configDir, true);
            }
        }

        private SettingsService CreateService()
        {
            var options = new DbContextOptionsBuilder<SettingsDbContext>()
                .UseSqlite($"Data Source={Path.Combine(_configDir, "immichframe.db")}")
                .Options;
            return new SettingsService(
                new TestDbContextFactory(options),
                new ConfigLoader(_loggerFactory.CreateLogger<ConfigLoader>()),
                _loggerFactory.CreateLogger<SettingsService>(),
                new SettingsServiceOptions(_configDir));
        }

        private void WriteSettingsJson(string json)
        {
            File.WriteAllText(Path.Combine(_configDir, "Settings.json"), json);
        }

        private const string ValidV2Json = """
            {
                "General": { "Interval": 10, "AuthenticationSecret": "secret" },
                "Accounts": [ { "ImmichServerUrl": "http://immich.local", "ApiKey": "key123" } ]
            }
            """;

        [Test]
        public async Task InitializeAsync_PrefersYmlOverYaml()
        {
            await File.WriteAllTextAsync(Path.Combine(_configDir, "Settings.yaml"), """
                General:
                  Interval: 99
                Accounts:
                  - ImmichServerUrl: http://immich.local
                    ApiKey: from-yaml
                """);
            await File.WriteAllTextAsync(Path.Combine(_configDir, "Settings.yml"), """
                General:
                  Interval: 17
                Accounts:
                  - ImmichServerUrl: http://immich.local
                    ApiKey: from-yml
                """);

            var service = CreateService();
            await service.InitializeAsync();

            Assert.That(service.Current.Accounts.Single().ApiKey, Is.EqualTo("from-yml"));
        }

        [Test]
        public async Task InitializeAsync_ImportsUnknownKeysLeniently()
        {
            WriteSettingsJson("""
                {
                    "General": { "Interval": 10, "NotARealSetting": true },
                    "Accounts": [ { "ImmichServerUrl": "http://immich.local", "ApiKey": "key123", "AlsoUnknown": 1 } ]
                }
                """);

            var service = CreateService();
            await service.InitializeAsync();

            Assert.Multiple(() =>
            {
                Assert.That(service.Current.GeneralSettings.Interval, Is.EqualTo(10));
                Assert.That(service.Current.Accounts.Single().ApiKey, Is.EqualTo("key123"));
            });
        }

        [Test]
        public async Task InitializeAsync_ImportsFileConfigOnFirstRun()
        {
            WriteSettingsJson(ValidV2Json);

            var service = CreateService();
            await service.InitializeAsync();

            Assert.Multiple(() =>
            {
                Assert.That(service.Current.GeneralSettings.Interval, Is.EqualTo(10));
                Assert.That(service.Current.Accounts.Single().ApiKey, Is.EqualTo("key123"));
                Assert.That(File.Exists(Path.Combine(_configDir, "immichframe.db")), Is.True);
            });
        }

        [Test]
        public async Task InitializeAsync_DbWinsOverChangedFile()
        {
            WriteSettingsJson(ValidV2Json);
            var first = CreateService();
            await first.InitializeAsync();

            // Change the file afterwards — the DB was already populated and must win
            WriteSettingsJson(ValidV2Json.Replace("\"Interval\": 10", "\"Interval\": 99"));

            var second = CreateService();
            await second.InitializeAsync();

            Assert.That(second.Current.GeneralSettings.Interval, Is.EqualTo(10));
        }

        [Test]
        public async Task InitializeAsync_NoConfig_StartsWithDefaultsAndDoesNotPersist()
        {
            var service = CreateService();
            await service.InitializeAsync();

            Assert.Multiple(() =>
            {
                Assert.That(service.Current.Accounts, Is.Empty);
                Assert.That(service.Current.GeneralSettings.Interval, Is.EqualTo(new GeneralSettings().Interval));
            });

            var options = new DbContextOptionsBuilder<SettingsDbContext>()
                .UseSqlite($"Data Source={Path.Combine(_configDir, "immichframe.db")}")
                .Options;
            await using var db = new SettingsDbContext(options);
            Assert.That(await db.SettingsDocuments.CountAsync(), Is.EqualTo(0));
        }

        [Test]
        public async Task InitializeAsync_ApiKeyFileStaysRawButResolvesInCurrent()
        {
            var keyFile = Path.Combine(_configDir, "apikey.txt");
            await File.WriteAllTextAsync(keyFile, "file-key\n");
            WriteSettingsJson($$"""
                {
                    "General": { "Interval": 10 },
                    "Accounts": [ { "ImmichServerUrl": "http://immich.local", "ApiKeyFile": {{System.Text.Json.JsonSerializer.Serialize(keyFile)}} } ]
                }
                """);

            var service = CreateService();
            await service.InitializeAsync();

            Assert.Multiple(() =>
            {
                // Runtime settings have the resolved key
                Assert.That(service.Current.Accounts.Single().ApiKey, Is.EqualTo("file-key"));
                // Raw settings keep ApiKeyFile unresolved and ApiKey empty (round-trip safe)
                var rawAccount = service.GetRawSettings().AccountsImpl.Single();
                Assert.That(rawAccount.ApiKeyFile, Is.EqualTo(keyFile));
                Assert.That(rawAccount.ApiKey, Is.Empty);
            });

            // A second load from the DB must not trip the "both ApiKey and ApiKeyFile" validation
            var second = CreateService();
            await second.InitializeAsync();
            Assert.That(second.Current.Accounts.Single().ApiKey, Is.EqualTo("file-key"));
        }

        [Test]
        public async Task UpdateAsync_PersistsAndRaisesEventWithFlags()
        {
            var service = CreateService();
            await service.InitializeAsync();

            SettingsChangedEventArgs? received = null;
            service.SettingsChanged += (_, args) => received = args;

            var settings = service.GetRawSettings();
            settings.AccountsImpl = new List<ServerAccountSettings>
            {
                new() { ImmichServerUrl = "http://immich.local", ApiKey = "key123" }
            };
            await service.UpdateAsync(settings);

            Assert.Multiple(() =>
            {
                Assert.That(received, Is.Not.Null);
                Assert.That(received!.AccountsChanged, Is.True);
                Assert.That(service.Current.Accounts.Count(), Is.EqualTo(1));
            });

            // Survives a restart
            var second = CreateService();
            await second.InitializeAsync();
            Assert.That(second.Current.Accounts.Single().ApiKey, Is.EqualTo("key123"));
        }

        [Test]
        public async Task UpdateAsync_GeneralOnlyChange_DoesNotFlagAccounts()
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();

            SettingsChangedEventArgs? received = null;
            service.SettingsChanged += (_, args) => received = args;

            var settings = service.GetRawSettings();
            settings.GeneralSettingsImpl!.Interval = 60;
            await service.UpdateAsync(settings);

            Assert.Multiple(() =>
            {
                Assert.That(received!.AccountsChanged, Is.False);
                Assert.That(received.GeneralChanged, Is.True);
                Assert.That(service.Current.GeneralSettings.Interval, Is.EqualTo(60));
            });
        }

        // REGRESSION: renaming an account (an admin-only label) rebuilt the slideshow, which
        // restarted an oldest/newest-first round from its first photo.
        [Test]
        public async Task UpdateAsync_RenamingAnAccount_DoesNotFlagAccounts()
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();

            SettingsChangedEventArgs? received = null;
            service.SettingsChanged += (_, args) => received = args;

            var settings = service.GetRawSettings();
            settings.AccountsImpl.First().Name = "Family";
            await service.UpdateAsync(settings);

            Assert.Multiple(() =>
            {
                Assert.That(received!.AccountsChanged, Is.False);
                Assert.That(service.GetRawSettings().AccountsImpl.First().Name, Is.EqualTo("Family"));
            });
        }

        [Test]
        public async Task UpdateAsync_InvalidSettings_ThrowsAndKeepsCurrent()
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();

            var settings = service.GetRawSettings();
            settings.AccountsImpl = new List<ServerAccountSettings>
            {
                new() { ImmichServerUrl = "http://other.local" } // no ApiKey/ApiKeyFile
            };

            Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
            Assert.That(service.Current.Accounts.Single().ApiKey, Is.EqualTo("key123"));
        }

        // REGRESSION: the admin page could save "http://not a url", -5 days or unreadable coordinates.
        [TestCase("not a url", null, null, null, "server address")]
        [TestCase("http://not a url", null, null, null, "server address")]
        [TestCase("http://immich:2283", -5, null, null, "number of days")]
        [TestCase("http://immich:2283", 0, null, null, "number of days")]
        [TestCase("http://immich:2283", null, "somewhere nice", null, "weather location")]
        [TestCase("http://immich:2283", null, null, "ftp:/x y", "webhook")]
        public async Task UpdateAsync_UnusableAdminInput_IsRejected(string url, int? days, string? latLong, string? webhook, string mentions)
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();

            var settings = service.GetRawSettings();
            var account = settings.AccountsImpl.First();
            account.ImmichServerUrl = url;
            account.ImagesFromDays = days;
            settings.GeneralSettingsImpl!.WeatherLatLong = latLong;
            settings.GeneralSettingsImpl.Webhook = webhook;

            var ex = Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
            Assert.That(ex!.Message, Does.Contain(mentions));
        }

        // REGRESSION: an unreadable key file (permissions changed, a directory, a huge file) made every
        // save fail with a 500 from File.ReadAllText; it reads as "can't be read" instead.
        [Test]
        public void ReadKeyFile_NeverThrows()
        {
            var dir = Path.Combine(Path.GetTempPath(), "kf-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            try
            {
                var good = Path.Combine(dir, "good.key");
                File.WriteAllText(good, "abc123\n");
                Assert.That(SettingsService.ReadKeyFile(good), Is.EqualTo("abc123"));

                var big = Path.Combine(dir, "big.key");
                File.WriteAllText(big, new string('x', 5000));
                Assert.That(SettingsService.ReadKeyFile(big), Is.Null);

                Assert.That(SettingsService.ReadKeyFile(dir), Is.Null);
                Assert.That(SettingsService.ReadKeyFile(Path.Combine(dir, "gone.key")), Is.Null);

                if (!OperatingSystem.IsWindows())
                {
                    var locked = Path.Combine(dir, "locked.key");
                    File.WriteAllText(locked, "abc123");
                    File.SetUnixFileMode(locked, UnixFileMode.None);
                    // Root can read anything; elsewhere the read is refused and must come back null.
                    if (Environment.UserName != "root")
                        Assert.That(SettingsService.ReadKeyFile(locked), Is.Null);
                    File.SetUnixFileMode(locked, UnixFileMode.UserRead | UnixFileMode.UserWrite);
                }
            }
            finally
            {
                Directory.Delete(dir, recursive: true);
            }
        }

        // REGRESSION: a key file with more than the key (e.g. /etc/hosts) was saved, and the
        // slideshow rebuild then threw "New-line characters are not allowed in header values".
        [TestCase("abc123", true)]
        [TestCase("abc 123", false)]
        [TestCase("line1\nline2", false)]
        [TestCase("", false)]
        public void IsJustAKey_RefusesMoreThanAKey(string key, bool ok) =>
            Assert.That(SettingsService.IsJustAKey(key), Is.EqualTo(ok));

        // REGRESSION: a colour, text size or icon address of only spaces was stored as-is (the checks
        // skip it as "not set"), and the admin page then refused it on every save.
        [Test]
        public async Task UpdateAsync_WhitespaceOnlyText_IsStoredAsNotSet()
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            var g = settings.GeneralSettingsImpl!;
            g.PrimaryColor = "  ";
            g.BaseFontSize = " ";
            g.WeatherIconUrl = "\t";
            await service.UpdateAsync(settings);
            var saved = service.GetRawSettings().GeneralSettingsImpl!;
            Assert.Multiple(() =>
            {
                Assert.That(saved.PrimaryColor, Is.Null);
                Assert.That(saved.BaseFontSize, Is.Null);
                Assert.That(saved.WeatherIconUrl, Is.Null);
            });
        }

        // REGRESSION: the server saved interval 0, a negative transition, a made-up layout or order,
        // a calendar that isn't a link and two accounts with the same name.
        [TestCase("interval", "“Time on each photo”")]
        [TestCase("transition", "“Change between photos”")]
        [TestCase("layout", "layout")]
        [TestCase("order", "order")]
        [TestCase("calendar", "isn’t a link")]
        [TestCase("font", "text size")]
        [TestCase("names", "Two accounts are called")]
        [TestCase("rating", "minimum rating")]
        public async Task UpdateAsync_OutOfRangeGeneralValues_AreRejected(string what, string mentions)
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();

            var settings = service.GetRawSettings();
            var g = settings.GeneralSettingsImpl!;
            switch (what)
            {
                case "interval": g.Interval = 0; break;
                case "transition": g.TransitionDuration = -3; break;
                case "layout": g.Layout = "bogus"; break;
                case "order": g.SlideshowOrder = "nope"; break;
                case "calendar": g.Webcalendars = ["not a url"]; break;
                case "font": g.BaseFontSize = "huge"; break;
                case "rating": settings.AccountsImpl.First().Rating = 9; break;
                case "names":
                    var first = settings.AccountsImpl.First();
                    first.Name = "Family";
                    settings.AccountsImpl = [first, new() { Name = "family", ImmichServerUrl = "http://immich:2283", ApiKey = "k2" }];
                    break;
            }

            var ex = Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
            Assert.That(ex!.Message, Does.Contain(mentions));
        }

        // REGRESSION: a config that worked (a value typed by hand years ago) couldn't be edited any
        // more: every save was refused for a setting it didn't touch.
        [Test]
        public async Task UpdateAsync_UnusualSavedValues_DontBlockOtherChanges()
        {
            WriteSettingsJson("""
                {
                    "General": { "Interval": 0, "TransitionDuration": -1, "Layout": "Splitview", "Style": "glass", "Language": "xx",
                                 "BaseFontSize": "huge", "PrimaryColor": "nope", "ClockFormat": "Hello", "Webhook": "hook",
                                 "WeatherLatLong": "home", "WeatherIconUrl": "/icons/{IconId}.png", "UnitSystem": "standard",
                                 "Webcalendars": [ "not a link", "https://a.example/x.ics", "webcal://a.example/x.ics" ] },
                    "Accounts": [
                        { "ImmichServerUrl": "immich", "ApiKey": "k", "Rating": 9, "ImagesFromDays": 0, "Name": "Family",
                          "ImagesFromDate": "2024-02-01", "ImagesUntilDate": "2024-01-01" },
                        { "ImmichServerUrl": "http://immich:2283", "ApiKey": "k2", "Name": "family" } ]
                }
                """);
            var service = CreateService();
            await service.InitializeAsync();

            var settings = service.GetSettingsForAdmin();
            settings.GeneralSettingsImpl!.ShowClock = false;
            settings.AccountsImpl = settings.AccountsImpl.Reverse().ToList();
            await service.UpdateAsync(settings);
            Assert.That(service.Current.GeneralSettings.ShowClock, Is.False);

            // Changing one of them still has to be to something usable.
            settings = service.GetSettingsForAdmin();
            settings.GeneralSettingsImpl!.BaseFontSize = "enormous";
            Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
        }

        // "Read again for every request" (PooledImmichFrameLogic) is a value, not a mistake.
        [Test]
        public async Task UpdateAsync_RefreshIntervalOfZero_IsAccepted()
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            settings.GeneralSettingsImpl!.RefreshAlbumPeopleInterval = 0;
            await service.UpdateAsync(settings);
            Assert.That(service.Current.GeneralSettings.RefreshAlbumPeopleInterval, Is.Zero);
        }

        // A key file that went away mustn't stop other settings from being saved, nor take the
        // running account down with them; and once it's back with another key, that key is used.
        [Test]
        public async Task UpdateAsync_KeyFileGone_StillSavesTheRest_AndKeepsTheAccountRunning()
        {
            var keyFile = Path.Combine(_configDir, "immich.key");
            File.WriteAllText(keyFile, "file-key");
            WriteSettingsJson($$"""
                { "General": {}, "Accounts": [ { "ImmichServerUrl": "http://immich.local", "ApiKeyFile": "{{keyFile}}" } ] }
                """);
            var service = CreateService();
            await service.InitializeAsync();
            File.Delete(keyFile);
            var accountsChanged = new List<bool>();
            service.SettingsChanged += (_, e) => accountsChanged.Add(e.AccountsChanged);

            var settings = service.GetSettingsForAdmin();
            settings.GeneralSettingsImpl!.ShowClock = false;
            await service.UpdateAsync(settings);
            Assert.That(service.Current.Accounts.Single().ApiKey, Is.EqualTo("file-key"));

            File.WriteAllText(keyFile, "new-key");
            settings.GeneralSettingsImpl.ShowClock = true;
            await service.UpdateAsync(settings);
            Assert.That(service.Current.Accounts.Single().ApiKey, Is.EqualTo("new-key"));
            Assert.That(accountsChanged, Is.EqualTo(new[] { false, true }));
        }

        [Test]
        public async Task UpdateAsync_WebcalAndUsualValues_AreAccepted()
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();

            var settings = service.GetRawSettings();
            var g = settings.GeneralSettingsImpl!;
            g.Webcalendars = ["webcal://example.com/family.ics", "https://example.com/school.ics"];
            g.BaseFontSize = "17px";
            g.TransitionDuration = 1.5;
            g.Language = "pt";

            await service.UpdateAsync(settings);
            Assert.That(service.GetRawSettings().GeneralSettingsImpl!.Webcalendars, Has.Count.EqualTo(2));
        }

        // Docker service names have underscores (http://immich_server:2283): those must save.
        [TestCase("http://immich_server:2283")]
        [TestCase("https://immich.example.com")]
        [TestCase("http://192.168.1.162:2283")]
        public async Task UpdateAsync_UsualServerAddresses_AreAccepted(string url)
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();

            var settings = service.GetRawSettings();
            settings.AccountsImpl.First().ImmichServerUrl = url;

            await service.UpdateAsync(settings);
            Assert.That(service.GetRawSettings().AccountsImpl.First().ImmichServerUrl, Is.EqualTo(url));
        }

        // REGRESSION: a missing key file came back as the raw .NET exception text.
        [Test]
        public async Task UpdateAsync_MissingKeyFile_SaysSoPlainly()
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();

            var settings = service.GetRawSettings();
            var account = settings.AccountsImpl.First();
            account.ApiKey = "";
            account.ApiKeyFile = "/no/such/dir/key";

            var ex = Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
            Assert.That(ex!.Message, Does.Contain("there’s no key file at /no/such/dir/key"));
        }

        // REGRESSION: "Hello" saved as the clock format and the frame went blank.
        [TestCase("HH:mm", true)]
        [TestCase("eee, MMM d", true)]
        [TestCase("h:mm a", true)]
        [TestCase("d 'de' MMMM", true)]
        [TestCase("HH 'o''clock'", true)]
        [TestCase("DDD", true)]
        // What date-fns 4 itself returned for each (probed with node), so the two can't drift.
        [TestCase("HH:mm z", true)]
        [TestCase("Do", true)]
        [TestCase("yo", true)]
        [TestCase("Y", true)]
        [TestCase("PPpp", true)]
        [TestCase("HH:mm o", false)]
        [TestCase("D", false)]
        [TestCase("U", false)]
        [TestCase("Hello", false)]
        [TestCase("HH:mm \u00e9", true)]
        [TestCase("yyyy-MM-dd'T", true)] // date-fns reads an unclosed quote to the end
        [TestCase("YYYY", false)]
        [TestCase("DD.MM", false)]
        public void IsDateFnsPattern_MatchesWhatDateFnsReads(string pattern, bool expected) =>
            Assert.That(SettingsService.IsDateFnsPattern(pattern), Is.EqualTo(expected));

        // The same table as the page's shared rules tests.
        [TestCase("17px", true)]
        [TestCase("1.5rem", true)]
        [TestCase("110%", true)]
        [TestCase("17px\u000a", false)]
        [TestCase("\u0661\u0667px", false)]
        [TestCase("17 px", false)]
        [TestCase("large", true)]
        [TestCase("1.5vw", true)]
        [TestCase(".9em", true)]
        [TestCase("12PT", true)]
        [TestCase("clamp(14px, 1.2vw, 24px)", true)]
        [TestCase("huge", false)]
        [TestCase("17", false)]
        [TestCase("17px; color: red", false)]
        public void IsTextSize_MatchesThePage(string value, bool expected) =>
            Assert.That(SettingsService.IsTextSize(value), Is.EqualTo(expected));

        // The same table as the page's shared rules tests.
        [TestCase("pt", true)]
        [TestCase("ptBR", true)]
        [TestCase("pt-BR", true)]
        [TestCase("sr-Latn", true)]
        [TestCase("en", true)]
        [TestCase("-en-", false)]
        [TestCase("sr-La-tn", false)]
        [TestCase("pt-", false)]
        [TestCase("xx", false)]
        [TestCase("zh_cn", true)]
        [TestCase("pt_br", true)]
        [TestCase("zh-cn", true)]
        [TestCase("cz", true)]
        [TestCase("pt_xx", false)]
        public void IsLanguage_MatchesThePage(string value, bool expected) =>
            Assert.That(SettingsService.IsLanguage(value), Is.EqualTo(expected));

        // The same table as the page's shared rules tests.
        [TestCase("#fff", true)]
        [TestCase("#F5DEB3", true)]
        [TestCase("rgb(1,2,3)", true)]
        [TestCase("RGBA(1,2,3,0.5)", true)]
        [TestCase("black", true)]
        [TestCase("Black", true)]
        [TestCase("blac\u212a", false)]
        [TestCase("oklch(70% 0.1 200)", true)]
        [TestCase("url(x)", false)]
        [TestCase(" #fff", false)]
        [TestCase("#fff\u000a", false)]
        [TestCase("bogus", false)]
        public void IsColour_MatchesThePage(string value, bool expected) =>
            Assert.That(SettingsService.IsColour(value), Is.EqualTo(expected));

        // The same table as the page's shared rules tests.
        [TestCase("38.72,-9.14", true)]
        [TestCase("38.72, -9.14", true)]
        [TestCase("38.72,\u0009-9.14", true)]
        [TestCase("91,0", false)]
        [TestCase("\u0663\u0668,9", false)]
        [TestCase("38.72,-9.14\u000a", false)]
        [TestCase("1e1,2", false)]
        public void IsLatLong_MatchesThePage(string value, bool expected) =>
            Assert.That(SettingsService.IsLatLong(value), Is.EqualTo(expected));

        // The same table as the page's cleanName tests. REGRESSION: tag characters outside the
        // basic plane survived a UTF-16-unit strip; then the zero-width joiner was stripped too,
        // breaking 👨‍👩‍👧 apart and Persian letter shaping.
        [TestCase("Family\U000E0001", "Family")]
        [TestCase("\u200b", "")]
        [TestCase(" Fam\u200bily ", "Family")]
        [TestCase("Family \U0001F468\u200d\U0001F469\u200d\U0001F467", "Family \U0001F468\u200d\U0001F469\u200d\U0001F467")]
        [TestCase("\u0645\u200c\u06cc", "\u0645\u200c\u06cc")]
        [TestCase("\U0001F3F4\U000E0067\U000E0062\U000E0065\U000E006E\U000E0067\U000E007F", "\U0001F3F4\U000E0067\U000E0062\U000E0065\U000E006E\U000E0067\U000E007F")]
        [TestCase("\u202eGrandma\u202c", "Grandma")]
        [TestCase("Av\u00ado", "Avo")]
        public void CleanName_DropsInvisibleCharacters(string name, string clean) =>
            Assert.That(SettingsService.CleanName(name), Is.EqualTo(clean));

        // The same table as the page's nameKey tests.
        [TestCase("Family", "family", true)]
        [TestCase("Fam\u200bily", "Family", true)]
        [TestCase("\uff26\uff21\uff2d\uff29\uff2c\uff39", "family", true)]
        [TestCase(" Family ", "Family", true)]
        [TestCase("Family", "Grandma", false)]
        [TestCase("Av\u00f3", "Avo", false)]
        public void NameKey_MatchesThePage(string a, string b, bool same) =>
            Assert.That(SettingsService.NameKey(a) == SettingsService.NameKey(b), Is.EqualTo(same));

        // The same table as the page's isWebLink tests: page and server must agree.
        [TestCase("http://immich:2283", true)]
        [TestCase("https://immich.laginha.pt", true)]
        [TestCase("http://192.168.1.162:2283/", true)]
        [TestCase("http://[::1]:2283", true)]
        [TestCase("https://example.com/hook?x=1#y", true)]
        [TestCase("http://immich_server:2283", true)]
        [TestCase("https://user:pw@example.com/a", true)]
        [TestCase("http//192.168.1.10:2283", false)]
        [TestCase("http:/x", false)]
        [TestCase("http:x", false)]
        [TestCase("https:\\\\x\\y", false)]
        [TestCase("http://./", false)]
        [TestCase("http://imm%69ch/", false)]
        [TestCase("http://:80/hook", false)]
        [TestCase("ftp://x", false)]
        [TestCase("http://x:99999", false)]
        [TestCase("http://ex ample.com", false)]
        [TestCase("http://a..b", false)]
        [TestCase(" http://x", false)]
        [TestCase("http://x/a b", false)]
        [TestCase("http://[1]", false)]
        [TestCase("http://[::::]", false)]
        [TestCase("http://[1.2.3.4]", false)]
        [TestCase("http://x/\ufeff", false)]
        [TestCase("http://x/\u0085", false)]
        [TestCase("http://[::1]/", true)]
        [TestCase("http://\u212aodak/hook", false)]
        [TestCase("HTTP://immich:2283", true)]
        public void IsWebLink_MatchesThePage(string address, bool expected) =>
            Assert.That(SettingsService.IsWebLink(address), Is.EqualTo(expected));

        // REGRESSION: the server accepted "bogus" as a colour and "xx" as a language, which the
        // page then refused, blocking every save.
        [TestCase("#f5deb3", true)]
        [TestCase("white", true)]
        [TestCase("rgb(0, 0, 0)", true)]
        [TestCase("bogus", false)]
        public void IsColour_AgreesWithThePage(string value, bool expected) =>
            Assert.That(SettingsService.IsColour(value), Is.EqualTo(expected));

        [Test]
        public async Task UpdateAsync_UnknownLanguage_IsRejected()
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            settings.GeneralSettingsImpl!.Language = "xx";
            Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
            settings.GeneralSettingsImpl.Language = "pt-BR";
            await service.UpdateAsync(settings);
        }

        [TestCase("38.72,-9.14", true)]
        [TestCase("38.72, -9.14", true)]
        [TestCase("+38.7, -9.1", true)]
        [TestCase("1e1,2", false)]
        [TestCase("91,0", false)]
        [TestCase("somewhere", false)]
        public void IsLatLong_AcceptsOnlyCoordinates(string value, bool expected) =>
            Assert.That(SettingsService.IsLatLong(value), Is.EqualTo(expected));

        [Test]
        public async Task TryClaimSetupAsync_OnlyFirstConcurrentClaimWins()
        {
            var service = CreateService();
            await service.InitializeAsync();

            // Mirrors AdminAuthService.SetupRequired: no password anywhere yet.
            bool SetupRequired() => string.IsNullOrWhiteSpace(service.Current.GeneralSettings.AdminPassword)
                && service.IsUnconfigured;

            var results = await Task.WhenAll(
                Enumerable.Range(0, 8).Select(i => Task.Run(() => service.TryClaimSetupAsync($"password-{i}", SetupRequired))));

            Assert.Multiple(() =>
            {
                Assert.That(results.Count(r => r == SetupResult.Claimed), Is.EqualTo(1));
                Assert.That(results.Count(r => r == SetupResult.AlreadyClaimed), Is.EqualTo(7));
                Assert.That(service.Current.GeneralSettings.AdminPassword, Does.StartWith("password-"));
                Assert.That(service.IsUnconfigured, Is.False);
            });
        }

        private class TestDbContextFactory(DbContextOptions<SettingsDbContext> _options) : IDbContextFactory<SettingsDbContext>
        {
            public SettingsDbContext CreateDbContext() => new(_options);
        }

        // Keys never go back to the browser: the page gets placeholders, and saving them keeps the keys.
        [Test]
        public async Task GetSettingsForAdmin_ReplacesKeysWithPlaceholders()
        {
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            settings.GeneralSettingsImpl!.WeatherApiKey = "weather-secret";
            settings.AccountsImpl = new List<ServerAccountSettings>
            {
                new() { Name = "Family", ImmichServerUrl = "http://immich.local", ApiKey = "key-family" },
                new() { Name = "Grandma", ImmichServerUrl = "http://immich.local", ApiKey = "key-grandma" }
            };
            await service.UpdateAsync(settings);

            var forAdmin = service.GetSettingsForAdmin();
            var json = System.Text.Json.JsonSerializer.Serialize(forAdmin);
            Assert.Multiple(() =>
            {
                Assert.That(json, Does.Not.Contain("key-family").And.Not.Contain("key-grandma").And.Not.Contain("weather-secret"));
                Assert.That(forAdmin.AccountsImpl.First().ApiKey, Does.StartWith(SettingsService.SavedKeyPrefix));
                Assert.That(forAdmin.GeneralSettingsImpl!.WeatherApiKey, Does.StartWith(SettingsService.SavedKeyPrefix));
                Assert.That(service.ResolveSavedKeyFor(forAdmin.AccountsImpl.ElementAt(1).ApiKey, "http://immich.local"), Is.EqualTo("key-grandma"));
                Assert.That(service.ResolveSavedKeyFor("typed-key", "http://immich.local"), Is.EqualTo("typed-key"));
            });
        }

        [Test]
        public async Task UpdateAsync_PlaceholdersKeepTheirKeys_EvenReordered()
        {
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            settings.AccountsImpl = new List<ServerAccountSettings>
            {
                new() { Name = "Family", ImmichServerUrl = "http://immich.local", ApiKey = "key-family" },
                new() { Name = "Grandma", ImmichServerUrl = "http://other.local", ApiKey = "key-grandma" }
            };
            await service.UpdateAsync(settings);

            // The page sends back what it got, with the accounts swapped and one renamed and moved.
            var edited = service.GetSettingsForAdmin();
            edited.AccountsImpl = edited.AccountsImpl.Reverse().ToList();
            edited.AccountsImpl.First().Name = "Granny";
            edited.AccountsImpl.First().ImmichServerUrl = "http://moved.local";
            await service.UpdateAsync(edited);

            var raw = service.GetRawSettings();
            Assert.Multiple(() =>
            {
                Assert.That(raw.AccountsImpl.First().Name, Is.EqualTo("Granny"));
                Assert.That(raw.AccountsImpl.First().ApiKey, Is.EqualTo("key-grandma"));
                Assert.That(raw.AccountsImpl.ElementAt(1).ApiKey, Is.EqualTo("key-family"));
            });
        }

        [Test]
        public async Task UpdateAsync_AnUnknownPlaceholder_IsRefused()
        {
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            settings.AccountsImpl = new List<ServerAccountSettings>
            {
                new() { Name = "Family", ImmichServerUrl = "http://immich.local", ApiKey = SettingsService.SavedKeyPrefix + "0000000000000000" }
            };

            var ex = Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
            Assert.That(ex!.Message, Does.Contain("Family").And.Contain("Reload the page"));
        }
        // Undo sends back the page's earlier document: a removed account's placeholder must still
        // find its key, which only the kept history holds by then.
        [Test]
        public async Task UpdateAsync_PlaceholderOfARemovedAccount_ResolvesFromHistory()
        {
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            settings.GeneralSettingsImpl!.WeatherApiKey = "weather-old";
            settings.AccountsImpl = new List<ServerAccountSettings>
            {
                new() { Name = "Family", ImmichServerUrl = "http://immich.local", ApiKey = "key-family" },
                new() { Name = "Grandma", ImmichServerUrl = "http://immich.local", ApiKey = "key-grandma" }
            };
            await service.UpdateAsync(settings);
            var before = service.GetSettingsForAdmin();

            var removed = service.GetSettingsForAdmin();
            removed.AccountsImpl = removed.AccountsImpl.Take(1).ToList();
            removed.GeneralSettingsImpl!.WeatherApiKey = "weather-new";
            await service.UpdateAsync(removed);

            await service.UpdateAsync(before);

            var raw = service.GetRawSettings();
            Assert.Multiple(() =>
            {
                Assert.That(raw.AccountsImpl.Select(a => a.ApiKey), Is.EqualTo(new[] { "key-family", "key-grandma" }));
                Assert.That(raw.GeneralSettingsImpl!.WeatherApiKey, Is.EqualTo("weather-old"));
            });
        }

        // A connection test or lookup never sends a saved key to an address the request names.
        [Test]
        public async Task ResolveSavedKeyFor_OnlyResolvesOnTheOwningServer()
        {
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            settings.GeneralSettingsImpl!.WeatherApiKey = "weather-secret";
            settings.AccountsImpl = new List<ServerAccountSettings>
            {
                new() { Name = "Family", ImmichServerUrl = "http://immich.local:2283", ApiKey = "key-family" }
            };
            await service.UpdateAsync(settings);
            var forAdmin = service.GetSettingsForAdmin();
            var immichPlaceholder = forAdmin.AccountsImpl.Single().ApiKey;
            var weatherPlaceholder = forAdmin.GeneralSettingsImpl!.WeatherApiKey;

            Assert.Multiple(() =>
            {
                Assert.That(service.ResolveSavedKeyFor(immichPlaceholder, "HTTP://immich.local:2283/"), Is.EqualTo("key-family"));
                Assert.That(service.ResolveSavedKeyFor(immichPlaceholder, "https://attacker.example"), Is.Null);
                Assert.That(service.ResolveSavedKeyFor(weatherPlaceholder, "http://immich.local:2283"), Is.Null);
                Assert.That(service.ResolveSavedWeatherKey(weatherPlaceholder), Is.EqualTo("weather-secret"));
                Assert.That(service.ResolveSavedWeatherKey(immichPlaceholder), Is.Null);
            });
        }

        // The admin page numbers accounts as the raw settings list them, safe mode or not.
        [Test]
        public async Task AdminAccount_FollowsThePagesNumbering()
        {
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            settings.AccountsImpl = new List<ServerAccountSettings>
            {
                new() { Name = "Family", ImmichServerUrl = "http://immich.local", ApiKey = "key-family" },
                new() { Name = "Grandma", ImmichServerUrl = "http://other.local", ApiKey = "key-grandma" }
            };
            await service.UpdateAsync(settings);

            Assert.Multiple(() =>
            {
                Assert.That(service.AdminAccount(1), Is.EqualTo(("http://other.local", "key-grandma")));
                Assert.That(service.AdminAccount(2), Is.Null);
                Assert.That(service.AdminAccount(-1), Is.Null);
            });
        }
    }
}
