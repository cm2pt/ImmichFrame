using System.Text.RegularExpressions;

namespace ImmichFrame.Core.Helpers;

/// <summary>
/// The frame's language setting is a date-fns locale, written "pt", "pt-BR", (older files)
/// "ptBR" or, as OpenWeatherMap has it, "pt_br". .NET and OpenWeatherMap each spell regional
/// languages their own way.
/// </summary>
public static partial class LanguageCodes
{
    [GeneratedRegex("^([a-z]{2,3})(?:([A-Z]{2})|[-_]([A-Za-z]{2}))$")]
    private static partial Regex Regional();

    /// <summary>"pt-BR" / "ptBR" / "pt_br" → "pt-BR", for CultureInfo.</summary>
    public static string ForDotNet(string? language) =>
        string.IsNullOrWhiteSpace(language) ? "en" : Regional().Replace(language,
            m => $"{m.Groups[1].Value}-{(m.Groups[2].Value + m.Groups[3].Value).ToUpperInvariant()}");

    /// <summary>"pt-BR" / "ptBR" / "pt_br" → "pt_br", as OpenWeatherMap names it.</summary>
    public static string ForOpenWeatherMap(string? language) =>
        string.IsNullOrWhiteSpace(language) ? "en" : Regional().Replace(language, "$1_$2$3").ToLowerInvariant();
}
