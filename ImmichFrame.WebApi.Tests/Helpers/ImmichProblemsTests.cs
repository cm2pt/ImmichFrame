using ImmichFrame.Core.Exceptions;
using ImmichFrame.Core.Immich;
using ImmichFrame.WebApi.Helpers;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers;

// REGRESSION: the frame's photo endpoints answered 500 for a photo that
// can't be found and for an Immich that doesn't answer; they now say which, with ProblemDetails.
[TestFixture]
public class ImmichProblemsTests
{
    private static ExceptionContext Context(Exception error, bool aborted = false, bool onePhoto = true)
    {
        var services = new ServiceCollection().AddLogging().AddControllers().Services.BuildServiceProvider();
        var http = new DefaultHttpContext { RequestServices = services };
        if (aborted)
        {
            var cts = new CancellationTokenSource();
            cts.Cancel();
            http.RequestAborted = cts.Token;
        }

        var route = new RouteData();
        if (onePhoto)
        {
            route.Values["id"] = Guid.NewGuid().ToString();
        }

        return new ExceptionContext(new ActionContext(http, route, new ActionDescriptor()), []) { Exception = error };
    }

    private static ImmichApiException Api(int status) => new("Immich", status, null);

    private static IEnumerable<TestCaseData> Cases()
    {
        yield return new TestCaseData(new AssetNotFoundException(), 404, ImmichProblemsAttribute.NotFoundMessage).SetName("NotFound_404");
        yield return new TestCaseData(Api(400), 404, ImmichProblemsAttribute.NotFoundMessage).SetName("ImmichRefusesTheId_404");
        yield return new TestCaseData(new TimeoutException("No answer within 8 seconds."), 504, ImmichProblemsAttribute.UnreachableMessage).SetName("Deadline_504");
        yield return new TestCaseData(new TaskCanceledException("HttpClient.Timeout"), 504, ImmichProblemsAttribute.UnreachableMessage).SetName("HttpTimeout_504");
        yield return new TestCaseData(new HttpRequestException("refused"), 502, ImmichProblemsAttribute.UnreachableMessage).SetName("Unreachable_502");
        yield return new TestCaseData(new HttpIOException(HttpRequestError.ResponseEnded, "The response ended prematurely."), 502, ImmichProblemsAttribute.UnreachableMessage).SetName("CutOff_502");
        yield return new TestCaseData(Api(503), 502, ImmichProblemsAttribute.PhotoErrorMessage).SetName("APhotosServerError_502");
        // REGRESSION: a refused key was worded as "can’t be reached".
        yield return new TestCaseData(Api(401), 502, ImmichProblemsAttribute.KeyRefusedMessage).SetName("RefusedKey_502");
        yield return new TestCaseData(Api(403), 502, ImmichProblemsAttribute.KeyRefusedMessage).SetName("ForbiddenKey_502");
        yield return new TestCaseData(new ImmichTooOldException("http://immich.local is running v3.1.0"), 502, ImmichProblemsAttribute.TooOldMessage).SetName("TooOldImmich_502");
    }

    [TestCaseSource(nameof(Cases))]
    public void AnExpectedFailure_IsAProblem(Exception error, int status, string detail)
    {
        var context = Context(error);

        new ImmichProblemsAttribute().OnException(context);

        Assert.Multiple(() =>
        {
            Assert.That(context.ExceptionHandled, Is.True);
            var result = (ObjectResult)context.Result!;
            Assert.That(result.StatusCode, Is.EqualTo(status));
            Assert.That(((ProblemDetails)result.Value!).Detail, Is.EqualTo(detail));
        });
    }

    // REGRESSION: a 400 from Immich on the batch (GET /api/Asset) was
    // reported as a photo that can't be found.
    [Test]
    public void ARefusalOnTheBatch_IsNotAMissingPhoto()
    {
        var context = Context(Api(400), onePhoto: false);

        new ImmichProblemsAttribute().OnException(context);

        var result = (ObjectResult)context.Result!;
        Assert.Multiple(() =>
        {
            Assert.That(result.StatusCode, Is.EqualTo(502));
            Assert.That(((ProblemDetails)result.Value!).Detail, Is.EqualTo(ImmichProblemsAttribute.RefusedMessage));
        });
    }

    private static IEnumerable<TestCaseData> BatchCases()
    {
        yield return new TestCaseData(new ImmichApiException("Immich", 400, """{"message":"Not found or no album.read access"}"""), ImmichProblemsAttribute.AlbumGoneMessage).SetName("AlbumGone");
        // A sign-in page or a redirect to https was a 500 without a word.
        yield return new TestCaseData(Api(200), ImmichProblemsAttribute.NotImmichMessage).SetName("APageInstead");
        yield return new TestCaseData(Api(301), ImmichProblemsAttribute.NotImmichMessage).SetName("ARedirect");
    }

    [TestCaseSource(nameof(BatchCases))]
    public void TheBatch_SaysWhy(Exception error, string detail)
    {
        var context = Context(error, onePhoto: false);

        new ImmichProblemsAttribute().OnException(context);

        Assert.That(((ProblemDetails)((ObjectResult)context.Result!).Value!).Detail, Is.EqualTo(detail));
    }

    [Test]
    public void AnythingElse_StaysA500()
    {
        var context = Context(new InvalidOperationException("bug"));

        new ImmichProblemsAttribute().OnException(context);

        Assert.That(context.ExceptionHandled, Is.False);
    }

    [Test]
    public void AScreenThatWentAway_GetsNoAnswer()
    {
        var context = Context(new TaskCanceledException(), aborted: true);

        new ImmichProblemsAttribute().OnException(context);

        Assert.That(context.ExceptionHandled, Is.False);
    }

    // REGRESSION: a video that broke off halfway was logged as a 502 that never went out, and then
    // again as "StatusCode cannot be set because the response has already started".
    [Test]
    public void AnAnswerThatHasBegun_IsLeftAlone()
    {
        var context = Context(new HttpIOException(HttpRequestError.ResponseEnded, "The response ended prematurely."));
        context.HttpContext.Features.Set(Mock.Of<IHttpResponseFeature>(f => f.HasStarted == true));

        new ImmichProblemsAttribute().OnException(context);

        Assert.That(context.ExceptionHandled, Is.False);
    }

    [Test]
    public void TheFramesPhotoEndpoints_UseIt()
    {
        Assert.That(typeof(ImmichFrame.WebApi.Controllers.AssetController).GetCustomAttributes(typeof(ImmichProblemsAttribute), true), Is.Not.Empty);
    }
}
