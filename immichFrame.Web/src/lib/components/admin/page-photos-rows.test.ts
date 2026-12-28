import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import PagePhotos from './page-photos.svelte';
import * as adminApi from '$lib/services/admin';
import { inRotation, loadLibraries, peekLibrary } from './admin-library.svelte';
import type { ServerAccountSettings } from '$lib/immichFrameApi';

const album = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

const family: ServerAccountSettings = {
	name: 'Family',
	immichServerUrl: 'http://family.example',
	apiKey: 'saved-key:0000000000000001'
};
const grandma: ServerAccountSettings = {
	name: 'Grandma',
	immichServerUrl: 'http://grandma.example',
	apiKey: 'saved-key:0000000000000002'
};

const rows = (changeRefused: boolean) =>
	render(PagePhotos, {
		props: {
			settings: { Accounts: [family, { ...grandma, apiKey: null, apiKeyFile: '/keys/grandma' }] },
			version: 1,
			savedAccounts: [family, grandma],
			changeRefused,
			onaddaccount: () => {},
			onremoveaccount: () => {},
			oneditaccount: () => {}
		}
	}).body;

describe('the accounts list', () => {
	// REGRESSION: a refused change to an account's key was described as if the frame used it
	// ("Not connected"), while the frame still used the saved key and the status card said Ready.
	it('says an account’s refused change isn’t saved, and only that account’s', () => {
		const body = rows(true);
		expect(body.match(/Change not saved/g)).toHaveLength(1);
		expect(body.indexOf('Change not saved')).toBeGreaterThan(body.indexOf('Grandma'));
	});

	it('says nothing of the kind while the change may still be saved', () => {
		expect(rows(false)).not.toContain('Change not saved');
	});

	// REGRESSION: one tag said "The whole library", and memories alone "Memories", as if the
	// library came with them.
	it('says what each account adds', () => {
		const body = render(PagePhotos, {
			props: {
				settings: {
					Accounts: [
						{ ...family, tags: ['Travel'] },
						{ ...grandma, showMemories: true },
						{ ...grandma, name: 'Rosa', showAssetsInAlbums: true, showMemories: true },
						{ ...grandma, name: 'Luca', albums: [album, album.toUpperCase()] },
						{ ...grandma, name: 'Nina' }
					]
				},
				version: 1,
				onaddaccount: () => {},
				onremoveaccount: () => {},
				oneditaccount: () => {}
			}
		}).body;
		const said = [...body.matchAll(/<span class="min-w-0 truncate">([^<]*)<\/span>/g)];
		expect(said.map((m) => m[1])).toEqual([
			'1 tag',
			'Memories only',
			'All albums, Memories',
			'1 album',
			'The whole library'
		]);
	});
});

describe('an account with an album that’s gone', () => {
	afterEach(() => vi.restoreAllMocks());

	// REGRESSION: its row read "1 album", as if that one still showed.
	it('says so in its row, with the red dot', async () => {
		vi.spyOn(adminApi, 'getAccountLibrary').mockResolvedValue({
			status: 200,
			data: { success: true, albums: [], people: [], tags: [] },
			headers: new Headers()
		} as never);
		loadLibraries([family]);
		await vi.waitFor(() => expect(peekLibrary(family)?.state).toBe('ready'));
		const body = render(PagePhotos, {
			props: {
				settings: { Accounts: [{ ...family, albums: [album] }, family] },
				version: 1,
				onaddaccount: () => {},
				onremoveaccount: () => {},
				oneditaccount: () => {}
			}
		}).body;
		const said = [...body.matchAll(/<span class="min-w-0 truncate">([^<]*)<\/span>/g)];
		expect(said.map((m) => m[1])).toEqual(['An album is gone from Immich', 'The whole library']);
		expect(body.match(/bg-\[#ff3b30\]/g)).toHaveLength(1);
	});
});

describe('how many photos are in rotation', () => {
	const on = { showMemories: true };

	// REGRESSION: an account with nothing but memories said "129 photos in rotation, plus
	// memories": the whole library, which the frame leaves out then.
	it('leaves out the library of an account with only memories', () => {
		expect(inRotation([on], [129])).toBe('Memories only');
		expect(inRotation([on, { showFavorites: true }], [129, 14])).toBe(
			'14 photos in rotation, plus memories'
		);
		// Its count isn't waited for either.
		expect(inRotation([on, { showFavorites: true }], [null, 1])).toBe(
			'1 photo in rotation, plus memories'
		);
	});

	it('adds the accounts up, once they’re all counted', () => {
		expect(inRotation([{}, {}], [2, 3])).toBe('5 photos in rotation');
		expect(inRotation([{}, {}], [2, null])).toBeNull();
		expect(inRotation([{}, {}], [2])).toBeNull();
		expect(inRotation([{ ...on, showFavorites: true }], [4])).toBe(
			'4 photos in rotation, plus memories'
		);
	});
});
