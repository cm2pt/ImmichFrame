using System.Globalization;
using ImmichFrame.Core.Helpers;
using NUnit.Framework;

namespace ImmichFrame.Core.Tests.Helpers;

[TestFixture]
public class LanguageCodesTests
{
    // The admin page now offers regional languages ("pt-BR", "zh-TW"); older files say "ptBR".
    [TestCase("pt", "pt", "pt")]
    [TestCase("pt-BR", "pt-BR", "pt_br")]
    [TestCase("ptBR", "pt-BR", "pt_br")]
    [TestCase("zh-TW", "zh-TW", "zh_tw")]
    [TestCase("zh_cn", "zh-CN", "zh_cn")]
    [TestCase("pt_br", "pt-BR", "pt_br")]
    [TestCase("en", "en", "en")]
    [TestCase(null, "en", "en")]
    public void Spellings(string? language, string dotNet, string openWeatherMap)
    {
        Assert.That(LanguageCodes.ForDotNet(language), Is.EqualTo(dotNet));
        Assert.That(LanguageCodes.ForOpenWeatherMap(language), Is.EqualTo(openWeatherMap));
        Assert.DoesNotThrow(() => _ = new CultureInfo(LanguageCodes.ForDotNet(language)));
    }
}
