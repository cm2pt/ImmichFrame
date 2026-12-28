using ImmichFrame.Core.Interfaces;
using ImmichFrame.WebApi.Helpers;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using System.Security.Claims;
using System.Text.Encodings.Web;

public class ImmichFrameAuthenticationHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    private readonly string? _authenticationSecret;

    public ImmichFrameAuthenticationHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        IServerSettings settings)
        : base(options, logger, encoder)
    {
        _authenticationSecret = settings.GeneralSettings.AuthenticationSecret;
    }

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var endpoint = Context.GetEndpoint();
        var authorizeAttribute = endpoint?.Metadata?.GetMetadata<IAuthorizeData>();
        var allowAnonymous = endpoint?.Metadata?.GetMetadata<IAllowAnonymous>();

        // As the default scheme this handler runs for every request, including the admin
        // endpoints, which name their own scheme. Their bearer token is the admin password, not
        // the frame's secret: that's no attempt at the secret, so don't judge (or log) it as one.
        if (authorizeAttribute?.AuthenticationSchemes is { Length: > 0 } schemes
            && !schemes.Split(',').Select(s => s.Trim()).Contains(Scheme.Name))
        {
            return Task.FromResult(AuthenticateResult.NoResult());
        }

        if (_authenticationSecret == null || authorizeAttribute == null || allowAnonymous != null)
        {
            // No auth is required
            var claims = new[] { new Claim(ClaimTypes.NameIdentifier, "anonymous") };
            var identity = new ClaimsIdentity(claims, Scheme.Name);
            var principal = new ClaimsPrincipal(identity);
            var ticket = new AuthenticationTicket(principal, Scheme.Name);

            return Task.FromResult(AuthenticateResult.Success(ticket));
        }

        if (VideoCookie.Opens(Request, _authenticationSecret))
        {
            // Shared caches never keep the answer to a request with the header, but may with a cookie.
            Response.Headers.CacheControl = "private";
            return Task.FromResult(Authenticated());
        }

        if (!Request.Headers.ContainsKey("Authorization"))
        {
            return Task.FromResult(AuthenticateResult.Fail("Missing Authorization Header"));
        }

        var authHeader = Request.Headers["Authorization"].ToString();
        if (authHeader.StartsWith("Bearer ", System.StringComparison.OrdinalIgnoreCase))
        {
            var token = authHeader.Substring("Bearer ".Length).Trim();

            if (token == _authenticationSecret)
            {
                VideoCookie.Give(Context, _authenticationSecret);
                return Task.FromResult(Authenticated());
            }

            return Task.FromResult(AuthenticateResult.Fail("The AuthenticationSecret was not correct!"));
        }

        return Task.FromResult(AuthenticateResult.Fail("Invalid Authorization Header"));
    }

    private AuthenticateResult Authenticated()
    {
        var claims = new[] { new Claim(ClaimTypes.NameIdentifier, "authenticatedUser") };
        var identity = new ClaimsIdentity(claims, Scheme.Name);
        var principal = new ClaimsPrincipal(identity);
        return AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name));
    }
}