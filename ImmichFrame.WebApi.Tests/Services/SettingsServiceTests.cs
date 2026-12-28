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

        // The example says "like" and writes west with a real minus (U+2212), as the admin page
        // does; the stored value keeps the plain hyphen (IsLatLong_AcceptsOnlyCoordinates).
        [Test]
        public async Task UpdateAsync_BadWeatherLocation_GivesAnExampleWithARealMinus()
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            settings.GeneralSettingsImpl!.WeatherLatLong = "somewhere nice";

            var ex = Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
            Assert.That(ex!.Message, Is.EqualTo("The weather location must be latitude, longitude, like 45.51, \u221273.57."));
        }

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

        // REGRESSION: "Show events for" saved 0 to 365 days, but the frame shows 1 to 31, so a saved
        // 0 or 90 silently showed something else.
        [TestCase(0, false)]
        [TestCase(1, true)]
        [TestCase(31, true)]
        [TestCase(32, false)]
        [TestCase(365, false)]
        public async Task UpdateAsync_CalendarDays_AreTheFramesOneTo31(int days, bool accepted)
        {
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            settings.GeneralSettingsImpl!.CalendarDaysAhead = days;

            if (accepted)
            {
                await service.UpdateAsync(settings);
                Assert.That(service.GetRawSettings().GeneralSettingsImpl!.CalendarDaysAhead, Is.EqualTo(days));
            }
            else
            {
                var ex = Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
                Assert.That(ex!.Message, Is.EqualTo("“Show events for” must be a whole number of days from 1 to 31."));
            }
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
                                 "CalendarDaysAhead": 60,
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
            // Nor stop an older version from coming back.
            await service.RestoreAsync(1);
            Assert.That(service.Current.GeneralSettings.ShowClock, Is.True);
            Assert.That(service.Current.Accounts.Single().ApiKey, Is.EqualTo("file-key"));

            File.WriteAllText(keyFile, "new-key");
            settings.GeneralSettingsImpl.ShowClock = true;
            await service.UpdateAsync(settings);
            Assert.That(service.Current.Accounts.Single().ApiKey, Is.EqualTo("new-key"));
            Assert.That(accountsChanged, Is.EqualTo(new[] { false, false, true }));
        }

        // The account itself still needs a key file that can be read when its connection changes.
        [Test]
        public async Task UpdateAsync_KeyFileGone_AndANewAddress_IsRefusedByName()
        {
            var keyFile = Path.Combine(_configDir, "immich.key");
            File.WriteAllText(keyFile, "file-key");
            WriteSettingsJson($$"""
                { "General": {}, "Accounts": [ { "Name": "Family", "ImmichServerUrl": "http://immich.local", "ApiKeyFile": "{{keyFile}}" } ] }
                """);
            var service = CreateService();
            await service.InitializeAsync();
            File.Delete(keyFile);

            var settings = service.GetSettingsForAdmin();
            settings.AccountsImpl.Single().ImmichServerUrl = "http://other.local";
            var refused = Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
            Assert.That(refused!.Message, Does.StartWith("Family: ImmichFrame can’t read the key file."));
        }

        // A key file set in the config file may be anywhere; the admin page adds no other from there.
        [Test]
        public async Task UpdateAsync_KeyFileInAnotherFolder_OnlyWhenAnAccountAlreadyHasIt()
        {
            var mounted = _configDir + "-mounted.key";
            var other = _configDir + "-other.key";
            File.WriteAllText(mounted, "file-key");
            File.WriteAllText(other, "someone-elses-secret");
            try
            {
                WriteSettingsJson($$"""
                    { "General": {}, "Accounts": [ { "Name": "Family", "ImmichServerUrl": "http://immich.local", "ApiKeyFile": "{{mounted}}" } ] }
                    """);
                var service = CreateService();
                await service.InitializeAsync();

                var settings = service.GetSettingsForAdmin();
                settings.AccountsImpl.Single().ImmichServerUrl = "http://moved.local";
                await service.UpdateAsync(settings);
                Assert.That(service.Current.Accounts.Single().ApiKey, Is.EqualTo("file-key"));

                settings.AccountsImpl.Single().ApiKeyFile = other;
                var refused = Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
                Assert.That(refused!.Message, Is.EqualTo("Family: " + ImmichFrame.WebApi.Helpers.KeyFile.Problem));

                // Undo: a key file an account had until the last save.
                settings.AccountsImpl.Single().ApiKeyFile = null;
                settings.AccountsImpl.Single().ApiKey = "typed-key";
                await service.UpdateAsync(settings);
                settings.AccountsImpl.Single().ApiKeyFile = mounted;
                settings.AccountsImpl.Single().ApiKey = "";
                await service.UpdateAsync(settings);
                Assert.That(service.Current.Accounts.Single().ApiKey, Is.EqualTo("file-key"));
            }
            finally
            {
                File.Delete(mounted);
                File.Delete(other);
            }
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
        [TestCase("http://192.168.1.20:2283")]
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

        // REGRESSION: a missing key file came back as the raw .NET exception text, and later as
        // "there's no key file at …", which told anyone with the admin password which files exist.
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
            Assert.That(ex!.Message, Does.EndWith(ImmichFrame.WebApi.Helpers.KeyFile.Problem).And.Not.Contain("/no/such/dir"));
        }

        private sealed class LogLines : ILoggerProvider
        {
            public List<(LogLevel Level, string Text)> Lines { get; } = new();
            public ILogger CreateLogger(string categoryName) => new Logger(this);
            public void Dispose() { }

            private sealed class Logger(LogLines owner) : ILogger
            {
                public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
                public bool IsEnabled(LogLevel logLevel) => true;
                public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
                    Func<TState, Exception?, string> formatter)
                {
                    lock (owner.Lines) owner.Lines.Add((logLevel, formatter(state, exception)));
                }
            }
        }

        private LogLines CaptureLogs()
        {
            var lines = new LogLines();
            _loggerFactory.Dispose();
            _loggerFactory = LoggerFactory.Create(builder => builder.AddProvider(lines).SetMinimumLevel(LogLevel.Trace));
            return lines;
        }

        // REGRESSION: the admin page rightly says only "can't read the key file", but the
        // server log said no more, so whoever runs the server couldn't tell which account or file.
        [Test]
        public async Task UpdateAsync_MissingKeyFile_LogsTheAccountAndFile()
        {
            var logs = CaptureLogs();
            WriteSettingsJson(ValidV2Json);
            var service = CreateService();
            await service.InitializeAsync();

            var settings = service.GetRawSettings();
            var account = settings.AccountsImpl.First();
            account.Name = "Family";
            account.ApiKey = "";
            account.ApiKeyFile = "/no/such/dir/family.key";

            Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
            Assert.That(logs.Lines, Has.Some.Matches<(LogLevel Level, string Text)>(l =>
                l.Level == LogLevel.Warning && l.Text.Contains("Family") && l.Text.Contains("/no/such/dir/family.key")));
        }

        // REGRESSION: at startup an unreadable key file was logged as "…on one line.. Starting
        // with the valid subset", without the account or the file.
        [Test]
        public async Task Startup_UnreadableKeyFile_LogsTheAccountAndFile_WithoutADoublePeriod()
        {
            var logs = CaptureLogs();
            WriteSettingsJson("""
                {
                    "General": { "Interval": 10, "AuthenticationSecret": "secret" },
                    "Accounts": [
                        { "Name": "Family", "ImmichServerUrl": "http://immich.local", "ApiKeyFile": "/no/such/dir/family.key" },
                        { "ImmichServerUrl": "http://immich-two.local", "ApiKey": "key123" }
                    ]
                }
                """);
            var service = CreateService();
            await service.InitializeAsync();

            Assert.Multiple(() =>
            {
                Assert.That(logs.Lines, Has.Some.Matches<(LogLevel Level, string Text)>(l =>
                    l.Text.Contains("Skipping account Family") && l.Text.Contains("/no/such/dir/family.key")));
                Assert.That(logs.Lines.Select(l => l.Text), Has.None.Contains(".."));
                Assert.That(service.Current.Accounts.Count(), Is.EqualTo(1));
            });
        }

        // A short password saved before the minimum existed (or sent back unchanged by the page)
        // must not block other saves; only a new password is checked.
        [Test]
        public async Task UpdateAsync_OnlyANewAdminPasswordIsChecked()
        {
            WriteSettingsJson("""
                {
                    "General": { "Interval": 10, "AdminPassword": "old" },
                    "Accounts": [ { "ImmichServerUrl": "http://immich.local", "ApiKey": "key123" } ]
                }
                """);
            var service = CreateService();
            await service.InitializeAsync();

            var unchanged = service.GetRawSettings();
            unchanged.GeneralSettingsImpl!.Interval = 20;
            await service.UpdateAsync(unchanged);

            var shorter = service.GetRawSettings();
            shorter.GeneralSettingsImpl!.AdminPassword = "new";
            var ex = Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(shorter));

            var longer = service.GetRawSettings();
            longer.GeneralSettingsImpl!.AdminPassword = "long-enough";
            await service.UpdateAsync(longer);

            Assert.Multiple(() =>
            {
                Assert.That(ex!.Message, Is.EqualTo(SettingsService.AdminPasswordTooShortChangeMessage));
                Assert.That(service.Current.GeneralSettings.AdminPassword, Is.EqualTo("long-enough"));
            });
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
        [TestCase(" #fff", false)]
        [TestCase("#fff\u000a", false)]
        [TestCase("oklch(70% 0.1 200)", true)]
        [TestCase("url(x)", false)]
        [TestCase("bogus", false)]
        public void IsColour_MatchesThePage(string value, bool expected) =>
            Assert.That(SettingsService.IsColour(value), Is.EqualTo(expected));

        // The same table as the page's shared rules tests.
        [TestCase("45.51,-73.57", true)]
        [TestCase("45.51, -73.57", true)]
        [TestCase("45.51,\u0009-73.57", true)]
        [TestCase("91,0", false)]
        [TestCase("\u0663\u0668,9", false)]
        [TestCase("45.51,-73.57\u000a", false)]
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
        [TestCase("https://immich.example.com", true)]
        [TestCase("http://192.168.1.20:2283/", true)]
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

        [TestCase("45.51,-73.57", true)]
        [TestCase("45.51, -73.57", true)]
        [TestCase("+45.5, -73.6", true)]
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

        /// <summary>Fails the history trim (the query for versions past the limit), and only that.</summary>
        private sealed class FailingTrim : Microsoft.EntityFrameworkCore.Diagnostics.DbCommandInterceptor
        {
            public bool On { get; set; }

            public override ValueTask<Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader>> ReaderExecutingAsync(
                System.Data.Common.DbCommand command, Microsoft.EntityFrameworkCore.Diagnostics.CommandEventData eventData,
                Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader> result, CancellationToken cancellationToken = default)
            {
                if (On && command.CommandText.Contains("\"SettingsHistory\"") && command.CommandText.Contains("OFFSET"))
                    throw new InvalidOperationException("made-up trim failure");
                return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
            }
        }

        // REGRESSION: the history trim ran between the save and the switch to the new settings, so
        // a trim that failed left the old settings served (and the old version) although the new
        // ones were committed. The switch comes first; the trim is best effort.
        [Test]
        public async Task UpdateAsync_ATrimThatFails_StillServesTheSavedSettings()
        {
            WriteSettingsJson(ValidV2Json);
            var trim = new FailingTrim();
            var options = new DbContextOptionsBuilder<SettingsDbContext>()
                .UseSqlite($"Data Source={Path.Combine(_configDir, "immichframe.db")}")
                .AddInterceptors(trim)
                .Options;
            var service = new SettingsService(new TestDbContextFactory(options), new ConfigLoader(_loggerFactory.CreateLogger<ConfigLoader>()),
                _loggerFactory.CreateLogger<SettingsService>(), new SettingsServiceOptions(_configDir));
            await service.InitializeAsync();
            var before = service.CurrentVersion;
            var settings = service.GetRawSettings();
            settings.GeneralSettingsImpl!.Interval = 42;
            trim.On = true;

            var saved = await service.UpdateAsync(settings);

            var reloaded = CreateService();
            await reloaded.InitializeAsync();
            Assert.Multiple(() =>
            {
                Assert.That(saved.Version, Is.EqualTo(before + 1));
                Assert.That(service.CurrentVersion, Is.EqualTo(before + 1));
                Assert.That(service.GetRawSettings().GeneralSettingsImpl!.Interval, Is.EqualTo(42));
                Assert.That(service.GetSettingsForAdmin().GeneralSettingsImpl!.Interval, Is.EqualTo(42));
                Assert.That(reloaded.GetRawSettings().GeneralSettingsImpl!.Interval, Is.EqualTo(42), "committed");
            });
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
            Assert.Multiple(async () =>
            {
                Assert.That(json, Does.Not.Contain("key-family").And.Not.Contain("key-grandma").And.Not.Contain("weather-secret"));
                Assert.That(forAdmin.AccountsImpl.First().ApiKey, Does.StartWith(SettingsService.SavedKeyPrefix));
                Assert.That(forAdmin.GeneralSettingsImpl!.WeatherApiKey, Does.StartWith(SettingsService.SavedKeyPrefix));
                Assert.That(await service.ResolveAccountKeyAsync(forAdmin.AccountsImpl.ElementAt(1).ApiKey, "http://immich.local"), Is.EqualTo("key-grandma"));
                Assert.That(await service.ResolveAccountKeyAsync("typed-key", "http://anywhere.example"), Is.EqualTo("typed-key"));
                Assert.That(await service.ResolveWeatherKeyAsync(forAdmin.GeneralSettingsImpl!.WeatherApiKey), Is.EqualTo("weather-secret"));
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

            // The page sends back what it got, with the accounts swapped and one renamed (its
            // address written differently, as the same server).
            var edited = service.GetSettingsForAdmin();
            edited.AccountsImpl = edited.AccountsImpl.Reverse().ToList();
            edited.AccountsImpl.First().Name = "Granny";
            edited.AccountsImpl.First().ImmichServerUrl = "HTTP://Other.local:80/";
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

        private async Task<SettingsService> ServiceWithTwoServers()
        {
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            settings.GeneralSettingsImpl!.WeatherApiKey = "weather-secret";
            settings.AccountsImpl = new List<ServerAccountSettings>
            {
                new() { Name = "Family", ImmichServerUrl = "http://immich.local", ApiKey = "key-family" },
                new() { Name = "Grandma", ImmichServerUrl = "http://other.local", ApiKey = "key-grandma" }
            };
            await service.UpdateAsync(settings);
            return service;
        }

        // REGRESSION: a placeholder resolved to its key whatever server address came with it, so
        // changing an account's address (or sending the placeholder with another one) had the frame
        // send a saved key to a server of the sender's choosing.
        [Test]
        public async Task UpdateAsync_PlaceholderWithANewServerAddress_IsRefused()
        {
            var service = await ServiceWithTwoServers();
            var edited = service.GetSettingsForAdmin();
            edited.AccountsImpl.First().ImmichServerUrl = "http://attacker.example";

            var ex = Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(edited));
            Assert.That(ex!.Message, Is.EqualTo("Family: enter the API key again for the new server address."));
            Assert.That(service.GetRawSettings().AccountsImpl.First().ImmichServerUrl, Is.EqualTo("http://immich.local"));
        }

        // REGRESSION: a page loaded before an account was removed elsewhere sent that account's
        // placeholder with its old version, and got a final "saved API key was changed" refusal
        // instead of the conflict that lets it merge with the newer settings.
        [Test]
        public async Task UpdateAsync_FromAnOlderVersion_IsAConflictBeforeItsKeysAreRead()
        {
            var service = await ServiceWithTwoServers();
            var stale = service.GetSettingsForAdmin();
            var loadedAt = service.CurrentVersion;
            var elsewhere = service.GetRawSettings();
            elsewhere.AccountsImpl = elsewhere.AccountsImpl.Skip(1).ToList();
            await service.UpdateAsync(elsewhere);

            stale.GeneralSettingsImpl!.Interval = 30;
            Assert.ThrowsAsync<SettingsConflictException>(() => service.UpdateAsync(stale, loadedAt));
            Assert.That(service.GetRawSettings().AccountsImpl.Count(), Is.EqualTo(1));
        }

        // REGRESSION: removing an account or changing a key couldn't be undone: the server knew a
        // saved key only while it was in use.
        [Test]
        public async Task UpdateAsync_GoingBack_TakesRemovedKeysFromTheHistory()
        {
            var service = await ServiceWithTwoServers();
            var before = service.GetSettingsForAdmin();
            var family = before.AccountsImpl.First();
            var changed = service.GetSettingsForAdmin();
            changed.AccountsImpl = changed.AccountsImpl.Skip(1).ToList();
            changed.AccountsImpl.Single().ApiKey = "new-key-grandma";
            changed.GeneralSettingsImpl!.WeatherApiKey = null;
            await service.UpdateAsync(changed);

            // The page asks for the account's albums and the weather's place before its save is in.
            Assert.Multiple(async () =>
            {
                Assert.That(await service.ResolveAccountKeyAsync(family.ApiKey, family.ImmichServerUrl), Is.EqualTo("key-family"));
                Assert.That(await service.ResolveWeatherKeyAsync(before.GeneralSettingsImpl!.WeatherApiKey), Is.EqualTo("weather-secret"));
                Assert.That(() => service.ResolveAccountKeyAsync(family.ApiKey, "http://attacker.example"),
                    Throws.TypeOf<ImmichFrame.Core.Exceptions.SettingsNotValidException>()
                        .With.Message.EqualTo(SettingsService.KeyForOtherServerMessage));
            });

            await service.UpdateAsync(before);
            Assert.Multiple(() =>
            {
                Assert.That(service.GetRawSettings().AccountsImpl.Select(a => a.ApiKey), Is.EqualTo(new[] { "key-family", "key-grandma" }));
                Assert.That(service.GetRawSettings().GeneralSettingsImpl!.WeatherApiKey, Is.EqualTo("weather-secret"));
            });
        }

        // REGRESSION: the weather key's placeholder could stand for an Immich key and the other way
        // round, sending a key to a service it wasn't meant for.
        [Test]
        public async Task Placeholders_OnlyStandForKeysOfTheirOwnKind()
        {
            var service = await ServiceWithTwoServers();
            var forAdmin = service.GetSettingsForAdmin();
            var familyKey = forAdmin.AccountsImpl.First().ApiKey;
            var weatherKey = forAdmin.GeneralSettingsImpl!.WeatherApiKey!;

            Assert.Multiple(async () =>
            {
                Assert.That(await service.ResolveWeatherKeyAsync(familyKey), Is.Null);
                Assert.That(() => service.ResolveAccountKeyAsync(weatherKey, "http://immich.local"),
                    Throws.TypeOf<ImmichFrame.Core.Exceptions.SettingsNotValidException>());
                Assert.That(() => service.ResolveAccountKeyAsync(familyKey, "http://other.local"),
                    Throws.TypeOf<ImmichFrame.Core.Exceptions.SettingsNotValidException>()
                        .With.Message.EqualTo(SettingsService.KeyForOtherServerMessage));
                Assert.That(() => service.ResolveAccountKeyAsync(SettingsService.SavedKeyPrefix + "0000000000000000", "http://immich.local"),
                    Throws.TypeOf<ImmichFrame.Core.Exceptions.SettingsNotValidException>()
                        .With.Message.EqualTo(SettingsService.KeyChangedMessage));
                Assert.That(await service.ResolveAccountKeyAsync(familyKey, "http://IMMICH.local/"), Is.EqualTo("key-family"));
            });

            var edited = service.GetSettingsForAdmin();
            edited.GeneralSettingsImpl!.WeatherApiKey = familyKey;
            var ex = Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(edited));
            Assert.That(ex!.Message, Is.EqualTo(SettingsService.WeatherKeyChangedMessage));
        }

        [TestCase("http://immich:2283", "HTTP://IMMICH:2283/", true)]
        [TestCase("http://immich", "http://immich:80", true)]
        [TestCase("https://immich.example.com/sub/", "https://immich.example.com/sub", true)]
        [TestCase("http://immich:2283", "http://immich:2284", false)]
        [TestCase("http://immich:2283", "https://immich:2283", false)]
        [TestCase("http://immich", "http://immich.evil", false)]
        [TestCase("http://immich/a", "http://immich/A", false)]
        [TestCase("http://immich", "http://user@immich", false)]
        public void ServerKey_ComparesAddressesAsRequestsUseThem(string a, string b, bool same) =>
            Assert.That(SettingsService.ServerKey(a) == SettingsService.ServerKey(b), Is.EqualTo(same));

        // REGRESSION: the PUT answered with the ETag of whatever version was current once it
        // finished, so of two saves close together both could carry the later one's version.
        [Test]
        public async Task UpdateAsync_ReturnsTheVersionItWrote_EvenForConcurrentSaves()
        {
            var service = CreateService();
            await service.InitializeAsync();
            var start = service.CurrentVersion;
            var saves = Enumerable.Range(0, 8).Select(i =>
            {
                var settings = service.GetRawSettings();
                settings.GeneralSettingsImpl!.Interval = 10 + i;
                return Task.Run(() => service.UpdateAsync(settings));
            }).ToList();
            var results = await Task.WhenAll(saves);

            Assert.Multiple(() =>
            {
                Assert.That(results.Select(r => r.Version), Is.Unique);
                Assert.That(results.Select(r => r.Version).OrderBy(v => v),
                    Is.EqualTo(Enumerable.Range(1, 8).Select(i => start + i)));
                // Each result is the settings that save wrote.
                foreach (var (result, i) in results.Select((r, i) => (r, i)))
                    Assert.That(result.Settings.GeneralSettings.Interval, Is.EqualTo(10 + i));
            });
        }

        // REGRESSION: a typed key with a line break saved, then broke building the slideshow.
        [Test]
        public async Task UpdateAsync_TypedKeyWithALineBreak_IsRefused()
        {
            var service = CreateService();
            await service.InitializeAsync();
            var settings = service.GetRawSettings();
            settings.AccountsImpl = new List<ServerAccountSettings>
            {
                new() { Name = "Family", ImmichServerUrl = "http://immich.local", ApiKey = "abc\ndef" }
            };

            var ex = Assert.ThrowsAsync<ImmichFrame.Core.Exceptions.SettingsNotValidException>(() => service.UpdateAsync(settings));
            Assert.That(ex!.Message, Does.StartWith("Family: an API key has no spaces or line breaks."));
        }
    }
}
