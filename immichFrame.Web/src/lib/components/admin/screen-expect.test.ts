import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import AddScreen from './add-screen.svelte';
import { AddScreenEntry, type Device } from './add-screen-entry.svelte';
import {
	addScreenNote,
	linkStep,
	renameRefusal,
	screenNameProblem,
	screenNameSender,
	screenWait
} from './screen-expect';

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
		expect(screenNameProblem('Unnamed Mac 2', screens)).toBe(
			'Names starting with “Unnamed” are reserved. Choose a different name.'
		);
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

const hallway = [{ clientIdentifier: 'hall-1', name: 'Hallway' }];
// Add a Screen as rendered on the server: not on this device (no window, so no localhost), with
// a Browser chosen and a name typed, and the server already told that name.
const addScreen = (name: string, device: Device = 'browser', secret: string | null = 's3cret') => {
	const entry = new AddScreenEntry();
	entry.device = device;
	entry.name = name;
	entry.sent = name;
	return render(AddScreen, {
		props: { secret, ongotoaccess: () => {}, screens: hallway, entry }
	}).body;
};
// The QR codes sit on white tiles (one beside the steps, one under the link on a phone).
const codes = (html: string) => html.match(/rounded-\[8px\] bg-white/g)?.length ?? 0;
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

describe('Add a Screen with a name that’s taken', () => {
	// REGRESSION: it said "Waiting for Hallway…" and offered the link and code for a name another
	// screen already had, and its steps and note still talked about them.
	it('offers no link or code, waits for nothing, and asks for a name', () => {
		const body = addScreen('hallway');
		expect(text(body)).toContain(
			'“Hallway” is already used by another screen. Choose a different name.'
		);
		expect(body).not.toContain('Waiting for');
		expect(body).not.toContain('>Link<');
		expect(codes(body)).toBe(0);
		expect(text(body)).toContain('Choose a name above to get the link.');
		expect(text(body)).not.toContain('Scan the code with a phone or tablet');
	});

	it('offers them again for a free name', () => {
		const body = addScreen('Hallway 2');
		expect(body).not.toContain('screen-name-problem');
		expect(text(body)).toContain('Waiting for Hallway 2 to open the frame…');
		expect(body).toContain('>Link<');
		expect(codes(body)).toBe(2);
		expect(text(body)).toContain(
			'Name it above, then open the link on that screen or scan the code.'
		);
	});
});

describe('linkStep', () => {
	it('asks for a name while the name has a problem, and says where the link goes otherwise', () => {
		expect(linkStep('ios', false, 'taken')).toBe('Choose a name above to get the link.');
		expect(linkStep('browser', true, 'taken')).toBe('Choose a name above to get the link.');
		expect(linkStep('ios', true, '')).toBe(
			'Name it above, then open the link below in Safari on the iPad or iPhone.'
		);
		expect(linkStep('browser', true, '')).toBe('Name it above, then open the link on that screen.');
	});
});

describe('addScreenNote', () => {
	const note = (o: Partial<Parameters<typeof addScreenNote>[0]>) =>
		addScreenNote({ isLocal: false, secret: true, usesApp: false, nameProblem: '', ...o });

	// REGRESSION: with a name problem the note still said "This address only works on this
	// device…" about a link that wasn't shown.
	it('says nothing about the address or the code while the name has a problem', () => {
		expect(note({ isLocal: true, nameProblem: 'taken' })).toBe('');
		expect(note({ nameProblem: 'taken' })).toBe('');
		expect(note({ secret: false, isLocal: true, nameProblem: 'taken' })).toMatch(
			/^There’s no frame secret/
		);
	});

	it('otherwise says what applies', () => {
		expect(note({ isLocal: true })).toMatch(/^This address only works on this device/);
		expect(note({ secret: false })).toMatch(/^There’s no frame secret/);
		expect(note({ usesApp: true })).toMatch(/^The app lists itself/);
		expect(note({})).toMatch(/^Scan the code/);
		expect(note({ usesApp: true, nameProblem: 'ignored' })).toMatch(/^The app lists itself/);
	});
});

describe('renameRefusal', () => {
	// The server says why it refused a name (another screen's, or "Unnamed …"): Rename shows that.
	it('shows the server’s words, or general ones when it gave none', () => {
		expect(
			renameRefusal('“Kitchen” is already used by another screen. Choose a different name.')
		).toBe('“Kitchen” is already used by another screen. Choose a different name.');
		expect(renameRefusal(undefined)).toBe(
			'Another screen already uses that name. Choose a different name.'
		);
	});
});
