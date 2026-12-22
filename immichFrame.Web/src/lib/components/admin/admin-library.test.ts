import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as adminApi from '$lib/services/admin';
import {
	commitConnection,
	isCommitted,
	libraryFor,
	savedConnections
} from './admin-library.svelte';

describe('libraries are only looked up at a finished address', () => {
	const lookup = vi.spyOn(adminApi, 'getAccountLibrary');
	beforeEach(() => {
		lookup.mockReset();
		lookup.mockResolvedValue({ status: 200, data: { success: true }, headers: new Headers() });
	});

	// REGRESSION: every keystroke in the server address sent the account's key to the host spelled
	// so far.
	it('sends nothing while the address or the key is typed', () => {
		for (const immichServerUrl of ['http://p', 'http://ph', 'http://photos.example.com'])
			expect(libraryFor({ immichServerUrl, apiKey: 'secret' }).state).toBe('loading');
		for (const apiKeyFile of ['/run', '/run/key'])
			libraryFor({ immichServerUrl: 'http://immich', apiKeyFile });
		expect(lookup).not.toHaveBeenCalled();
	});

	it('looks it up once the field is left', () => {
		const account = { immichServerUrl: 'http://photos.example.com', apiKey: 'secret' };
		libraryFor(account);
		commitConnection(account);
		libraryFor(account);
		libraryFor(account);
		expect(lookup).toHaveBeenCalledTimes(1);
	});

	it('a saved key waits for the save before it’s used at a new address', () => {
		const moved = { immichServerUrl: 'http://new', apiKey: 'saved-key:abc' };
		commitConnection(moved);
		expect(isCommitted(moved)).toBe(false);
		savedConnections([moved]);
		expect(isCommitted(moved)).toBe(true);
	});
});
