using ImmichFrame.Core.Exceptions;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Immich;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.Infrastructure;

namespace ImmichFrame.WebApi.Helpers;

/// <summary>
/// Turns the frame's expected failures into ProblemDetails instead of a 500: a photo that can't
/// be found is a 404; an Immich that doesn't answer in time a 504, one that can't be reached a
/// 502 in the admin preview's words, a refused key a 502 that says so, and an Immich error a 502.
/// Immich's "no such photo" (400/404) only means a missing photo on a photo's own endpoints
/// (those with an id); on the batch it is Immich refusing the request. Anything else stays a 500.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class ImmichProblemsAttribute : Attribute, IExceptionFilter
{
    public const string UnreachableMessage = "Immich can’t be reached right now.";
    public const string NotFoundMessage = "This photo can’t be found.";
    public const string KeyRefusedMessage = "Immich didn’t accept the API key.";
    public const string RefusedMessage = "Immich refused the request.";
    public const string AlbumGoneMessage = "An album in the settings is gone from Immich.";
    public const string NotImmichMessage = "Something else answered at Immich’s address.";
    public const string PhotoErrorMessage = "Immich couldn’t send this photo.";
    public const string ImmichErrorMessage = "Immich had a problem. Try again in a moment.";
    public static readonly string TooOldMessage = $"Immich needs an update. ImmichFrame needs {ImmichVersions.Oldest} or newer.";

    public void OnException(ExceptionContext context)
    {
        var http = context.HttpContext;
        if (http.RequestAborted.IsCancellationRequested || http.Response.HasStarted)
        {
            return; // the screen went away, or already has the start of a video: nobody to answer
        }

        var onePhoto = context.RouteData.Values.ContainsKey("id");
        var (status, detail) = context.Exception switch
        {
            AssetNotFoundException => (StatusCodes.Status404NotFound, NotFoundMessage),
            ImmichTooOldException => (StatusCodes.Status502BadGateway, TooOldMessage),
            ImmichApiException { StatusCode: 400 or 404 } when onePhoto => (StatusCodes.Status404NotFound, NotFoundMessage),
            ImmichApiException ex when ImmichErrors.IsAlbumGone(ex) => (StatusCodes.Status502BadGateway, AlbumGoneMessage),
            ImmichApiException { StatusCode: 400 or 404 } => (StatusCodes.Status502BadGateway, RefusedMessage),
            ImmichApiException { StatusCode: < 400 } when !onePhoto => (StatusCodes.Status502BadGateway, NotImmichMessage),
            ImmichApiException { StatusCode: 401 or 403 } => (StatusCodes.Status502BadGateway, KeyRefusedMessage),
            ImmichApiException { StatusCode: >= 500 } => (StatusCodes.Status502BadGateway, onePhoto ? PhotoErrorMessage : ImmichErrorMessage),
            TimeoutException or OperationCanceledException => (StatusCodes.Status504GatewayTimeout, UnreachableMessage),
            HttpRequestException or IOException => (StatusCodes.Status502BadGateway, UnreachableMessage),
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
