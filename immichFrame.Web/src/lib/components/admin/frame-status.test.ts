import { describe, expect, it } from 'vitest';
import { frameStatus, screensOnline } from './frame-status';

describe('frameStatus (C1 F5, F11)', () => {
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
