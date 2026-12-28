using System.Globalization;
using NUnit.Framework;

namespace ImmichFrame.Core.Tests.Services;

[TestFixture]
public class OpenWeatherMapServiceTests
{
    // REGRESSION: on a server whose language writes decimals with a comma (pt-PT, de-DE, fr-FR),
    // "40.7128" didn't parse as a number and /api/Weather answered 500 on every request.
    [TestCase("pt-PT")]
    [TestCase("de-DE")]
    [TestCase("en-US")]
    public void ParseLatLong_ReadsAPointWhateverTheServersLanguage(string culture)
    {
        var before = CultureInfo.CurrentCulture;
        CultureInfo.CurrentCulture = new CultureInfo(culture);
        try
        {
            Assert.That(OpenWeatherMapService.ParseLatLong("40.7128,-74.0060"), Is.EqualTo((40.7128, -74.006)));
            Assert.That(OpenWeatherMapService.ParseLatLong("45.51, -73.57"), Is.EqualTo((45.51, -73.57)));
        }
        finally
        {
            CultureInfo.CurrentCulture = before;
        }
    }

    [TestCase(null)]
    [TestCase("")]
    public void ParseLatLong_NoSetting_IsZeroZero(string? value) =>
        Assert.That(OpenWeatherMapService.ParseLatLong(value), Is.EqualTo((0d, 0d)));

    [TestCase("40.7128")]
    [TestCase("north,west")]
    [TestCase("1,2,3")]
    public void ParseLatLong_NotTwoNumbers_IsNoWeather(string value) =>
        Assert.That(OpenWeatherMapService.ParseLatLong(value), Is.Null);
}
