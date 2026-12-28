import { afterEach, describe, expect, it, vi } from 'vitest';
import * as adminApi from '$lib/services/admin';
import { loadLibraries, peekLibrary } from './admin-library.svelte';
import { accountTrouble, brokenAccounts, previewable } from './frame-status.svelte';
import { AdminPreview } from './admin-preview.svelte';

const answer = (status: number, data: object) =>
	({ status, data, headers: new Headers() }) as never;
afterEach(() => vi.restoreAllMocks());

// REGRESSION: with every account broken, the page still asked for a sample of photos; the server
// answered 502 (nothing to show) and the browser logged an error on Photos.
describe('previewable', () => {
	const works = { name: 'Family', immichServerUrl: 'http://works.test', apiKey: 'k1' };
	const fails = { name: 'Grandma', immichServerUrl: 'http://fails.test', apiKey: 'k2' };

	it('not while an account hasn’t answered yet, nor when none can be read', async () => {
		vi.spyOn(adminApi, 'getAccountLibrary').mockImplementation(async (account) =>
			account.immichServerUrl === works.immichServerUrl
				? answer(200, { success: true, albums: [], people: [], tags: [] })
				: answer(200, { success: false, message: 'Can’t connect.' })
		);
		expect(previewable([{ name: 'No key', immichServerUrl: 'http://x.test' }])).toBe(false);
		expect(previewable([])).toBe(false);
		loadLibraries([works, fails]);
		expect(previewable([works, fails])).toBe(false); // still asking
		await vi.waitFor(() => expect(peekLibrary(fails)?.state).toBe('error'));
		await vi.waitFor(() => expect(peekLibrary(works)?.state).toBe('ready'));
		expect(previewable([fails])).toBe(false);
		expect(previewable([works, fails])).toBe(true);
	});
});

it('an account with an album that’s gone shows no photos', async () => {
	vi.spyOn(adminApi, 'getAccountLibrary').mockResolvedValue(
		answer(200, { success: true, albums: [], people: [], tags: [] })
	);
	const account = {
		immichServerUrl: 'http://gone.test',
		apiKey: 'k',
		albums: ['3f2504e0-4f89-41d3-9a0c-0305e82c3301']
	};
	loadLibraries([account]);
	await vi.waitFor(() => expect(peekLibrary(account)?.state).toBe('ready'));
	expect(brokenAccounts([account, { ...account, albums: [] }])).toEqual([0]);
	expect(accountTrouble(account)).toBe('album');
});

// REGRESSION: every refusal was "no account can be reached", also a deleted album or an old Immich.
it('the sample says what the server says', async () => {
	const said = async (status: number, data: object) => {
		vi.spyOn(adminApi, 'getPreview').mockResolvedValue(answer(status, data));
		const preview = new AdminPreview();
		await preview.load();
		return preview.message;
	};
	expect(await said(502, { detail: 'An album in the settings is gone from Immich.' })).toBe(
		'An album in the settings is gone from Immich.'
	);
	expect(await said(502, {})).toBe('Couldn’t load the sample.');
	expect(await said(500, { detail: 'boom' })).toBe('Couldn’t load the sample.');
});
