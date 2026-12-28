import type { ServerAccountSettings } from '$lib/immichFrameApi';
import * as adminApi from '$lib/services/admin';
import { SvelteMap } from 'svelte/reactivity';
import { troubleOf } from './account-messages';
import { memoriesOnly, showsMemories } from './admin-defaults';
import { cleanName, isWebLink, nameKey } from './admin-rules';
import { itemKey } from './item-ids';

export interface LibraryItem {
	id: string;
	name: string;
	detail?: string;
	/** What to show beside the name: a face, an album cover, or a glyph (tags). */
	thumb?: { kind: adminApi.ThumbnailKind; id: string } | null;
}

export interface AccountLibrary {
	state: 'loading' | 'ready' | 'error';
	message?: string;
	userName?: string | null;
	totalAssets?: number | null;
	favoriteCount?: number | null;
	albums: LibraryItem[] | null;
	people: LibraryItem[] | null;
	tags: LibraryItem[] | null;
}

const numberFormat = new Intl.NumberFormat();
export const formatCount = (n: number | null | undefined) =>
	n === null || n === undefined ? '' : numberFormat.format(n);

/**
 * How many photos the accounts put on the frame, from each one's count (null until all are in).
 * An account with nothing but memories adds none: its count is of the library the frame leaves out.
 */
export function inRotation(
	accounts: ServerAccountSettings[],
	counts: (number | null | undefined)[]
): string | null {
	if (accounts.every(memoriesOnly)) return 'Memories only';
	let total = 0;
	for (const [i, account] of accounts.entries()) {
		if (memoriesOnly(account)) continue;
		const count = counts[i];
		if (count == null) return null;
		total += count;
	}
	return `${formatCount(total)} ${total === 1 ? 'photo' : 'photos'} in rotation${accounts.some(showsMemories) ? ', plus memories' : ''}`;
}

// One request per connection (url + key), shared by every card that shows it. Reactive, so a
// derived that looks an account up runs again once its library arrives; only effects and event
// handlers start requests (loadLibraries, refreshLibrary), never a derived.
const cache = new SvelteMap<string, AccountLibrary>();

const connectionKey = (account: ServerAccountSettings) =>
	JSON.stringify([account.immichServerUrl ?? '', account.apiKey ?? '', account.apiKeyFile ?? '']);

export function hasConnection(account: ServerAccountSettings) {
	return !!account.immichServerUrl && !!(account.apiKey || account.apiKeyFile);
}

/** A connection worth asking about: a complete web address and a key (or key file). */
const askable = (account: ServerAccountSettings) =>
	hasConnection(account) && isWebAddress(account.immichServerUrl);

// What a lookup shows before (or instead of) a request: shared, never changed.
const LOADING: AccountLibrary = { state: 'loading', albums: null, people: null, tags: null };
const NO_CONNECTION: AccountLibrary = {
	state: 'error',
	message: 'Add the server address and an API key first.',
	albums: null,
	people: null,
	tags: null
};

// When each connection last failed, so a failed one is tried again only now and then (or when
// asked), not every time a page opens.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const failedAt = new Map<string, number>();

/**
 * The library for an account's connection, as far as it's known: one object per connection,
 * shared by every card that shows it. Only reads: whoever shows accounts loads them first with
 * loadLibraries (from an effect).
 */
export function libraryFor(account: ServerAccountSettings): AccountLibrary {
	if (!hasConnection(account)) return NO_CONNECTION;
	return cache.get(connectionKey(account)) ?? LOADING;
}

/**
 * Starts loading the library of each account that doesn't have one yet. `retryFailed` also asks
 * again for those whose last try failed (after a short pause); `prune` forgets the libraries of
 * connections no account uses any more (an address retyped, an account removed).
 */
export function loadLibraries(
	accounts: ServerAccountSettings[],
	{ retryFailed = false, prune = false }: { retryFailed?: boolean; prune?: boolean } = {}
) {
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local, never read reactively
	const keys = new Set<string>();
	for (const account of accounts) {
		if (!askable(account)) continue;
		const key = connectionKey(account);
		keys.add(key);
		const cached = cache.get(key);
		if (!cached) load(newLibrary(key), account, key);
		else if (
			retryFailed &&
			cached.state === 'error' &&
			Date.now() - (failedAt.get(key) ?? 0) > 1500
		)
			load(cached, account, key);
	}
	if (prune)
		for (const key of [...cache.keys()]) {
			if (!keys.has(key) && !inFlight.has(key)) {
				cache.delete(key);
				failedAt.delete(key);
			}
		}
}

/** Asks again now (Try Again). */
export function refreshLibrary(account: ServerAccountSettings) {
	if (!askable(account)) return;
	const key = connectionKey(account);
	load(cache.get(key) ?? newLibrary(key), account, key);
}

/**
 * Has Immich stopped, or come back, since the libraries were read? A light check per account; one
 * whose answer disagrees with its library has the library read again. Quietly: what's shown stays
 * until the new answer is in. Troubles only a person can fix (a refused key, an unreadable key
 * file) wait for Try Again.
 */
export async function recheckLibraries(accounts: ServerAccountSettings[]) {
	await Promise.all(
		accounts.map(async (account) => {
			const library = peekLibrary(account);
			if (!askable(account) || !library) return;
			if (library.state === 'loading') return;
			const trouble = troubleOf(library.message, account.apiKeyFile);
			if (library.state === 'error' && (trouble === 'key' || trouble === 'keyFile')) return;
			const res = await adminApi.testAccount(account).catch(() => null);
			// Anything else is ImmichFrame's own trouble, and says nothing about Immich.
			if (res?.status === 200 && !!res.data.success !== (library.state === 'ready'))
				load(library, account, connectionKey(account), true);
		})
	);
}

function newLibrary(key: string): AccountLibrary {
	const library: AccountLibrary = $state({
		state: 'loading',
		albums: null,
		people: null,
		tags: null
	});
	cache.set(key, library);
	return library;
}

// Connections with a load in flight, so one isn't started twice.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const inFlight = new Set<string>();

/**
 * The ImmichFrame server didn't answer: one sentence wherever it's said (an account's library,
 * a failed save, setup, Can't Connect).
 */
export const UNREACHABLE = 'Couldn’t reach the ImmichFrame server.';

/** The server's own words for a refused request (a key file it can't read, a value it can't
 * take), else a plain sentence about the connection. */
export function refusal(res: { status: number; data?: unknown }): string {
	const data = res.data as { detail?: string; title?: string; message?: string } | string | null;
	if (res.status === 400 && data && typeof data === 'object')
		return data.detail || data.message || 'ImmichFrame couldn’t use these settings.';
	if (res.status === 401) return 'Sign in again to check this account.';
	return UNREACHABLE;
}

function load(
	library: AccountLibrary,
	account: ServerAccountSettings,
	key: string,
	quietly = false
) {
	if (inFlight.has(key)) return;
	inFlight.add(key);
	if (!quietly) {
		library.state = 'loading';
		library.message = undefined;
	}
	adminApi
		.getAccountLibrary({
			immichServerUrl: account.immichServerUrl,
			apiKey: account.apiKey,
			apiKeyFile: account.apiKeyFile
		})
		.then((res) => {
			if (res.status !== 200) {
				library.state = 'error';
				library.message = refusal(res);
				failedAt.set(key, Date.now());
				return;
			}
			const data = res.data;
			// Immich away: the same connection is still the same person.
			library.userName = data.userName ?? library.userName;
			library.totalAssets = data.totalAssets;
			library.favoriteCount = data.favoriteCount;
			library.albums = data.albums
				? data.albums.map((a) => ({
						id: a.id!,
						name: a.name ?? '',
						detail: formatCount(a.assetCount),
						thumb: a.thumbnailAssetId ? { kind: 'asset' as const, id: a.thumbnailAssetId } : null
					}))
				: null;
			library.people = data.people
				? data.people.map((p) => ({
						id: p.id!,
						name: p.name ?? '',
						thumb: { kind: 'person' as const, id: p.id! }
					}))
				: null;
			library.tags = data.tags
				? data.tags.map((t) => ({ id: t.name ?? '', name: t.name ?? '' }))
				: null;
			library.message = data.message ?? undefined;
			// A partial answer is still useful: show what came back. A photo count alone means the
			// frame can show photos.
			const partial = !!(
				data.albums?.length ||
				data.people?.length ||
				data.tags?.length ||
				data.totalAssets != null
			);
			library.state = data.success || partial ? 'ready' : 'error';
			if (library.state === 'error') failedAt.set(key, Date.now());
		})
		.catch(() => {
			library.state = 'error';
			library.message = UNREACHABLE;
			failedAt.set(key, Date.now());
		})
		.finally(() => inFlight.delete(key));
}

/** Accounts whose library hasn't come back yet (the status card waits for them). */
export const librariesPending = (accounts: ServerAccountSettings[]) =>
	accounts.some(
		(a) => askable(a) && (cache.get(connectionKey(a))?.state ?? 'loading') === 'loading'
	);

/**
 * Whether an album picked or left out is gone from Immich, or no longer shared with the account:
 * Immich then refuses the account's whole search. `list`: only that list. False while the albums
 * aren't known, and with only memories, which aren't searched for.
 */
export function albumGone(
	account: ServerAccountSettings,
	library: AccountLibrary | undefined,
	list?: 'albums' | 'excludedAlbums'
): boolean {
	if (!library?.albums || memoriesOnly(account)) return false;
	const known = library.albums.map(({ id }) => itemKey(id));
	return (list ? [list] : (['albums', 'excludedAlbums'] as const)).some((key) =>
		account[key]?.some((id) => !known.includes(itemKey(id)))
	);
}

/** What an account is called: the name given here, else its Immich user, else "Account N". */
export function accountLabel(
	account: ServerAccountSettings,
	index: number,
	library?: AccountLibrary
) {
	return cleanName(account.name) || library?.userName || `Account ${index + 1}`;
}

/**
 * Whose Immich account the key opens, for an account that goes by another name here ("Signed in
 * as Rosa" under Grandpa), as Internet Accounts shows the signed-in identity. Read by the server
 * from Immich with the account's key (the key never reaches the page); nothing when Immich didn't
 * say, when the name here is already that user's, or while the library isn't read (a failed
 * lookup keeps the name it read before, which would sit above the error as if all were well).
 */
export function signedInAs(account: ServerAccountSettings, library?: AccountLibrary) {
	if (library?.state !== 'ready') return null;
	const user = cleanName(library.userName);
	if (!user || !cleanName(account.name) || nameKey(account.name) === nameKey(user)) return null;
	return `Signed in as ${user}`;
}

/** What the monogram spells: the label, or just the number for an unnamed "Account N". */
export const monogramOf = (label: string) => (/^Account \d+$/.test(label) ? label.slice(8) : label);

/** The cached library for an account, if there is one (for labels). */
export function peekLibrary(account: ServerAccountSettings): AccountLibrary | undefined {
	return cache.get(connectionKey(account));
}

/** A stable key for an account while it's being edited (for keyed lists): the same object keeps
 * its key when others are added, removed or reordered around it. */
const accountIds = new WeakMap<object, number>();
let nextAccountId = 0;
export function accountKey(account: ServerAccountSettings): number {
	let id = accountIds.get(account);
	if (id === undefined) accountIds.set(account, (id = ++nextAccountId));
	return id;
}

/** A server address as typed ("immich.local:2283"), with http:// added when it has no scheme. */
export function withScheme(address: string): string {
	const trimmed = address.trim();
	// "http//host" or "http:/host" is a typo of a scheme, not a host called "http": left as typed,
	// so it's flagged instead of becoming http://http//host.
	if (!trimmed || /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || /^https?(:|\/)/i.test(trimmed))
		return trimmed;
	return `http://${trimmed}`;
}

/** The same for an Immich server, without the slash at its end: the official 1.0.40.0 can't use it with one. */
export function serverAddress(address: string): string {
	return withScheme(address).replace(/([^/:])\/+$/, '$1');
}

/** Whether an address is a usable web address (http or https, with a host). */
export function isWebAddress(address: string | null | undefined): boolean {
	return isWebLink(withScheme(address ?? ''));
}

/** The address and key an account connects with, to tell whether a check still applies. */
export const connectionOf = (account: ServerAccountSettings) =>
	JSON.stringify([account.immichServerUrl ?? '', account.apiKey ?? '', account.apiKeyFile ?? '']);

/** A connection check's result while it still describes the account as it is now: editing the
 * address or the key makes an earlier "Can't connect…" no longer true. */
export function current<T extends { testing: boolean; for?: string }>(
	status: T | undefined,
	account: ServerAccountSettings
): T | undefined {
	return status && (status.testing || status.for === connectionOf(account)) ? status : undefined;
}
