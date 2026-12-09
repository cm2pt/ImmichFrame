using ImmichFrame.Core.Api;
using ImmichFrame.Core.Exceptions;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.Infrastructure;

namespace ImmichFrame.WebApi.Helpers;

/// <summary>
/// Turns the frame's expected failures into ProblemDetails instead of a 500: a photo that can't
/// be found is a 404; an Immich that doesn't answer in time a 504, and one that can't be reached
/// or refuses a 502, in the admin preview's words. Anything else stays a 500.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class ImmichProblemsAttribute : Attribute, IExceptionFilter
{
    public const string UnreachableMessage = "Immich can’t be reached right now.";
    public const string NotFoundMessage = "This photo can’t be found.";

    public void OnException(ExceptionContext context)
    {
        var http = context.HttpContext;
        if (http.RequestAborted.IsCancellationRequested)
        {
            return; // the screen went away: nobody to answer
        }

        var (status, detail) = context.Exception switch
        {
            AssetNotFoundException => (StatusCodes.Status404NotFound, NotFoundMessage),
            ApiException { StatusCode: 400 or 404 } => (StatusCodes.Status404NotFound, NotFoundMessage),
            TimeoutException or OperationCanceledException => (StatusCodes.Status504GatewayTimeout, UnreachableMessage),
            HttpRequestException => (StatusCodes.Status502BadGateway, UnreachableMessage),
            ApiException { StatusCode: 401 or 403 or >= 500 } => (StatusCodes.Status502BadGateway, UnreachableMessage),
            _ => (0, null),
        };
        if (status == 0)
        {
            return;
        }

        http.RequestServices.GetService<ILoggerFactory>()?.CreateLogger<ImmichProblemsAttribute>()
            .LogWarning(context.Exception, "{path}: {status} {detail}", http.Request.Path, status, detail);

        var problem = http.RequestServices.GetService<ProblemDetailsFactory>()?.CreateProblemDetails(http, status, detail: detail)
            ?? new ProblemDetails { Status = status, Detail = detail };
        context.Result = new ObjectResult(problem) { StatusCode = status, ContentTypes = { "application/problem+json" } };
        context.ExceptionHandled = true;
    }
}
