using System.Text.RegularExpressions;

namespace ImmichFrame.Core.Helpers;

/// <summary>
/// The frame's language setting is a date-fns locale, written "pt", "pt-BR" or (older files)
/// "ptBR". .NET and OpenWeatherMap each spell regional languages their own way.
/// </summary>
public static partial class LanguageCodes
{
    [GeneratedRegex("^([a-z]{2,3})-?([A-Z]{2})$")]
    private static partial Regex Regional();

    /// <summary>"pt-BR" / "ptBR" → "pt-BR", for CultureInfo.</summary>
    public static string ForDotNet(string? language) =>
        string.IsNullOrWhiteSpace(language) ? "en" : Regional().Replace(language, "$1-$2");

    /// <summary>"pt-BR" / "ptBR" → "pt_br", as OpenWeatherMap names it.</summary>
    public static string ForOpenWeatherMap(string? language) =>
        string.IsNullOrWhiteSpace(language) ? "en" : Regional().Replace(language, "$1_$2").ToLowerInvariant();
}
