import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as adminApi from '$lib/services/admin';
import {
	libraryFor,
	loadLibraries,
	peekLibrary,
	refreshLibrary,
	refusal
} from './admin-library.svelte';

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
