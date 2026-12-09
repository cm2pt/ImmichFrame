using ImmichFrame.WebApi.Services;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Options;
using System.Security.Claims;
using System.Text.Encodings.Web;

namespace ImmichFrame.WebApi.Helpers;

public class ImmichFrameAdminAuthenticationHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    public const string SchemeName = "ImmichFrameAdminScheme";

    private readonly AdminAuthService _adminAuthService;
    private readonly AdminSignInThrottle _throttle;

    public ImmichFrameAdminAuthenticationHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        AdminAuthService adminAuthService,
        AdminSignInThrottle throttle)
        : base(options, logger, encoder)
    {
        _adminAuthService = adminAuthService;
        _throttle = throttle;
    }

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var endpoint = Context.GetEndpoint();
        // Before AllowAnonymous: file mode turns the admin API off, including Setup.
        // GetStatus is the only endpoint marked to stay reachable.
        if (_adminAuthService.State == AdminUiState.File
            && endpoint?.Metadata?.GetMetadata<AllowWhenFileManagedAttribute>() == null)
        {
            return Task.FromResult(AuthenticateResult.Fail(AdminAuthService.FileManagedMessage));
        }

        if (endpoint?.Metadata?.GetMetadata<IAllowAnonymous>() != null)
        {
            return Task.FromResult(AuthenticateResult.Success(CreateTicket("anonymous")));
        }

        if (!_adminAuthService.AdminEnabled)
        {
            return Task.FromResult(AuthenticateResult.Fail(
                "ImmichFrame is not set up yet. Open /admin to choose an admin password, "
                + $"or set the {AdminAuthService.AdminPasswordEnvVar} environment variable."));
        }

        var authHeader = Request.Headers.Authorization.ToString();
        if (!authHeader.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
        {
            return Task.FromResult(AuthenticateResult.Fail("Missing Authorization Header"));
        }

        // Too many wrong passwords from this address: refused without looking at this one, so
        // guessing goes no faster than the waits allow. The check, the comparison and the count
        // happen in one step per address, so requests sent together can't slip through.
        var address = Context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        var token = authHeader.Substring("Bearer ".Length).Trim();
        switch (_throttle.Attempt(address, () => _adminAuthService.ValidatePassword(token), out var wait))
        {
            case AdminSignInThrottle.Outcome.Throttled:
                return Task.FromResult(AuthenticateResult.Fail(new AdminSignInThrottledException(wait)));
            case AdminSignInThrottle.Outcome.Wrong:
                return Task.FromResult(AuthenticateResult.Fail("The admin password was not correct!"));
        }

        return Task.FromResult(AuthenticateResult.Success(CreateTicket("admin")));
    }

    private AuthenticationTicket CreateTicket(string name)
    {
        var claims = new[] { new Claim(ClaimTypes.NameIdentifier, name) };
        var identity = new ClaimsIdentity(claims, Scheme.Name);
        return new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name);
    }
}
