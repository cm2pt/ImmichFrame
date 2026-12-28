import { describe, expect, it } from 'vitest';
import {
	frameStatus,
	namedTrouble,
	noAnswer,
	screensOnline,
	SHORT_MAX,
	sidebarStatus,
	TEXT_MAX,
	troubleCount,
	troubleSentence
} from './frame-status';
import { brokenAccounts, frameAccounts, pageIndexOf } from './frame-status.svelte';
import { AdminEditor } from './admin-editor.svelte';

describe('frameStatus', () => {
	it('REGRESSION: the subtitle fits one line on an iPhone, in the sidebar’s words', () => {
		// "No screen is showing it right now." wrapped to two lines on an iPhone, so the card
		// grew when the status came in; and it said "no screens" differently from the sidebar.
		const none = frameStatus({ accounts: 1, broken: 0, liveScreens: 0 });
		expect(none).toEqual({
			tone: 'idle',
			title: 'Ready',
			text: 'No screens online',
			action: 'Add a Screen'
		});
		expect(frameStatus({ accounts: 1, broken: 0, liveScreens: 2 }).text).toBe('2 screens online');
		expect(frameStatus({ accounts: 1, broken: 0, liveScreens: 1 }).text).toBe('1 screen online');
	});

	it('says nothing before it knows: checking while the screens or accounts haven’t answered', () => {
		expect(frameStatus({ accounts: 1, broken: 0, liveScreens: null }).title).toBe('Checking…');
		expect(frameStatus({ accounts: 1, broken: 0, liveScreens: 3, pending: true }).title).toBe(
			'Checking…'
		);
		expect(
			frameStatus({ accounts: 1, broken: 0, liveScreens: null, screensUnknown: true })
		).toMatchObject({ title: 'Ready', text: 'Couldn’t check the screens just now.' });
	});

	it('points at the accounts to fix, except on Photos where they are right below', () => {
		expect(frameStatus({ accounts: 2, broken: 1, liveScreens: 0 })).toMatchObject({
			title: 'Showing Some Photos',
			action: 'Check Account'
		});
		expect(
			frameStatus({ accounts: 2, broken: 2, liveScreens: 0, accountsBelow: true })
		).toMatchObject({ title: 'Not Showing Photos', action: undefined });
		expect(frameStatus({ accounts: 0, broken: 0, liveScreens: null }).action).toBe(
			'Add Immich Account…'
		);
	});

	it('the sidebar and the card say the screen count the same way', () => {
		expect(screensOnline(0)).toBe('No screens online');
		expect(screensOnline(3)).toBe('3 screens online');
	});
});

describe('what the card says is wrong with the accounts', () => {
	// REGRESSION: a refused key or a key file the server can't read was summed up as "can’t
	// connect", pointing at the network when the fix is a new key or a readable file.
	it('says the trouble the accounts share, as their own pages do', () => {
		const one = (troubles: Parameters<typeof troubleSentence>[0]) =>
			frameStatus({ accounts: 1, broken: 1, troubles, liveScreens: 0 }).text;
		expect(one(['key'])).toBe('Immich didn’t accept the account’s API key.');
		expect(one(['keyFile'])).toBe('ImmichFrame can’t read the account’s key file.');
		expect(one(['connect'])).toBe('The account can’t connect to Immich.');
		expect(one(['setup'])).toBe('The account needs a server address and an API key.');
	});

	it('counts the accounts when there are several', () => {
		expect(
			frameStatus({ accounts: 4, broken: 2, troubles: ['connect', 'connect'], liveScreens: 0 }).text
		).toBe('2 accounts can’t connect to Immich. The others still show photos.');
		expect(troubleSentence(['key', 'key'], false)).toBe(
			'Immich didn’t accept the API keys for 2 accounts.'
		);
		expect(troubleSentence(['keyFile', 'keyFile'], false)).toBe(
			'ImmichFrame can’t read the key files for 2 accounts.'
		);
		expect(troubleSentence(['connect', 'connect'], false)).toBe(
			'2 accounts can’t connect to Immich.'
		);
		expect(troubleSentence(['setup'], false)).toBe(
			'1 account needs a server address and an API key.'
		);
		expect(troubleSentence(['setup', 'setup'], false)).toBe(
			'2 accounts need a server address and an API key.'
		);
	});

	it('a key without the permissions photos need is said as that', () => {
		expect(troubleSentence(['permission'], true)).toBe(
			'The account’s API key is missing permissions.'
		);
		expect(troubleSentence(['permission'], false)).toBe(
			'The API key for 1 account is missing permissions.'
		);
		expect(troubleSentence(['permission', 'permission'], false)).toBe(
			'The API keys for 2 accounts are missing permissions.'
		);
		expect(troubleCount(['permission'])).toBe('1 API key is missing permissions.');
		expect(namedTrouble('permission', ['Grandma'])).toBe(
			'Grandma’s API key is missing permissions.'
		);
		expect(namedTrouble('permission', ['Mum', 'Dad'])).toBe(
			'The API keys for Mum and Dad are missing permissions.'
		);
	});

	it('an Immich too old for this version is said as that', () => {
		expect(troubleSentence(['version'], true)).toBe('The account needs a newer Immich.');
		expect(troubleSentence(['version', 'version'], false)).toBe('2 accounts need a newer Immich.');
		expect(troubleCount(['version'])).toBe('1 account needs a newer Immich.');
		expect(namedTrouble('version', ['Grandma'])).toBe('Grandma needs a newer Immich.');
		expect(namedTrouble('version', ['Mum', 'Dad'])).toBe('Mum and Dad need a newer Immich.');
	});

	it('an album that’s gone from Immich is said as that, by name in three lines', () => {
		expect(troubleSentence(['album'], true)).toBe('An album chosen here is gone from Immich.');
		expect(troubleSentence(['album'], false)).toBe('An album for 1 account is gone from Immich.');
		expect(troubleSentence(['album', 'album'], false)).toBe(
			'Albums for 2 accounts are gone from Immich.'
		);
		expect(troubleCount(['album'])).toBe('1 account has an album that’s gone.');
		expect(namedTrouble('album', ['Mum', 'Dad'])).toBe(
			'Albums for Mum and Dad are gone from Immich.'
		);
		const card = frameStatus({
			accounts: 2,
			broken: 1,
			troubles: ['album'],
			names: ['Family'],
			working: ['Grandma'],
			liveScreens: 1
		});
		expect(card).toMatchObject({
			title: 'Showing Some Photos',
			text: 'An album for Family is gone from Immich. Grandma still shows photos.',
			short: 'An album for Family is gone from Immich.',
			action: 'Check Account'
		});
	});

	it('one account left working is “the other account”', () => {
		expect(
			frameStatus({ accounts: 2, broken: 1, troubles: ['connect'], liveScreens: 0 }).text
		).toBe('1 account can’t connect to Immich. The other account still shows photos.');
	});

	it('different troubles: how many need attention', () => {
		expect(
			frameStatus({ accounts: 2, broken: 2, troubles: ['key', 'connect'], liveScreens: 0 })
		).toMatchObject({ title: 'Not Showing Photos', text: '2 accounts need attention.' });
		expect(
			frameStatus({ accounts: 4, broken: 2, troubles: ['keyFile', 'connect'], liveScreens: 0 }).text
		).toBe('2 accounts need attention. The others still show photos.');
	});

	it('without the troubles, says they can’t connect', () => {
		expect(frameStatus({ accounts: 2, broken: 2, liveScreens: 0 }).text).toBe(
			'2 accounts can’t connect to Immich.'
		);
	});
});

describe('counting in fewer words', () => {
	// REGRESSION: when the accounts couldn't be named, the counted sentence and "The other account
	// still shows photos." ran to four lines on an iPhone.
	it('a count too long for the card is said in fewer words, naming what still works', () => {
		expect(
			frameStatus({
				accounts: 3,
				broken: 2,
				troubles: ['key', 'key'],
				names: ['Grandma and Grandpa’s Holidays', 'Old Laptop'],
				working: ['Family'],
				liveScreens: 0
			}).text
		).toBe('Immich didn’t accept 2 API keys. Family still shows photos.');
		expect(troubleCount(['keyFile'])).toBe('ImmichFrame can’t read 1 key file.');
		expect(troubleCount(['setup', 'setup'])).toBe('2 accounts aren’t set up.');
		expect(troubleCount(['setup'])).toBe('1 account isn’t set up.');
		expect(troubleCount(['key', 'connect'])).toBe('2 accounts need attention.');
	});

	// Measured on an iPhone 375 and 390 points wide: every one of these keeps to three lines, and
	// the longest is 74 characters.
	it('the shortest count keeps to three lines on an iPhone', () => {
		for (const trouble of [
			'key',
			'permission',
			'keyFile',
			'version',
			'setup',
			'connect'
		] as const) {
			for (const broken of [1, 2, 12]) {
				const text = frameStatus({
					accounts: broken + 1,
					broken,
					troubles: Array(broken).fill(trouble),
					liveScreens: 0
				}).text;
				expect(text.length, text).toBeLessThanOrEqual(74);
			}
		}
	});
});

describe('naming the accounts', () => {
	const card = (over: Partial<Parameters<typeof frameStatus>[0]>) =>
		frameStatus({ accounts: 2, broken: 1, liveScreens: 0, ...over });

	it('one or two accounts with the same trouble are named, as their rows name them', () => {
		expect(card({ troubles: ['key'], names: ['Grandma'], working: ['Family'] })).toMatchObject({
			title: 'Showing Some Photos',
			text: 'Immich didn’t accept Grandma’s API key. Family still shows photos.'
		});
		expect(card({ accounts: 1, troubles: ['keyFile'], names: ['Grandma'], working: [] }).text).toBe(
			'ImmichFrame can’t read Grandma’s key file.'
		);
		expect(
			card({ broken: 2, troubles: ['connect', 'connect'], names: ['Family', 'Grandma'] }).text
		).toBe('Family and Grandma can’t connect to Immich.');
		expect(namedTrouble('key', ['Mum', 'Dad'])).toBe(
			'Immich didn’t accept the API keys for Mum and Dad.'
		);
		expect(namedTrouble('setup', ['Dad'])).toBe('Dad needs a server address and an API key.');
	});

	it('three or more, or different troubles, are counted', () => {
		expect(
			card({
				accounts: 4,
				broken: 3,
				troubles: ['key', 'key', 'key'],
				names: ['A', 'B', 'C'],
				working: ['D']
			}).text
		).toBe('Immich didn’t accept 3 API keys. D still shows photos.');
		expect(
			card({ broken: 2, troubles: ['key', 'connect'], names: ['Family', 'Grandma'] }).text
		).toBe('2 accounts need attention.');
	});

	it('more than two still working: “the others”', () => {
		expect(
			card({
				accounts: 4,
				troubles: ['key'],
				names: ['Grandma'],
				working: ['Family', 'Dad', 'Mum']
			}).text
		).toBe('Immich didn’t accept Grandma’s API key. The others still show photos.');
	});

	// The card keeps to three lines: TEXT_MAX on a 375-point phone, SHORT_MAX on a 320-point one.
	it('long names give way to counts, and the narrowest phones get a short form', () => {
		const long = card({
			troubles: ['key'],
			names: ['Grandma and Grandpa’s Holidays'],
			working: ['Family']
		});
		expect(long.text).toBe('Immich didn’t accept 1 API key. Family still shows photos.');
		expect(long.short).toBe('1 account needs attention.');

		const usual = card({ troubles: ['key'], names: ['Grandma'], working: ['Family'] });
		expect(usual.text.length).toBeLessThanOrEqual(TEXT_MAX);
		expect(usual.short).toBe('Immich didn’t accept Grandma’s API key.');
		expect(usual.short!.length).toBeLessThanOrEqual(SHORT_MAX);

		// Every account broken: named up to TEXT_MAX characters, counted past it.
		const only = (name: string) =>
			card({ accounts: 1, troubles: ['key'], names: [name], working: [] }).text;
		const fits = 'Grandma and Grandpa’s Summer Holiday 1'; // makes the sentence 70 characters
		expect(only(fits)).toBe(`Immich didn’t accept ${fits}’s API key.`);
		expect(only(fits).length).toBe(TEXT_MAX);
		expect(only(`${fits}2`)).toBe('Immich didn’t accept the account’s API key.');
		expect(
			card({
				broken: 2,
				troubles: ['key', 'key'],
				names: ['Grandma and Grandpa’s Holidays', 'Family'],
				working: []
			}).text
		).toBe('Immich didn’t accept the API keys for 2 accounts.');

		// Already short: no short form.
		const one = card({ accounts: 1, troubles: ['connect'], names: ['Dad'], working: [] });
		expect(one).toMatchObject({ text: 'Dad can’t connect to Immich.', short: undefined });
	});
});

describe('the server not answering', () => {
	// REGRESSION: with the server stopped and nothing waiting to be saved, the card still said
	// "Ready" and the sidebar "No screens online".
	it('the card and the sidebar say so, whatever else was known', () => {
		expect(frameStatus({ accounts: 2, broken: 0, liveScreens: 1, unreachable: true })).toEqual({
			tone: 'bad',
			title: 'Can’t Connect to ImmichFrame',
			text: 'This page keeps trying.'
		});
		expect(sidebarStatus(1, true)).toBe('Can’t connect to ImmichFrame');
	});

	it('back, they say what they said before', () => {
		expect(frameStatus({ accounts: 1, broken: 0, liveScreens: 1 }).title).toBe('Showing Photos');
		expect(sidebarStatus(1)).toBe('1 screen online');
		expect(sidebarStatus(null)).toBe('');
	});

	it('a gateway’s 502, 503 or 504 counts as no answer; the server’s own errors don’t', () => {
		expect([502, 503, 504].every(noAnswer)).toBe(true);
		expect([200, 401, 500].some(noAnswer)).toBe(false);
	});
});

describe('the frame’s accounts', () => {
	const grandma = {
		name: 'Grandma',
		immichServerUrl: 'http://grandma.test',
		apiKey: 'saved-key:1'
	};

	// REGRESSION: a key file the server refused (not saved) made the card say "Showing Some
	// Photos · 1 account can’t connect" while the frame still used Grandma's working key.
	it('are the saved ones: an unsaved change doesn’t change the status', () => {
		const editor = new AdminEditor();
		editor.load({ General: {}, Accounts: [grandma] });
		editor.settings.Accounts![0].apiKey = '';
		expect(brokenAccounts(editor.settings.Accounts ?? [])).toEqual([0]);
		expect(frameAccounts(editor.saved)).toEqual([grandma]);
		expect(brokenAccounts(frameAccounts(editor.saved))).toEqual([]);
	});

	it('Check Account finds the saved account where it is on the page now', () => {
		const family = { name: 'Family', immichServerUrl: 'http://family.test', apiKey: 'k' };
		expect(pageIndexOf([family, grandma], [grandma], 1)).toBe(0);
		expect(pageIndexOf([family, grandma], [grandma], 0)).toBe(-1);
	});
});
