import { describe, expect, it } from 'vitest';
import { frameStatus, noAnswer, screensOnline, sidebarStatus } from './frame-status';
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
