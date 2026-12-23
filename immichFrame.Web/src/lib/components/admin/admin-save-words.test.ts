import { describe, expect, it } from 'vitest';
import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import {
	failedPut,
	failedSaveMessage,
	letsGoOfKey,
	pairAccounts,
	removeAccountMessage,
	saveWords,
	undoWords
} from './admin-save-words';
import { countChanges } from './admin-editor.svelte';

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
			'Time on each photo back to 45 seconds'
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

	// REGRESSION: undoing Turn Off Secret… said "Frame secret changed back", where History says
	// "Turned frame secret back on".
	it('undoing a turned-off secret turns it back on', () => {
		expect(undoWords(doc({}), doc({ authenticationSecret: 'x' }), names)).toBe(
			'Frame secret turned back on'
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

describe('letsGoOfKey compares keys as sets (review round 2 probes)', () => {
	const acc = (name: string | null, url: string, key?: string, file?: string, extra = {}) =>
		({
			name,
			immichServerUrl: url,
			apiKey: key,
			apiKeyFile: file,
			...extra
		}) as ServerAccountSettings;
	const A = acc('A', 'http://a', 'saved-key:a');
	const B = acc('B', 'http://b', 'saved-key:b');
	const C = acc('C', 'http://c', 'saved-key:c');

	it('a key really gone is let go, whatever else moved', () => {
		expect(letsGoOfKey(doc({}, [A, B, C]), doc({}, [C, { ...B, name: 'Bee' }]))).toBe(true);
		// A removed, B renamed to "A" in the same save
		expect(letsGoOfKey(doc({}, [A, B]), doc({}, [{ ...B, name: 'A' }]))).toBe(true);
	});

	// REGRESSION: pairing by place read a swap with renames as each key "changed": Undo was lost
	// though every key was still there.
	it('a swap with renames keeps every key', () => {
		expect(
			letsGoOfKey(
				doc({}, [A, B]),
				doc({}, [
					{ ...B, name: 'B2' },
					{ ...A, name: 'A2' }
				])
			)
		).toBe(false);
	});

	it('removing one of two identical accounts, or one of two sharing a key, keeps the key', () => {
		const same = acc(null, 'http://a', 'saved-key:a');
		expect(letsGoOfKey(doc({}, [same, { ...same }]), doc({}, [{ ...same }]))).toBe(false);
		const fav = acc('Favorites', 'http://a', 'saved-key:a', undefined, { showFavorites: true });
		expect(letsGoOfKey(doc({}, [A, fav]), doc({}, [fav]))).toBe(false);
	});

	it('a key for another server is gone; the same server written differently is not', () => {
		expect(letsGoOfKey(doc({}, [A]), doc({}, [{ ...A, immichServerUrl: 'http://other' }]))).toBe(
			true
		);
		expect(letsGoOfKey(doc({}, [A]), doc({}, [{ ...A, immichServerUrl: 'http://A:80/' }]))).toBe(
			false
		);
	});

	it('a key file path changing can be undone', () => {
		expect(
			letsGoOfKey(
				doc({}, [acc('A', 'http://a', undefined, '/x')]),
				doc({}, [acc('A', 'http://a', undefined, '/y')])
			)
		).toBe(false);
	});
});

describe('toasts put the subject first', () => {
	const family = { name: 'Family', immichServerUrl: 'http://a', apiKeyFile: '/k' };
	const grandma = { name: 'Grandma', immichServerUrl: 'http://b', apiKeyFile: '/j' };
	const ann = { name: 'Ann', immichServerUrl: 'http://c', apiKeyFile: '/i' };

	it('REGRESSION: an account added or removed reads "Rosa added", not "Added Rosa"', () => {
		// The save toast said "Added Rosa" and "Removed Grandma", the undo toast "Grandma removed".
		expect(saveWords(doc({}, [family]), doc({}, [family, grandma]), names).text).toBe(
			'Grandma added'
		);
		expect(saveWords(doc({}, [family, grandma]), doc({}, [family]), names).text).toBe(
			'Grandma removed'
		);
		expect(saveWords(doc({}, [family, grandma, ann]), doc({}, [ann]), names).text).toBe(
			'Family and Grandma removed'
		);
		const four = [family, grandma, ann, { ...ann, name: 'Rosa', immichServerUrl: 'http://d' }];
		expect(saveWords(doc({}, four), doc({}, [family]), names).text).toBe('3 accounts removed');
	});

	it('REGRESSION: the frame secret is created, replaced and turned off, as its buttons say', () => {
		// The toast said "Frame secret changed" for a new secret and "Frame secret removed" for
		// Turn Off Secret…, and History "Added frame secret".
		expect(saveWords(doc({}), doc({ authenticationSecret: 's1' }), names)).toEqual({
			text: 'Frame secret created',
			weighty: true
		});
		expect(
			saveWords(doc({ authenticationSecret: 's1' }), doc({ authenticationSecret: 's2' }), names)
				.text
		).toBe('Frame secret replaced');
		expect(saveWords(doc({ authenticationSecret: 's1' }), doc({}), names)).toEqual({
			text: 'Frame secret turned off',
			weighty: true
		});
	});
});

describe('a save counts changes as the bar does', () => {
	it('an address with its key and one more setting is two changes, not three', () => {
		const a = (url: string, key: string | null) => [
			{ name: 'Family', immichServerUrl: url, apiKey: key }
		];
		expect(
			saveWords(
				doc({}, a('http://a', 'saved-key:1')),
				doc({ showClock: false }, a('http://new', 'typed')),
				names
			).text
		).toBe('2 changes');
	});
});

describe('a save counts an account added or removed as the bar does', () => {
	// REGRESSION: a removed account and one more setting toasted "9 changes" (every stored field of
	// the account) while the bar had said "2 changes not saved".
	it('an account removed and one more setting is two changes', () => {
		const family = {
			name: 'Family',
			immichServerUrl: 'http://a',
			apiKeyFile: '/k',
			showVideos: true
		};
		const grandma = { name: 'Grandma', immichServerUrl: 'http://b', apiKeyFile: '/j', rating: 3 };
		const from = doc({}, [family, grandma]);
		const to = doc({ showClock: false }, [family]);
		expect(countChanges(from, to)).toBe(2);
		expect(saveWords(from, to, names).text).toBe('2 changes');
	});
});

describe('a save the server answered with an error', () => {
	// REGRESSION: the page could build its own message (always "Couldn’t reach…") and every
	// test of failedSaveMessage still passed.
	it('is said as failedSaveMessage says, and final only for a 400', () => {
		expect(failedPut(500, null)).toEqual({
			kind: 'failed',
			final: false,
			message: 'The ImmichFrame server couldn’t save this change.'
		});
		expect(failedPut(503, null)).toMatchObject({
			final: false,
			message: 'Couldn’t reach the ImmichFrame server.'
		});
		expect(failedPut(400, { detail: 'No.' })).toEqual({
			kind: 'failed',
			final: true,
			message: 'No.'
		});
	});
});

describe('what the bar says when the server didn’t take a save', () => {
	// REGRESSION: every failure without a detail said "Couldn’t reach the ImmichFrame server.",
	// even when the server had answered (a 500, a 413).
	it('says the server couldn’t save it when it answered without saying why', () => {
		expect(failedSaveMessage(500, null)).toBe('The ImmichFrame server couldn’t save this change.');
		expect(failedSaveMessage(413, '<html>Too large</html>')).toBe(
			'The ImmichFrame server couldn’t save this change.'
		);
	});

	it('says it couldn’t be reached when a gateway answered for it', () => {
		for (const status of [502, 503, 504])
			expect(failedSaveMessage(status, null)).toBe('Couldn’t reach the ImmichFrame server.');
	});

	it('says the server’s own explanation, and the setting it couldn’t read', () => {
		expect(failedSaveMessage(400, { detail: 'The interval must be at least 1 second.' })).toBe(
			'The interval must be at least 1 second.'
		);
		// REGRESSION: it began "Couldn’t save:", under the bar's own "Not saved".
		expect(failedSaveMessage(400, { errors: { '$.General.interval': ['bad'] } })).toBe(
			'“Time on each photo” has a value the server can’t read.'
		);
	});
});

describe('undoing "Weather turned on"', () => {
	// REGRESSION: it said "Weather key changed back".
	it('says "Weather turned off"', () => {
		expect(undoWords(doc({ weatherApiKey: 'k' }), doc({}), names)).toBe('Weather turned off');
	});
});

describe('the alert before removing an account', () => {
	const typed = { name: 'Rosa', immichServerUrl: 'http://r', apiKey: 'typed-today' };
	const saved = { name: 'Family', immichServerUrl: 'http://a', apiKey: 'saved-key:1' };
	const file = { name: 'Grandma', immichServerUrl: 'http://b', apiKeyFile: '/j' };
	const noUndo =
		'Rosa’s photos leave the frame. To add the account again, you’ll need its API key.';
	const undo = 'Rosa’s photos leave the frame. You can undo this right after.';

	// REGRESSION: an account added in this session promised "You can undo this right after.", but
	// its key goes with it, so the toast then had no Undo.
	it('promises no Undo for an account whose key goes with it, typed today or saved before', () => {
		expect(removeAccountMessage([saved, typed], [saved, typed], 1, 'Rosa')).toBe(noUndo);
		expect(removeAccountMessage([saved, typed], [saved, typed], 0, 'Rosa')).toBe(noUndo);
	});

	it('promises Undo for a key file, or a key another account still holds', () => {
		expect(removeAccountMessage([saved, file], [saved, file], 1, 'Rosa')).toBe(undo);
		const twin = { ...saved, name: 'Family 2' };
		expect(removeAccountMessage([saved, twin], [saved, twin], 1, 'Rosa')).toBe(undo);
	});
});
