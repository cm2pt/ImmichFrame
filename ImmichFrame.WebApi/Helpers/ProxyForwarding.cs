using System.Net;
using Microsoft.AspNetCore.HttpOverrides;

namespace ImmichFrame.WebApi.Helpers
{
    /// <summary>
    /// ImmichFrame usually runs behind a reverse proxy (Caddy, Traefik, nginx) on a Docker or home
    /// network, so every request seems to come from the proxy. When the request arrives from a
    /// private address, the client's own address is taken from <c>X-Forwarded-For</c>, so the
    /// admin page's Screens list shows each screen's address instead of the proxy's for all of them.
    /// Only the client address is taken: the scheme and host are left alone. Any client can send
    /// that header, so it's used for display only: the sign-in throttle keys on the connection's
    /// own address (<see cref="ClientAddress"/>).
    /// </summary>
    public static class ProxyForwarding
    {
        public static void Configure(ForwardedHeadersOptions options)
        {
            options.ForwardedHeaders = ForwardedHeaders.XForwardedFor;
            options.KnownIPNetworks.Clear();
            options.KnownProxies.Clear();
            foreach (var network in new[]
                     {
                         "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8",
                         "::1/128", "fc00::/7", "fe80::/10"
                     })
            {
                options.KnownIPNetworks.Add(System.Net.IPNetwork.Parse(network));
                // Kestrel reports IPv4 clients on a dual-stack socket as ::ffff:a.b.c.d.
                var parsed = System.Net.IPNetwork.Parse(network);
                if (parsed.BaseAddress.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork)
                {
                    options.KnownIPNetworks.Add(new System.Net.IPNetwork(
                        parsed.BaseAddress.MapToIPv6(), parsed.PrefixLength + 96));
                }
            }
        }
    }
}
