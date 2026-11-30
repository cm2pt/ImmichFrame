import type { ServerAccountSettings } from '$lib/immichFrameApi';
import * as adminApi from '$lib/services/admin';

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

const connectionKey = (account: ServerAccountSettings) =>
	JSON.stringify([account.immichServerUrl ?? '', account.apiKey ?? '', account.apiKeyFile ?? '']);

export function hasConnection(account: ServerAccountSettings) {
	return !!account.immichServerUrl && !!(account.apiKey || account.apiKeyFile);
}

// When each connection last failed, so a failed one is tried again only now and then (or when
// asked), not every time a component looks at it.
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const failedAt = new Map<string, number>();

/**
 * The library for an account's connection: one object per connection, shared by every card
 * that shows it, and loaded again into that same object when it failed (Try Again, or a later
 * look after a short pause). A fresh object each time would leave some cards holding one that
 * no request ever updates.
 */
export function libraryFor(account: ServerAccountSettings, refresh = false): AccountLibrary {
	const key = connectionKey(account);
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
	return account.name?.trim() || library?.userName || `Account ${index + 1}`;
}

/** What the monogram spells: the label, or just the number for an unnamed "Account N". */
export const monogramOf = (label: string) => (/^Account \d+$/.test(label) ? label.slice(8) : label);

/** The cached library for an account, without starting a request (for labels while typing). */
export function peekLibrary(account: ServerAccountSettings): AccountLibrary | undefined {
	return cache.get(connectionKey(account));
}

/** A server address as typed ("immich.local:2283"), with http:// added when it has no scheme. */
export function withScheme(address: string): string {
	const trimmed = address.trim();
	if (!trimmed || /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
	return `http://${trimmed}`;
}

/** Whether an address is a usable web address (http or https, with a host). */
export function isWebAddress(address: string | null | undefined): boolean {
	try {
		// A one-off parse, not state.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const url = new URL(withScheme(address ?? ''));
		// Checked by hand too: Chromium's parser accepts spaces in a host name.
		return (
			(url.protocol === 'http:' || url.protocol === 'https:') &&
			/^(\[[0-9a-f:.]+\]|[a-z0-9_.-]+)$/i.test(url.hostname) &&
			!/\s/.test(address ?? '')
		);
	} catch {
		return false;
	}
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
