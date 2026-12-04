using System.Runtime.ExceptionServices;
using Microsoft.Extensions.Logging;

namespace ImmichFrame.Core.Helpers;

public static class AccountCalls
{
    /// <summary>
    /// Asks every account at once. An account that fails (a refused key, a server that doesn't
    /// answer) is logged and left out of the answer, so the others still show: one broken account
    /// must not stop the frame. It is asked again next time. Only when every account asked fails
    /// is the first failure thrown.
    /// </summary>
    public static async Task<List<(TAccount Account, TResult Result)>> FromEachSkippingFailures<TAccount, TResult>(
        this IEnumerable<TAccount> accounts, Func<TAccount, Task<TResult>> call, ILogger logger)
    {
        var asked = accounts.ToList();
        var answers = await Task.WhenAll(asked.Select(async account =>
        {
            try
            {
                return (Account: account, Result: await call(account), Error: (Exception?)null);
            }
            catch (Exception ex)
            {
                return (Account: account, Result: default(TResult)!, Error: ex);
            }
        }));

        var failed = answers.Where(a => a.Error != null).ToList();
        if (asked.Count > 0 && failed.Count == asked.Count)
        {
            ExceptionDispatchInfo.Capture(failed[0].Error!).Throw();
        }

        foreach (var (account, _, error) in failed)
        {
            logger.LogWarning("Skipping {account} for now, it couldn't be read: {message}", account, error!.Message);
        }

        return answers.Where(a => a.Error == null).Select(a => (a.Account, a.Result)).ToList();
    }
}
