import { afterEach, describe, expect, it, vi } from 'vitest';
import * as adminApi from '$lib/services/admin';
import { loadLibraries, peekLibrary } from './admin-library.svelte';
import { previewable } from './frame-status.svelte';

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
