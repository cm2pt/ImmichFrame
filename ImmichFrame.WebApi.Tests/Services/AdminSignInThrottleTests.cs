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

        private int[] AttemptAtOnce(int threads, bool right, string address = "192.168.1.20")
        {
            var outcomes = new AdminSignInThrottle.Outcome[threads];
            using var start = new Barrier(threads);
            var workers = Enumerable.Range(0, threads).Select(i => new Thread(() =>
            {
                start.SignalAndWait();
                outcomes[i] = _throttle.Attempt(address, () => right, out _);
            })).ToList();
            workers.ForEach(t => t.Start());
            workers.ForEach(t => t.Join());
            return Enum.GetValues<AdminSignInThrottle.Outcome>().Select(o => outcomes.Count(x => x == o)).ToArray();
        }

        // REGRESSION (review F4): the check and the count were separate steps, so wrong passwords sent
        // at the same moment all passed the check before any was counted: far more than the free
        // tries got through.
        [Test]
        public void WrongTriesSentTogether_OnlyTheFreeOnesGetThrough()
        {
            var counts = AttemptAtOnce(64, right: false);

            Assert.Multiple(() =>
            {
                Assert.That(counts[(int)AdminSignInThrottle.Outcome.Wrong], Is.EqualTo(AdminSignInThrottle.FreeFailures));
                Assert.That(counts[(int)AdminSignInThrottle.Outcome.Throttled], Is.EqualTo(64 - AdminSignInThrottle.FreeFailures));
                Assert.That(_throttle.RetryAfter("192.168.1.20"), Is.EqualTo(AdminSignInThrottle.FirstWait));
            });
        }

        // REGRESSION (re-review, R2): right passwords sent together (the admin page loads several
        // things at once) were counted as tries in progress, and some were answered "Too many tries".
        [Test]
        public void RightTriesSentTogether_AreNeverThrottled()
        {
            for (var burst = 0; burst < 10; burst++)
            {
                var counts = AttemptAtOnce(400, right: true);
                Assert.That(counts[(int)AdminSignInThrottle.Outcome.Right], Is.EqualTo(400), $"burst {burst + 1}");
            }
        }

        [Test]
        public void DuringTheWait_EvenTheRightPasswordWaits_AndIsntChecked()
        {
            Fail(AdminSignInThrottle.FreeFailures);
            var checkedIt = false;

            var outcome = _throttle.Attempt("192.168.1.20", () => checkedIt = true, out var wait);

            Assert.Multiple(() =>
            {
                Assert.That(outcome, Is.EqualTo(AdminSignInThrottle.Outcome.Throttled));
                Assert.That(wait, Is.EqualTo(AdminSignInThrottle.FirstWait));
                Assert.That(checkedIt, Is.False);
            });
        }

        [Test]
        public void ARightPassword_StartsTheCountAfresh()
        {
            Fail(AdminSignInThrottle.FreeFailures - 1);
            Assert.That(_throttle.Attempt("192.168.1.20", () => true, out _), Is.EqualTo(AdminSignInThrottle.Outcome.Right));
            Fail(AdminSignInThrottle.FreeFailures - 1);
            Assert.That(_throttle.RetryAfter("192.168.1.20"), Is.Null);
        }

        // The admin page says the same (sign-in.test.ts, lockoutWords): keep the two lists alike.
        [TestCase(0.2, "Too many tries. Try again in 1 second.")]
        [TestCase(1, "Too many tries. Try again in 1 second.")]
        [TestCase(5, "Too many tries. Try again in 5 seconds.")]
        [TestCase(39.1, "Too many tries. Try again in 40 seconds.")]
        [TestCase(59, "Too many tries. Try again in 59 seconds.")]
        [TestCase(60, "Too many tries. Try again in a minute.")]
        [TestCase(61, "Too many tries. Try again in 2 minutes.")]
        [TestCase(120, "Too many tries. Try again in 2 minutes.")]
        public void TheRefusal_SaysTheActualWait(double seconds, string words)
        {
            var refused = new AdminSignInThrottledException(TimeSpan.FromSeconds(seconds));
            Assert.That(refused.Message, Is.EqualTo(words));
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
