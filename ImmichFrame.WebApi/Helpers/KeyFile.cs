using System.Text;
using ImmichFrame.Core.Exceptions;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.WebApi.Helpers;

/// <summary>A key file that can't be used. Its message is <see cref="KeyFile.Problem"/>, whatever went wrong.</summary>
public class KeyFileException(string? path) : ImmichFrameException(KeyFile.Problem)
{
    /// <summary>The key file's path, for the server log only: never shown on the admin page.</summary>
    public string? Path { get; } = path;
}

/// <summary>
/// Reads an Immich API key from a key file (an account's ApiKeyFile). Every read goes through
/// here: at startup, on a save, and for the admin page's connection tests and library lookups.
/// </summary>
public static class KeyFile
{
    /// <summary>The largest key file read. An API key is a few dozen characters.</summary>
    public const int MaxBytes = 4096;

    /// <summary>
    /// What the admin sees for a key file that can't be used, the same words whatever went wrong
    /// (no such file, not allowed, a directory, too big, more than one line), so the admin page
    /// can't be used to find out which files exist on the server.
    /// </summary>
    public const string Problem =
        "ImmichFrame can’t read the key file. It must be a file ImmichFrame may read, holding just the API key on one line.";

    private static readonly UTF8Encoding StrictUtf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

    /// <summary>The key in the file, trimmed. Throws <see cref="KeyFileException"/> when it can't be used.</summary>
    public static string Read(string? path) =>
        TryRead(path, out var key) ? key : throw new KeyFileException(path);

    /// <summary>
    /// The server log's line for a key file that can't be used: unlike the admin page, it names
    /// the account and the file, so whoever runs the server can find it.
    /// </summary>
    public static void LogProblem(ILogger logger, LogLevel level, string account, string? path) =>
        logger.Log(level, "{account}: ImmichFrame can’t read the key file {path}. It must be a file ImmichFrame may read, holding just the API key on one line.",
            account, path);

    /// <summary>
    /// The key in the file, trimmed. False when the file can't be used: it isn't a regular file
    /// with content, is bigger than <see cref="MaxBytes"/>, can't be opened, isn't text, or holds
    /// more than the key (a second line, spaces). Never throws.
    /// </summary>
    public static bool TryRead(string? path, out string key)
    {
        key = string.Empty;
        if (string.IsNullOrWhiteSpace(path))
        {
            return false;
        }

        try
        {
            // FileInfo follows symbolic links (secrets are often mounted as links). Directories
            // don't "exist" as files, and devices, pipes and /proc files report no length, so
            // they're refused before anything is opened: a pipe would block the read.
            var info = new FileInfo(path);
            if (!info.Exists || info.Length is 0 or > MaxBytes)
            {
                return false;
            }

            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            return TryReadOpened(stream, out key);
        }
        catch (Exception)
        {
            // Not allowed, gone since the check, a bad path, not UTF-8: all "can't read it".
            return false;
        }
    }

    /// <summary>
    /// Reads the key from a file already opened. The path may have been swapped since it was
    /// checked (for a pipe, a device, a bigger file), so what was opened is checked again before
    /// reading: only a seekable file with a length in range is read, which a pipe never is.
    /// </summary>
    internal static bool TryReadOpened(Stream stream, out string key)
    {
        key = string.Empty;
        try
        {
            if (!stream.CanSeek || stream.Length is 0 or > MaxBytes)
            {
                return false;
            }

            var buffer = new byte[MaxBytes + 1];
            var total = 0;
            int read;
            while (total < buffer.Length && (read = stream.Read(buffer, total, buffer.Length - total)) > 0)
            {
                total += read;
            }

            if (total > MaxBytes)
            {
                return false;
            }

            var text = StrictUtf8.GetString(buffer, 0, total).TrimStart('﻿').Trim();
            if (!IsJustAKey(text))
            {
                return false;
            }

            key = text;
            return true;
        }
        catch (Exception)
        {
            // The read failed, or it isn't UTF-8: "can't read it" too.
            return false;
        }
    }

    /// <summary>An API key as a request header can carry it: some text, no spaces or control characters.</summary>
    public static bool IsJustAKey(string? key) =>
        !string.IsNullOrEmpty(key) && !key.Any(c => char.IsControl(c) || char.IsWhiteSpace(c));
}
