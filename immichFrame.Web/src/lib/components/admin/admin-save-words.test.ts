import { describe, expect, it } from 'vitest';
import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import { letsGoOfKey, pairAccounts, saveWords, undoWords } from './admin-save-words';

const names = (accounts: ServerAccountSettings[]) =>
	accounts.map((a, i) => a.name || `Account ${i + 1}`);
const doc = (General: ServerSettings['General'], Accounts: ServerAccountSettings[] = []) => ({
	General,
	Accounts
});

describe('undoWords', () => {
	// REGRESSION: undo toasts read "Undid Time format changed" and "Undid Removed QA Test"
	// instead of naming the setting and where it went back to (Q-F8).
	it('names the setting and the value it went back to', () => {
		expect(undoWords(doc({ clockFormat: 'HH:mm' }), doc({}), names)).toBe(
			'Time format back to 02:30'
		);
		expect(undoWords(doc({ layout: 'single' }), doc({ layout: 'splitview' }), names)).toBe(
			'Layout back to Two Portraits'
		);
		expect(undoWords(doc({ interval: 90 }), doc({ interval: 45 }), names)).toBe(
			'Time on each photo back to 45 s'
		);
	});

	it('says switches turned back on or off', () => {
		expect(undoWords(doc({ showProgressBar: false }), doc({}), names)).toBe(
			'Progress bar turned back on'
		);
	});

	it('reads Movement as the one choice it is', () => {
		expect(
			undoWords(doc({ imageZoom: false, imagePan: true }), doc({ imageZoom: true }), names)
		).toBe('Movement back to Zoom');
	});

	it('an account brought back is "back"; one taken away is "removed"', () => {
		const qa = { name: 'QA Test', immichServerUrl: 'http://a', apiKeyFile: '/k' };
		const family = { name: 'Family', immichServerUrl: 'http://b', apiKeyFile: '/j' };
		expect(undoWords(doc({}, [family]), doc({}, [qa, family]), names)).toBe('QA Test is back');
		expect(undoWords(doc({}, [family, qa]), doc({}, [family]), names)).toBe('QA Test removed');
	});

	it('several settings at once go back together', () => {
		expect(undoWords(doc({ interval: 9, showClock: false }), doc({}), names)).toBe(
			'Settings back to how they were'
		);
	});

	it('never spells out a secret or an address', () => {
		expect(
			undoWords(doc({ authenticationSecret: 'x' }), doc({ authenticationSecret: 'y' }), names)
		).toBe('Frame secret changed back');
		const a = (url: string) => [{ name: 'Family', immichServerUrl: url, apiKey: 'k' }];
		expect(undoWords(doc({}, a('http://new')), doc({}, a('http://old')), names)).toBe(
			'Server address changed back'
		);
	});

	it('prefixes the account when there are several', () => {
		const accounts = (videos: boolean) => [
			{ name: 'Family', immichServerUrl: 'http://a', apiKey: 'k', showVideos: videos },
			{ name: 'Grandma', immichServerUrl: 'http://b', apiKey: 'k' }
		];
		expect(undoWords(doc({}, accounts(true)), doc({}, accounts(false)), names)).toBe(
			'Family › Videos turned back off'
		);
	});
});

describe('saveWords', () => {
	// REGRESSION: the page's copy holds nulls the saved copy leaves out, and a key replacement
	// was announced as "14 changes".
	it('empty values are no change', () => {
		const a = (apiKey: string) => [
			{ name: 'Family', immichServerUrl: 'http://a', apiKey },
			{ name: 'Grandma', immichServerUrl: 'http://b', apiKey: 'saved-key:2' }
		];
		const page = doc({ webhook: null, interval: null } as never, a('new'));
		page.Accounts[1] = { ...page.Accounts[1], imagesFromDays: null, apiKeyFile: null } as never;
		expect(saveWords(doc({}, a('saved-key:1')), page, names).text).toBe(
			'Family’s API key replaced'
		);
	});

	it('a key replaced says so', () => {
		const a = (apiKey: string) => [{ name: 'Family', immichServerUrl: 'http://a', apiKey }];
		expect(saveWords(doc({}, a('saved-key:1')), doc({}, a('new')), names)).toEqual({
			text: 'API key replaced',
			weighty: true
		});
	});

	it('one quiet setting is not weighty; several are counted', () => {
		expect(saveWords(doc({}), doc({ showClock: false }), names)).toEqual({
			text: 'Clock: off',
			weighty: false
		});
		expect(
			saveWords(doc({}), doc({ showClock: false, interval: 9, layout: 'single' }), names)
		).toEqual({
			text: '3 changes',
			weighty: true
		});
	});
});

describe('weather key', () => {
	it('turned off says so, and lets go of the key (no Undo)', () => {
		expect(saveWords(doc({ weatherApiKey: 'saved-key:w' }), doc({}), names)).toEqual({
			text: 'Weather turned off',
			weighty: true
		});
		expect(letsGoOfKey(doc({ weatherApiKey: 'typed' }), doc({}))).toBe(true);
	});

	// REGRESSION: the first weather key was announced as "Weather key replaced".
	it('the first key turns weather on', () => {
		expect(saveWords(doc({}), doc({ weatherApiKey: 'k' }), names).text).toBe('Weather turned on');
		expect(letsGoOfKey(doc({}), doc({ weatherApiKey: 'k' }))).toBe(false);
	});
});

describe('a new server address with its key', () => {
	// REGRESSION: a new address with the key entered again was announced as "2 changes".
	it('is one change, said as such', () => {
		const a = (url: string, apiKey: string) => [
			{ name: 'Family', immichServerUrl: url, apiKey },
			{ name: 'Grandma', immichServerUrl: 'http://b', apiKeyFile: '/k' }
		];
		expect(
			saveWords(doc({}, a('http://a', 'saved-key:1')), doc({}, a('http://new', 'typed')), names)
		).toEqual({ text: 'Family’s server address and API key changed', weighty: true });
	});
});

describe('letsGoOfKey', () => {
	const family = (apiKey?: string, apiKeyFile?: string) => ({
		name: 'Family',
		immichServerUrl: 'http://a',
		apiKey,
		apiKeyFile
	});

	it('is true when a key is replaced, cleared, switched, or its account goes', () => {
		expect(letsGoOfKey(doc({}, [family('saved-key:1')]), doc({}, [family('new')]))).toBe(true);
		expect(letsGoOfKey(doc({}, [family('saved-key:1')]), doc({}, []))).toBe(true);
		expect(
			letsGoOfKey(doc({}, [family('saved-key:1')]), doc({}, [family(undefined, '/run/key')]))
		).toBe(true);
		expect(letsGoOfKey(doc({}, [family(undefined, '/a')]), doc({}, [family('typed')]))).toBe(true);
		expect(letsGoOfKey(doc({ weatherApiKey: 'saved-key:w' }), doc({}))).toBe(true);
	});

	// REGRESSION: after a save the saved copy holds the key as typed (not a placeholder), so a
	// second replacement in the same session was offered Undo, which sent a key the server no
	// longer had.
	it('a typed key that was saved counts as much as a placeholder', () => {
		expect(letsGoOfKey(doc({}, [family('typed-1')]), doc({}, [family('typed-2')]))).toBe(true);
		expect(letsGoOfKey(doc({}, [family('typed-1')]), doc({}, []))).toBe(true);
	});

	it('is false when every key is still there, wherever it moved', () => {
		const other = { ...family('saved-key:2'), name: 'Grandma' };
		expect(
			letsGoOfKey(doc({}, [family('saved-key:1'), other]), doc({}, [other, family('saved-key:1')]))
		).toBe(false);
		expect(letsGoOfKey(doc({}, [family(undefined, '/a')]), doc({}, []))).toBe(false);
		expect(
			letsGoOfKey(doc({}, [family('k')]), doc({}, [{ ...family('k'), name: 'Our Family' }]))
		).toBe(false);
	});
});

describe('pairAccounts', () => {
	it('matches by the same settings, then the name, then the place', () => {
		const a = { name: 'A', immichServerUrl: 'http://a' };
		const b = { name: 'B', immichServerUrl: 'http://b' };
		const c = { name: 'C', immichServerUrl: 'http://c' };
		expect(pairAccounts([a, b, c], [b, c])).toEqual([1, 2]);
		expect(pairAccounts([a, b], [{ ...b, showVideos: true }, a])).toEqual([1, 0]);
		expect(pairAccounts([a], [{ ...a, name: 'Renamed' }])).toEqual([0]);
		expect(pairAccounts([a], [a, b])).toEqual([0, -1]);
	});
});
