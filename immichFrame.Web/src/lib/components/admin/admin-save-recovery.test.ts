import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerSettings } from '$lib/immichFrameApi';
import { AdminEditor } from './admin-editor.svelte';
import {
	SaveEngine,
	editShortcut,
	fieldHasOwnRedo,
	noteFieldInput,
	type PutResult,
	type SaveEnvironment
} from './admin-save.svelte';
import { UNREACHABLE } from './admin-library.svelte';
import { redoWords } from './admin-save-words';

// How the engine recovers and goes on: Keep Mine after "changed somewhere else", a save sent
// again once the server answers, a save sent as the page goes away, and Redo.

function fakeServer() {
	const calls: {
		sent: ServerSettings;
		overwrite: boolean | string;
		answer: (r: PutResult) => void;
	}[] = [];
	return {
		calls,
		put(sent: ServerSettings, overwrite: boolean | string) {
			return new Promise<PutResult>((resolve) => calls.push({ sent, overwrite, answer: resolve }));
		}
	};
}

const settle = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};

function setup(settings: ServerSettings, env: Partial<SaveEnvironment> = {}) {
	const editor = new AdminEditor();
	editor.load(settings);
	const server = fakeServer();
	const engine = new SaveEngine(editor, {
		put: (s, o) => server.put(s, o),
		blocked: () => false,
		typingIn: () => null,
		modalOpen: () => false,
		names: (accounts) => accounts.map((a, i) => a.name || `Account ${i + 1}`),
		...env
	});
	return { editor, server, engine };
}

const saved: PutResult = { kind: 'saved', warnings: [] };
const down: PutResult = { kind: 'failed', message: UNREACHABLE };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function edit(editor: AdminEditor, engine: SaveEngine, change: () => void) {
	change();
	engine.edited();
	await vi.advanceTimersByTimeAsync(450);
}

describe('changed somewhere else', () => {
	// REGRESSION: Keep Mine force-saved this page's whole document: the other device had turned
	// Progress bar off, and after Keep Mine (for an unrelated change) it was back on. Nothing was
	// changed on both sides, so there's nothing to ask either.
	it('nothing changed on both sides: saved with theirs, without asking, and Undo goes to theirs', async () => {
		const { editor, server, engine } = setup({
			General: { showProgressBar: true, imageFill: false },
			Accounts: []
		});
		await edit(editor, engine, () => (editor.settings.General!.imageFill = true));
		server.calls[0].answer({
			kind: 'conflict',
			theirs: { General: { showProgressBar: false, imageFill: false }, Accounts: [] },
			version: '"8"'
		});
		await settle();
		expect(engine.conflict).toBe('none');
		// Based on their version, so a newer change still comes back as a conflict.
		expect(server.calls[1]).toMatchObject({
			overwrite: '"8"',
			sent: { General: { showProgressBar: false, imageFill: true } }
		});
		// The page shows what is being saved, theirs included.
		expect(editor.settings.General?.showProgressBar).toBe(false);
		server.calls[1].answer(saved);
		await settle();
		expect(editor.dirty).toBe(false);
		expect(engine.toast).toMatchObject({
			text: 'Saved, with changes from another device',
			undo: true
		});
		const undone = engine.undo();
		await settle();
		expect(server.calls[2].sent.General).toEqual({ showProgressBar: false, imageFill: false });
		server.calls[2].answer(saved);
		await undone;
	});

	it('both changed the same setting: asks, saying what Keep Mine does', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.interval = 20));
		server.calls[0].answer({
			kind: 'conflict',
			theirs: { General: { interval: 30, layout: 'splitview' }, Accounts: [] },
			version: '"8"'
		});
		await settle();
		expect(engine.conflict).toBe('asking');
		expect(engine.keepMineText).toBe(
			'Keep Mine saves your changes along with the other device’s. Your Time on each photo replaces theirs.'
		);
		const kept = engine.keepMine();
		await settle();
		expect(server.calls[1]).toMatchObject({
			overwrite: '"8"',
			sent: { General: { interval: 20, layout: 'splitview' } }
		});
		server.calls[1].answer(saved);
		await kept;
		// Their layout is still there: said as a merge, not as theirs replaced.
		expect(engine.toast).toMatchObject({
			text: 'Saved, with changes from another device',
			undo: true
		});
	});

	it('Keep Mine where nothing of theirs is left says so', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.interval = 20));
		server.calls[0].answer({
			kind: 'conflict',
			theirs: { General: { interval: 30 }, Accounts: [] },
			version: '"8"'
		});
		await settle();
		const kept = engine.keepMine();
		await settle();
		server.calls[1].answer(saved);
		await kept;
		expect(engine.toast).toMatchObject({ text: 'Kept your changes', undo: true });
	});

	// REGRESSION: Keep Mine saved without If-Match, over a change made after the alert opened.
	it('Keep Mine checks their version: a newer change merges again and asks again', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.interval = 20));
		server.calls[0].answer({
			kind: 'conflict',
			theirs: { General: { interval: 30 }, Accounts: [] },
			version: '"8"'
		});
		await settle();
		engine.keepMine();
		await settle();
		server.calls[1].answer({
			kind: 'conflict',
			theirs: { General: { interval: 40, showClock: false }, Accounts: [] },
			version: '"9"'
		});
		await settle();
		expect(engine.conflict).toBe('asking');
		engine.keepMine();
		await settle();
		expect(server.calls[2]).toMatchObject({
			overwrite: '"9"',
			sent: { General: { interval: 20, showClock: false } }
		});
	});

	it('their version unreadable: asks, and Keep Mine replaces theirs', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.interval = 20));
		server.calls[0].answer({ kind: 'conflict', theirs: null });
		await settle();
		expect(engine.conflict).toBe('asking');
		expect(engine.keepMineText).toBe('Keep Mine replaces the other device’s changes with yours.');
		engine.keepMine();
		await settle();
		expect(server.calls[1]).toMatchObject({ overwrite: true, sent: { General: { interval: 20 } } });
	});

	it('saving without asking stops after a few conflicts in a row', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.interval = 20));
		for (let i = 0; i < 4; i++) {
			server.calls[i].answer({
				kind: 'conflict',
				theirs: { General: { interval: 10, showClock: i % 2 === 0 }, Accounts: [] },
				version: `"${i}"`
			});
			await settle();
		}
		expect(server.calls).toHaveLength(4);
		expect(engine.conflict).toBe('asking');
	});
});

describe('a save that couldn’t reach the server', () => {
	// REGRESSION: once the server was back, the bar stayed up and nothing was saved until Try
	// Again was pressed.
	it('is sent again when asked to retry, and the bar goes once it’s saved', async () => {
		const { editor, server, engine } = setup({ General: { showClock: true }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.showClock = false));
		server.calls[0].answer(down);
		await settle();
		expect(engine.error).toBe(UNREACHABLE);
		expect(engine.errorRetry).toBe(true);
		engine.retry();
		await settle();
		expect(server.calls).toHaveLength(2);
		// Still said while the new try is out.
		expect(engine.error).toBe(UNREACHABLE);
		server.calls[1].answer(saved);
		await settle();
		expect(engine.error).toBe('');
		expect(editor.dirty).toBe(false);
		// Said plainly, as the bar that said it wasn't saved goes.
		expect(engine.toast).toMatchObject({ text: 'Changes saved' });
	});

	it('a server that answered with an error isn’t retried by itself', async () => {
		const { editor, server, engine } = setup({ General: { showClock: true }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.showClock = false));
		server.calls[0].answer({
			kind: 'failed',
			message: 'The ImmichFrame server couldn’t save this change.'
		});
		await settle();
		expect(engine.errorRetry).toBe(true);
		expect(engine.waitingForServer).toBe(false);
		engine.retry();
		await settle();
		expect(server.calls).toHaveLength(1);
	});

	it('retry does nothing without a failure that may go through', async () => {
		const { editor, server, engine } = setup({ General: { showClock: true }, Accounts: [] });
		engine.retry(); // nothing waiting
		await edit(editor, engine, () => (editor.settings.General!.showClock = false));
		server.calls[0].answer({ kind: 'failed', message: 'Refused.', final: true });
		await settle();
		engine.retry(); // refused as it is: trying again won't help
		await settle();
		expect(server.calls).toHaveLength(1);
	});

	it('retry doesn’t send a second save while one is out', async () => {
		const { editor, server, engine } = setup({ General: { showClock: true }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.showClock = false));
		server.calls[0].answer(down);
		await settle();
		engine.retry();
		engine.retry();
		await settle();
		expect(server.calls).toHaveLength(2);
	});
});

describe('leaving the page', () => {
	// REGRESSION: a change made just before a reload was lost: the debounced save never ran.
	it('sends what’s waiting at once, even from a field still being typed in', async () => {
		const field = new EventTarget();
		const { editor, server, engine } = setup(
			{ General: { webhook: '' }, Accounts: [] },
			{ typingIn: () => field }
		);
		editor.settings.General!.webhook = 'http://hook.test';
		engine.edited();
		expect(engine.leaving()).toBe(true);
		await settle();
		expect(server.calls).toHaveLength(1);
		expect(server.calls[0].sent.General?.webhook).toBe('http://hook.test');
		// visibilitychange, then pagehide: the second finds it already on its way.
		engine.leaving();
		await vi.advanceTimersByTimeAsync(1000);
		expect(server.calls).toHaveLength(1);
		server.calls[0].answer(saved);
		await settle();
		expect(server.calls).toHaveLength(1);
		expect(editor.dirty).toBe(false);
	});

	it('only hidden (another tab), a field still being typed in waits to be left', async () => {
		const field = new EventTarget();
		const { editor, server, engine } = setup(
			{ General: { webhook: '' }, Accounts: [] },
			{ typingIn: () => field }
		);
		editor.settings.General!.webhook = 'http://ho';
		engine.leaving(false);
		await settle();
		expect(server.calls).toHaveLength(0);
	});

	it('only hidden, a switch flipped is saved at once', async () => {
		const { editor, server, engine } = setup({ General: { showClock: true }, Accounts: [] });
		editor.settings.General!.showClock = false;
		engine.edited();
		engine.leaving(false);
		await settle();
		expect(server.calls).toHaveLength(1);
	});

	// REGRESSION: beforeunload and pagehide both sent the edits.
	it('closing sends once, whatever comes after (a second leave event, a field’s commit)', async () => {
		const { editor, server, engine } = setup({ General: { showClock: true }, Accounts: [] });
		editor.settings.General!.showClock = false;
		engine.edited();
		engine.leaving();
		await settle();
		engine.leaving();
		engine.schedule(120, true); // what a field's commit does as it blurs
		await vi.advanceTimersByTimeAsync(1000);
		expect(server.calls).toHaveLength(1);
	});

	it('closing sends once even when that send fails, and still says the change is lost', async () => {
		const { editor, server, engine } = setup({ General: { showClock: true }, Accounts: [] });
		editor.settings.General!.showClock = false;
		engine.edited();
		expect(engine.leaving()).toBe(true);
		await settle();
		server.calls[0].answer(down);
		await settle();
		// pagehide after beforeunload, or closing again after Stay: nothing more is sent.
		expect(engine.leaving()).toBe(false);
		await vi.advanceTimersByTimeAsync(1000);
		expect(server.calls).toHaveLength(1);
	});

	it('back from the back-forward cache, saving goes on', async () => {
		const { editor, server, engine } = setup({ General: { showClock: true }, Accounts: [] });
		editor.settings.General!.showClock = false;
		engine.leaving();
		await settle();
		server.calls[0].answer(down);
		await settle();
		engine.shown();
		await vi.advanceTimersByTimeAsync(450);
		expect(server.calls).toHaveLength(2);
	});

	// REGRESSION: leaving said nothing would be lost when the save couldn't outlive the page.
	it('says a change may be lost when its request can’t outlive the page', async () => {
		const tooBig = setup(
			{ General: { showClock: true }, Accounts: [] },
			{ outlivesPage: () => false }
		);
		tooBig.editor.settings.General!.showClock = false;
		expect(tooBig.engine.leaving()).toBe(false);

		const { editor, server, engine } = setup({ General: { a: 1, b: 1 } as never, Accounts: [] });
		const g = () => editor.settings.General as Record<string, number>;
		await edit(editor, engine, () => (g().a = 2)); // out, not answered
		g().b = 2;
		expect(engine.leaving()).toBe(false);
		expect(server.calls).toHaveLength(1);
	});

	it('nothing waiting: nothing sent, nothing lost', async () => {
		const { server, engine } = setup({ General: {}, Accounts: [] });
		expect(engine.leaving()).toBe(true);
		await settle();
		expect(server.calls).toHaveLength(0);
	});

	it('says a change would be lost when it can’t be sent', async () => {
		let blocked = true;
		const { editor, server, engine } = setup(
			{ General: { showClock: true }, Accounts: [] },
			{ blocked: () => blocked }
		);
		editor.settings.General!.showClock = false;
		expect(engine.leaving()).toBe(false);
		await settle();
		expect(server.calls).toHaveLength(0);
		// The server didn't answer the last try: it's tried again, but it may well be lost.
		blocked = false;
		await edit(editor, engine, () => {});
		server.calls[0].answer(down);
		await settle();
		expect(engine.leaving()).toBe(false);
		await settle();
		expect(server.calls).toHaveLength(2);
	});

	it('doesn’t send over "changed somewhere else"', async () => {
		const { editor, server, engine } = setup({ General: { showClock: true }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.showClock = false));
		server.calls[0].answer({ kind: 'conflict' });
		await settle();
		expect(engine.leaving()).toBe(false);
		await settle();
		expect(server.calls).toHaveLength(1);
	});
});

describe('Redo', () => {
	// REGRESSION: ⌘Z undid saves, but ⇧⌘Z did nothing.
	it('does the undone save again, announced as the change, and ⌘Z takes it back', async () => {
		const { editor, server, engine } = setup({ General: { showProgressBar: true }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.showProgressBar = false));
		server.calls[0].answer(saved);
		await settle();
		expect(engine.canRedo).toBe(false);

		const undone = engine.undo();
		await settle();
		server.calls[1].answer(saved);
		await undone;
		expect(editor.settings.General?.showProgressBar).toBe(true);
		expect(engine.redoDepth).toBe(1);
		expect(engine.canRedo).toBe(true);

		const redone = engine.redo();
		await settle();
		expect(server.calls[2].sent.General?.showProgressBar).toBe(false);
		server.calls[2].answer(saved);
		await redone;
		expect(editor.settings.General?.showProgressBar).toBe(false);
		expect(engine.toast).toMatchObject({ text: 'Progress bar turned off' });
		expect(engine.toast?.undo).toBeFalsy();
		expect(engine.redoDepth).toBe(0);
		expect(engine.undoDepth).toBe(1);

		const again = engine.undo();
		await settle();
		expect(server.calls[3].sent.General?.showProgressBar).toBe(true);
		server.calls[3].answer(saved);
		await again;
	});

	it('Redo pressed right after Undo waits for it', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.interval = 20));
		server.calls[0].answer(saved);
		await settle();
		engine.undo();
		expect(engine.canRedo).toBe(true);
		const redone = engine.redo();
		await settle();
		server.calls[1].answer(saved);
		await settle();
		server.calls[2].answer(saved);
		await redone;
		expect(server.calls.map((c) => c.sent.General?.interval)).toEqual([20, 10, 20]);
	});

	it('a new change ends what could be redone', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.interval = 20));
		server.calls[0].answer(saved);
		await settle();
		const undone = engine.undo();
		await settle();
		server.calls[1].answer(saved);
		await undone;
		editor.settings.General!.showClock = false;
		expect(engine.canRedo).toBe(false);
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[2].answer(saved);
		await settle();
		expect(engine.redoDepth).toBe(0);
		await engine.redo();
		expect(server.calls).toHaveLength(3);
	});

	it('brings back unsaved edits that Undo dropped, and saves them', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		editor.settings.General!.interval = 15;
		await engine.undo();
		expect(editor.settings.General?.interval).toBe(10);
		const redone = engine.redo();
		await settle();
		expect(server.calls[0].sent.General?.interval).toBe(15);
		server.calls[0].answer(saved);
		await redone;
		expect(editor.dirty).toBe(false);
	});

	// REGRESSION: save A, save B, ⌘Z, edit C, ⌘Z before C saved, ⇧⌘Z, ⇧⌘Z: the second redo
	// put back B's whole document from before C, so C was lost.
	it('a change made after an undo ends the older redos', async () => {
		const { editor, server, engine } = setup({
			General: { a: 1, b: 1, c: 1 } as never,
			Accounts: []
		});
		const g = () => editor.settings.General as Record<string, number>;
		await edit(editor, engine, () => (g().a = 2));
		server.calls.at(-1)!.answer(saved);
		await settle();
		await edit(editor, engine, () => (g().b = 2));
		server.calls.at(-1)!.answer(saved);
		await settle();
		let step = engine.undo();
		await settle();
		server.calls.at(-1)!.answer(saved);
		await step;
		g().c = 2;
		engine.edited();
		await engine.undo(); // drops C, never saved
		step = engine.redo();
		await settle();
		server.calls.at(-1)!.answer(saved);
		await step;
		expect(g().c).toBe(2);
		expect(engine.canRedo).toBe(false);
		const sent = server.calls.length;
		await engine.redo();
		expect(server.calls).toHaveLength(sent);
		expect(g()).toEqual({ a: 2, b: 1, c: 2 });
	});

	it('a redo that fails can be tried again', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.interval = 20));
		server.calls[0].answer(saved);
		await settle();
		const undone = engine.undo();
		await settle();
		server.calls[1].answer(saved);
		await undone;
		const redone = engine.redo();
		await settle();
		server.calls[2].answer(down);
		await redone;
		expect(engine.redoDepth).toBe(1);
	});

	it('Reload or signing in again forgets what could be redone', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		await edit(editor, engine, () => (editor.settings.General!.interval = 20));
		server.calls[0].answer(saved);
		await settle();
		const undone = engine.undo();
		await settle();
		server.calls[1].answer(saved);
		await undone;
		engine.reset();
		expect(engine.canRedo).toBe(false);
	});
});

describe('redoWords', () => {
	const names = (accounts: { name?: string | null }[]) => accounts.map((a) => a.name ?? '');
	const general = (g: object): ServerSettings => ({ General: g, Accounts: [] });

	it('says the change itself, without “back”', () => {
		expect(redoWords(general({ interval: 10 }), general({ interval: 20 }), names)).toBe(
			'Time on each photo set to 20 seconds'
		);
		expect(redoWords(general({ showClock: true }), general({ showClock: false }), names)).toBe(
			'Clock turned off'
		);
		expect(
			redoWords(general({ showClock: true, interval: 1 }), general({ interval: 2 }), names)
		).toBe('Settings changed again');
		const grandma = { name: 'Grandma', immichServerUrl: 'http://grandma.test', apiKey: 'k' };
		expect(redoWords({ General: {}, Accounts: [grandma] }, general({}), names)).toBe(
			'Grandma removed'
		);
		expect(redoWords(general({}), { General: {}, Accounts: [grandma] }, names)).toBe(
			'Grandma added again'
		);
	});
});

describe('editShortcut', () => {
	const key = (k: string, mods: Partial<KeyboardEvent> = {}) => ({
		key: k,
		metaKey: true,
		ctrlKey: false,
		shiftKey: false,
		altKey: false,
		...mods
	});
	const page = {
		typing: false,
		ownRedo: false,
		modal: false,
		canUndo: true,
		canRedo: true
	};

	it('⌘Z is Undo and ⇧⌘Z is Redo (Ctrl elsewhere)', () => {
		expect(editShortcut(key('z'), page)).toBe('undo');
		expect(editShortcut(key('Z', { shiftKey: true }), page)).toBe('redo');
		expect(editShortcut(key('z', { metaKey: false, ctrlKey: true, shiftKey: true }), page)).toBe(
			'redo'
		);
		expect(editShortcut(key('z', { metaKey: false }), page)).toBeNull();
		expect(editShortcut(key('s'), page)).toBeNull();
	});

	it('leaves the keys to a text field being typed in, or one with its own redo', () => {
		expect(editShortcut(key('z', { shiftKey: true }), { ...page, typing: true })).toBeNull();
		expect(editShortcut(key('z'), { ...page, typing: true })).toBeNull();
		expect(editShortcut(key('z', { shiftKey: true }), { ...page, ownRedo: true })).toBeNull();
	});

	it('does nothing behind a sheet, or with nothing to redo', () => {
		expect(editShortcut(key('z', { shiftKey: true }), { ...page, modal: true })).toBeNull();
		expect(editShortcut(key('z', { shiftKey: true }), { ...page, canRedo: false })).toBeNull();
	});

	it('a field has its own redo after its own undo, until something is typed', () => {
		const field = new EventTarget();
		noteFieldInput(field, 'insertText');
		expect(fieldHasOwnRedo(field)).toBe(false);
		noteFieldInput(field, 'historyUndo');
		expect(fieldHasOwnRedo(field)).toBe(true);
		noteFieldInput(field, 'historyRedo');
		expect(fieldHasOwnRedo(field)).toBe(true);
		noteFieldInput(field, 'insertText');
		expect(fieldHasOwnRedo(field)).toBe(false);
		expect(fieldHasOwnRedo(null)).toBe(false);
	});
});
