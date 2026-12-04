using System.Net;
using ImmichFrame.WebApi.Helpers;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers
{
    [TestFixture]
    public class ProxyForwardingTests
    {
        private static async Task<HttpContext> Run(string remote, string? forwardedFor, string? proto = null)
        {
            var options = new ForwardedHeadersOptions();
            ProxyForwarding.Configure(options);
            var middleware = new ForwardedHeadersMiddleware(
                _ => Task.CompletedTask, NullLoggerFactory.Instance, Options.Create(options));
            var context = new DefaultHttpContext();
            context.Connection.RemoteIpAddress = IPAddress.Parse(remote);
            context.Request.Scheme = "http";
            if (forwardedFor != null) context.Request.Headers["X-Forwarded-For"] = forwardedFor;
            if (proto != null) context.Request.Headers["X-Forwarded-Proto"] = proto;
            await middleware.Invoke(context);
            return context;
        }

        // REGRESSION: behind Caddy on the Docker network every screen was listed with the proxy's
        // address (172.18.0.8), which Kestrel reports IPv4-mapped (::ffff:172.18.0.8).
        [TestCase("::ffff:172.18.0.8")]
        [TestCase("172.18.0.8")]
        [TestCase("192.168.1.162")]
        [TestCase("127.0.0.1")]
        public async Task PrivateProxy_ClientAddressComesFromForwardedFor(string proxy)
        {
            var context = await Run(proxy, "100.99.108.33");
            Assert.That(context.Connection.RemoteIpAddress?.ToString(), Is.EqualTo("100.99.108.33"));
        }

        [Test]
        public async Task PublicCaller_CannotPickItsOwnAddress()
        {
            var context = await Run("203.0.113.9", "10.0.0.1");
            Assert.That(context.Connection.RemoteIpAddress?.ToString(), Is.EqualTo("203.0.113.9"));
        }

        [Test]
        public async Task OnlyTheAddressIsTaken_NotTheScheme()
        {
            var context = await Run("172.18.0.8", "100.99.108.33", proto: "https");
            Assert.That(context.Request.Scheme, Is.EqualTo("http"));
        }
    }
}
