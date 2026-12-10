import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screenNameProblem, screenNameSender, screenWait } from './screen-expect';

// REGRESSION: the name typed in Add a Screen only went into the link, so the screen that opened
// it was listed as "Unnamed Mac 2".
describe('screenNameSender', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('sends the name once typing pauses, not each keystroke', () => {
		const send = vi.fn();
		const sender = screenNameSender(send, 600);
		for (const typed of ['K', 'Ki', 'Kitc', 'Kitchen ']) sender.typed(typed);
		vi.advanceTimersByTime(599);
		expect(send).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(send.mock.calls).toEqual([['Kitchen']]);
	});

	it('sends at once when the field is left, and never the same name twice or a blank one', () => {
		const send = vi.fn();
		const sender = screenNameSender(send, 600);
		sender.typed('Hallway');
		sender.now('Hallway');
		vi.advanceTimersByTime(1000);
		sender.now('  ');
		sender.typed('Hallway');
		vi.advanceTimersByTime(1000);
		expect(send.mock.calls).toEqual([['Hallway']]);
	});

	it('sends nothing after it stops', () => {
		const send = vi.fn();
		const sender = screenNameSender(send, 600);
		sender.typed('Den');
		sender.stop();
		vi.advanceTimersByTime(1000);
		expect(send).not.toHaveBeenCalled();
	});
});

describe('screenNameProblem', () => {
	const screens = [
		{ clientIdentifier: 'ipad-1', name: 'Kitchen' },
		{ clientIdentifier: 'Hallway', name: null }
	];

	// REGRESSION: a name another screen already had went into the link without a word, and the
	// new screen came up as "Unnamed …".
	it('warns when another screen has the name, as Rename does, ignoring case', () => {
		expect(screenNameProblem(' kitchen ', screens)).toBe(
			'“Kitchen” is already used by another screen. Choose a different name.'
		);
		expect(screenNameProblem('Unnamed Mac 2', screens)).toMatch(/^“Unnamed …” is how/);
		expect(screenNameProblem('Den', screens)).toBe('');
		expect(screenNameProblem('', screens)).toBe('');
	});

	it('doesn’t count the screen the link already opens', () => {
		expect(screenNameProblem('Kitchen', [{ clientIdentifier: 'Kitchen', name: 'Kitchen' }])).toBe(
			''
		);
	});
});

describe('screenWait', () => {
	// REGRESSION: with a screen already listed, adding another showed no "Waiting…", and the
	// list only refreshed every 30 seconds.
	it('waits for the named screen until it’s listed, even when there are others', () => {
		const listed = [{ clientIdentifier: 'ipad-1', name: 'Kitchen' }];
		expect(screenWait(listed, 'Den iPad')).toBe('Waiting for Den iPad to open the frame…');
		expect(screenWait([...listed, { clientIdentifier: 'Den iPad' }], 'Den iPad')).toBeNull();
		expect(screenWait(listed, null)).toBeNull();
	});

	it('waits for any screen while there’s none, and says nothing before the list loads', () => {
		expect(screenWait([], null)).toBe('Waiting for the screen to open the frame…');
		expect(screenWait(null, 'Den iPad')).toBeNull();
	});
});

const addScreen = Object.values(
	import.meta.glob('./add-screen.svelte', { query: '?raw', import: 'default', eager: true })
)[0] as string;

describe('Add a Screen with a name that’s taken', () => {
	// REGRESSION: it said "Waiting for Hallway…" and offered the link and code for a name another
	// screen already had.
	it('offers no link or code and waits for nothing until the name is changed or cleared', () => {
		expect(addScreen).toContain('const offerLink = $derived(!nameProblem);');
		expect(addScreen).toMatch(/const expected = \$derived\(\s*!usesApp && offerLink &&/);
		expect(addScreen).toMatch(/\{:else if offerLink\}\s*<ValueRow title="Link"/);
		const codes = addScreen.match(/\{#if [^}]*\}\s*<div[^>]*>\s*<div[^>]*>\s*<QrCode/g) ?? [];
		expect(codes).toHaveLength(2);
		for (const code of codes) expect(code).toMatch(/&& offerLink\}/);
	});
});
