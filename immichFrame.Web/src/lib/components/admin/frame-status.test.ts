import { describe, expect, it } from 'vitest';
import { frameStatus, screensOnline, troubleSentence } from './frame-status';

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
		expect(frameStatus({ accounts: 3, broken: 1, troubles: ['key'], liveScreens: 0 }).text).toBe(
			'Immich didn’t accept the API key for 1 account. The others still show photos.'
		);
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
