using System.Text.Json;
using ImmichFrame.Core.Immich.Client.Models;

namespace ImmichFrame.Core.Immich;

// What the admin page and the photo orders ask of Immich, beside what a slideshow in random order
// needs. In a file of its own, so that changes to the rest merge easily.

public partial interface IImmichApi
{
    /// <summary>One page of the photos that match, in the order asked for.</summary>
    Task<ImmichSearchPage> SearchAssetsAsync(MetadataSearchDto request, CancellationToken ct = default);

    /// <summary>The account's albums, those shared with it too.</summary>
    Task<IReadOnlyList<ImmichAlbum>> GetAllAlbumsAsync(CancellationToken ct = default);

    /// <summary>One page of the people in the library (the first is 1), without those hidden in Immich.</summary>
    Task<ImmichPeoplePage> GetPeopleAsync(int page, int size, CancellationToken ct = default);

    /// <summary>The user the API key belongs to.</summary>
    Task<ImmichUser> GetMyUserAsync(CancellationToken ct = default);

    /// <summary>What the API key may do, as far as this client knows the words for it.</summary>
    Task<IReadOnlyList<Permission>> GetMyPermissionsAsync(CancellationToken ct = default);

    /// <summary>
    /// The image of an asset in another size than the preview, with Immich's edits applied. Immich has
    /// a full size only of formats browsers can't show (HEIC, RAW) and of edited photos: for any
    /// other it sends the preview.
    /// </summary>
    Task<ImmichFileResponse> GetAssetImageAsync(Guid id, AssetMediaSize size, CancellationToken ct = default);

    /// <summary>A person's face.</summary>
    Task<ImmichFileResponse> GetPersonThumbnailAsync(Guid id, CancellationToken ct = default);

    Task<ImmichFileResponse> GetProfileImageAsync(Guid userId, CancellationToken ct = default);
}

/// <param name="NextCursor">For the next page. Null at the end.</param>
public record ImmichSearchPage(IReadOnlyList<Guid> Ids, string? NextCursor);

public record ImmichAlbum(Guid Id, string Name, int AssetCount, bool Shared, Guid? ThumbnailAssetId);

public record ImmichPerson(Guid Id, string Name);

public record ImmichPeoplePage(IReadOnlyList<ImmichPerson> People, bool HasNextPage);

public record ImmichUser(Guid Id, string? Name, string? Email, bool HasProfileImage);

public partial class ImmichApi
{
    public async Task<ImmichSearchPage> SearchAssetsAsync(MetadataSearchDto request, CancellationToken ct = default)
    {
        var found = await GetJsonAsync("POST /search/metadata", SearchResponseDto.CreateFromDiscriminatorValue,
            o => _client.Search.Metadata.PostAsync(request, c => c.Options.Add(o), ct), ct);
        return new ImmichSearchPage(
            found.Assets?.Items?.Select(a => a.Id).OfType<Guid>().ToList() ?? [],
            found.Assets?.NextCursor);
    }

    public async Task<IReadOnlyList<ImmichAlbum>> GetAllAlbumsAsync(CancellationToken ct = default)
    {
        var albums = await GetJsonListAsync("GET /albums", AlbumResponseDto.CreateFromDiscriminatorValue,
            o => _client.Albums.GetAsync(c => c.Options.Add(o), ct), ct);
        return albums.Select(a => a.ToLibrary()).ToList();
    }

    public async Task<ImmichPeoplePage> GetPeopleAsync(int page, int size, CancellationToken ct = default)
    {
        var people = await GetJsonAsync("GET /people", PeopleResponseDto.CreateFromDiscriminatorValue,
            o => _client.People.GetAsync(c =>
            {
                c.QueryParameters.Page = page;
                c.QueryParameters.Size = size;
                c.QueryParameters.WithHidden = false;
                c.Options.Add(o);
            }, ct), ct);
        return new ImmichPeoplePage(
            people.People?.Where(p => p.IsHidden != true).Select(p => p.ToLibrary()).ToList() ?? [],
            // An empty page is the last one, whatever it says.
            people.HasNextPage == true && people.People is { Count: > 0 });
    }

    public async Task<ImmichUser> GetMyUserAsync(CancellationToken ct = default)
    {
        var me = await GetJsonAsync("GET /users/me", UserAdminResponseDto.CreateFromDiscriminatorValue,
            o => _client.Users.Me.GetAsync(c => c.Options.Add(o), ct), ct);
        return me.ToLibrary();
    }

    public async Task<IReadOnlyList<Permission>> GetMyPermissionsAsync(CancellationToken ct = default)
    {
        var key = await GetJsonAsync("GET /api-keys/me", ApiKeyResponseDto.CreateFromDiscriminatorValue,
            o => _client.ApiKeys.Me.GetAsync(c => c.Options.Add(o), ct), ct);
        return key.ToPermissions();
    }

    public async Task<ImmichFileResponse> GetAssetImageAsync(Guid id, AssetMediaSize size, CancellationToken ct = default)
    {
        var response = await SendAsync($"GET /assets/{id}/thumbnail",
            o => _client.Assets[id].Thumbnail.GetAsync(c =>
            {
                c.QueryParameters.Edited = true;
                c.QueryParameters.Size = size;
                c.Options.Add(o);
            }, ct));
        return await ToFileResponseAsync(response, ct);
    }

    public async Task<ImmichFileResponse> GetPersonThumbnailAsync(Guid id, CancellationToken ct = default)
    {
        var response = await SendAsync($"GET /people/{id}/thumbnail",
            o => _client.People[id].Thumbnail.GetAsync(c => c.Options.Add(o), ct));
        return await ToFileResponseAsync(response, ct);
    }

    public async Task<ImmichFileResponse> GetProfileImageAsync(Guid userId, CancellationToken ct = default)
    {
        var response = await SendAsync($"GET /users/{userId}/profile-image",
            o => _client.Users[userId].ProfileImage.GetAsync(c => c.Options.Add(o), ct));
        return await ToFileResponseAsync(response, ct);
    }

    /// <summary>
    /// An answer that can't be read (a sign-in page, another app's JSON) is an error of that call like
    /// any other: <see cref="ImmichApiException"/>, with the status it came with.
    /// </summary>
    private static async Task<T> Readable<T>(string operation, HttpResponseMessage response, Func<Task<T>> read)
    {
        try
        {
            return await read();
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        {
            throw new ImmichApiException(operation, (int)response.StatusCode, null, $"The answer to {operation} can't be read. {ex.Message}");
        }
    }
}

internal static partial class ImmichMapping
{
    public static ImmichAlbum ToLibrary(this AlbumResponseDto album) => new(
        Require(album.Id, "album id"),
        album.AlbumName ?? string.Empty,
        album.AssetCount ?? 0,
        album.Shared ?? false,
        album.AlbumThumbnailAssetId);

    public static ImmichPerson ToLibrary(this PersonResponseDto person) => new(
        Require(person.Id, "person id"),
        person.Name ?? string.Empty);

    public static ImmichUser ToLibrary(this UserAdminResponseDto user) => new(
        Require(user.Id, "user id"),
        user.Name,
        user.Email,
        !string.IsNullOrEmpty(user.ProfileImagePath));

    public static IReadOnlyList<Permission> ToPermissions(this ApiKeyResponseDto key)
    {
        // Another app's JSON has no key in it. An empty list alone is a real answer (Immich takes away permissions it drops).
        Require(key.Id, "API key id");
        return key.Permissions?.OfType<Permission>().ToList() ?? [];
    }
}
