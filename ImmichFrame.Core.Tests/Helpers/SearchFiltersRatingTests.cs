using ImmichFrame.Core.Helpers;
using ImmichFrame.Core.Interfaces;
using Moq;
using NUnit.Framework;

namespace ImmichFrame.Core.Tests.Helpers;

[TestFixture]
public class SearchFiltersRatingTests
{
    // REGRESSION: rating 0 (shown as "Any" on the admin page) sent Immich "rating >= 0", which also
    // drops every photo without a rating.
    [TestCase(null, null)]
    [TestCase(0, null)]
    [TestCase(3, 3)]
    public void Rating_ZeroIsNoFilter(int? rating, int? gte)
    {
        var settings = new Mock<IAccountSettings>();
        settings.SetupGet(s => s.Rating).Returns(rating);
        var filter = SearchFilters.ForAccount(settings.Object, []);
        Assert.That(filter.Rating?.Gte, Is.EqualTo(gte));
    }
}
