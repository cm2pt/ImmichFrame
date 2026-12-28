using System.Net;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Immich;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Logic;
using ImmichFrame.Core.Models;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.Core.Tests.Logic;

[TestFixture]
public class PooledImmichFrameLogicTests
{
    private sealed class RecordingHandler : HttpMessageHandler
    {
        public readonly List<Uri> Requests = new();
        /// <summary>Answer full-size requests with Immich's redirect to the preview.</summary>
        public bool RedirectFullSize;
        /// <summary>Refuse every request with this status.</summary>
        public HttpStatusCode? Refusal;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Requests.Add(request.RequestUri!);
            if (Refusal is { } refusal)
            {
                return Task.FromResult(new HttpResponseMessage(refusal) { Content = new StringContent("{}") });
            }
            if (RedirectFullSize && request.RequestUri!.Query.Contains("size=fullsize"))
            {
                var redirect = new HttpResponseMessage(HttpStatusCode.Found) { Content = new StringContent("") };
                redirect.Headers.Location = new Uri("/api/assets/x/thumbnail?size=preview", UriKind.Relative);
                return Task.FromResult(redirect);
            }
            var content = new ByteArrayContent(new byte[] { 0xFF, 0xD8, 0xFF });
            content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/jpeg");
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = content });
        }
    }

    private static (PooledImmichFrameLogic Logic, RecordingHandler Handler) Create(bool fullResolution, bool keepOnDisk = false, ILogger<PooledImmichFrameLogic>? logger = null)
    {
        var handler = new RecordingHandler();
        var factory = new Mock<IHttpClientFactory>();
        factory.Setup(f => f.CreateClient(ImmichApiHttpClientExtensions.ImmichApiAccountClient))
            .Returns(() => new HttpClient(handler));
        var account = new Mock<IAccountSettings>();
        account.SetupGet(a => a.ImmichServerUrl).Returns("https://photos.example");
        account.SetupGet(a => a.ApiKey).Returns("key");
        var general = new Mock<IGeneralSettings>();
        general.SetupGet(g => g.UseFullResolution).Returns(fullResolution);
        general.SetupGet(g => g.DownloadImages).Returns(keepOnDisk);
        general.SetupGet(g => g.RenewImagesDuration).Returns(30);
        return (new PooledImmichFrameLogic(account.Object, general.Object, factory.Object, logger ?? NullLogger<PooledImmichFrameLogic>.Instance), handler);
    }

    [TestCase(false, "size=preview")]
    [TestCase(true, "size=fullsize")]
    public async Task GetAsset_AsksForTheConfiguredSize(bool fullResolution, string expected)
    {
        var (logic, handler) = Create(fullResolution);

        var asset = await logic.GetAsset(Guid.NewGuid(), AssetTypeEnum.Image);

        Assert.That(handler.Requests.Single().Query, Does.Contain(expected));
        Assert.That(asset.FileName, fullResolution ? Does.Contain("-full.") : Does.Not.Contain("-full"));
    }

    // REGRESSION: Immich redirects full-size requests to the preview when it has no full-size copy.
    [Test]
    public async Task GetAsset_FullSizeRedirect_FallsBackToThePreview()
    {
        var (logic, handler) = Create(fullResolution: true);
        handler.RedirectFullSize = true;

        var asset = await logic.GetAsset(Guid.NewGuid(), AssetTypeEnum.Image);

        Assert.That(handler.Requests.Select(r => r.Query.Contains("size=preview")), Is.EqualTo(new[] { false, true }));
        Assert.That(asset.FileStream, Is.Not.Null);
    }

    // REGRESSION: a key that may not read faces or albums counted as an account that doesn't work
    // (AccountHealth), and the frame said Immich was offline although every photo could be shown.
    [Test]
    public async Task FacesAndAlbums_TheKeyMayNotReadThem_AreLeftOut()
    {
        var (logic, handler) = Create(fullResolution: false);
        handler.Refusal = HttpStatusCode.Forbidden;

        Assert.That(await logic.GetAssetFacesById(Guid.NewGuid()), Is.Empty);
        Assert.That(await logic.GetAlbumInfoById(Guid.NewGuid()), Is.Empty);

        // A key Immich doesn't know at all is still the account's trouble.
        handler.Refusal = HttpStatusCode.Unauthorized;
        Assert.ThrowsAsync<ImmichApiException>(() => logic.GetAssetFacesById(Guid.NewGuid()));
    }

    private static readonly string CacheFolder = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "ImageCache");

    private static async Task<byte[]> Photo(PooledImmichFrameLogic logic, Guid id)
    {
        await using var stream = (await logic.GetAsset(id, AssetTypeEnum.Image)).FileStream;
        var bytes = new MemoryStream();
        await stream.CopyToAsync(bytes);
        return bytes.ToArray();
    }

    [Test]
    public async Task GetAsset_KeepingImagesOnDisk_AsksImmichOnceForEachPhoto()
    {
        var (logic, handler) = Create(fullResolution: false, keepOnDisk: true);
        var id = Guid.NewGuid();
        try
        {
            var first = await Photo(logic, id);
            var second = await Photo(logic, id);

            Assert.That(first, Is.EqualTo(new byte[] { 0xFF, 0xD8, 0xFF }));
            Assert.That(second, Is.EqualTo(first));
            Assert.That(handler.Requests, Has.Count.EqualTo(1));
            Assert.That(Directory.GetFiles(CacheFolder).Select(Path.GetFileName), Is.EqualTo(new[] { $"{id}.jpeg" }));
        }
        finally
        {
            Directory.Delete(CacheFolder, recursive: true);
        }
    }

    [TestCase(false)]
    [TestCase(true)]
    public async Task GetCopy_IsAPhotoKeptOnDisk_WhileThatIsOn(bool fullResolution)
    {
        var (logic, handler) = Create(fullResolution, keepOnDisk: true);
        var id = Guid.NewGuid();
        try
        {
            Assert.That(logic.GetCopy(id), Is.Null);
            await Photo(logic, id);

            var copy = logic.GetCopy(id);
            Assert.That(copy?.FileName, Is.EqualTo(fullResolution ? $"{id}-full.jpeg" : $"{id}.jpeg"));
            Assert.That(copy!.ContentType, Is.EqualTo("image/jpeg"));
            Assert.That(copy.FileStream.Length, Is.EqualTo(3));
            copy.FileStream.Dispose();
            Assert.That(handler.Requests, Has.Count.EqualTo(1));
            Assert.That(Create(fullResolution).Logic.GetCopy(id), Is.Null, "switched off again");
        }
        finally
        {
            Directory.Delete(CacheFolder, recursive: true);
        }
    }

    // REGRESSION: in the Docker image the app may not write to its own folder, and switching on
    // "Keep images on disk" stopped every photo.
    [TestCase(true, TestName = "GetAsset_CacheFolderCannotBeMade_StillServesThePhotos")]
    [TestCase(false, TestName = "GetAsset_CacheFolderIsReadOnly_StillServesThePhotos")]
    public async Task GetAsset_CacheFolderUnusable_StillServesThePhotos(bool fileInItsPlace)
    {
        if (!fileInItsPlace && OperatingSystem.IsWindows()) Assert.Ignore("Unix permissions.");
        if (fileInItsPlace) await File.WriteAllTextAsync(CacheFolder, "");
        else Directory.CreateDirectory(CacheFolder, UnixFileMode.UserRead | UnixFileMode.UserExecute);
        try
        {
            var logger = new Mock<ILogger<PooledImmichFrameLogic>>();
            var (logic, _) = Create(fullResolution: false, keepOnDisk: true, logger.Object);

            Assert.That(await Photo(logic, Guid.NewGuid()), Is.EqualTo(new byte[] { 0xFF, 0xD8, 0xFF }));
            Assert.That(await Photo(logic, Guid.NewGuid()), Is.EqualTo(new byte[] { 0xFF, 0xD8, 0xFF }));

            Assert.That(logger.Invocations.Count(i => i.Method.Name == nameof(ILogger.Log)), Is.EqualTo(1), "one warning, not one a photo");
        }
        finally
        {
            if (fileInItsPlace) File.Delete(CacheFolder);
            else Directory.Delete(CacheFolder, recursive: true);
        }
    }

    [Test]
    public void CacheName_KeepsFullSizeCopiesApart()
    {
        var id = Guid.NewGuid();
        Assert.That(PooledImmichFrameLogic.CacheName(id, true), Is.Not.EqualTo(PooledImmichFrameLogic.CacheName(id, false)));
    }
}
