using System.Net;
using ImmichFrame.Core.Immich;
using NUnit.Framework;

namespace ImmichFrame.Core.Tests.Immich;

[TestFixture]
public class ImmichApiBaseUrlTests
{
    private sealed class Recorder : HttpMessageHandler
    {
        public Uri? Asked;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Asked = request.RequestUri;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{}")
            });
        }
    }

    // REGRESSION: a server address typed with a trailing slash ("http://immich:2283/") asked
    // Immich for "http://immich:2283//api/…", which a reverse proxy can answer with a 404.
    [TestCase("http://immich-family.local:2283")]
    [TestCase("http://immich-family.local:2283/")]
    [TestCase("http://immich-family.local:2283//")]
    public async Task TheBaseUrl_HasOneSlashBeforeApi(string url)
    {
        var recorder = new Recorder();
        var api = new ImmichApi(url, new HttpClient(recorder));

        // Only the address asked matters here, not whether the made-up answer reads.
        try { await api.GetServerVersionAsync(); } catch (ImmichApiException) { }

        Assert.Multiple(() =>
        {
            Assert.That(api.BaseUrl, Is.EqualTo("http://immich-family.local:2283/api"));
            Assert.That(recorder.Asked!.AbsoluteUri, Is.EqualTo("http://immich-family.local:2283/api/server/version"));
        });
    }
}
