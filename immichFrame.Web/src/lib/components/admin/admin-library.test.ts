import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as adminApi from '$lib/services/admin';
import {
	albumGone,
	libraryFor,
	loadLibraries,
	peekLibrary,
	recheckLibraries,
	refreshLibrary,
	refusal,
	signedInAs,
	type AccountLibrary
} from './admin-library.svelte';

// (Node's types aren't installed, so the module name isn't a literal.)
const fs = 'node:fs';
const { readFileSync } = await import(/* @vite-ignore */ fs);

const answer = (data: object) => ({ status: 200, data, headers: new Headers() }) as never;

beforeEach(() => {
	vi.spyOn(adminApi, 'getAccountLibrary').mockResolvedValue(
		answer({ success: true, userName: 'Alex', albums: [], people: [], tags: [] })
	);
});
afterEach(() => vi.restoreAllMocks());

describe('account libraries', () => {
	// REGRESSION: a library was fetched from inside a $derived, and again for every keystroke of
	// a server address (D-F2).
	it('looking an account up never asks the server', () => {
		const library = libraryFor({ immichServerUrl: 'http://lookup-only', apiKey: 'k' });
		expect(library.state).toBe('loading');
		expect(adminApi.getAccountLibrary).not.toHaveBeenCalled();
	});

	it('loads only complete web addresses with a key', async () => {
		loadLibraries([
			{ immichServerUrl: 'http://', apiKey: 'k' },
			{ immichServerUrl: 'http:/half', apiKey: 'k' },
			{ immichServerUrl: 'http://full-address', apiKey: '' },
			{ immichServerUrl: 'http://full-address', apiKey: 'k' }
		]);
		expect(adminApi.getAccountLibrary).toHaveBeenCalledTimes(1);
		await vi.waitFor(() =>
			expect(peekLibrary({ immichServerUrl: 'http://full-address', apiKey: 'k' })?.state).toBe(
				'ready'
			)
		);
	});

	it('one request per connection, and connections no account uses are forgotten', async () => {
		const a = { immichServerUrl: 'http://pruned-a', apiKey: 'k' };
		const b = { immichServerUrl: 'http://pruned-b', apiKey: 'k' };
		loadLibraries([a, b, { ...a }]);
		expect(adminApi.getAccountLibrary).toHaveBeenCalledTimes(2);
		await vi.waitFor(() => expect(peekLibrary(b)?.state).toBe('ready'));
		loadLibraries([a], { prune: true });
		expect(peekLibrary(b)).toBeUndefined();
		expect(peekLibrary(a)).toBeDefined();
	});

	// REGRESSION: a refused request (a key file the server can't read) showed "Could not reach the
	// ImmichFrame server." instead of the server's own words (Q-F5).
	it('a refused request shows the server’s message', async () => {
		vi.mocked(adminApi.getAccountLibrary).mockResolvedValue({
			status: 400,
			data: { detail: 'ImmichFrame can’t read the key file.' }
		} as never);
		const account = { immichServerUrl: 'http://refused', apiKeyFile: '/k' };
		refreshLibrary(account);
		await vi.waitFor(() => expect(peekLibrary(account)?.state).toBe('error'));
		expect(peekLibrary(account)?.message).toBe('ImmichFrame can’t read the key file.');
		expect(refusal({ status: 500 })).toBe('Couldn’t reach the ImmichFrame server.');
	});
});

// REGRESSION: Immich refuses the whole search over one album it no longer has, so the screen went
// dark while the page said "Showing Photos".
describe('albumGone', () => {
	const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
	const ready = (albums: { id: string; name: string }[] | null): AccountLibrary => ({
		state: 'ready',
		albums,
		people: [],
		tags: []
	});
	const has = ready([{ id, name: 'Summer' }]);

	it('a picked or left-out album that Immich doesn’t list', () => {
		expect(albumGone({ albums: [id] }, ready([]))).toBe(true);
		expect(albumGone({ showFavorites: true, excludedAlbums: [id] }, ready([]))).toBe(true);
		expect(albumGone({ albums: [id.toUpperCase()], excludedAlbums: [] }, has)).toBe(false);
	});

	it('not before the albums are known, nor when only memories show', () => {
		expect(albumGone({ albums: [id] }, ready(null))).toBe(false);
		expect(albumGone({ albums: [id] }, undefined)).toBe(false);
		expect(albumGone({ showMemories: true, excludedAlbums: [id] }, ready([]))).toBe(false);
	});
});

describe('recheckLibraries', () => {
	const down = { success: false, message: 'ImmichFrame can’t connect to Immich at http://home.' };
	const library = (data: object) =>
		vi.mocked(adminApi.getAccountLibrary).mockResolvedValue(answer(data));
	const check = (data: object) => vi.spyOn(adminApi, 'testAccount').mockResolvedValue(answer(data));
	const settled = () => new Promise((done) => setTimeout(done));

	async function opened(address: string) {
		const account = { immichServerUrl: address, apiKey: 'k' };
		loadLibraries([account]);
		await vi.waitFor(() => expect(peekLibrary(account)?.state).toBe('ready'));
		vi.mocked(adminApi.getAccountLibrary).mockClear();
		return account;
	}

	// REGRESSION: with Immich stopped while the page was open, the status card went on saying
	// "Showing Photos": the libraries were only read when the page opened.
	it('notices that Immich stopped, and that it’s back', async () => {
		const account = await opened('http://stops');
		check({ success: true });
		await recheckLibraries([account]);
		expect(adminApi.getAccountLibrary).not.toHaveBeenCalled();

		check(down);
		library(down);
		const asked = recheckLibraries([account]);
		// Nothing blinks while it asks.
		expect(peekLibrary(account)?.state).toBe('ready');
		await asked;
		await settled();
		expect(peekLibrary(account)).toMatchObject({
			state: 'error',
			albums: null,
			message: down.message,
			// Still called what it was: with several accounts, the name says which one is in trouble.
			userName: 'Alex'
		});

		check({ success: true });
		library({ success: true, albums: [], people: [], tags: [] });
		await recheckLibraries([account]);
		await settled();
		expect(peekLibrary(account)?.state).toBe('ready');
	});

	// REGRESSION: while a container is stopped or updated its name can't be found, and some proxies
	// answer 404. The page took both for a wrong address and never asked again.
	it.each([
		'Can’t find immich:2283. Check the server address.',
		'immich:2283 answered, but it isn’t an Immich server. Check the address; Immich usually listens on port 2283.'
	])('notices that Immich is back after “%s”', async (message) => {
		library({ success: false, message });
		const account = { immichServerUrl: `http://away-${message.length}`, apiKey: 'k' };
		loadLibraries([account]);
		await vi.waitFor(() => expect(peekLibrary(account)?.state).toBe('error'));

		check({ success: true });
		library({ success: true, albums: [], people: [], tags: [] });
		await recheckLibraries([account]);
		await settled();
		expect(peekLibrary(account)?.state).toBe('ready');
	});

	it('learns nothing about Immich when ImmichFrame itself doesn’t answer', async () => {
		const account = await opened('http://frame-down');
		vi.spyOn(adminApi, 'testAccount').mockRejectedValue(new TypeError('Failed to fetch'));
		await recheckLibraries([account]);
		vi.spyOn(adminApi, 'testAccount').mockResolvedValue({ status: 502, data: null } as never);
		await recheckLibraries([account]);
		await settled();
		expect(adminApi.getAccountLibrary).not.toHaveBeenCalled();
		expect(peekLibrary(account)?.state).toBe('ready');
	});

	// A key Immich refused, or a key file that can't be read, won't get better by asking: only
	// Try Again (or another key) does.
	it('leaves what only a person can fix alone', async () => {
		library({ success: false, message: 'Immich didn’t accept the API key.' });
		const account = { immichServerUrl: 'http://refused-key', apiKey: 'k' };
		loadLibraries([account]);
		await vi.waitFor(() => expect(peekLibrary(account)?.state).toBe('error'));
		const asked = check({ success: true });
		await recheckLibraries([account]);
		expect(asked).not.toHaveBeenCalled();
	});

	it('goes along with each look at the screens', () => {
		const shell: string = readFileSync(
			new URL('admin-editor-shell.svelte', import.meta.url),
			'utf8'
		);
		const asking = shell.slice(shell.indexOf('async function askScreens'));
		expect(asking.slice(0, asking.indexOf('\n\t}'))).toContain('recheckLibraries(liveAccounts)');
	});
});

// A key that may show photos but not list albums still works: its photos are on the frame.
it('a key that can’t list anything, but can show photos, isn’t broken', async () => {
	vi.mocked(adminApi.getAccountLibrary).mockResolvedValue(
		answer({
			success: false,
			totalAssets: 12,
			message: 'albums: The API key is missing the permission album.read.'
		})
	);
	const account = { immichServerUrl: 'http://photos-only', apiKey: 'k' };
	refreshLibrary(account);
	await vi.waitFor(() => expect(peekLibrary(account)?.state).toBe('ready'));
});

describe('signedInAs', () => {
	const library = (userName?: string | null) =>
		({ state: 'ready', userName, albums: [], people: [], tags: [] }) as AccountLibrary;
	const account = (name?: string) => ({ name, immichServerUrl: 'http://a', apiKey: 'saved-key:1' });

	// REGRESSION: an account named here (Grandpa) never said whose Immich account its key opens,
	// so a key copied from the wrong person went unnoticed.
	it('names the Immich user when the account goes by another name', () => {
		expect(signedInAs(account('Grandpa'), library('Rosa'))).toBe('Signed in as Rosa');
	});

	it('says nothing when the name is already the user’s, or there’s no name or no user', () => {
		expect(signedInAs(account('rosa '), library('Rosa'))).toBeNull();
		expect(signedInAs(account(), library('Rosa'))).toBeNull();
		expect(signedInAs(account('Grandpa'), library(null))).toBeNull();
		expect(signedInAs(account('Grandpa'), undefined)).toBeNull();
	});

	// REGRESSION: a lookup that failed after one that worked kept the user's name, so "Signed in
	// as Rosa" stayed above "Immich didn’t accept the API key".
	it('says nothing unless the library was just read', () => {
		expect(signedInAs(account('Grandpa'), { ...library('Rosa'), state: 'error' })).toBeNull();
		expect(signedInAs(account('Grandpa'), { ...library('Rosa'), state: 'loading' })).toBeNull();
	});
});
