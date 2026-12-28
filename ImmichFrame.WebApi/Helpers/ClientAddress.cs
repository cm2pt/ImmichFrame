using System.Net;
using System.Net.Sockets;

namespace ImmichFrame.WebApi.Helpers
{
    /// <summary>
    /// Which client a request counts against for failed admin sign-ins. <see cref="ProxyForwarding"/>
    /// rewrites the request's remote address from <c>X-Forwarded-For</c> (for the Screens list), but
    /// any client on the network can send that header, so the throttle must not use it: it keys on
    /// the socket's peer, remembered before the rewrite.
    /// </summary>
    public static class ClientAddress
    {
        private sealed class SocketPeer(IPAddress? address)
        {
            public IPAddress? Address { get; } = address;
        }

        /// <summary>Remembers the socket's peer. Must run before <c>UseForwardedHeaders</c>.</summary>
        public static IApplicationBuilder UseSocketPeer(this IApplicationBuilder app) =>
            app.Use((context, next) =>
            {
                context.Features.Set(new SocketPeer(context.Connection.RemoteIpAddress));
                return next(context);
            });

        /// <summary>The address the connection really comes from, whatever headers the request carries.</summary>
        public static IPAddress? SocketPeerOf(HttpContext context) =>
            context.Features.Get<SocketPeer>() is { } peer ? peer.Address : context.Connection.RemoteIpAddress;

        /// <summary>
        /// The key a request's failed sign-ins are counted under: its socket peer. Forwarded headers
        /// are not trusted, so behind a reverse proxy everyone shares the proxy's count. Trusting a
        /// proxy here is an open decision; if it is ever made opt-in, this is the one place to do it
        /// (take the forwarded address only when the peer is a configured proxy).
        /// </summary>
        public static string ThrottleKey(HttpContext context) => ThrottleKey(SocketPeerOf(context));

        /// <summary>
        /// An IPv4 address as is (also when the socket reports it as ::ffff:a.b.c.d); an IPv6 address
        /// by its /64, since a home or device usually holds a whole /64 and can pick any address in it.
        /// </summary>
        public static string ThrottleKey(IPAddress? address)
        {
            if (address == null)
            {
                return "unknown";
            }

            if (address.IsIPv4MappedToIPv6)
            {
                address = address.MapToIPv4();
            }

            if (address.AddressFamily != AddressFamily.InterNetworkV6)
            {
                return address.ToString();
            }

            var bytes = address.GetAddressBytes();
            Array.Clear(bytes, 8, 8);
            return $"{new IPAddress(bytes)}/64";
        }
    }
}
