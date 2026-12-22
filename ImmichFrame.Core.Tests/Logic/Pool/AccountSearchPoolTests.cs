using ImmichFrame.Core.Api;
using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using ImmichFrame.Core.Logic.Pool;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.Core.Tests.Logic.Pool;

[TestFixture]
public class AccountSearchPoolTests
{
    private Mock<IApiCache> _cache;
    private Mock<ImmichApi> _api;
    private Mock<IAccountSettings> _settings;
    private AccountSearchPool _pool;

    [SetUp]
    public void Setup()
    {
        _cache = new Mock<IApiCache>();
        _cache.Setup(c => c.GetOrAddAsync(It.IsAny<string>(), It.IsAny<Func<Task<ICollection<TagResponseDto>>>>()))
            .Returns<string, Func<Task<ICollection<TagResponseDto>>>>((_, factory) => factory());
        _cache.Setup(c => c.GetOrAddAsync(It.IsAny<string>(), It.IsAny<Func<Task<long>>>()))
            .Returns<string, Func<Task<long>>>((_, factory) => factory());
        _api = new Mock<ImmichApi>(null, null);
        _api.Setup(a => a.SearchRandomAsync(It.IsAny<RandomSearchDto>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<AssetResponseDto>());
        _api.Setup(a => a.SearchAssetStatisticsAsync(It.IsAny<StatisticsSearchDto>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SearchStatisticsResponseDto { Total = 0 });
        _settings = new Mock<IAccountSettings>();
        _settings.SetupGet(s => s.ImmichServerUrl).Returns("https://photos.example");
        _settings.SetupGet(s => s.Albums).Returns(new List<Guid>());
        _settings.SetupGet(s => s.People).Returns(new List<Guid>());
        _settings.SetupGet(s => s.Tags).Returns(new List<string>());
        _settings.SetupGet(s => s.ExcludedAlbums).Returns(new List<Guid>());
        _pool = new AccountSearchPool(_cache.Object, _api.Object, _settings.Object);
    }

    [Test]
    public async Task GetAssets_WithoutSources_SearchesTheLibrary()
    {
        await _pool.GetAssets(5);

        VerifyRandom(dto =>
            dto.Size == 5 &&
            dto.WithExif == true &&
            dto.WithPeople == true &&
            dto.Filter!.Or == null &&
            dto.Filter.TrashedAt != null &&
            dto.Filter.AlbumIds == null &&
            dto.Filter.Visibility!.In.Contains(AssetVisibility.Timeline) &&
            !dto.Filter.Visibility.In.Contains(AssetVisibility.Archive) &&
            dto.Filter.Type!.In.Contains(AssetTypeEnum.IMAGE) &&
            !dto.Filter.Type.In.Contains(AssetTypeEnum.VIDEO));
    }

    [Test]
    public async Task GetAssets_ShowVideos_AddsVideoType()
    {
        _settings.SetupGet(s => s.ShowVideos).Returns(true);

        await _pool.GetAssets(1);

        VerifyRandom(dto =>
            dto.Filter!.Type!.In.Contains(AssetTypeEnum.IMAGE) &&
            dto.Filter.Type.In.Contains(AssetTypeEnum.VIDEO));
    }

    [Test]
    public async Task GetAssets_ShowArchived_AddsArchiveVisibility()
    {
        _settings.SetupGet(s => s.ShowArchived).Returns(true);

        await _pool.GetAssets(1);

        VerifyRandom(dto =>
            dto.Filter!.Visibility!.In.Contains(AssetVisibility.Timeline) &&
            dto.Filter.Visibility.In.Contains(AssetVisibility.Archive));
    }

    [Test]
    public async Task GetAssets_Rating_SetsGte()
    {
        _settings.SetupGet(s => s.Rating).Returns(3);

        await _pool.GetAssets(1);

        VerifyRandom(dto => dto.Filter!.Rating!.Gte == 3);
    }

    [Test]
    public async Task GetAssets_ImagesFromDays_SetsTakenAfter()
    {
        _settings.SetupGet(s => s.ImagesFromDays).Returns(10);
        var expected = DateTime.Today.AddDays(-10);

        await _pool.GetAssets(1);

        VerifyRandom(dto => dto.Filter!.TakenAt!.Gte.HasValue && dto.Filter.TakenAt.Gte.Value.Date == expected.Date);
    }

    [Test]
    public async Task GetAssets_ImagesFromDate_WinsOverFromDays()
    {
        var fromDate = new DateTime(2020, 6, 1);
        _settings.SetupGet(s => s.ImagesFromDate).Returns(fromDate);
        _settings.SetupGet(s => s.ImagesFromDays).Returns(10);

        await _pool.GetAssets(1);

        VerifyRandom(dto => dto.Filter!.TakenAt!.Gte.HasValue && dto.Filter.TakenAt.Gte.Value.Date == fromDate.Date);
    }

    // REGRESSION: "Until 1 January" sent "taken before 1 January 00:00", leaving out every photo
    // of the day the admin picked. A date without a time now runs to the next midnight.
    [Test]
    public async Task GetAssets_ImagesUntilDate_IncludesThatDay()
    {
        var until = new DateTime(2024, 1, 1);
        _settings.SetupGet(s => s.ImagesUntilDate).Returns(until);

        await _pool.GetAssets(1);

        VerifyRandom(dto => dto.Filter!.TakenAt!.Lt.HasValue && dto.Filter.TakenAt.Lt.Value.Date == until.AddDays(1).Date);
    }

    [Test]
    public async Task GetAssets_ImagesUntilDateWithATime_IsUsedAsGiven()
    {
        var until = new DateTime(2024, 1, 1, 18, 30, 0);
        _settings.SetupGet(s => s.ImagesUntilDate).Returns(until);

        await _pool.GetAssets(1);

        VerifyRandom(dto => dto.Filter!.TakenAt!.Lt.HasValue && dto.Filter.TakenAt.Lt.Value.DateTime == until);
    }

    [Test]
    public async Task GetAssets_ExcludedAlbums_SentAsNone()
    {
        var excludedAlbumId = Guid.NewGuid();
        _settings.SetupGet(s => s.ExcludedAlbums).Returns(new List<Guid> { excludedAlbumId });

        await _pool.GetAssets(1);

        VerifyRandom(dto => dto.Filter!.AlbumIds!.None.Contains(excludedAlbumId));
        _api.Verify(a => a.SearchAssetsAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<MetadataSearchDto>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Test]
    public async Task GetAssets_EmptyExcludedAlbums_OmitsAlbumFilter()
    {
        await _pool.GetAssets(1);

        VerifyRandom(dto => dto.Filter!.AlbumIds == null);
    }

    [Test]
    public async Task GetAssets_NullExcludedAlbums_OmitsAlbumFilter()
    {
        _settings.SetupGet(s => s.ExcludedAlbums).Returns((List<Guid>)null!);

        await _pool.GetAssets(1);

        VerifyRandom(dto => dto.Filter!.AlbumIds == null);
    }

    [Test]
    public async Task GetAssets_WithSources_OrsOnlyConfiguredBranches()
    {
        var albumId = Guid.NewGuid();
        var personId = Guid.NewGuid();
        var excludedAlbumId = Guid.NewGuid();
        _settings.SetupGet(s => s.ShowFavorites).Returns(true);
        _settings.SetupGet(s => s.Albums).Returns(new List<Guid> { albumId });
        _settings.SetupGet(s => s.People).Returns(new List<Guid> { personId });
        _settings.SetupGet(s => s.ExcludedAlbums).Returns(new List<Guid> { excludedAlbumId });

        await _pool.GetAssets(1);

        VerifyRandom(dto =>
            dto.Filter!.AlbumIds!.None.Contains(excludedAlbumId) &&
            dto.Filter.Or.Count == 3 &&
            dto.Filter.Or.Any(branch => branch.IsFavorite != null && branch.IsFavorite.Eq) &&
            dto.Filter.Or.Any(branch => branch.AlbumIds != null && branch.AlbumIds.Any.Contains(albumId) && branch.AlbumIds.None == null) &&
            dto.Filter.Or.Any(branch => branch.PersonIds != null && branch.PersonIds.Any.Contains(personId)));
    }

    [Test]
    public async Task GetAssets_Tags_MatchFullPathCaseSensitively()
    {
        var match = Guid.NewGuid();
        var wrongCase = Guid.NewGuid();
        var wrongParent = Guid.NewGuid();
        _settings.SetupGet(s => s.Tags).Returns(new List<string> { "Parent/Child" });
        _api.Setup(a => a.GetAllTagsAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<TagResponseDto>
            {
                new() { Id = match, Value = "Parent/Child" },
                new() { Id = wrongCase, Value = "parent/child" },
                new() { Id = wrongParent, Value = "Other/Child" }
            });

        await _pool.GetAssets(1);

        VerifyRandom(dto =>
            dto.Filter!.Or.Count == 1 &&
            dto.Filter.Or.Single().TagIds!.Any.Contains(match) &&
            !dto.Filter.Or.Single().TagIds.Any.Contains(wrongCase) &&
            !dto.Filter.Or.Single().TagIds.Any.Contains(wrongParent));
    }

    [Test]
    public async Task GetAssets_UnmatchedTagsOnly_DoesNotSearch()
    {
        _settings.SetupGet(s => s.Tags).Returns(new List<string> { "missing" });
        _api.Setup(a => a.GetAllTagsAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<TagResponseDto>());

        var result = await _pool.GetAssets(5);

        Assert.That(result, Is.Empty);
        _api.Verify(a => a.SearchRandomAsync(It.IsAny<RandomSearchDto>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Test]
    public async Task GetAssetCount_UsesTheSameFilter()
    {
        _settings.SetupGet(s => s.ShowFavorites).Returns(true);
        _api.Setup(a => a.SearchAssetStatisticsAsync(It.IsAny<StatisticsSearchDto>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SearchStatisticsResponseDto { Total = 12 });

        var count = await _pool.GetAssetCount();

        Assert.That(count, Is.EqualTo(12));
        _api.Verify(a => a.SearchAssetStatisticsAsync(It.Is<StatisticsSearchDto>(dto =>
            dto.Filter!.Or.Any(branch => branch.IsFavorite != null && branch.IsFavorite.Eq) &&
            dto.Filter.Visibility!.In.Contains(AssetVisibility.Timeline)
        ), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Test]
    public async Task GetAssetCount_UnmatchedTagsOnly_IsZeroWithoutStatisticsCall()
    {
        _settings.SetupGet(s => s.Tags).Returns(new List<string> { "missing" });
        _api.Setup(a => a.GetAllTagsAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<TagResponseDto>());

        var count = await _pool.GetAssetCount();

        Assert.That(count, Is.EqualTo(0));
        _api.Verify(a => a.SearchAssetStatisticsAsync(It.IsAny<StatisticsSearchDto>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Test]
    public async Task GetAssetCount_SameFilter_IsServedFromCache()
    {
        using var cache = new ApiCache(TimeSpan.FromHours(1));
        var pool = new AccountSearchPool(cache, _api.Object, _settings.Object);
        _api.Setup(a => a.SearchAssetStatisticsAsync(It.IsAny<StatisticsSearchDto>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SearchStatisticsResponseDto { Total = 7 });

        Assert.That(await pool.GetAssetCount(), Is.EqualTo(7));
        Assert.That(await pool.GetAssetCount(), Is.EqualTo(7));

        _api.Verify(a => a.SearchAssetStatisticsAsync(It.IsAny<StatisticsSearchDto>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Test]
    public async Task GetAssets_ExcludedPeople_SentAsNone()
    {
        var person = Guid.NewGuid();
        _settings.SetupGet(s => s.ExcludedPeople).Returns(new List<Guid> { person });

        await _pool.GetAssets(1);

        VerifyRandom(dto => dto.Filter!.PersonIds!.None.Contains(person) && dto.Filter.Or == null);
    }

    [Test]
    public async Task GetAssets_ExcludedTags_ResolvedAndSentAsNone()
    {
        var tagId = Guid.NewGuid();
        _settings.SetupGet(s => s.ExcludedTags).Returns(new List<string> { "Screenshots" });
        _api.Setup(a => a.GetAllTagsAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(new List<TagResponseDto> { new() { Id = tagId, Value = "Screenshots", Name = "Screenshots" } });

        await _pool.GetAssets(1);

        VerifyRandom(dto => dto.Filter!.TagIds!.None.Contains(tagId) && dto.Filter.Or == null);
    }

    [Test]
    public async Task GetAssets_NoExclusions_OmitsPersonAndTagFilters()
    {
        await _pool.GetAssets(1);

        VerifyRandom(dto => dto.Filter!.PersonIds == null && dto.Filter.TagIds == null);
    }

    [Test]
    public async Task GetAssets_ShowAssetsInAlbums_AddsAHasAlbumsBranch_AndKeepsExclusions()
    {
        var excluded = Guid.NewGuid();
        _settings.SetupGet(s => s.ShowAssetsInAlbums).Returns(true);
        _settings.SetupGet(s => s.ExcludedAlbums).Returns(new List<Guid> { excluded });

        await _pool.GetAssets(1);

        VerifyRandom(dto =>
            dto.Filter!.Or!.Count == 1 &&
            dto.Filter.Or.Single().HasAlbums!.Eq == true &&
            dto.Filter.AlbumIds!.None.Contains(excluded));
    }

    // --- Ordered slideshows: the deck ---

    private List<Guid> SetupLibrary(int count)
    {
        var ids = Enumerable.Range(0, count).Select(_ => Guid.NewGuid()).ToList();
        _api.Setup(a => a.SearchAssetsAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<MetadataSearchDto>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string _, string _, MetadataSearchDto dto, CancellationToken _) =>
            {
                // Two pages of at most 3, by cursor.
                var start = dto.Cursor == null ? 0 : int.Parse(dto.Cursor);
                var page = ids.Skip(start).Take(3).Select(id => new AssetResponseDto { Id = id }).ToList();
                return new SearchResponseDto
                {
                    Assets = new SearchAssetResponseDto
                    {
                        Items = page,
                        NextCursor = start + 3 < ids.Count ? (start + 3).ToString() : null!
                    }
                };
            });
        SetupLibraryAssets();
        return ids;
    }

    private AccountSearchPool OrderedPool(string order) =>
        new(_cache.Object, _api.Object, _settings.Object, () => order, new Random(42));

    [Test]
    public async Task Shuffle_ShowsEveryPhotoOnce_ThenReshuffles()
    {
        var ids = SetupLibrary(7);
        var pool = OrderedPool(SlideshowOrders.Shuffle);

        var firstRound = new List<Guid>();
        for (var i = 0; i < 7; i++)
        {
            firstRound.AddRange((await pool.GetAssets(1)).Select(a => a.Id));
        }

        Assert.That(firstRound, Is.EquivalentTo(ids), "each photo exactly once per round");
        var secondRound = (await pool.GetAssets(7)).Select(a => a.Id).ToList();
        Assert.That(secondRound, Is.EquivalentTo(ids), "a new round deals them all again");
        _api.Verify(a => a.SearchRandomAsync(It.IsAny<RandomSearchDto>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    // REGRESSION: Immich 400s with "Deprecated field order cannot be combined with filter/orderBy",
    // so the deck asks with OrderBy only (the Order checks below lock that in).
    [Test]
    public async Task OldestFirst_KeepsTheLibraryOrder_AndAsksAscending()
    {
        var ids = SetupLibrary(5);
        var pool = OrderedPool(SlideshowOrders.OldestFirst);

        var dealt = (await pool.GetAssets(5)).Select(a => a.Id).ToList();

        Assert.That(dealt, Is.EqualTo(ids));
        _api.Verify(a => a.SearchAssetsAsync(It.IsAny<string>(), It.IsAny<string>(),
            It.Is<MetadataSearchDto>(d => d.Order == null && d.OrderBy.Direction == AssetOrder.Asc),
            It.IsAny<CancellationToken>()), Times.AtLeastOnce);
    }

    [Test]
    public async Task NewestFirst_AsksDescending()
    {
        SetupLibrary(2);
        await OrderedPool(SlideshowOrders.NewestFirst).GetAssets(1);

        _api.Verify(a => a.SearchAssetsAsync(It.IsAny<string>(), It.IsAny<string>(),
            It.Is<MetadataSearchDto>(d => d.Order == null && d.OrderBy.Direction == AssetOrder.Desc),
            It.IsAny<CancellationToken>()), Times.AtLeastOnce);
    }

    [Test]
    public async Task Peek_DoesNotUseUpTheDeck()
    {
        var ids = SetupLibrary(5);
        var pool = OrderedPool(SlideshowOrders.OldestFirst);

        var peeked = (await pool.PeekAssets(3)).Select(a => a.Id).ToList();
        var dealt = (await pool.GetAssets(3)).Select(a => a.Id).ToList();

        Assert.That(peeked, Is.EqualTo(ids.Take(3)));
        Assert.That(dealt, Is.EqualTo(peeked), "what Up next showed is what the frame shows");
    }

    // REGRESSION: a peek that ran past the end of the deck rebuilt it and reset the screens'
    // place to 0, so the frame skipped the rest of the round.
    [Test]
    public async Task Peek_PastTheEndOfARound_DoesNotSkipTheRest()
    {
        var ids = SetupLibrary(5);
        var pool = OrderedPool(SlideshowOrders.Shuffle);
        var firstRound = (await pool.GetAssets(3)).Select(a => a.Id).ToList();

        var peeked = (await pool.PeekAssets(4)).Select(a => a.Id).ToList();
        var rest = (await pool.GetAssets(2)).Select(a => a.Id).ToList();
        var nextRound = (await pool.GetAssets(2)).Select(a => a.Id).ToList();

        Assert.That(firstRound.Concat(rest), Is.EquivalentTo(ids), "the round finishes");
        Assert.That(peeked, Is.EqualTo(rest.Concat(nextRound)), "Up next matched what came next");
    }

    [Test]
    public async Task Deck_SkipsPhotosDeletedSinceItWasBuilt()
    {
        var ids = SetupLibrary(3);
        _api.Setup(a => a.GetAssetInfoAsync(ids[1], null, null, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new ApiException("gone", 400, null, null, null));
        var pool = OrderedPool(SlideshowOrders.OldestFirst);

        var dealt = (await pool.GetAssets(2)).Select(a => a.Id).ToList();

        Assert.That(dealt, Is.EqualTo(new[] { ids[0], ids[2] }));
    }

    [Test]
    public async Task Deck_EmptyLibrary_ReturnsNothing()
    {
        SetupLibrary(0);
        Assert.That(await OrderedPool(SlideshowOrders.Shuffle).GetAssets(5), Is.Empty);
    }

    [Test]
    public async Task Deck_ChangingTheOrder_RebuildsIt()
    {
        var ids = SetupLibrary(4);
        var order = SlideshowOrders.OldestFirst;
        var pool = new AccountSearchPool(_cache.Object, _api.Object, _settings.Object, () => order);
        await pool.GetAssets(2);

        order = SlideshowOrders.NewestFirst;
        await pool.GetAssets(1);

        _api.Verify(a => a.SearchAssetsAsync(It.IsAny<string>(), It.IsAny<string>(),
            It.Is<MetadataSearchDto>(d => d.OrderBy.Direction == AssetOrder.Desc), It.IsAny<CancellationToken>()), Times.AtLeastOnce);
    }

    private void SetupAssetFailure(int status, params Guid[] ids)
    {
        foreach (var id in ids)
        {
            _api.Setup(a => a.GetAssetInfoAsync(id, null, null, It.IsAny<CancellationToken>()))
                .ThrowsAsync(new ApiException("failed", status, null, null, null));
        }
    }

    private int AssetRequests() =>
        _api.Invocations.Count(i => i.Method.Name == nameof(ImmichApi.GetAssetInfoAsync));

    private int LibraryReads() =>
        _api.Invocations.Count(i => i.Method.Name == nameof(ImmichApi.SearchAssetsAsync));

    // REGRESSION: every error counted as "photo deleted", so an outage walked the whole deck and
    // the slideshow lost its place.
    [TestCase(401)]
    [TestCase(429)]
    [TestCase(502)]
    public async Task Deck_ImmichFailing_Throws_AndKeepsItsPlace(int status)
    {
        var ids = SetupLibrary(9);
        var pool = OrderedPool(SlideshowOrders.OldestFirst);
        await pool.GetAssets(2);
        SetupAssetFailure(status, ids.ToArray());
        var before = AssetRequests();

        Assert.ThrowsAsync<ApiException>(() => pool.GetAssets(2));
        Assert.That(AssetRequests() - before, Is.EqualTo(2), "it stops at the first batch");

        SetupLibraryAssets();
        Assert.That((await pool.GetAssets(2)).Select(a => a.Id), Is.EqualTo(ids.Skip(2).Take(2)));
    }

    // The round a failed request had built is dealt by the next one, not built again.
    [Test]
    public async Task Deck_FailingRightAfterABuild_KeepsTheDeck()
    {
        var ids = SetupLibrary(3);
        var pool = OrderedPool(SlideshowOrders.Shuffle);
        SetupAssetFailure(502, ids.ToArray());
        Assert.ThrowsAsync<ApiException>(() => pool.GetAssets(1));
        SetupLibraryAssets();

        await pool.GetAssets(1);

        Assert.That(LibraryReads(), Is.EqualTo(1));
    }

    [Test]
    public async Task Deck_ManyDeletedPhotos_StopsAndGoesOnFromThereNextTime()
    {
        var ids = SetupLibrary(AccountSearchPool.MaxMissesPerCall + 3);
        SetupAssetFailure(404, ids.Take(AccountSearchPool.MaxMissesPerCall).ToArray());
        var pool = OrderedPool(SlideshowOrders.OldestFirst);

        Assert.That(await pool.GetAssets(1), Is.Empty);
        Assert.That(AssetRequests(), Is.EqualTo(AccountSearchPool.MaxMissesPerCall));

        Assert.That((await pool.GetAssets(1)).Single().Id, Is.EqualTo(ids[AccountSearchPool.MaxMissesPerCall]));
    }

    // REGRESSION: a photo Immich can't give (500), or whose answer the client can't read (200), failed
    // every batch it was in, so an ordered slideshow stayed there for good.
    [TestCase(500, 4)]
    [TestCase(200, 4)]
    [TestCase(502, 4)]
    [TestCase(500, 1)]
    [TestCase(200, 1)]
    public async Task Deck_OnePhotoThatAlwaysFails_IsSkipped(int status, int batch)
    {
        var ids = SetupLibrary(9);
        SetupAssetFailure(status, ids[2]);
        var pool = OrderedPool(SlideshowOrders.OldestFirst);

        var dealt = new List<Guid>();
        while (dealt.Count < 8)
        {
            dealt.AddRange((await pool.GetAssets(Math.Min(batch, 8 - dealt.Count))).Select(a => a.Id));
        }

        Assert.That(dealt, Is.EqualTo(ids.Where(id => id != ids[2])));
    }

    [Test]
    public async Task Deck_LastPhotosFailing_AreSkipped()
    {
        var ids = SetupLibrary(9);
        SetupAssetFailure(500, ids[7], ids[8]);
        var pool = OrderedPool(SlideshowOrders.OldestFirst);
        await pool.GetAssets(7);

        Assert.That((await pool.GetAssets(2)).Select(a => a.Id), Is.EqualTo(ids.Take(2)), "the next round");
    }

    [TestCase(500)]
    [TestCase(200)]
    public async Task Deck_EveryPhotoFailing_IsAnOutage(int status)
    {
        var ids = SetupLibrary(30);
        var pool = OrderedPool(SlideshowOrders.OldestFirst);
        await pool.GetAssets(2);
        SetupAssetFailure(status, ids.ToArray());

        for (var i = 0; i < 5; i++)
        {
            Assert.ThrowsAsync<ApiException>(() => pool.GetAssets(1));
            Assert.ThrowsAsync<ApiException>(() => pool.GetAssets(4));
        }

        SetupLibraryAssets();
        Assert.That((await pool.GetAssets(2)).Select(a => a.Id), Is.EqualTo(ids.Skip(2).Take(2)));
    }

    // Now and then a request gets through while Immich is going down: the photos that didn't are
    // shown once it's back, not dropped.
    [Test]
    public async Task Deck_PartialOutage_LosesNoPhoto()
    {
        var ids = SetupLibrary(30);
        var pool = OrderedPool(SlideshowOrders.OldestFirst);
        SetupAssetFailure(502, ids.Where((_, i) => i % 5 != 0).ToArray());

        var dealt = (await pool.GetAssets(10)).Select(a => a.Id).ToList();
        Assert.That(dealt, Is.EqualTo(ids.Take(1)));
        Assert.ThrowsAsync<ApiException>(() => pool.GetAssets(10));

        SetupLibraryAssets();
        Assert.That((await pool.GetAssets(10)).Select(a => a.Id), Is.EqualTo(ids.Skip(1).Take(10)));
    }

    [TestCase(401)]
    [TestCase(429)]
    public async Task Deck_RefusedInTheMiddleOfABatch_KeepsItsPlace(int status)
    {
        var ids = SetupLibrary(9);
        SetupAssetFailure(status, ids[2]);
        var pool = OrderedPool(SlideshowOrders.OldestFirst);

        Assert.ThrowsAsync<ApiException>(() => pool.GetAssets(4));

        SetupLibraryAssets();
        Assert.That((await pool.GetAssets(4)).Select(a => a.Id), Is.EqualTo(ids.Take(4)));
    }

    [Test]
    public async Task Deck_CalledOff_IsNotAFailedPhoto()
    {
        var ids = SetupLibrary(9);
        using var cts = new CancellationTokenSource();
        _api.Setup(a => a.GetAssetInfoAsync(ids[1], null, null, It.IsAny<CancellationToken>()))
            .Callback(cts.Cancel).ThrowsAsync(new TaskCanceledException());
        var pool = OrderedPool(SlideshowOrders.OldestFirst);

        Assert.That(async () => await pool.GetAssets(4, cts.Token), Throws.InstanceOf<OperationCanceledException>());

        SetupLibraryAssets();
        Assert.That((await pool.GetAssets(4)).Select(a => a.Id), Is.EqualTo(ids.Take(4)));
    }

    // REGRESSION: with more photos deleted at once than a call skips, the frame got an empty batch
    // ("No assets were found!") until it was past them.
    [Test]
    public async Task Deck_ManyDeletedPhotos_TheRoundGoesOnWithWhatIsLeft()
    {
        var ids = SetupLibrary(3 * AccountSearchPool.MaxMissesPerCall);
        var pool = OrderedPool(SlideshowOrders.OldestFirst);
        await pool.GetAssets(2);
        var deleted = ids.Skip(2).Take(250).ToList();
        SetupAssetFailure(400, deleted.ToArray());
        ids.RemoveAll(deleted.Contains);

        Assert.That((await pool.GetAssets(3)).Select(a => a.Id), Is.EqualTo(ids.Skip(2).Take(3)));
        Assert.That((await pool.GetAssets(3)).Select(a => a.Id), Is.EqualTo(ids.Skip(5).Take(3)));
    }

    [Test]
    public async Task Deck_KeyWithoutAccess_StopsAfterOneRebuild()
    {
        var ids = SetupLibrary(5 * AccountSearchPool.MaxMissesPerCall);
        var pool = OrderedPool(SlideshowOrders.Shuffle);
        await pool.GetAssets(1);
        SetupAssetFailure(400, ids.ToArray());
        var before = AssetRequests();

        Assert.That(await pool.GetAssets(25), Is.Empty);

        Assert.That(AssetRequests() - before, Is.EqualTo(2 * AccountSearchPool.MaxMissesPerCall));
    }

    // Each account change starts a new pool, and the admin's preview peeks at it: by date that
    // takes one page, not the whole library.
    [Test]
    public async Task Peek_ByDate_ReadsOnePage_AndMatchesWhatComesNext()
    {
        var ids = SetupLibrary(9);
        SetupAssetFailure(400, ids[0]);
        var pool = OrderedPool(SlideshowOrders.OldestFirst);

        var peeked = (await pool.PeekAssets(1)).Select(a => a.Id).ToList();
        Assert.That(peeked, Is.EqualTo(new[] { ids[1] }), "a deleted photo falls back to the whole deck");
        SetupLibraryAssets();

        pool = OrderedPool(SlideshowOrders.OldestFirst);
        var before = LibraryReads();
        peeked = (await pool.PeekAssets(3)).Select(a => a.Id).ToList();

        Assert.That(LibraryReads() - before, Is.EqualTo(1));
        Assert.That(peeked, Is.EqualTo((await pool.GetAssets(3)).Select(a => a.Id)));
    }

    [Test]
    public void Replaced_StopsBuildingItsDeck()
    {
        SetupLibrary(9);
        using var replaced = new CancellationTokenSource();
        _api.Setup(a => a.SearchAssetsAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<MetadataSearchDto>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string _, string _, MetadataSearchDto _, CancellationToken _) =>
            {
                replaced.Cancel();
                return new SearchResponseDto
                {
                    Assets = new SearchAssetResponseDto { Items = [new AssetResponseDto { Id = Guid.NewGuid() }], NextCursor = "more" }
                };
            });
        var pool = new AccountSearchPool(_cache.Object, _api.Object, _settings.Object, () => SlideshowOrders.Shuffle, replaced: replaced.Token);

        Assert.That(async () => await pool.GetAssets(1), Throws.InstanceOf<OperationCanceledException>());
        Assert.That(LibraryReads(), Is.EqualTo(1));
    }

    private void SetupLibraryAssets() =>
        _api.Setup(a => a.GetAssetInfoAsync(It.IsAny<Guid>(), null, null, It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid id, string _, string _, CancellationToken _) => new AssetResponseDto { Id = id });

    private void VerifyRandom(Func<RandomSearchDto, bool> match) =>
        _api.Verify(a => a.SearchRandomAsync(It.Is<RandomSearchDto>(dto => match(dto)), It.IsAny<CancellationToken>()), Times.Once);
}
