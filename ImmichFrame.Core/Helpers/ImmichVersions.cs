using ImmichFrame.Core.Immich;

namespace ImmichFrame.Core.Helpers;

public static class ImmichVersions
{
    /// <summary>
    /// The oldest Immich that works: the first with a photo filter. An older one doesn't refuse the
    /// filter, it leaves it out and gives every photo, those the settings rule out too.
    /// </summary>
    public const int OldestMajor = 3;
    public const int OldestMinor = 2;
    public const int OldestPatch = 0;

    public static readonly Version Oldest = new(OldestMajor, OldestMinor, OldestPatch);

    /// <summary>Why this Immich can't be used. Null when it can.</summary>
    public static string? TooOld(this ImmichServerVersion version, string serverUrl)
    {
        var numeric = new Version(version.Major, version.Minor, version.Patch);
        if (numeric > Oldest || (numeric == Oldest && version.Prerelease == null)) return null;

        return $"Immich at {new Uri(serverUrl).Authority} is version {numeric}. ImmichFrame needs {Oldest} or newer. Update Immich, then try again.";
    }
}
