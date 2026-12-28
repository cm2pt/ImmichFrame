using System.Net;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.WebApi.Services;
using ImmichFrame.WebApi.Tests.Helpers;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Services
{
    [TestFixture]
    public class AdminSignInThrottleTests
    {
        private const string Address = "192.168.1.20";
        private ManualTimeProvider _clock;
        private AdminSignInThrottle _throttle;

        [SetUp]
        public void Setup()
        {
            _clock = new ManualTimeProvider(new DateTimeOffset(2026, 12, 4, 12, 0, 0, TimeSpan.Zero));
            _throttle = new AdminSignInThrottle(_clock);
        }

        private AdminSignInThrottle.Outcome Try(bool right, string address = Address) => _throttle.Attempt(address, () => right, out _);

        /// <summary>The wait a try from this address would be refused with now; null when it would be checked.</summary>
        private TimeSpan? WaitFor(string address = Address)
        {
            var outcome = _throttle.Attempt(address, () => throw new AssertionException("checked the password"), out var wait);
            return outcome == AdminSignInThrottle.Outcome.Throttled ? wait : null;
        }

        private void Fail(int times, string address = Address)
        {
            for (var i = 0; i < times; i++)
            {
                Assert.That(Try(false, address), Is.EqualTo(AdminSignInThrottle.Outcome.Wrong), $"failure {i + 1} was refused");
            }
        }

        [Test]
        public void TheFirstFailures_AreFree()
        {
            Fail(AdminSignInThrottle.FreeFailures);
            Assert.That(WaitFor(), Is.EqualTo(AdminSignInThrottle.FirstWait));
        }

        // REGRESSION: a wrong admin password could be tried as fast as requests could be sent.
        [Test]
        public void AfterFiveFailures_TheWaitGrows_UpToAMinute()
        {
            Fail(AdminSignInThrottle.FreeFailures);
            var waits = new List<double>();
            for (var i = 0; i < 6; i++)
            {
                var wait = WaitFor()!.Value;
                waits.Add(wait.TotalSeconds);
                _clock.Advance(wait);
                Fail(1); // may try again once the wait is over
            }

            Assert.That(waits, Is.EqualTo(new double[] { 5, 10, 20, 40, 60, 60 }));
        }

        [Test]
        public void TheWait_CountsDown()
        {
            Fail(AdminSignInThrottle.FreeFailures);
            _clock.Advance(TimeSpan.FromSeconds(2));
            Assert.That(WaitFor(), Is.EqualTo(TimeSpan.FromSeconds(3)));
        }

        [Test]
        public void TheRightPassword_AfterTheWait_StartsAfresh()
        {
            Fail(AdminSignInThrottle.FreeFailures);
            _clock.Advance(AdminSignInThrottle.FirstWait);
            Assert.That(Try(true), Is.EqualTo(AdminSignInThrottle.Outcome.Right));
            Fail(AdminSignInThrottle.FreeFailures);
        }

        [Test]
        public void OldFailures_AreForgotten()
        {
            Fail(AdminSignInThrottle.FreeFailures);
            _clock.Advance(AdminSignInThrottle.ForgetAfter);
            Fail(AdminSignInThrottle.FreeFailures); // a mistake a quarter of an hour later is a first mistake
        }

        [Test]
        public void Addresses_AreCountedApart()
        {
            Fail(AdminSignInThrottle.FreeFailures, "10.0.0.1");
            Assert.Multiple(() =>
            {
                Assert.That(WaitFor("10.0.0.1"), Is.Not.Null);
                Assert.That(Try(false, "10.0.0.2"), Is.EqualTo(AdminSignInThrottle.Outcome.Wrong));
            });
        }

        private int[] AttemptAtOnce(int threads, bool right, string address = Address)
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

        // REGRESSION: the check and the count were separate steps, so wrong passwords sent at the
        // same moment all passed the check before any was counted: far more than the free tries got through.
        [Test]
        public void WrongTriesSentTogether_OnlyTheFreeOnesGetThrough()
        {
            var counts = AttemptAtOnce(64, right: false);

            Assert.Multiple(() =>
            {
                Assert.That(counts[(int)AdminSignInThrottle.Outcome.Wrong], Is.EqualTo(AdminSignInThrottle.FreeFailures));
                Assert.That(counts[(int)AdminSignInThrottle.Outcome.Throttled], Is.EqualTo(64 - AdminSignInThrottle.FreeFailures));
                Assert.That(WaitFor(), Is.EqualTo(AdminSignInThrottle.FirstWait));
            });
        }

        // REGRESSION: right passwords sent together (the admin page loads several things at once)
        // were counted as tries in progress, and some were answered "Too many tries".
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

            var outcome = _throttle.Attempt(Address, () => checkedIt = true, out var wait);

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
            Assert.That(Try(true), Is.EqualTo(AdminSignInThrottle.Outcome.Right));
            Fail(AdminSignInThrottle.FreeFailures);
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
                Try(false, $"10.0.{i / 256}.{i % 256}");
                _clock.Advance(TimeSpan.FromMilliseconds(1));
            }

            Fail(AdminSignInThrottle.FreeFailures, "192.168.1.99");
            Assert.That(WaitFor("192.168.1.99"), Is.Not.Null, "the newest address is still counted");
        }

        // REGRESSION: an IPv6 client could pick a new address in its /64 for every try (a home gets a
        // whole /64), so each try was a first failure. Its /64 is counted as one client.
        [Test]
        public void IPv6Addresses_InOneSlash64_AreCountedTogether()
        {
            for (var i = 1; i <= AdminSignInThrottle.FreeFailures; i++)
            {
                var key = ClientAddress.ThrottleKey(IPAddress.Parse($"2001:db8:1:2::{i:x}"));
                Assert.That(Try(false, key), Is.EqualTo(AdminSignInThrottle.Outcome.Wrong));
            }

            Assert.Multiple(() =>
            {
                Assert.That(WaitFor(ClientAddress.ThrottleKey(IPAddress.Parse("2001:db8:1:2:aaaa:bbbb:cccc:dddd"))), Is.Not.Null,
                    "a sixth address in the same /64");
                Assert.That(Try(false, ClientAddress.ThrottleKey(IPAddress.Parse("2001:db8:1:3::1"))), Is.EqualTo(AdminSignInThrottle.Outcome.Wrong),
                    "the next /64 is another client");
            });
        }

        [TestCase("192.168.1.20", "192.168.1.20")]
        [TestCase("::ffff:192.168.1.20", "192.168.1.20")]
        [TestCase("2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64")]
        [TestCase("::1", "::/64")]
        public void TheThrottleKey_IsTheIPv4Address_OrTheIPv6Slash64(string address, string key)
        {
            Assert.That(ClientAddress.ThrottleKey(IPAddress.Parse(address)), Is.EqualTo(key));
        }
    }
}
