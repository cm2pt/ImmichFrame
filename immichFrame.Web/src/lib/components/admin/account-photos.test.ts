import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import * as adminApi from '$lib/services/admin';
import AccountPhotos from './account-photos.svelte';
import { loadLibraries, peekLibrary } from './admin-library.svelte';

const album = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('what an account includes', () => {
	it('counts an album listed twice once, and tags by case', () => {
		const { body } = render(AccountPhotos, {
			props: {
				account: {
					albums: [album, album.toUpperCase()],
					tags: ['Travel', 'travel'],
					excludedAlbums: [album, album]
				},
				onedit: () => {}
			}
		});
		const value = (row: string) =>
			body
				.slice(body.indexOf(`data-setting="${row}"`))
				.replace(/<!--[\s\S]*?-->/g, '')
				.match(/<span[^>]*>[^<]*<\/span>\s*<span[^>]*>([^<]*)<\/span>/)![1];
		expect(['Albums', 'People', 'Tags', 'Never show'].map(value)).toEqual(['1', 'None', '2', '1']);
	});

	// On 3.2 none ever showed, and nothing here said why.
	it('says which Immich birthdays need', () => {
		const { body } = render(AccountPhotos, {
			props: { account: { showMemories: true }, onedit: () => {} }
		});
		expect(body).toContain('People with a birth date, on Immich 3.3 or newer');
	});
});

describe('an album that’s gone from Immich', () => {
	afterEach(() => vi.restoreAllMocks());
	const gone = 'is gone from Immich, or no longer shared with this account';

	it('is said under the list it’s in', async () => {
		vi.spyOn(adminApi, 'getAccountLibrary').mockResolvedValue({
			status: 200,
			data: { success: true, albums: [], people: [], tags: [] },
			headers: new Headers()
		} as never);
		const connection = { immichServerUrl: 'http://gone-row.test', apiKey: 'k' };
		loadLibraries([connection]);
		await vi.waitFor(() => expect(peekLibrary(connection)?.state).toBe('ready'));
		const shown = (patch: object) => {
			const { body } = render(AccountPhotos, {
				props: { account: { ...connection, ...patch }, onedit: () => {} }
			});
			const never = body.indexOf('data-setting="Never show"');
			return [body.slice(0, never), body.slice(never)].map((part) => part.includes(gone));
		};
		expect(shown({ albums: [album] })).toEqual([true, false]);
		expect(shown({ showFavorites: true, excludedAlbums: [album] })).toEqual([false, true]);
		expect(shown({})).toEqual([false, false]);
	});
});
