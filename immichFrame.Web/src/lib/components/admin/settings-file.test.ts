import { describe, expect, it } from 'vitest';
import { matchSavedAccount, settingsFromFile } from './settings-file';

const server = 'http://immich:2283';
const saved = {
	General: { authenticationSecret: 'secret', interval: 45 },
	Accounts: [
		{ name: 'Family', immichServerUrl: server, apiKey: 'key-family' },
		{ name: 'Grandma', immichServerUrl: server, apiKey: 'key-grandma' }
	]
};
// What a download of `saved` contains: everything but the secrets.
const download = {
	General: { interval: 45 },
	Accounts: [
		{ name: 'Family', immichServerUrl: server },
		{ name: 'Grandma', immichServerUrl: server }
	]
};

describe('settingsFromFile', () => {
	// REGRESSION: accounts were matched by server address alone, so every account on one Immich
	// server got the first account's key (Grandma's screens would show Family's photos).
	it('gives each account on a shared server its own key', () => {
		const restored = settingsFromFile(download, saved);
		expect(restored.Accounts?.map((a) => a.apiKey)).toEqual(['key-family', 'key-grandma']);
	});

	it('matches by name when the order changed', () => {
		const swapped = { ...download, Accounts: [...download.Accounts].reverse() };
		const restored = settingsFromFile(swapped, saved);
		expect(restored.Accounts?.map((a) => a.apiKey)).toEqual(['key-grandma', 'key-family']);
	});

	it('leaves an ambiguous account without a key rather than guessing', () => {
		const file = {
			Accounts: [
				{ immichServerUrl: server },
				{ immichServerUrl: server },
				{ immichServerUrl: server }
			]
		};
		const restored = settingsFromFile(file, saved);
		expect(restored.Accounts?.[2].apiKey).toBeUndefined();
	});

	it('keeps the frame secret', () => {
		expect(settingsFromFile(download, saved).General?.authenticationSecret).toBe('secret');
	});

	// REGRESSION: a file with only General emptied the accounts without a word.
	it('keeps the current accounts when the file has none', () => {
		const restored = settingsFromFile({ General: { interval: 7 } }, saved);
		expect(restored.Accounts?.map((a) => a.apiKey)).toEqual(['key-family', 'key-grandma']);
		expect(restored.General?.interval).toBe(7);
		// …and the settings it doesn't name stay as they are.
		expect(restored.General?.authenticationSecret).toBe('secret');
	});

	// REGRESSION: a value of the wrong kind loaded, then every Save failed with HTTP 400.
	it('refuses a setting with the wrong kind of value', () => {
		expect(() => settingsFromFile({ General: { interval: 'soon' } }, saved)).toThrow(/interval/);
		expect(() => settingsFromFile({ General: 'hello' }, saved)).toThrow(/General/);
	});

	it('drops settings the frame doesn’t know', () => {
		const restored = settingsFromFile({ General: { interval: 7, madeUp: true } }, saved);
		expect((restored.General as Record<string, unknown>).madeUp).toBeUndefined();
	});

	it('rejects something that is not a settings file', () => {
		expect(() => settingsFromFile({ hello: 1 }, saved)).toThrow();
		expect(() => settingsFromFile(null, saved)).toThrow();
	});
});

describe('matchSavedAccount', () => {
	it('uses the only account on a server when there is one', () => {
		const other = [{ immichServerUrl: 'http://other', apiKey: 'k' }];
		expect(matchSavedAccount({ immichServerUrl: 'http://other' }, 3, other)?.apiKey).toBe('k');
	});
});
