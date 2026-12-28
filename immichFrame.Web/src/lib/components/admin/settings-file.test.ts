import { describe, expect, it } from 'vitest';
import {
	matchSavedAccounts,
	removedAccounts,
	settingsForExport,
	settingsFromFile
} from './settings-file';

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
		expect(() => settingsFromFile({ General: { interval: 'soon' } }, saved)).toThrow(
			/Time on each photo/
		);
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

describe('export and restore', () => {
	// REGRESSION: exports left out unset settings, and restore dropped settings missing from the
	// current values (text size, colours, webhook), so a round trip wasn't exact.
	it('restores an export exactly, unset settings included', () => {
		const before = {
			General: {
				interval: 45,
				baseFontSize: '21px',
				primaryColor: '#ffffff',
				authenticationSecret: 's'
			},
			Accounts: [{ name: 'Family', immichServerUrl: server, apiKey: 'k', albums: [] }]
		};
		const file = JSON.parse(JSON.stringify(settingsForExport(before)));
		expect(file.General.baseFontSize).toBe('21px');
		expect(file.General.webhook).toBeNull();
		expect(file.General.authenticationSecret).toBeUndefined();
		expect(file.Accounts[0].apiKey).toBeUndefined();

		const now = { General: { interval: 45, authenticationSecret: 's' }, Accounts: before.Accounts };
		const restored = settingsFromFile(file, now);
		expect(restored.General?.baseFontSize).toBe('21px');
		expect(restored.General?.primaryColor).toBe('#ffffff');
		expect(restored.Accounts?.[0].apiKey).toBe('k');
	});

	it('takes a setting that is unset now', () => {
		const restored = settingsFromFile(
			{ General: { primaryColor: '#ff0000', webhook: 'https://example.com/hook' } },
			{ General: {}, Accounts: [] }
		);
		expect(restored.General?.primaryColor).toBe('#ff0000');
		expect(restored.General?.webhook).toBe('https://example.com/hook');
	});

	// REGRESSION: a file account with only a name reset everything else on that account.
	it('lays a partial account over the one it matches', () => {
		const current = {
			General: {},
			Accounts: [
				{
					name: 'Family',
					immichServerUrl: server,
					apiKey: 'k',
					showFavorites: true,
					showMemories: true
				}
			]
		};
		const restored = settingsFromFile(
			{ Accounts: [{ name: 'Family', immichServerUrl: server, showMemories: false }] },
			current
		);
		expect(restored.Accounts?.[0]).toMatchObject({
			showFavorites: true,
			showMemories: false,
			apiKey: 'k'
		});
	});

	it('refuses dates and IDs the server can’t read', () => {
		expect(() => settingsFromFile({ Accounts: [{ imagesFromDate: 'not a date' }] }, saved)).toThrow(
			/isn’t a date/
		);
		// REGRESSION: "March 3, 2021" passed Date.parse but the server can't read it.
		expect(() =>
			settingsFromFile({ Accounts: [{ imagesFromDate: 'March 3, 2021' }] }, saved)
		).toThrow(/isn’t a date/);
		expect(() => settingsFromFile({ Accounts: [{ albums: ['not-a-guid'] }] }, saved)).toThrow(
			/Immich ID/
		);
	});
});

describe('an export knows which key each account had', () => {
	// As the page has them: a fingerprint in place of each key.
	const masked = {
		General: {},
		Accounts: saved.Accounts.map((a) => ({ ...a, apiKey: `saved-key:${a.apiKey}` }))
	};
	type Account = Partial<(typeof masked.Accounts)[number]>;
	const exported = (accounts: Account[] = masked.Accounts) =>
		JSON.parse(JSON.stringify(settingsForExport({ General: {}, Accounts: accounts })));
	const keysAfter = (file: unknown, now: Account[]) =>
		settingsFromFile(file, { General: {}, Accounts: now }).Accounts?.map((a) => a.apiKey);
	const [family, grandma] = masked.Accounts;
	const unnamed = ({ immichServerUrl, apiKey }: Account) => ({ immichServerUrl, apiKey });

	// REGRESSION: the official version drops the names. With the accounts in another order there,
	// each got the other's key here, and photos its rules leave out were shown.
	it('so each gets its own back when names are gone and the order changed', () => {
		expect(keysAfter(exported(), [unnamed(grandma), unnamed(family)])).toEqual([
			'saved-key:key-family',
			'saved-key:key-grandma'
		]);
	});

	it('so one that is gone needs its key again, not another one’s', () => {
		const now = [unnamed(grandma)];
		expect(keysAfter(exported(), now)).toEqual([undefined, 'saved-key:key-grandma']);
	});

	it('so someone else in its place is left out, not given its settings', () => {
		const kids = { ...family, name: 'Kids', apiKey: 'saved-key:key-kids' };
		for (const now of [[kids], [kids, grandma]]) {
			const file = exported(now.length === 1 ? [family] : [family, grandma]);
			expect(keysAfter(file, now)?.[0]).toBeUndefined();
			expect(removedAccounts(file.Accounts, now)).toEqual([kids]);
		}
	});

	it('and a key renewed since is still that account’s', () => {
		const renewed = { ...family, apiKey: 'saved-key:key-new' };
		expect(keysAfter(exported(), [renewed, grandma])?.[0]).toBe('saved-key:key-new');
		expect(keysAfter(exported([family]), [unnamed(renewed)])).toEqual(['saved-key:key-new']);
	});

	it('never holds a key itself', () => {
		expect(JSON.stringify(settingsForExport(saved))).not.toContain('key-family');
	});
});

describe('matchSavedAccounts', () => {
	it('compares addresses as the server does', () => {
		const file = { Accounts: [{ name: 'Family', immichServerUrl: `${server}/` }] };
		expect(settingsFromFile(file, saved).Accounts?.[0].apiKey).toBe('key-family');
	});

	it('uses the only account on a server when there is one', () => {
		const other = [{ immichServerUrl: 'http://other', apiKey: 'k' }];
		expect(matchSavedAccounts([{ immichServerUrl: 'http://other' }, {}], other)[0]?.apiKey).toBe(
			'k'
		);
	});

	// REGRESSION: [Grandma, Kids] matched Grandma by name and then Kids by position to the same
	// saved Grandma, so Kids got Grandma's key (and Family's removal went unannounced).
	it('never gives one saved key to two accounts', () => {
		const restored = settingsFromFile(
			{
				Accounts: [
					{ name: 'Grandma', immichServerUrl: server },
					{ name: 'Kids', immichServerUrl: server }
				]
			},
			saved
		);
		expect(restored.Accounts?.map((a) => a.apiKey)).toEqual(['key-grandma', undefined]);
		expect(removedAccounts(restored.Accounts ?? [], saved.Accounts).map((a) => a.name)).toEqual([
			'Family'
		]);
	});
});
