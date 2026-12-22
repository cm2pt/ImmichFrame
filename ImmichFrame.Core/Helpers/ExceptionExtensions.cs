namespace ImmichFrame.Core.Helpers;

public static class ExceptionExtensions
{
    /// <summary>Whether work was called off (the caller left, or the account was replaced), rather than
    /// failed. HttpClient reports a timeout as a cancellation too: that one is a failure.</summary>
    public static bool IsCancellation(this Exception ex) =>
        ex is OperationCanceledException && ex.InnerException is not TimeoutException;
}
