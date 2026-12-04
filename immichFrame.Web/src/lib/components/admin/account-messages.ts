// What the server's words about an account mean for the page: which ones a new key fixes, which
// are worth trying again, which are about the key file. Matched on the server's own sentences
// (ImmichErrors.cs, KeyFile.cs, AccountHealth.cs, SettingsService.cs), which use the curly
// apostrophe; the tests pin each sentence these expect.

/** Immich refused the key: entering it again (Replace…) is the fix. */
export const keyRefused = (message: string | null | undefined) =>
	!!message && /didn.t accept the API key/i.test(message);

/** The server couldn't be reached just now (or answered with its own trouble): Try Again helps.
 * Not for a wrong address, which is fixed at the address. */
export const worthRetrying = (message: string | null | undefined) =>
	!!message &&
	/can.t connect|didn.t answer|had a problem|no answer within|couldn.t (reach|talk)/i.test(message);

/** About the key file (missing, not readable, not just a key): said at the Key file field. */
export const aboutKeyFile = (message: string | null | undefined, path?: string | null) =>
	!!message &&
	(/key file|can.t read|allowed to read/i.test(message) || (!!path && message.includes(path)));
