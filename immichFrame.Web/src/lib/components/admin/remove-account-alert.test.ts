import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type { ServerAccountSettings } from '$lib/immichFrameApi';
import RemoveAccountAlert from './remove-account-alert.svelte';

const url = 'http://127.0.0.1:2283';
const family: ServerAccountSettings = {
	name: 'Family',
	immichServerUrl: url,
	apiKey: 'saved-key:0'
};

const drawn = (accounts: ServerAccountSettings[], savedAccounts: ServerAccountSettings[]) =>
	render(RemoveAccountAlert, {
		props: {
			label: accounts[1].name ?? '',
			savedAccounts,
			accounts,
			index: 1,
			onremove: () => {},
			oncancel: () => {}
		}
	}).body;

describe('the alert before removing an account', () => {
	// REGRESSION: it promised Undo for an account whose key was typed (and saved) this session,
	// which the toast then couldn't offer: the key goes with it.
	it('says the key is needed again when the save lets go of it', () => {
		const typed = { name: 'Rosa', immichServerUrl: url, apiKey: 'made-up-typed-key' };
		const body = drawn([family, typed], [family, typed]);
		expect(body).toContain('Remove Rosa?');
		expect(body).toContain(
			'Rosa’s photos leave the frame. To add the account again, you’ll need its API key.'
		);
		expect(body).not.toContain('You can undo this');
	});

	it('promises Undo for an account with a key file', () => {
		const file = { name: 'Ann', immichServerUrl: url, apiKeyFile: '/run/secrets/made-up.txt' };
		const body = drawn([family, file], [family, file]);
		expect(body).toContain('Ann’s photos leave the frame. You can undo this right after.');
	});

	// REGRESSION: it said “Remove Grandma? Its photos leave the frame. To add it again…”, calling
	// a person “it”.
	it('names the account instead of calling it “it”', () => {
		const file = { name: 'Grandma', immichServerUrl: url, apiKeyFile: '/run/secrets/made-up.txt' };
		const body = drawn([family, file], [family, file]);
		expect(body).toContain('Grandma’s photos leave the frame.');
		expect(body).not.toMatch(/\bIts photos\b|add it again/);
	});
});
