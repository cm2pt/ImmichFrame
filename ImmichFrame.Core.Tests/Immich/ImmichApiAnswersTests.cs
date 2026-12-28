using System.IO.Pipelines;
using System.Net;
using ImmichFrame.Core.Immich;
using ImmichFrame.Core.Immich.Client.Models;
using NUnit.Framework;
using AssetTypeEnum = ImmichFrame.Core.Models.AssetTypeEnum;

namespace ImmichFrame.Core.Tests.Immich;

/// <summary>The same build works with Immich 3.2 to 4 and beyond, so no answer may hang on one version's details.</summary>
[TestFixture]
public class ImmichApiAnswersTests
{
    private const string Id = "11111111-1111-4111-8111-111111111111";

    private sealed class Immich(Func<HttpContent> answer) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            await Task.Yield();
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = answer() };
        }
    }

    private static ImmichApi Answering(string json) => new("http://immich.example", new HttpClient(new Immich(() => new StringContent(json))));

    [Test]
    public async Task AWordNobodyKnowsYet_LeavesTheRestReadable()
    {
        var photo = await Answering($$"""{"id":"{{Id}}","type":"HOLOGRAM","originalFileName":"photo.jpg"}""").GetAssetInfoAsync(Guid.Empty);

        Assert.That(photo.OriginalFileName, Is.EqualTo("photo.jpg"));
        Assert.That(photo.Type, Is.EqualTo(AssetTypeEnum.Other));
    }

    [Test]
    public async Task NothingWhereAValueWasPromised_LeavesTheRestReadable()
    {
        var photo = await Answering($$"""{"id":"{{Id}}","type":"IMAGE","people":null,"exifInfo":null,"duration":null}""").GetAssetInfoAsync(Guid.Empty);

        Assert.That(photo.Type, Is.EqualTo(AssetTypeEnum.Image));
        Assert.That(photo.OriginalFileName, Is.Empty);
    }

    // Lost, a video would be cut off after the time that a photo gets.
    [Test]
    public async Task AVideosLength_IsKept()
    {
        var video = await Answering($$"""{"id":"{{Id}}","type":"VIDEO","duration":93500}""").GetAssetInfoAsync(Guid.Empty);

        Assert.That(video.Duration, Is.EqualTo(93500));
    }

    // Lost, a browser can't tell how far along the video is, nor jump in it.
    [Test]
    public async Task AVideosSize_IsKept()
    {
        using var video = await Answering("1234").PlayAssetVideoAsync(Guid.Empty);

        Assert.That(video.ContentLength, Is.EqualTo(4));
    }

    // A sign-in page, another app's JSON: an error of that call, as when Immich refuses it.
    [TestCase("<html>Sign in</html>")]
    [TestCase("")]
    [TestCase("[]")]
    [TestCase("""{"status":"ok"}""")]
    [TestCase($$$"""{"id":"{{{Id}}}","type":{"name":"IMAGE"}}""")]
    public void AnAnswerThatCantBeRead_IsAnErrorOfTheCall(string answer) =>
        Assert.That(() => Answering(answer).GetAssetInfoAsync(Guid.Empty),
            Throws.InstanceOf<ImmichApiException>().With.Property(nameof(ImmichApiException.StatusCode)).EqualTo(200));

    // Read as an empty list, another app's JSON took away the tags never to show.
    [TestCase("<html>Sign in</html>")]
    [TestCase("null")]
    [TestCase("""{"status":"ok"}""")]
    public void AListThatCantBeRead_IsAnErrorOfTheCall(string answer)
    {
        Assert.That(() => Answering(answer).SearchRandomAsync(new RandomSearchDto()), Throws.InstanceOf<ImmichApiException>());
        Assert.That(() => Answering(answer).GetAllTagsAsync(), Throws.InstanceOf<ImmichApiException>());
    }

    // Lost, a library of more than one page would end after the first 1000 photos, without a word.
    [Test]
    public async Task TheNextPage_IsNotLost()
    {
        var page = await Answering($$$"""{"assets":{"items":[{"id":"{{{Id}}}"}],"nextCursor":"next"}}""").SearchAssetsAsync(new MetadataSearchDto());

        Assert.That(page.NextCursor, Is.EqualTo("next"));
    }

    // REGRESSION: an Immich that stopped halfway through a list held the request for good. In every
    // order but random the list is built under a lock, so no later request got photos either.
    [Test]
    public void AnAnswerThatStopsHalfway_EndsWithTheTimeLimit()
    {
        var api = new ImmichApi("http://immich.example",
            new HttpClient(new Immich(() => new StreamContent(new Pipe().Reader.AsStream()))) { Timeout = TimeSpan.FromMilliseconds(200) });

        Assert.That(() => api.SearchAssetsAsync(new MetadataSearchDto()).WaitAsync(TimeSpan.FromSeconds(10)),
            Throws.InstanceOf<TaskCanceledException>());
    }

    // REGRESSION: one video over 2 GB spoiled every answer it was in, and whoever has more than that
    // in Immich had no name. Immich's description doesn't say that these numbers are long, so each
    // new one needs "format": "int64" on fileSizeInByte, quotaSizeInBytes and quotaUsageInBytes.
    [Test]
    public async Task NumbersOver2GB_AreReadable()
    {
        var video = await Answering($$$"""{"id":"{{{Id}}}","exifInfo":{"fileSizeInByte":3221225472}}""").GetAssetInfoAsync(Guid.Empty);
        var user = await Answering($$"""{"id":"{{Id}}","name":"Emma","quotaSizeInBytes":1099511627776,"quotaUsageInBytes":412316860416}""").GetMyUserAsync();

        Assert.That(video.ExifInfo!.FileSizeInByte, Is.EqualTo(3221225472));
        Assert.That(user.Name, Is.EqualTo("Emma"));
    }

    // REGRESSION: a person hidden in Immich was named on the slideshow.
    [Test]
    public async Task APersonHiddenInImmich_IsntNamed()
    {
        var photo = await Answering($$"""
            {"id":"{{Id}}","people":[{"id":"{{Id}}","name":"Emma","isHidden":false},{"id":"{{Id}}","name":"Someone","isHidden":true}]}
            """).GetAssetInfoAsync(Guid.Empty);

        Assert.That(photo.People!.Select(p => p.Name), Is.EqualTo(new[] { "Emma" }));
    }
}
