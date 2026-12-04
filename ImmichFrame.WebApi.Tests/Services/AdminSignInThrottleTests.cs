using ImmichFrame.WebApi.Services;
using ImmichFrame.WebApi.Tests.Helpers;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Services
{
    [TestFixture]
    public class AdminSignInThrottleTests
    {
        private ManualTimeProvider _clock;
        private AdminSignInThrottle _throttle;

        [SetUp]
        public void Setup()
        {
            _clock = new ManualTimeProvider(new DateTimeOffset(2026, 12, 4, 12, 0, 0, TimeSpan.Zero));
            _throttle = new AdminSignInThrottle(_clock);
        }

        private void Fail(int times, string address = "192.168.1.20")
        {
            for (var i = 0; i < times; i++)
            {
                _throttle.Failed(address);
            }
        }

        [Test]
        public void TheFirstFailures_AreFree()
        {
            Fail(AdminSignInThrottle.FreeFailures - 1);
            Assert.That(_throttle.RetryAfter("192.168.1.20"), Is.Null);
        }

        // REGRESSION: a wrong admin password could be tried as fast as requests could be sent.
        [Test]
        public void AfterFiveFailures_TheWaitGrows_UpToAMinute()
        {
            var waits = new List<double>();
            for (var i = 0; i < 6; i++)
            {
                Fail(i == 0 ? AdminSignInThrottle.FreeFailures : 1);
                var wait = _throttle.RetryAfter("192.168.1.20")!.Value;
                waits.Add(wait.TotalSeconds);
                _clock.Advance(wait);
                Assert.That(_throttle.RetryAfter("192.168.1.20"), Is.Null, "may try again once the wait is over");
            }

            Assert.That(waits, Is.EqualTo(new double[] { 5, 10, 20, 40, 60, 60 }));
        }

        [Test]
        public void TheWait_CountsDown()
        {
            Fail(AdminSignInThrottle.FreeFailures);
            _clock.Advance(TimeSpan.FromSeconds(2));
            Assert.That(_throttle.RetryAfter("192.168.1.20"), Is.EqualTo(TimeSpan.FromSeconds(3)));
        }

        [Test]
        public void TheRightPassword_StartsAfresh()
        {
            Fail(AdminSignInThrottle.FreeFailures + 2);
            _throttle.Succeeded("192.168.1.20");
            Fail(AdminSignInThrottle.FreeFailures - 1);
            Assert.That(_throttle.RetryAfter("192.168.1.20"), Is.Null);
        }

        [Test]
        public void OldFailures_AreForgotten()
        {
            Fail(AdminSignInThrottle.FreeFailures + 3);
            _clock.Advance(AdminSignInThrottle.ForgetAfter);
            Fail(1);
            Assert.That(_throttle.RetryAfter("192.168.1.20"), Is.Null, "one mistake a quarter of an hour later is a first mistake");
        }

        [Test]
        public void Addresses_AreCountedApart()
        {
            Fail(AdminSignInThrottle.FreeFailures, "10.0.0.1");
            Assert.Multiple(() =>
            {
                Assert.That(_throttle.RetryAfter("10.0.0.1"), Is.Not.Null);
                Assert.That(_throttle.RetryAfter("10.0.0.2"), Is.Null);
            });
        }

        [Test]
        public void ManyAddresses_DontGrowWithoutBound()
        {
            for (var i = 0; i < AdminSignInThrottle.MaxTracked + 50; i++)
            {
                _throttle.Failed($"10.0.{i / 256}.{i % 256}");
                _clock.Advance(TimeSpan.FromMilliseconds(1));
            }

            Fail(AdminSignInThrottle.FreeFailures, "192.168.1.99");
            Assert.That(_throttle.RetryAfter("192.168.1.99"), Is.Not.Null, "the newest address is still counted");
        }
    }
}
