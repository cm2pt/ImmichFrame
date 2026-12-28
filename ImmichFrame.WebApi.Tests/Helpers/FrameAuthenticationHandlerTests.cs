using System.Text.Encodings.Web;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.WebApi.Models;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers
{
    [TestFixture]
    public class FrameAuthenticationHandlerTests
    {
        private sealed class CapturingLoggerProvider : ILoggerProvider
        {
            public readonly List<string> Lines = new();

            public ILogger CreateLogger(string categoryName) => new Logger(this);

            public void Dispose() { }

            private sealed class Logger(CapturingLoggerProvider owner) : ILogger
            {
                public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

                public bool IsEnabled(LogLevel logLevel) => true;

                public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
                {
                    lock (owner.Lines)
                    {
                        owner.Lines.Add(formatter(state, exception));
                    }
                }
            }
        }

        private static async Task<(AuthenticateResult Result, List<string> Log)> Authenticate(IAuthorizeData? authorize, string bearer)
        {
            var settings = new ServerSettings
            {
                GeneralSettingsImpl = new GeneralSettings { AuthenticationSecret = "frame-secret" },
                AccountsImpl = new List<ServerAccountSettings>()
            };
            var options = new Mock<IOptionsMonitor<AuthenticationSchemeOptions>>();
            options.Setup(o => o.Get(It.IsAny<string>())).Returns(new AuthenticationSchemeOptions());
            var logs = new CapturingLoggerProvider();
            using var loggerFactory = LoggerFactory.Create(b => b.SetMinimumLevel(LogLevel.Trace).AddProvider(logs));
            var handler = new ImmichFrameAuthenticationHandler(options.Object, loggerFactory, UrlEncoder.Default, settings);

            var context = new DefaultHttpContext();
            context.Request.Headers.Authorization = $"Bearer {bearer}";
            var metadata = authorize == null ? new EndpointMetadataCollection() : new EndpointMetadataCollection(authorize);
            context.SetEndpoint(new Endpoint(null, metadata, "test"));
            await handler.InitializeAsync(new AuthenticationScheme("ImmichFrameScheme", null, typeof(ImmichFrameAuthenticationHandler)), context);
            return (await handler.AuthenticateAsync(), logs.Lines);
        }

        // REGRESSION: every admin request was also judged by the frame's scheme (the default), which
        // read the admin password as a wrong frame secret and logged "The AuthenticationSecret was not
        // correct!" each time.
        [Test]
        public async Task AdminEndpoints_AreLeftToTheirOwnScheme_AndNothingIsLogged()
        {
            var (result, log) = await Authenticate(
                new AuthorizeAttribute { AuthenticationSchemes = ImmichFrameAdminAuthenticationHandler.SchemeName }, "admin-password");

            Assert.Multiple(() =>
            {
                Assert.That(result.None, Is.True);
                Assert.That(log, Has.None.Contains("AuthenticationSecret"));
            });
        }

        [Test]
        public async Task FrameEndpoints_StillCheckTheSecret()
        {
            var (wrong, _) = await Authenticate(new AuthorizeAttribute(), "admin-password");
            var (right, _) = await Authenticate(new AuthorizeAttribute(), "frame-secret");

            Assert.Multiple(() =>
            {
                Assert.That(wrong.Succeeded, Is.False);
                Assert.That(wrong.Failure?.Message, Does.Contain("AuthenticationSecret"));
                Assert.That(right.Succeeded, Is.True);
            });
        }
    }
}
