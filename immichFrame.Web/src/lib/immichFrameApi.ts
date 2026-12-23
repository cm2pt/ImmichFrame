/**
 * ImmichFrame.WebApi
 * 1.0
 * DO NOT MODIFY - This file has been generated using oazapfts.
 * See https://www.npmjs.com/package/oazapfts
 */
import * as Oazapfts from "@oazapfts/runtime";
import * as QS from "@oazapfts/runtime/query";
export const defaults: Oazapfts.Defaults<Oazapfts.CustomHeaders> = {
    headers: {},
    baseUrl: "/"
};
const oazapfts = Oazapfts.runtime(defaults);
export const servers = {};
export type AdminStatusDto = {
    state?: AdminUiState;
};
export type AdminSetupDto = {
    adminPassword?: string | null;
};
export type GeneralSettings = {
    downloadImages?: boolean;
    language?: string | null;
    imageLocationFormat?: string | null;
    photoDateFormat?: string | null;
    interval?: number;
    transitionDuration?: number;
    showClock?: boolean;
    clockFormat?: string | null;
    clockDateFormat?: string | null;
    showProgressBar?: boolean;
    showPhotoDate?: boolean;
    showImageDesc?: boolean;
    showPeopleDesc?: boolean;
    showPeopleAge?: boolean;
    showTagsDesc?: boolean;
    showAlbumName?: boolean;
    showImageLocation?: boolean;
    primaryColor?: string | null;
    secondaryColor?: string | null;
    style?: string | null;
    baseFontSize?: string | null;
    showWeatherDescription?: boolean;
    weatherIconUrl?: string | null;
    imageZoom?: boolean;
    imagePan?: boolean;
    imageFill?: boolean;
    useFullResolution?: boolean;
    playAudio?: boolean;
    layout?: string | null;
    renewImagesDuration?: number;
    webcalendars?: string[] | null;
    calendarDaysAhead?: number;
    slideshowOrder?: string | null;
    refreshAlbumPeopleInterval?: number;
    weatherApiKey?: string | null;
    unitSystem?: string | null;
    weatherLatLong?: string | null;
    webhook?: string | null;
    authenticationSecret?: string | null;
    adminPassword?: string | null;
};
export type ServerAccountSettings = {
    name?: string | null;
    immichServerUrl?: string | null;
    apiKey?: string | null;
    apiKeyFile?: string | null;
    showMemories?: boolean;
    showOnThisDayMemories?: boolean;
    showBirthdayMemories?: boolean;
    showFavorites?: boolean;
    showAssetsInAlbums?: boolean;
    showArchived?: boolean;
    showVideos?: boolean;
    imagesFromDays?: number | null;
    imagesFromDate?: string | null;
    imagesUntilDate?: string | null;
    albums?: string[] | null;
    excludedAlbums?: string[] | null;
    people?: string[] | null;
    tags?: string[] | null;
    excludedPeople?: string[] | null;
    excludedTags?: string[] | null;
    rating?: number | null;
};
export type ServerSettings = {
    General?: GeneralSettings;
    Accounts?: ServerAccountSettings[] | null;
};
export type SettingsUpdateResultDto = {
    warnings?: string[] | null;
    settings?: ServerSettings;
};
export type ProblemDetails = {
    "type"?: string | null;
    title?: string | null;
    status?: number | null;
    detail?: string | null;
    instance?: string | null;
    [key: string]: any;
};
export type AccountTestResultDto = {
    success?: boolean;
    message?: string | null;
    version?: string | null;
};
export type AdminInfoDto = {
    version?: string | null;
    passwordFromEnvironment?: boolean;
};
export type LibraryAlbumDto = {
    id?: string;
    name?: string | null;
    assetCount?: number;
    shared?: boolean;
    thumbnailAssetId?: string | null;
};
export type LibraryPersonDto = {
    id?: string;
    name?: string | null;
};
export type LibraryTagDto = {
    id?: string;
    name?: string | null;
};
export type AccountLibraryDto = {
    success?: boolean;
    message?: string | null;
    userName?: string | null;
    totalAssets?: number | null;
    favoriteCount?: number | null;
    matchingAssets?: number | null;
    albums?: LibraryAlbumDto[] | null;
    people?: LibraryPersonDto[] | null;
    tags?: LibraryTagDto[] | null;
};
export type MatchingCountDto = {
    count?: number | null;
    message?: string | null;
};
export type WeatherPlaceRequestDto = {
    apiKey?: string | null;
    latLong?: string | null;
    language?: string | null;
};
export type WeatherPlaceDto = {
    name?: string | null;
    message?: string | null;
    failed?: boolean;
    refused?: boolean;
};
export type WeatherSearchRequestDto = {
    apiKey?: string | null;
    query?: string | null;
    language?: string | null;
};
export type WeatherPlaceOptionDto = {
    name?: string | null;
    region?: string | null;
    country?: string | null;
    latLong?: string | null;
};
export type WeatherSearchDto = {
    places?: WeatherPlaceOptionDto[] | null;
    message?: string | null;
    failed?: boolean;
};
export type CalendarCheckRequestDto = {
    url?: string | null;
    daysAhead?: number;
};
export type CalendarEventDto = {
    startTime?: string;
    endTime?: string;
    summary?: string | null;
};
export type CalendarCheckDto = {
    ok?: boolean;
    name?: string | null;
    message?: string | null;
    events?: CalendarEventDto[] | null;
};
export type ScreenDto = {
    clientIdentifier?: string | null;
    name?: string | null;
    firstSeenUtc?: string;
    lastSeenUtc?: string;
    userAgent?: string | null;
    remoteAddress?: string | null;
};
export type ScreenRenameDto = {
    name?: string | null;
};
export type RejectedScreenDto = {
    clientIdentifier?: string | null;
    name?: string | null;
    firstRejectedUtc?: string;
    lastRejectedUtc?: string;
    attempts?: number;
    sentSecret?: boolean;
    userAgent?: string | null;
    remoteAddress?: string | null;
};
export type SettingsHistoryEntryDto = {
    version?: number;
    savedAtUtc?: string;
    changes?: string[] | null;
};
export type AdminPreviewAssetDto = {
    id?: string;
    fileName?: string | null;
    takenAt?: string | null;
    city?: string | null;
    country?: string | null;
    people?: string[] | null;
    description?: string | null;
    tags?: string[] | null;
    "type"?: string | null;
    width?: number | null;
    height?: number | null;
};
export type ExifResponseDto = {
    city?: string | null;
    country?: string | null;
    dateTimeOriginal?: string | null;
    description?: string | null;
    exifImageHeight?: number | null;
    exifImageWidth?: number | null;
    exposureTime?: string | null;
    fNumber?: number | null;
    fileSizeInByte?: number | null;
    focalLength?: number | null;
    iso?: number | null;
    latitude?: number | null;
    lensModel?: string | null;
    longitude?: number | null;
    make?: string | null;
    model?: string | null;
    modifyDate?: string | null;
    orientation?: string | null;
    projectionType?: string | null;
    rating?: number | null;
    state?: string | null;
    timeZone?: string | null;
    additionalProperties?: {
        [key: string]: any;
    } | null;
};
export type UserResponseDto = {
    avatarColor: UserAvatarColor;
    email: string;
    id: string;
    name: string;
    profileChangedAt: string;
    profileImagePath: string;
    additionalProperties?: {
        [key: string]: any;
    } | null;
};
export type PersonOtherResponseDto = {
    birthDate?: string | null;
    name: string;
    role: PersonUserRole;
    sharedById: string;
    additionalProperties?: {
        [key: string]: any;
    } | null;
};
export type PeopleUserResponseDto = {
    avatarColor: UserAvatarColor;
    email: string;
    id: string;
    name: string;
    profileChangedAt: string;
    profileImagePath: string;
    role: PersonUserRole;
    additionalProperties?: {
        [key: string]: any;
    } | null;
};
export type PersonResponseDto = {
    birthDate?: string | null;
    color?: string | null;
    id: string;
    isFavorite?: boolean | null;
    isHidden?: boolean;
    name: string;
    otherPeople: PersonOtherResponseDto[];
    sharedBy: PeopleUserResponseDto[];
    sharedWith: PeopleUserResponseDto[];
    thumbnailPath: string;
    updatedAt?: string | null;
    additionalProperties?: {
        [key: string]: any;
    } | null;
};
export type AssetStackResponseDto = {
    assetCount?: number;
    id: string;
    primaryAssetId: string;
    additionalProperties?: {
        [key: string]: any;
    } | null;
};
export type TagResponseDto = {
    color?: string | null;
    createdAt: string;
    id: string;
    name: string;
    parentId?: string | null;
    updatedAt: string;
    value: string;
    additionalProperties?: {
        [key: string]: any;
    } | null;
};
export type AssetResponseDto = {
    immichServerUrl?: string | null;
    checksum: string;
    createdAt: string;
    duplicateId?: string | null;
    duration?: number | null;
    exifInfo?: ExifResponseDto;
    fileCreatedAt: string;
    fileModifiedAt: string;
    hasMetadata?: boolean;
    height?: number | null;
    id: string;
    isArchived?: boolean;
    isEdited?: boolean;
    isFavorite?: boolean;
    isOffline?: boolean;
    isTrashed?: boolean;
    libraryId?: string | null;
    livePhotoVideoId?: string | null;
    localDateTime: string;
    originalFileName: string;
    originalMimeType?: string | null;
    originalPath: string;
    owner?: UserResponseDto;
    ownerId: string;
    people?: PersonResponseDto[] | null;
    resized?: boolean | null;
    stack?: AssetStackResponseDto;
    tags?: TagResponseDto[] | null;
    thumbhash?: string | null;
    "type": AssetTypeEnum;
    updatedAt: string;
    visibility: AssetVisibility;
    width?: number | null;
    additionalProperties?: {
        [key: string]: any;
    } | null;
};
export type AssetFaceResponseDto = {
    boundingBoxX1?: number;
    boundingBoxX2?: number;
    boundingBoxY1?: number;
    boundingBoxY2?: number;
    id: string;
    imageHeight?: number;
    imageWidth?: number;
    person?: PersonResponseDto;
    sourceType?: SourceType;
    additionalProperties?: {
        [key: string]: any;
    } | null;
};
export type AlbumUserResponseDto = {
    role: AlbumUserRole;
    user: UserResponseDto;
    additionalProperties?: {
        [key: string]: any;
    } | null;
};
export type ContributorCountResponseDto = {
    assetCount?: number;
    userId: string;
    additionalProperties?: {
        [key: string]: any;
    } | null;
};
export type AlbumResponseDto = {
    albumName: string;
    albumThumbnailAssetId?: string | null;
    albumUsers: AlbumUserResponseDto[];
    assetCount?: number;
    contributorCounts?: ContributorCountResponseDto[] | null;
    createdAt: string;
    description: string;
    endDate?: string | null;
    hasSharedLink?: boolean;
    id: string;
    isActivityEnabled?: boolean;
    lastModifiedAssetTimestamp?: string | null;
    order?: AssetOrder;
    shared?: boolean;
    startDate?: string | null;
    updatedAt: string;
    additionalProperties?: {
        [key: string]: any;
    } | null;
};
export type ImageResponse = {
    randomImageBase64: string | null;
    thumbHashImageBase64: string | null;
    photoDate: string | null;
    imageLocation: string | null;
};
export type IAppointment = {
    startTime?: string;
    duration?: string;
    endTime?: string;
    summary?: string | null;
    description?: string | null;
    location?: string | null;
};
export type ClientSettingsDto = {
    interval?: number;
    transitionDuration?: number;
    downloadImages?: boolean;
    renewImagesDuration?: number;
    showClock?: boolean;
    clockFormat?: string | null;
    clockDateFormat?: string | null;
    showPhotoDate?: boolean;
    showProgressBar?: boolean;
    photoDateFormat?: string | null;
    showImageDesc?: boolean;
    showPeopleDesc?: boolean;
    showPeopleAge?: boolean;
    showTagsDesc?: boolean;
    showAlbumName?: boolean;
    showImageLocation?: boolean;
    imageLocationFormat?: string | null;
    primaryColor?: string | null;
    secondaryColor?: string | null;
    style?: string | null;
    baseFontSize?: string | null;
    showWeatherDescription?: boolean;
    weatherIconUrl?: string | null;
    imageZoom?: boolean;
    imagePan?: boolean;
    imageFill?: boolean;
    useFullResolution?: boolean;
    playAudio?: boolean;
    layout?: string | null;
    language?: string | null;
};
export type IWeather = {
    location?: string | null;
    temperature?: number;
    unit?: string | null;
    temperatureUnit?: string | null;
    description?: string | null;
    iconId?: string | null;
};
export function getAdminStatus(opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: AdminStatusDto;
    }>("/api/Admin/Status", {
        ...opts
    });
}
export function setupAdmin(adminSetupDto?: AdminSetupDto, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: SettingsUpdateResultDto;
    } | {
        status: 400;
        data: ProblemDetails;
    } | {
        status: 409;
        data: ProblemDetails;
    }>("/api/Admin/Setup", oazapfts.json({
        ...opts,
        method: "POST",
        body: adminSetupDto
    }));
}
export function getAdminSettings(opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: ServerSettings;
    } | {
        status: 401;
        data: string;
    }>("/api/Admin/Settings", {
        ...opts
    });
}
export function updateAdminSettings(serverSettings?: ServerSettings, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: SettingsUpdateResultDto;
    } | {
        status: 400;
        data: ProblemDetails;
    } | {
        status: 401;
        data: string;
    } | {
        status: 409;
        data: ProblemDetails;
    }>("/api/Admin/Settings", oazapfts.json({
        ...opts,
        method: "PUT",
        body: serverSettings
    }));
}
export function testAccount(serverAccountSettings?: ServerAccountSettings, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: AccountTestResultDto;
    } | {
        status: 400;
        data: ProblemDetails;
    } | {
        status: 401;
        data: string;
    }>("/api/Admin/Settings/TestAccount", oazapfts.json({
        ...opts,
        method: "POST",
        body: serverAccountSettings
    }));
}
export function getAdminInfo(opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: AdminInfoDto;
    } | {
        status: 401;
        data: string;
    }>("/api/Admin/Info", {
        ...opts
    });
}
export function getAccountLibrary(serverAccountSettings?: ServerAccountSettings, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: AccountLibraryDto;
    } | {
        status: 400;
        data: ProblemDetails;
    } | {
        status: 401;
        data: string;
    }>("/api/Admin/Library", oazapfts.json({
        ...opts,
        method: "POST",
        body: serverAccountSettings
    }));
}
export function countMatchingAssets(serverAccountSettings?: ServerAccountSettings, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: MatchingCountDto;
    } | {
        status: 400;
        data: ProblemDetails;
    } | {
        status: 401;
        data: string;
    }>("/api/Admin/Library/Count", oazapfts.json({
        ...opts,
        method: "POST",
        body: serverAccountSettings
    }));
}
export function getWeatherPlace(weatherPlaceRequestDto?: WeatherPlaceRequestDto, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: WeatherPlaceDto;
    } | {
        status: 400;
        data: ProblemDetails;
    } | {
        status: 401;
        data: string;
    }>("/api/Admin/Weather/Place", oazapfts.json({
        ...opts,
        method: "POST",
        body: weatherPlaceRequestDto
    }));
}
export function searchWeatherPlaces(weatherSearchRequestDto?: WeatherSearchRequestDto, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: WeatherSearchDto;
    } | {
        status: 400;
        data: ProblemDetails;
    } | {
        status: 401;
        data: string;
    }>("/api/Admin/Weather/Search", oazapfts.json({
        ...opts,
        method: "POST",
        body: weatherSearchRequestDto
    }));
}
export function checkCalendar(calendarCheckRequestDto?: CalendarCheckRequestDto, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: CalendarCheckDto;
    } | {
        status: 401;
        data: string;
    }>("/api/Admin/Calendars/Check", oazapfts.json({
        ...opts,
        method: "POST",
        body: calendarCheckRequestDto
    }));
}
export function getScreens(opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: ScreenDto[];
    } | {
        status: 401;
        data: string;
    }>("/api/Admin/Screens", {
        ...opts
    });
}
export function forgetScreen({ clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 204;
    } | {
        status: 401;
        data: string;
    } | {
        status: 404;
        data: ProblemDetails;
    }>(`/api/Admin/Screens${QS.query(QS.explode({
        clientIdentifier
    }))}`, {
        ...opts,
        method: "DELETE"
    });
}
export function renameScreen(screenRenameDto?: ScreenRenameDto, { clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 204;
    } | {
        status: 401;
        data: string;
    } | {
        status: 404;
        data: ProblemDetails;
    } | {
        status: 409;
        data: ProblemDetails;
    }>(`/api/Admin/Screens/Name${QS.query(QS.explode({
        clientIdentifier
    }))}`, oazapfts.json({
        ...opts,
        method: "PUT",
        body: screenRenameDto
    }));
}
export function expectScreen({ clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchText(`/api/Admin/Screens/Expected${QS.query(QS.explode({
        clientIdentifier
    }))}`, {
        ...opts,
        method: "PUT"
    });
}
export function getRejectedScreens(opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: RejectedScreenDto[];
    } | {
        status: 401;
        data: string;
    }>("/api/Admin/Screens/Rejected", {
        ...opts
    });
}
export function dismissRejectedScreen({ clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 204;
    } | {
        status: 401;
        data: string;
    } | {
        status: 404;
        data: ProblemDetails;
    }>(`/api/Admin/Screens/Rejected${QS.query(QS.explode({
        clientIdentifier
    }))}`, {
        ...opts,
        method: "DELETE"
    });
}
export function getSettingsHistory(opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: SettingsHistoryEntryDto[];
    } | {
        status: 401;
        data: string;
    }>("/api/Admin/Settings/History", {
        ...opts
    });
}
export function restoreSettingsVersion(version: number, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: SettingsUpdateResultDto;
    } | {
        status: 400;
        data: ProblemDetails;
    } | {
        status: 401;
        data: string;
    } | {
        status: 404;
        data: ProblemDetails;
    }>(`/api/Admin/Settings/History/${encodeURIComponent(version)}/Restore`, {
        ...opts,
        method: "POST"
    });
}
export function getAdminPreview({ count }: {
    count?: number;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: AdminPreviewAssetDto[];
    } | {
        status: 401;
        data: string;
    } | {
        status: 502;
        data: ProblemDetails;
    }>(`/api/Admin/Preview${QS.query(QS.explode({
        count
    }))}`, {
        ...opts
    });
}
export function getPersonThumbnail(index: number, id: string, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchText(`/api/Admin/Accounts/${encodeURIComponent(index)}/People/${encodeURIComponent(id)}/Thumbnail`, {
        ...opts
    });
}
export function getAssetThumbnail(index: number, id: string, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchText(`/api/Admin/Accounts/${encodeURIComponent(index)}/Assets/${encodeURIComponent(id)}/Thumbnail`, {
        ...opts
    });
}
export function getAccountAvatar(index: number, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchText(`/api/Admin/Accounts/${encodeURIComponent(index)}/Avatar`, {
        ...opts
    });
}
export function getAdminPreviewImage(id: string, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchText(`/api/Admin/Preview/${encodeURIComponent(id)}/Image`, {
        ...opts
    });
}
export function getAssets({ clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: AssetResponseDto[];
    }>(`/api/Asset${QS.query(QS.explode({
        clientIdentifier
    }))}`, {
        ...opts
    });
}
export function getAssetInfo(id: string, { clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: AssetResponseDto;
    }>(`/api/Asset/${encodeURIComponent(id)}/AssetInfo${QS.query(QS.explode({
        clientIdentifier
    }))}`, {
        ...opts
    });
}
export function getAssetFaces(id: string, { clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: AssetFaceResponseDto[];
    }>(`/api/Asset/${encodeURIComponent(id)}/AssetFaces${QS.query(QS.explode({
        clientIdentifier
    }))}`, {
        ...opts
    });
}
export function getAlbumInfo(id: string, { clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: AlbumResponseDto[];
    }>(`/api/Asset/${encodeURIComponent(id)}/AlbumInfo${QS.query(QS.explode({
        clientIdentifier
    }))}`, {
        ...opts
    });
}
export function getImage(id: string, { clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchBlob<{
        status: 200;
        data: Blob;
    }>(`/api/Asset/${encodeURIComponent(id)}/Image${QS.query(QS.explode({
        clientIdentifier
    }))}`, {
        ...opts
    });
}
export function getAsset(id: string, { clientIdentifier, assetType }: {
    clientIdentifier?: string;
    assetType?: AssetTypeEnum;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchBlob<{
        status: 200;
        data: Blob;
    } | {
        status: 206;
        data: Blob;
    } | {
        status: 416;
        data: ProblemDetails;
    }>(`/api/Asset/${encodeURIComponent(id)}/Asset${QS.query(QS.explode({
        clientIdentifier,
        assetType
    }))}`, {
        ...opts
    });
}
export function getRandomImageAndInfo({ clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: ImageResponse;
    }>(`/api/Asset/RandomImageAndInfo${QS.query(QS.explode({
        clientIdentifier
    }))}`, {
        ...opts
    });
}
export function getAppointments({ clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: IAppointment[];
    }>(`/api/Calendar${QS.query(QS.explode({
        clientIdentifier
    }))}`, {
        ...opts
    });
}
export function getConfig({ clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: ClientSettingsDto;
    }>(`/api/Config${QS.query(QS.explode({
        clientIdentifier
    }))}`, {
        ...opts
    });
}
export function getVersion(opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: string;
    }>("/api/Config/Version", {
        ...opts
    });
}
export function getWeather({ clientIdentifier }: {
    clientIdentifier?: string;
} = {}, opts?: Oazapfts.RequestOpts) {
    return oazapfts.fetchJson<{
        status: 200;
        data: IWeather;
    }>(`/api/Weather${QS.query(QS.explode({
        clientIdentifier
    }))}`, {
        ...opts
    });
}
export const AdminUiState = {
    Setup: "setup",
    Login: "login",
    Disabled: "disabled",
    File: "file"
} as const;
export type AdminUiState = (typeof AdminUiState)[keyof typeof AdminUiState];
export const UserAvatarColor = {
    Primary: "primary",
    Pink: "pink",
    Red: "red",
    Yellow: "yellow",
    Blue: "blue",
    Green: "green",
    Purple: "purple",
    Orange: "orange",
    Gray: "gray",
    Amber: "amber"
} as const;
export type UserAvatarColor = (typeof UserAvatarColor)[keyof typeof UserAvatarColor];
export const PersonUserRole = {
    Read: "read",
    Write: "write",
    Admin: "admin"
} as const;
export type PersonUserRole = (typeof PersonUserRole)[keyof typeof PersonUserRole];
export const AssetTypeEnum = {
    Image: "image",
    Video: "video",
    Audio: "audio",
    Other: "other"
} as const;
export type AssetTypeEnum = (typeof AssetTypeEnum)[keyof typeof AssetTypeEnum];
export const AssetVisibility = {
    Archive: "archive",
    Timeline: "timeline",
    Hidden: "hidden",
    Locked: "locked"
} as const;
export type AssetVisibility = (typeof AssetVisibility)[keyof typeof AssetVisibility];
export const SourceType = {
    MachineLearning: "machineLearning",
    Exif: "exif",
    Manual: "manual"
} as const;
export type SourceType = (typeof SourceType)[keyof typeof SourceType];
export const AlbumUserRole = {
    Editor: "editor",
    Owner: "owner",
    Viewer: "viewer"
} as const;
export type AlbumUserRole = (typeof AlbumUserRole)[keyof typeof AlbumUserRole];
export const AssetOrder = {
    Asc: "asc",
    Desc: "desc"
} as const;
export type AssetOrder = (typeof AssetOrder)[keyof typeof AssetOrder];
