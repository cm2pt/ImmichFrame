using ImmichFrame.Core.Immich;
using ImmichFrame.Core.Immich.Client.Models;
using ImmichFrame.Core.Interfaces;

namespace ImmichFrame.Core.Helpers;

public static class SearchFilters
{
    public static DateFilterNullable NotTrashed() => new NullDateFilter();

    public static EnumFilterAssetVisibility Visibility(IAccountSettings settings)
    {
        var visibilities = new List<AssetVisibility?> { AssetVisibility.Timeline };
        if (settings.ShowArchived)
        {
            visibilities.Add(AssetVisibility.Archive);
        }

        return new EnumFilterAssetVisibility { In = visibilities };
    }

    public static IdsFilter? ExcludedAlbums(IAccountSettings settings)
    {
        if (settings.ExcludedAlbums is not { Count: > 0 } excluded)
        {
            return null;
        }

        return new IdsFilter { None = Ids(excluded) };
    }

    public static IdsFilter? ExcludedPeople(IAccountSettings settings) =>
        settings.ExcludedPeople is { Count: > 0 } excluded ? new IdsFilter { None = Ids(excluded) } : null;

    public static IdsFilter? ExcludedTags(IReadOnlyCollection<Guid> excludedTagIds) =>
        excludedTagIds.Count > 0 ? new IdsFilter { None = Ids(excludedTagIds) } : null;

    public static EnumFilterAssetType Types(IAccountSettings settings)
    {
        var types = new List<AssetTypeEnum?> { AssetTypeEnum.IMAGE };
        if (settings.ShowVideos)
        {
            types.Add(AssetTypeEnum.VIDEO);
        }

        return new EnumFilterAssetType { In = types };
    }

    public static bool HasConfiguredSource(IAccountSettings settings) =>
        settings.ShowFavorites
        || settings.ShowAssetsInAlbums
        || settings.Albums is { Count: > 0 }
        || settings.People is { Count: > 0 }
        || settings.Tags is { Count: > 0 };

    public static SearchFilter ForAccount(
        IAccountSettings settings,
        IReadOnlyCollection<Guid> tagIds,
        IReadOnlyCollection<Guid>? excludedTagIds = null)
    {
        var filter = new SearchFilter
        {
            TrashedAt = NotTrashed(),
            Visibility = Visibility(settings),
            Type = Types(settings),
            AlbumIds = ExcludedAlbums(settings),
            PersonIds = ExcludedPeople(settings),
            TagIds = ExcludedTags(excludedTagIds ?? []),
            TakenAt = TakenAt(settings),
            Rating = Rating(settings)
        };

        var branches = Branches(settings, tagIds);
        if (branches.Count > 0)
        {
            filter.Or = branches;
        }

        return filter;
    }

    public static bool HasMatchingBranch(IAccountSettings settings, IReadOnlyCollection<Guid> tagIds) =>
        Branches(settings, tagIds).Count > 0;

    private static List<SearchFilterBranch> Branches(IAccountSettings settings, IReadOnlyCollection<Guid> tagIds)
    {
        var branches = new List<SearchFilterBranch>();
        if (settings.ShowFavorites)
        {
            branches.Add(new SearchFilterBranch { IsFavorite = new BoolFilter { Eq = true } });
        }

        if (settings.ShowAssetsInAlbums)
        {
            branches.Add(new SearchFilterBranch { HasAlbums = new BoolFilter { Eq = true } });
        }

        if (settings.Albums is { Count: > 0 } albums)
        {
            branches.Add(new SearchFilterBranch { AlbumIds = new IdsFilter { Any = Ids(albums) } });
        }

        if (settings.People is { Count: > 0 } people)
        {
            branches.Add(new SearchFilterBranch { PersonIds = new IdsFilter { Any = Ids(people) } });
        }

        if (tagIds.Count > 0)
        {
            branches.Add(new SearchFilterBranch { TagIds = new IdsFilter { Any = Ids(tagIds) } });
        }

        return branches;
    }

    private static DateFilter? TakenAt(IAccountSettings settings)
    {
        var takenAt = new DateFilter();
        var hasTakenFilter = false;
        if (settings.ImagesUntilDate is DateTime until)
        {
            // "Until 30 June" includes the 30th: a date without a time runs to the next midnight.
            takenAt.Lt = until.TimeOfDay == TimeSpan.Zero ? until.AddDays(1) : until;
            hasTakenFilter = true;
        }

        DateTime? from = settings.ImagesFromDate
            ?? (settings.ImagesFromDays is int days ? DateTime.Today.AddDays(-days) : null);
        if (from is DateTime after)
        {
            // "From 1 June" includes a photo taken at its first moment.
            takenAt.Gte = after;
            hasTakenFilter = true;
        }

        return hasTakenFilter ? takenAt : null;
    }

    private static NumberFilterNullable? Rating(IAccountSettings settings) =>
        // 0 is "any rating" (the admin page shows it so): no filter, since Immich's ">= 0" would
        // also drop every photo that has no rating at all.
        settings.Rating is int rating and > 0 ? new NumberFilterNullable { Gte = rating } : null;

    // The generated filter models use List<Guid?>.
    private static List<Guid?> Ids(IEnumerable<Guid> ids) => ids.Select(id => (Guid?)id).ToList();
}
