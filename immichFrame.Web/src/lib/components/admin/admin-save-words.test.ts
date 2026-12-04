import { describe, expect, it } from 'vitest';
import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import { dropsSavedKey, saveWords, undoWords } from './admin-save-words';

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

describe('weather turned off', () => {
	it('says so, and is a key the server lets go of (no Undo)', () => {
		expect(saveWords(doc({ weatherApiKey: 'saved-key:w' }), doc({}), names)).toEqual({
			text: 'Weather turned off',
			weighty: true
		});
		expect(dropsSavedKey(doc({ weatherApiKey: 'typed' }), doc({}))).toBe(true);
	});
});

describe('dropsSavedKey', () => {
	const family = (apiKey?: string, apiKeyFile?: string) => ({
		name: 'Family',
		immichServerUrl: 'http://a',
		apiKey,
		apiKeyFile
	});

	it('is true when a saved key is replaced, removed, or its account goes', () => {
		expect(dropsSavedKey(doc({}, [family('saved-key:1')]), doc({}, [family('new')]))).toBe(true);
		expect(dropsSavedKey(doc({}, [family('saved-key:1')]), doc({}, []))).toBe(true);
		expect(
			dropsSavedKey(doc({}, [family('saved-key:1')]), doc({}, [family(undefined, '/run/key')]))
		).toBe(true);
		expect(dropsSavedKey(doc({ weatherApiKey: 'saved-key:w' }), doc({}))).toBe(true);
	});

	it('is false when every saved key is still there, wherever it moved', () => {
		const other = { ...family('saved-key:2'), name: 'Grandma' };
		expect(
			dropsSavedKey(
				doc({}, [family('saved-key:1'), other]),
				doc({}, [other, family('saved-key:1')])
			)
		).toBe(false);
		expect(dropsSavedKey(doc({}, [family('typed-key')]), doc({}, []))).toBe(false);
	});
});
