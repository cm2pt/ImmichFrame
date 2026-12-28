using System.Diagnostics;
using ImmichFrame.WebApi.Helpers;
using ImmichFrame.WebApi.Models;
using NUnit.Framework;

namespace ImmichFrame.WebApi.Tests.Helpers
{
    [TestFixture]
    public class KeyFileTests
    {
        private string _dir;

        [SetUp]
        public void Setup()
        {
            _dir = Path.Combine(Path.GetTempPath(), "kf-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(_dir);
        }

        [TearDown]
        public void TearDown() => Directory.Delete(_dir, recursive: true);

        private string Write(string name, string content)
        {
            var path = Path.Combine(_dir, name);
            File.WriteAllText(path, content);
            return path;
        }

        private static string? Read(string? path) => KeyFile.TryRead(path, out var key) ? key : null;

        [TestCase("/app/Config/immich.key", true)]
        [TestCase("/app/Config/keys/immich.key", true)]
        [TestCase("/run/secrets/immich-api-key", true)]
        [TestCase("/app/Config/../immich.key", false)]
        [TestCase("/app/ConfigOld/immich.key", false)]
        [TestCase("/etc/machine-id", false)]
        [TestCase("/run/secrets/kubernetes.io/serviceaccount/token", false)]
        [TestCase("immich.key", false)]
        [TestCase("/app/Config/\0", false)]
        public void OnlyTheConfigFolderAndDockersSecrets_HoldKeyFiles(string path, bool allowed) =>
            Assert.That(KeyFile.IsInKeyFolder(path, "/app/Config"), Is.EqualTo(allowed));

        // REGRESSION: the path was checked, then opened and read. Swapped for a pipe in
        // between, with a writer that sends nothing, the read would wait forever and hold up the
        // save or the startup. What was opened is checked again, so a pipe is never read.
        [Test]
        public void APipeOpenedAfterTheCheck_IsRefusedWithoutReading()
        {
            using var writer = new System.IO.Pipes.AnonymousPipeServerStream(System.IO.Pipes.PipeDirection.Out);
            using var reader = new System.IO.Pipes.AnonymousPipeClientStream(System.IO.Pipes.PipeDirection.In, writer.ClientSafePipeHandle);

            var read = Task.Run(() => KeyFile.TryReadOpened(reader, out _));

            Assert.That(read.Wait(TimeSpan.FromSeconds(5)), Is.True, "waited on the pipe");
            Assert.That(read.Result, Is.False);
        }

        [Test]
        public void AFileThatGrewAfterTheCheck_IsRefused()
        {
            using var grown = new MemoryStream(new byte[KeyFile.MaxBytes + 1]);
            Assert.That(KeyFile.TryReadOpened(grown, out _), Is.False);
        }

        [Test]
        public void AKeyOnOneLine_IsReadTrimmed()
        {
            Assert.Multiple(() =>
            {
                Assert.That(Read(Write("good.key", "abc123\n")), Is.EqualTo("abc123"));
                Assert.That(Read(Write("crlf.key", "  abc123\r\n")), Is.EqualTo("abc123"));
                Assert.That(Read(Write("bom.key", "﻿abc123")), Is.EqualTo("abc123"));
            });
        }

        // REGRESSION: an unreadable key file (permissions changed, a directory, a huge file) made every
        // save fail with a 500 from File.ReadAllText; it reads as "can't be read" instead.
        [Test]
        public void ReadKeyFile_NeverThrows()
        {
            Assert.Multiple(() =>
            {
                Assert.That(Read(Write("big.key", new string('x', 5000))), Is.Null);
                Assert.That(Read(Write("empty.key", "")), Is.Null);
                Assert.That(Read(_dir), Is.Null);
                Assert.That(Read(Path.Combine(_dir, "gone.key")), Is.Null);
                Assert.That(Read(null), Is.Null);
                Assert.That(Read("   "), Is.Null);
                Assert.That(Read("bad\0path"), Is.Null);
            });

            if (!OperatingSystem.IsWindows())
            {
                var locked = Write("locked.key", "abc123");
                File.SetUnixFileMode(locked, UnixFileMode.None);
                // Root can read anything; elsewhere the read is refused and must come back null.
                if (Environment.UserName != "root")
                    Assert.That(Read(locked), Is.Null);
                File.SetUnixFileMode(locked, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            }
        }

        // REGRESSION: /etc/hosts as a key file reached the request header and the connection test
        // answered 500 with a FormatException; a file with more than the key is refused.
        [TestCase("127.0.0.1 localhost\n::1 localhost\n")]
        [TestCase("key with spaces")]
        [TestCase("line1\nline2")]
        public void MoreThanAKey_IsRefused(string content) =>
            Assert.That(Read(Write("more.key", content)), Is.Null);

        [Test]
        public void NotText_IsRefused()
        {
            var path = Path.Combine(_dir, "binary.key");
            File.WriteAllBytes(path, new byte[] { 0xC3, 0x28, 0x41 });
            Assert.That(Read(path), Is.Null);
        }

        [Test]
        public void ALinkToAKeyFile_IsFollowed()
        {
            if (OperatingSystem.IsWindows()) Assert.Ignore("Symbolic links need privileges on Windows.");
            var target = Write("target.key", "abc123");
            var link = Path.Combine(_dir, "link.key");
            File.CreateSymbolicLink(link, target);
            Assert.That(Read(link), Is.EqualTo("abc123"));
        }

        // REGRESSION: a device or a named pipe as the key file would be read forever (or block the
        // request): only regular files with content are opened.
        [Test]
        public void DevicesAndPipes_AreRefusedWithoutBlocking()
        {
            if (OperatingSystem.IsWindows()) Assert.Ignore("No /dev or mkfifo on Windows.");
            var fifo = Path.Combine(_dir, "pipe.key");
            using (var mkfifo = Process.Start("mkfifo", fifo))
            {
                mkfifo.WaitForExit();
            }

            var read = Task.Run(() => (Read("/dev/zero"), Read("/dev/null"), Read(fifo)));
            Assert.That(read.Wait(TimeSpan.FromSeconds(5)), Is.True, "reading a device or pipe blocked");
            Assert.That(read.Result, Is.EqualTo(((string?)null, (string?)null, (string?)null)));
        }

        [Test]
        public void Read_ThrowsTheOnePlainSentence()
        {
            var ex = Assert.Throws<KeyFileException>(() => KeyFile.Read(Path.Combine(_dir, "gone.key")));
            Assert.That(ex!.Message, Is.EqualTo(KeyFile.Problem).And.Not.Contain(_dir));
        }

        // The startup path (an account from the config file) reads through the same helper.
        [Test]
        public void ValidateAndInitialize_UsesTheHelper()
        {
            var account = new ServerAccountSettings { ImmichServerUrl = "http://immich", ApiKeyFile = Write("hosts", "a b\nc d\n") };
            Assert.That(() => account.ValidateAndInitialize(), Throws.TypeOf<KeyFileException>());

            account.ApiKeyFile = Write("ok.key", "abc123\n");
            account.ApiKey = string.Empty;
            account.ValidateAndInitialize();
            Assert.That(account.ApiKey, Is.EqualTo("abc123"));
        }

        [TestCase("abc123", true)]
        [TestCase("abc 123", false)]
        [TestCase("line1\nline2", false)]
        [TestCase("", false)]
        [TestCase(null, false)]
        public void IsJustAKey_RefusesMoreThanAKey(string? key, bool ok) =>
            Assert.That(KeyFile.IsJustAKey(key), Is.EqualTo(ok));
    }
}
