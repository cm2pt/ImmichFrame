import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerSettings } from '$lib/immichFrameApi';
import { AdminEditor } from './admin-editor.svelte';
import { SaveEngine, type PutResult } from './admin-save.svelte';

// Reviewer's tests for P2 (same fake server as admin-save.test.ts).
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
const flushPromises = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};
function setup(settings: ServerSettings = { General: { showClock: true }, Accounts: [] }) {
	const editor = new AdminEditor();
	editor.load(settings);
	const server = fakeServer();
	const engine = new SaveEngine(editor, {
		put: (s, o) => server.put(s, o),
		blocked: () => false,
		typingIn: () => null,
		modalOpen: () => false,
		names: (accounts) => accounts.map((a, i) => a.name || `Account ${i + 1}`)
	});
	return { editor, server, engine };
}
const saved: PutResult = { kind: 'saved', warnings: [] };
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('review: P2 save engine', () => {
	// REGRESSION: "Couldn't save. Check the connection" (Try Again / Revert) stayed on screen after
	// the same setting was changed again and saved, and after it was set back by hand.
	// (Round 3: a failed save has no toast; its message is engine.error, said by the save bar.)
	it('a failed save’s message goes once its edits are saved', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		editor.settings.General!.interval = 20;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'failed', message: 'Couldn’t save.' });
		await flushPromises();
		expect(engine.error).toBe('Couldn’t save.');
		editor.settings.General!.interval = 30; // the same setting again: one quiet change
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[1].answer(saved);
		await flushPromises();
		expect(editor.dirty).toBe(false);
		expect(engine.error).toBe('');
	});

	// REGRESSION: Undo was offered after restoring a History version that let go of a saved key;
	// pressing it sent a placeholder the server no longer had (400 "its saved API key was changed
	// somewhere else") and left the page reverted and unsaved.
	it('a restore that lets go of a saved key offers no Undo', () => {
		const { editor, engine } = setup({
			General: {},
			Accounts: [{ name: 'Grandma', immichServerUrl: 'http://immich', apiKey: 'saved-key:new' }]
		});
		const before = editor.saved;
		editor.load({
			General: {},
			Accounts: [{ name: 'Grandma', immichServerUrl: 'http://immich', apiKey: 'saved-key:old' }]
		});
		engine.restored(before, 'Settings restored from today at 6:32 PM');
		expect(engine.undoDepth).toBe(0);
		expect(engine.toast?.undo).toBeFalsy();
	});

	// REGRESSION: an Undo the server refused was sent twice: the undo's own load counts as an
	// edit (the shell calls edited() on every change), so a second PUT followed the refusal.
	it('a refused undo is not sent again without a new edit', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		editor.settings.General!.interval = 20;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer(saved);
		await flushPromises();
		const undone = engine.undo();
		await flushPromises();
		engine.edited(); // what the shell's effect does after the undo loads the old settings
		server.calls[1].answer({ kind: 'failed', message: 'Refused.', final: true });
		await undone;
		await vi.advanceTimersByTimeAsync(2000);
		expect(server.calls).toHaveLength(2);
	});

	// REGRESSION: after the session expired during a save, an edit made meanwhile was sent from
	// the sign-in screen with "Authorization: Bearer null".
	it('signing out stops saving', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		editor.settings.General!.interval = 20;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		editor.settings.General!.interval = 30; // edited while the first save is out
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'signed-out' });
		await vi.advanceTimersByTimeAsync(2000);
		expect(server.calls).toHaveLength(1);
	});

	// Removing the first of three accounts shifts the others: compared by place, B and C look
	// reconnected, so C's standing "can't connect" replaces "A removed" in the toast.
	it('removing an account doesn’t count the ones after it as reconnected', async () => {
		const { editor, server, engine } = setup({
			General: {},
			Accounts: [
				{ name: 'A', immichServerUrl: 'http://a', apiKeyFile: '/a' },
				{ name: 'B', immichServerUrl: 'http://b', apiKeyFile: '/b' },
				{ name: 'C', immichServerUrl: 'http://c', apiKeyFile: '/c' }
			]
		});
		editor.settings.Accounts = editor.settings.Accounts!.slice(1);
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'saved', warnings: ['C: can’t connect.'] });
		await flushPromises();
		expect(engine.toast).toMatchObject({ text: 'A removed', undo: true });
	});
});
