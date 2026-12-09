using ImmichFrame.Core.Api;
using ImmichFrame.Core.Exceptions;
using ImmichFrame.WebApi.Helpers;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers;

// REGRESSION (review round 3, T4): the frame's photo endpoints answered 500 for a photo that
// can't be found and for an Immich that doesn't answer; they now say which, with ProblemDetails.
[TestFixture]
public class ImmichProblemsTests
{
    private static ExceptionContext Context(Exception error, bool aborted = false)
    {
        var services = new ServiceCollection().AddLogging().AddControllers().Services.BuildServiceProvider();
        var http = new DefaultHttpContext { RequestServices = services };
        if (aborted)
        {
            var cts = new CancellationTokenSource();
            cts.Cancel();
            http.RequestAborted = cts.Token;
        }

        return new ExceptionContext(new ActionContext(http, new RouteData(), new ActionDescriptor()), []) { Exception = error };
    }

    private static ApiException Api(int status) => new("Immich", status, "", new Dictionary<string, IEnumerable<string>>(), null!);

    private static IEnumerable<TestCaseData> Cases()
    {
        yield return new TestCaseData(new AssetNotFoundException(), 404, ImmichProblemsAttribute.NotFoundMessage).SetName("NotFound_404");
        yield return new TestCaseData(Api(400), 404, ImmichProblemsAttribute.NotFoundMessage).SetName("ImmichRefusesTheId_404");
        yield return new TestCaseData(new TimeoutException("No answer within 8 seconds."), 504, ImmichProblemsAttribute.UnreachableMessage).SetName("Deadline_504");
        yield return new TestCaseData(new TaskCanceledException("HttpClient.Timeout"), 504, ImmichProblemsAttribute.UnreachableMessage).SetName("HttpTimeout_504");
        yield return new TestCaseData(new HttpRequestException("refused"), 502, ImmichProblemsAttribute.UnreachableMessage).SetName("Unreachable_502");
        yield return new TestCaseData(Api(503), 502, ImmichProblemsAttribute.UnreachableMessage).SetName("ImmichError_502");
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

    [Test]
    public void TheFramesPhotoEndpoints_UseIt()
    {
        Assert.That(typeof(ImmichFrame.WebApi.Controllers.AssetController).GetCustomAttributes(typeof(ImmichProblemsAttribute), true), Is.Not.Empty);
    }
}
