// What the server's words about an account mean for the page: which ones a new key fixes, which
// are worth trying again, which are about the key file. Matched on the server's own sentences
// (ImmichErrors.cs, KeyFile.cs, AccountHealth.cs, SettingsService.cs), which use the curly
// apostrophe; the tests pin each sentence these expect.

/** Immich refused the key: entering it again (Replace…) is the fix. */
export const keyRefused = (message: string | null | undefined) =>
	!!message && /didn.t accept the API key/i.test(message);

/** Every permission ImmichFrame uses, as Immich's API key page names them (a test checks them
 * against Immich's own API description). */
export const keyPermissions = [
	'album.read',
	'asset.read',
	'asset.statistics',
	'asset.view',
	'face.read',
	'memory.read',
	'person.read',
	'tag.read',
	'user.read'
];

/** Immich knows the key, but doesn't allow it enough: more permissions in Immich are the fix. */
const keyAllowsTooLittle = (message: string | null | undefined) =>
	!!message && /is missing the permission/i.test(message);

/** Immich is too old for this version of ImmichFrame: updating Immich is the fix. */
const immichTooOld = (message: string | null | undefined) =>
	!!message && /update Immich, then/i.test(message);

/** The server couldn't be reached just now (or answered with its own trouble), or Immich has to
 * allow the key more or be updated first: Try Again helps. Not for a wrong address, which is
 * fixed at the address. */
export const worthRetrying = (message: string | null | undefined) =>
	!!message &&
	(keyAllowsTooLittle(message) ||
		immichTooOld(message) ||
		/can.t connect|didn.t answer|had a problem|no answer within|couldn.t (reach|talk)/i.test(
			message
		));

/** About the key file (missing, not readable, not just a key): said at the Key file field. */
export const aboutKeyFile = (message: string | null | undefined, path?: string | null) =>
	!!message &&
	(/key file|can.t read|allowed to read/i.test(message) || (!!path && message.includes(path)));

/** What keeps an account from showing photos: no server or key yet, a key Immich refused or
 * doesn't allow enough, a key file the server can't read, an Immich that's too old, an album
 * that's gone (albumGone), or no connection (anything else). */
export type AccountTrouble =
	| 'setup'
	| 'key'
	| 'permission'
	| 'keyFile'
	| 'version'
	| 'album'
	| 'connect';

/** Sorts the server's words about an account that can't be read into what's wrong with it. */
export function troubleOf(
	message: string | null | undefined,
	path?: string | null
): Exclude<AccountTrouble, 'setup' | 'album'> {
	if (keyRefused(message)) return 'key';
	if (keyAllowsTooLittle(message)) return 'permission';
	if (aboutKeyFile(message, path)) return 'keyFile';
	if (immichTooOld(message)) return 'version';
	return 'connect';
}

/** An account's state in its row on Photos, in the words its own page uses. */
export const troubleWords: Record<Exclude<AccountTrouble, 'setup'>, string> = {
	key: 'API key not accepted',
	permission: 'API key is missing permissions',
	keyFile: 'Key file can’t be read',
	version: 'Needs a newer Immich',
	album: 'An album is gone from Immich',
	connect: 'Can’t connect'
};
