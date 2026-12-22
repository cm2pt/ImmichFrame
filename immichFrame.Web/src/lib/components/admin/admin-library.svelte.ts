import { SvelteSet } from 'svelte/reactivity';
import type { ServerAccountSettings } from '$lib/immichFrameApi';
import * as adminApi from '$lib/services/admin';
import { cleanName, isWebLink } from './admin-rules';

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

// One request per connection (url + key), shared by every card that shows it.
// A lookup, not state: each entry is itself reactive.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const cache = new Map<string, AccountLibrary>();

export function hasConnection(account: ServerAccountSettings) {
	return !!account.immichServerUrl && !!(account.apiKey || account.apiKeyFile);
}

// The connections requests may use: loaded or saved ones, and an address or key once its field is
// left or it's tested. Each request carries the account's key, so a server address being typed
// must not send it to every host it spells on the way ("http://immich.co").
const committed = new SvelteSet<string>();

/** The account's address and key are as the person meant them. A saved key (the page only has its
 * placeholder) at another address waits for the save: until then the server won't send it there. */
export function commitConnection(account: ServerAccountSettings) {
	if (account.apiKey?.startsWith('saved-key:') && !adminApi.isSavedConnection(account)) return;
	committed.add(connectionOf(account));
}

export const isCommitted = (account: ServerAccountSettings) => committed.has(connectionOf(account));

/** The accounts the server now holds. */
export function savedConnections(accounts: ServerAccountSettings[]) {
	adminApi.setSavedAccounts(accounts);
	accounts.forEach(commitConnection);
}

// When each connection last failed, so a failed one is tried again only now and then (or when
// asked), not every time a component looks at it.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const failedAt = new Map<string, number>();

/**
 * The library for an account's connection: one object per connection, shared by every card
 * that shows it, and loaded again into that same object when it failed (Try Again, or a later
 * look after a short pause). A fresh object each time would leave some cards holding one that
 * no request ever updates. While the address or key is being typed there's no request, and
 * nothing to show yet.
 */
export function libraryFor(account: ServerAccountSettings, refresh = false): AccountLibrary {
	const key = connectionOf(account);
	const cached = cache.get(key);
	if (cached) {
		const retry =
			cached.state === 'error' &&
			hasConnection(account) &&
			(refresh || Date.now() - (failedAt.get(key) ?? 0) > 1500);
		// Loading again is scheduled: this often runs while the page is computing, where state
		// mustn't change.
		if (retry) queueMicrotask(() => load(cached, account, key));
		return cached;
	}

	const library: AccountLibrary = $state({
		state: 'loading',
		albums: null,
		people: null,
		tags: null
	});
	if (hasConnection(account) && !isCommitted(account)) return library;
	cache.set(key, library);
	if (!hasConnection(account)) {
		library.state = 'error';
		library.message = 'Add the server address and an API key first.';
		return library;
	}
	load(library, account, key);
	return library;
}

// Connections with a load in flight, so one isn't started twice.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const inFlight = new Set<string>();

function load(library: AccountLibrary, account: ServerAccountSettings, key: string) {
	if (inFlight.has(key)) return;
	inFlight.add(key);
	library.state = 'loading';
	library.message = undefined;
	adminApi
		.getAccountLibrary({
			immichServerUrl: account.immichServerUrl,
			apiKey: account.apiKey,
			apiKeyFile: account.apiKeyFile
		})
		.then((res) => {
			if (res.status !== 200) throw new Error('request failed');
			const data = res.data;
			library.userName = data.userName;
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
			// A partial answer is still useful: show what came back.
			const partial = !!(data.albums?.length || data.people?.length || data.tags?.length);
			library.state = data.success || partial ? 'ready' : 'error';
			if (library.state === 'error') failedAt.set(key, Date.now());
		})
		.catch(() => {
			library.state = 'error';
			library.message = 'Could not reach the ImmichFrame server.';
			failedAt.set(key, Date.now());
		})
		.finally(() => inFlight.delete(key));
}

/** What an account is called: the name given here, else its Immich user, else "Account N". */
export function accountLabel(
	account: ServerAccountSettings,
	index: number,
	library?: AccountLibrary
) {
	return cleanName(account.name) || library?.userName || `Account ${index + 1}`;
}

/** What the monogram spells: the label, or just the number for an unnamed "Account N". */
export const monogramOf = (label: string) => (/^Account \d+$/.test(label) ? label.slice(8) : label);

/** The cached library for an account, without starting a request (for labels while typing). */
export function peekLibrary(account: ServerAccountSettings): AccountLibrary | undefined {
	return cache.get(connectionOf(account));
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

/** Whether an address is a usable web address (http or https, with a host). */
export function isWebAddress(address: string | null | undefined): boolean {
	return isWebLink(withScheme(address ?? ''));
}

export const connectionOf = adminApi.connectionOf;

/** A connection check's result while it still describes the account as it is now: editing the
 * address or the key makes an earlier "Can't connect…" no longer true. */
export function current<T extends { testing: boolean; for?: string }>(
	status: T | undefined,
	account: ServerAccountSettings
): T | undefined {
	return status && (status.testing || status.for === connectionOf(account)) ? status : undefined;
}
