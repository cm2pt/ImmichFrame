import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerSettings } from '$lib/immichFrameApi';
import { AdminEditor } from './admin-editor.svelte';
import { SaveEngine, type PutResult } from './admin-save.svelte';
import { UNREACHABLE } from './admin-library.svelte';

// The engine's own weather check goes to the server through this; a test answers it.
const weatherPlace = vi.hoisted(() => ({ refused: false, asked: [] as string[] }));
vi.mock('$lib/services/admin', async (original) => ({
	...(await original<typeof import('$lib/services/admin')>()),
	getWeatherPlace: async (request: { apiKey: string }) => {
		weatherPlace.asked.push(request.apiKey);
		return { status: 200, data: { refused: weatherPlace.refused, failed: weatherPlace.refused } };
	}
}));

// A fake server: each PUT waits until the test answers it, so the order of events is exact.
function fakeServer() {
	const calls: {
		sent: ServerSettings;
		overwrite: boolean | string;
		answer: (r: PutResult) => void;
	}[] = [];
	let inFlight = 0;
	let most = 0;
	return {
		calls,
		/** Each restore asked for, and what the next one is answered with. */
		restores: [] as { version: number; basedOn: boolean | string }[],
		restored: { kind: 'saved' } as PutResult | Error,
		async restore(version: number, basedOn: boolean | string) {
			this.restores.push({ version, basedOn });
			if (this.restored instanceof Error) throw this.restored;
			return this.restored;
		},
		get mostAtOnce() {
			return most;
		},
		put(sent: ServerSettings, overwrite: boolean | string) {
			inFlight++;
			most = Math.max(most, inFlight);
			return new Promise<PutResult>((resolve) =>
				calls.push({
					sent,
					overwrite,
					answer: (r) => {
						inFlight--;
						resolve(r);
					}
				})
			);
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
		restore: (v, o) => server.restore(v, o),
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

describe('SaveEngine autosave', () => {
	it('saves a moment after the last edit', async () => {
		const { editor, server, engine } = setup();
		editor.settings.General!.showClock = false;
		engine.edited();
		await vi.advanceTimersByTimeAsync(449);
		expect(server.calls).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(1);
		expect(server.calls).toHaveLength(1);
		server.calls[0].answer(saved);
		await flushPromises();
		expect(editor.dirty).toBe(false);
		expect(engine.undoDepth).toBe(1);
	});

	it('waits for a text field to be committed', async () => {
		const field = new EventTarget();
		const { editor, server } = setup();
		const engine = new SaveEngine(editor, {
			put: (s, o) => server.put(s, o),
			blocked: () => false,
			typingIn: () => field,
			modalOpen: () => false
		});
		editor.settings.General!.webhook = 'https://example.com';
		engine.edited();
		await vi.advanceTimersByTimeAsync(1000);
		expect(server.calls).toHaveLength(0);
		field.dispatchEvent(new Event('change'));
		await vi.advanceTimersByTimeAsync(119);
		expect(server.calls).toHaveLength(0);
		// Committed: the save goes out (force stands in for focus having left the field).
		const done = engine.autosave(true);
		await flushPromises();
		expect(server.calls).toHaveLength(1);
		server.calls[0].answer(saved);
		await done;
	});

	it('sends nothing while something on the page is invalid', async () => {
		const { editor, server } = setup();
		const engine = new SaveEngine(editor, {
			put: (s, o) => server.put(s, o),
			blocked: () => true,
			typingIn: () => null,
			modalOpen: () => false
		});
		editor.settings.General!.showClock = false;
		engine.edited();
		await vi.advanceTimersByTimeAsync(2000);
		expect(await engine.flush()).toBe(false);
		expect(server.calls).toHaveLength(0);
	});
});

describe('SaveEngine queue', () => {
	// REGRESSION: ⌘S (or Lock) while an autosave was in flight sent a second PUT with the same
	// If-Match, and the page met its own save as "Settings changed somewhere else" (D-F5/Q-F4).
	it('flush waits for the save in flight and sends only what is still unsaved', async () => {
		const { editor, server, engine } = setup();
		editor.settings.General!.showClock = false;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		expect(server.calls).toHaveLength(1);
		const flushed = engine.flush();
		await flushPromises();
		expect(server.calls).toHaveLength(1); // not a second PUT while the first is out
		server.calls[0].answer(saved);
		expect(await flushed).toBe(true);
		expect(server.calls).toHaveLength(1); // nothing was left to send
		expect(server.mostAtOnce).toBe(1);
	});

	it('an edit made during a save goes out after it, never alongside', async () => {
		const { editor, server, engine } = setup();
		editor.settings.General!.showClock = false;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		editor.settings.General!.showProgressBar = false;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		expect(server.calls).toHaveLength(1);
		server.calls[0].answer(saved);
		await flushPromises();
		expect(editor.dirty).toBe(true); // the second edit wasn't in the first save
		await vi.advanceTimersByTimeAsync(450);
		expect(server.calls).toHaveLength(2);
		expect(server.calls[1].sent.General?.showProgressBar).toBe(false);
		server.calls[1].answer(saved);
		await flushPromises();
		expect(editor.dirty).toBe(false);
		expect(server.mostAtOnce).toBe(1);
	});
});

describe('SaveEngine undo', () => {
	// REGRESSION: ⌘Z pressed while a save was in flight was dropped (D-F7).
	it('undo during a save waits for it, then undoes it', async () => {
		const { editor, server, engine } = setup();
		editor.settings.General!.showClock = false;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		const undone = engine.undo();
		await flushPromises();
		expect(server.calls).toHaveLength(1);
		server.calls[0].answer(saved);
		await flushPromises();
		expect(server.calls).toHaveLength(2);
		expect(server.calls[1].sent.General?.showClock).toBe(true);
		server.calls[1].answer(saved);
		await undone;
		expect(editor.settings.General?.showClock).toBe(true);
		expect(engine.toast?.text).toBe('Clock turned back on');
		expect(engine.undoDepth).toBe(0);
	});

	it('an edit not saved yet is simply dropped', async () => {
		const { editor, server, engine } = setup();
		editor.settings.General!.interval = 90;
		await engine.undo();
		expect(server.calls).toHaveLength(0);
		expect(editor.dirty).toBe(false);
		expect(engine.toast?.text).toBe('Time on each photo back to 45 seconds');
	});

	// REGRESSION: after Reload (or signing in again), ⌘Z put back a document from before it and
	// silently undid the other device's changes (D-F8/Q-F2).
	it('reset clears what could be undone', async () => {
		const { editor, server, engine } = setup();
		editor.settings.General!.showClock = false;
		const flushed = engine.flush();
		await flushPromises();
		server.calls[0].answer(saved);
		await flushed;
		expect(engine.undoDepth).toBe(1);
		editor.load({ General: { showClock: true, interval: 99 }, Accounts: [] });
		engine.reset();
		await engine.undo();
		expect(server.calls).toHaveLength(1);
		expect(editor.settings.General?.interval).toBe(99);
	});

	it('a restore from History is undone as a whole', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		const before = editor.saved;
		editor.load({ General: { interval: 20, showClock: false }, Accounts: [] });
		engine.restored(before, 'Settings restored from today at 6:32 PM');
		expect(engine.toast).toMatchObject({ undo: true });
		const undone = engine.undo();
		await flushPromises();
		server.calls[0].answer(saved);
		await undone;
		expect(editor.settings.General).toEqual({ interval: 10 });
		expect(engine.toast?.text).toBe('Settings back to how they were');
	});
});

describe('SaveEngine says each save went through', () => {
	it('an ordinary change says Saved, with Undo', async () => {
		const { editor, server, engine } = setup();
		editor.settings.General!.showClock = false;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		expect(engine.toast).toBeNull();
		server.calls[0].answer(saved);
		await flushPromises();
		expect(engine.toast).toMatchObject({ text: 'Saved', undo: true, quiet: true });
	});

	it('Saved goes once the next change doesn’t go through', async () => {
		const { editor, server, engine } = setup();
		editor.settings.General!.showClock = false;
		void engine.flush();
		await flushPromises();
		server.calls[0].answer(saved);
		await flushPromises();
		editor.settings.General!.showClock = true;
		void engine.flush();
		await flushPromises();
		server.calls[1].answer({ kind: 'conflict' });
		await flushPromises();
		expect(engine.conflict).toBe('asking');
		expect(engine.toast).toBeNull();
	});
});

describe('SaveEngine restore from History', () => {
	// REGRESSION: a restore went out while a save was still on its way, so the page conflicted
	// with itself or lost one of the two.
	it('waits for the save that’s out', async () => {
		const { editor, server, engine } = setup();
		editor.settings.General!.showClock = false;
		void engine.flush();
		await flushPromises();
		void engine.restore(3, 'Settings restored');
		await flushPromises();
		expect(server.restores).toEqual([]);
		server.calls[0].answer(saved);
		await flushPromises();
		expect(server.restores).toEqual([{ version: 3, basedOn: false }]);
	});

	// REGRESSION: it replaced what another device had saved since, without asking.
	it('over another device’s changes only when asked to, and Undo brings those back', async () => {
		const { server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		server.restored = {
			kind: 'conflict',
			theirs: { General: { interval: 30 }, Accounts: [] },
			version: '"9"'
		};
		const asked = await engine.restore(3, 'Settings restored');
		expect(asked.kind).toBe('conflict');
		expect(engine.toast).toBeNull();
		expect(engine.undoDepth).toBe(0);

		server.restored = saved;
		await engine.restore(3, 'Settings restored', asked);
		expect(server.restores.at(-1)).toEqual({ version: 3, basedOn: '"9"' });
		expect(engine.toast).toMatchObject({ text: 'Settings restored', undo: true });
		void engine.undo();
		await flushPromises();
		expect(server.calls[0].sent.General).toEqual({ interval: 30 });
	});

	it('that didn’t go through changes nothing, and says why', async () => {
		const { server, engine } = setup();
		server.restored = { kind: 'failed', message: 'No such version.', final: true };
		expect(await engine.restore(3, 'Settings restored')).toMatchObject({
			message: 'No such version.'
		});
		server.restored = new Error('offline');
		expect(await engine.restore(3, 'Settings restored')).toEqual({
			kind: 'failed',
			message: UNREACHABLE
		});
		expect(engine.toast).toBeNull();
		expect(engine.undoDepth).toBe(0);
	});
});

describe('SaveEngine conflict', () => {
	// REGRESSION: Cancel in "Settings changed somewhere else" closed the alert and the next
	// autosave brought it straight back, for ever (Q-F3).
	it('Cancel pauses saving until the next edit', async () => {
		const { editor, server, engine } = setup();
		editor.settings.General!.showClock = false;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'conflict' });
		await flushPromises();
		expect(engine.conflict).toBe('asking');
		engine.cancelConflict();
		engine.edited(); // the same edits: still paused
		await vi.advanceTimersByTimeAsync(2000);
		expect(server.calls).toHaveLength(1);
		expect(engine.conflict).toBe('paused');
		editor.settings.General!.interval = 30;
		engine.edited();
		expect(engine.conflict).toBe('none');
		await vi.advanceTimersByTimeAsync(450);
		expect(server.calls).toHaveLength(2);
	});

	it('Keep Mine is a save of its own that Undo takes back to their version', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		editor.settings.General!.interval = 20;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'conflict', theirs: { General: { interval: 30 } } });
		await flushPromises();
		const kept = engine.keepMine();
		await flushPromises();
		expect(server.calls[1].overwrite).toBe(true);
		server.calls[1].answer(saved);
		await kept;
		expect(engine.toast).toMatchObject({ text: 'Kept your changes', undo: true });
		const undone = engine.undo();
		await flushPromises();
		expect(server.calls[2].sent.General?.interval).toBe(30);
		server.calls[2].answer(saved);
		await undone;
	});
});

describe('SaveEngine keys', () => {
	const withKey: ServerSettings = {
		General: {},
		Accounts: [{ name: 'Family', immichServerUrl: 'http://immich', apiKey: 'saved-key:abc' }]
	};

	// REGRESSION: a replaced key, or an account removed with its key, had no Undo, and ended that
	// of every save before it. The server now finds the old key in the history.
	it('a replaced key can be undone, and so can the saves before it', async () => {
		const { editor, server, engine } = setup(withKey);
		editor.settings.General!.showClock = false;
		editor.settings.General!.interval = 9;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer(saved);
		await flushPromises();
		expect(engine.undoDepth).toBe(1);
		editor.settings.Accounts![0].apiKey = 'new-key';
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[1].answer(saved);
		await flushPromises();
		expect(engine.toast).toMatchObject({ text: 'API key replaced', undo: true });
		expect(engine.undoDepth).toBe(2);
		const undone = engine.undo();
		await flushPromises();
		expect(server.calls[2].sent.Accounts?.[0].apiKey).toBe('saved-key:abc');
		server.calls[2].answer(saved);
		await undone;
		expect(engine.toast?.text).toBe('API key changed back');
		expect(engine.undoDepth).toBe(1);
	});

	it('removing an account with a saved key can be undone', async () => {
		const { editor, server, engine } = setup(withKey);
		editor.settings.Accounts = [];
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer(saved);
		await flushPromises();
		expect(engine.toast).toMatchObject({ text: 'Family removed', undo: true });
		const undone = engine.undo();
		await flushPromises();
		expect(server.calls[1].sent.Accounts?.[0].apiKey).toBe('saved-key:abc');
		server.calls[1].answer(saved);
		await undone;
		expect(engine.toast?.text).toBe('Family is back');
	});

	// Its versions hold the keys an Undo would need.
	it('clearing History waits for the save that’s out, then leaves nothing to undo or redo', async () => {
		const { editor, server, engine } = setup(withKey);
		editor.settings.Accounts = [];
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		const clear = vi.fn(async () => {});
		const cleared = engine.clearHistory(clear);
		await flushPromises();
		expect(clear).not.toHaveBeenCalled();
		server.calls[0].answer(saved);
		await cleared;
		expect(clear).toHaveBeenCalledOnce();
		expect(engine.undoDepth).toBe(0);
		expect(engine.canUndo).toBe(false);
		expect(engine.toast?.undo).toBeFalsy();
	});

	it('keeps Undo when History couldn’t be cleared', async () => {
		const { editor, server, engine } = setup(withKey);
		editor.settings.Accounts = [];
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer(saved);
		await flushPromises();
		await expect(
			engine.clearHistory(async () => {
				throw new Error();
			})
		).rejects.toThrow();
		expect(engine.undoDepth).toBe(1);
	});

	it('removing an account with a key file can be undone', async () => {
		const { editor, server, engine } = setup({
			General: {},
			Accounts: [{ name: 'QA Test', immichServerUrl: 'http://immich', apiKeyFile: '/k' }]
		});
		editor.settings.Accounts = [];
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer(saved);
		await flushPromises();
		expect(engine.toast).toMatchObject({ text: 'QA Test removed', undo: true });
		const undone = engine.undo();
		await flushPromises();
		server.calls[1].answer(saved);
		await undone;
		expect(engine.toast?.text).toBe('QA Test is back');
	});
});

describe('SaveEngine failures', () => {
	it('a failed save says why and keeps the edits', async () => {
		const { editor, server, engine } = setup();
		editor.settings.General!.showClock = false;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'failed', message: 'Family: no key file at /x.' });
		await flushPromises();
		expect(editor.dirty).toBe(true);
		expect(engine.error).toBe('Family: no key file at /x.');
		// REGRESSION: it also came as an error toast, read out again with every resend; the bar
		// (the page is still unsaved) is now the one place that says it.
		expect(engine.toast).toBeNull();
		expect(engine.undoDepth).toBe(0);
	});

	// REGRESSION: an account whose key file is null on the page and missing in the saved copy
	// counted as reconnected, so every save repeated its connection warning.
	it('a null on the page is not a reconnection', async () => {
		const { editor, server, engine } = setup({
			General: {},
			Accounts: [{ name: 'B', immichServerUrl: 'http://b', apiKey: 'k2' }]
		});
		editor.settings.Accounts![0].apiKeyFile = null;
		editor.settings.General!.showClock = false;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'saved', warnings: ['B: can’t connect.'] });
		await flushPromises();
		expect(engine.toast).toMatchObject({ text: 'Saved' });
		expect(engine.toast?.tone).toBeUndefined();
	});

	it('only the accounts this save reconnected bring their warnings', async () => {
		const { editor, server, engine } = setup({
			General: {},
			Accounts: [
				{ name: 'A', immichServerUrl: 'http://a', apiKey: 'k1' },
				{ name: 'B', immichServerUrl: 'http://b', apiKey: 'k2' }
			]
		});
		editor.settings.General!.showClock = false;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'saved', warnings: ['B: can’t connect.'] });
		await flushPromises();
		expect(engine.toast).toMatchObject({ text: 'Saved' }); // the card says B is down
		expect(engine.toast?.tone).toBeUndefined();
		editor.settings.Accounts![1].immichServerUrl = 'http://b2';
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[1].answer({ kind: 'saved', warnings: ['B: can’t connect.'] });
		await flushPromises();
		expect(engine.toast).toMatchObject({ tone: 'warn', text: 'B: can’t connect.' });
	});
});

describe('SaveEngine and the keyboard, focus and time', () => {
	// REGRESSION: Return in a text field fired 'change', but the save re-checked the focus, found
	// the field still focused, and waited for a second commit that never came.
	it('a committed field saves even while it keeps the focus', async () => {
		const editor = new AdminEditor();
		editor.load({ General: { interval: 10 }, Accounts: [] });
		const server = fakeServer();
		const field = new EventTarget();
		const engine = new SaveEngine(editor, {
			put: (s, o) => server.put(s, o),
			blocked: () => false,
			typingIn: () => field,
			modalOpen: () => false
		});
		editor.settings.General!.interval = 20;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		expect(server.calls).toHaveLength(0);
		field.dispatchEvent(new Event('change'));
		await vi.advanceTimersByTimeAsync(200);
		expect(server.calls).toHaveLength(1);
	});

	it('every key replacement can be undone, not only the first', async () => {
		const { editor, server, engine } = setup({
			General: {},
			Accounts: [{ name: 'Family', immichServerUrl: 'http://a', apiKey: 'saved-key:1' }]
		});
		for (const [i, key] of ['typed-1', 'typed-2'].entries()) {
			editor.settings.Accounts![0].apiKey = key;
			engine.edited();
			await vi.advanceTimersByTimeAsync(450);
			server.calls[i].answer(saved);
			await flushPromises();
			expect(engine.toast).toMatchObject({ text: 'API key replaced', undo: true });
			expect(engine.undoDepth).toBe(i + 1);
		}
	});

	it('turning weather off can be undone, by name', async () => {
		const { editor, server, engine } = setup({ General: { weatherApiKey: 'saved-key:w' } });
		editor.settings.General!.weatherApiKey = '';
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer(saved);
		await flushPromises();
		expect(engine.toast).toMatchObject({ text: 'Weather turned off', undo: true });
		const undone = engine.undo();
		await flushPromises();
		server.calls[1].answer(saved);
		await undone;
		expect(engine.toast?.text).toBe('Weather turned back on');
	});

	describe('a weather key OpenWeatherMap refuses', () => {
		const withCheck = (refused: Promise<boolean>) => {
			const editor = new AdminEditor();
			editor.load({ General: { weatherLatLong: '45.51,-73.57' }, Accounts: [] });
			const server = fakeServer();
			const asked: string[] = [];
			const engine = new SaveEngine(editor, {
				put: (s, o) => server.put(s, o),
				blocked: () => false,
				typingIn: () => null,
				modalOpen: () => false,
				names: (accounts) => accounts.map((a, i) => a.name || `Account ${i + 1}`),
				weatherKeyRefused: (general) => {
					asked.push(general.weatherApiKey ?? '');
					return refused;
				}
			});
			return { editor, server, engine, asked };
		};

		it('REGRESSION: says nothing, with no Undo, when the key is refused', async () => {
			// It toasted "Weather turned on" with Undo while the row said OpenWeatherMap didn't
			// accept the key.
			const { editor, server, engine, asked } = withCheck(Promise.resolve(true));
			editor.settings.General!.weatherApiKey = 'not-a-real-key';
			engine.edited();
			await vi.advanceTimersByTimeAsync(450);
			server.calls[0].answer(saved);
			await flushPromises();
			expect(asked).toEqual(['not-a-real-key']);
			expect(engine.toast).toBeNull();
		});

		it('says "Weather turned on", with Undo, once the key is accepted', async () => {
			let accept!: (refused: boolean) => void;
			const { editor, server, engine } = withCheck(new Promise((r) => (accept = r)));
			editor.settings.General!.weatherApiKey = 'good-key';
			engine.edited();
			await vi.advanceTimersByTimeAsync(450);
			server.calls[0].answer(saved);
			await flushPromises();
			// Nothing yet: OpenWeatherMap hasn't answered.
			expect(engine.toast).toBeNull();
			accept(false);
			await flushPromises();
			expect(engine.toast).toMatchObject({ text: 'Weather turned on', undo: true });
		});

		it('doesn’t cover a newer save’s toast when the answer comes late', async () => {
			let accept!: (refused: boolean) => void;
			const { editor, server, engine } = withCheck(new Promise((r) => (accept = r)));
			editor.settings.General!.weatherApiKey = 'good-key';
			engine.edited();
			await vi.advanceTimersByTimeAsync(450);
			server.calls[0].answer(saved);
			await flushPromises();
			engine.show({ text: 'Settings restored from the file' });
			accept(false);
			await flushPromises();
			expect(engine.toast).toMatchObject({ text: 'Settings restored from the file' });
		});

		// REGRESSION: the page could stop asking OpenWeatherMap and every test still passed: a
		// refused key then toasted "Weather turned on", with Undo.
		it('asks OpenWeatherMap itself unless told otherwise', async () => {
			const editor = new AdminEditor();
			editor.load({ General: { weatherLatLong: '45.51,-73.57' }, Accounts: [] });
			const server = fakeServer();
			const engine = new SaveEngine(editor, {
				put: (s, o) => server.put(s, o),
				blocked: () => false,
				typingIn: () => null,
				modalOpen: () => false
			});
			weatherPlace.refused = true;
			weatherPlace.asked = [];
			editor.settings.General!.weatherApiKey = 'made-up-refused-key';
			engine.edited();
			await vi.advanceTimersByTimeAsync(450);
			server.calls[0].answer(saved);
			await flushPromises();
			expect(weatherPlace.asked).toEqual(['made-up-refused-key']);
			expect(engine.toast).toBeNull();
		});

		// REGRESSION: a refused weather key hid the toast and Undo of everything saved with it.
		it('still announces a save that did more than enter the key', async () => {
			const { editor, server, engine, asked } = withCheck(Promise.resolve(true));
			editor.settings.General!.weatherApiKey = 'not-a-real-key';
			editor.settings.General!.showClock = false;
			engine.edited();
			await vi.advanceTimersByTimeAsync(450);
			server.calls[0].answer(saved);
			await flushPromises();
			expect(asked).toEqual([]);
			expect(engine.toast).toMatchObject({ text: '2 changes', undo: true });
		});

		it('still announces a key saved with a location', async () => {
			const { editor, server, engine } = withCheck(Promise.resolve(true));
			editor.load({ General: {}, Accounts: [] });
			editor.settings.General!.weatherApiKey = 'not-a-real-key';
			editor.settings.General!.weatherLatLong = '46.81,-71.21';
			engine.edited();
			await vi.advanceTimersByTimeAsync(450);
			server.calls[0].answer(saved);
			await flushPromises();
			expect(engine.toast).toMatchObject({ text: '2 changes', undo: true });
		});

		it('still announces an account removed in the same save, with its Undo', async () => {
			const refused = Promise.resolve(true);
			const { editor, server, engine } = withCheck(refused);
			editor.load({
				General: { weatherLatLong: '45.51,-73.57' },
				Accounts: [
					{ name: 'Family', immichServerUrl: 'http://a', apiKeyFile: '/k' },
					{ name: 'Grandma', immichServerUrl: 'http://b', apiKeyFile: '/j' }
				]
			});
			editor.settings.Accounts = [editor.settings.Accounts![0]];
			editor.settings.General!.weatherApiKey = 'not-a-real-key';
			engine.edited();
			await vi.advanceTimersByTimeAsync(450);
			server.calls[0].answer(saved);
			await flushPromises();
			expect(engine.toast).toMatchObject({ text: '2 changes', undo: true });
		});

		it('still announces a restore from a file', async () => {
			const { editor, server, engine } = withCheck(Promise.resolve(true));
			engine.noteNext('Settings restored from the file');
			editor.settings.General!.weatherApiKey = 'not-a-real-key';
			engine.edited();
			await vi.advanceTimersByTimeAsync(450);
			server.calls[0].answer(saved);
			await flushPromises();
			expect(engine.toast).toMatchObject({ text: 'Settings restored from the file' });
		});

		it('says nothing once the page is loaded again before OpenWeatherMap answers', async () => {
			let accept!: (refused: boolean) => void;
			const { editor, server, engine } = withCheck(new Promise((r) => (accept = r)));
			editor.settings.General!.weatherApiKey = 'good-key';
			engine.edited();
			await vi.advanceTimersByTimeAsync(450);
			server.calls[0].answer(saved);
			await flushPromises();
			engine.reset();
			accept(false);
			await flushPromises();
			expect(engine.toast).toBeNull();
		});

		it('other saves don’t ask OpenWeatherMap', async () => {
			const { editor, server, engine, asked } = withCheck(Promise.resolve(true));
			editor.settings.General!.showClock = false;
			engine.edited();
			await vi.advanceTimersByTimeAsync(450);
			server.calls[0].answer(saved);
			await flushPromises();
			expect(asked).toEqual([]);
		});
	});

	// REGRESSION: a new account whose key Immich refused came back with a warning offering Undo.
	it('a refused key’s warning offers no Undo', async () => {
		const { editor, server, engine } = setup({ General: {}, Accounts: [] });
		editor.settings.Accounts = [{ name: 'Family', immichServerUrl: 'http://a', apiKey: 'bad' }];
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({
			kind: 'saved',
			warnings: ['Family: Immich didn’t accept the API key. Check that it’s copied in full.']
		});
		await flushPromises();
		expect(engine.toast).toMatchObject({ tone: 'warn' });
		expect(engine.toast?.undo).toBeFalsy();
	});

	it('a warning carries its save’s own words, for a page that already shows the warning', async () => {
		const { editor, server, engine } = setup({
			General: {},
			Accounts: [{ name: 'Family', immichServerUrl: 'http://a', apiKey: 'saved-key:1' }]
		});
		editor.settings.Accounts![0].apiKey = 'typed';
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'saved', warnings: ['Family: Can’t connect to a.'] });
		await flushPromises();
		expect(engine.toast).toMatchObject({ tone: 'warn', plain: 'API key replaced' });
		editor.settings.Accounts![0].immichServerUrl = 'http://b';
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[1].answer({ kind: 'saved', warnings: ['Family: Can’t connect to b.'] });
		await flushPromises();
		expect(engine.toast).toMatchObject({ tone: 'warn', plain: 'Saved' });
	});

	it('REGRESSION: a save the server never answered says so once, in the one sentence', async () => {
		// The bar read "Not saved" over "Couldn’t save. Check the connection to ImmichFrame.",
		// and the same failure was worded four other ways elsewhere.
		const editor = new AdminEditor();
		editor.load({ General: { interval: 10 }, Accounts: [] });
		const engine = new SaveEngine(editor, {
			put: () => Promise.reject(new TypeError('Failed to fetch')),
			blocked: () => false,
			typingIn: () => null,
			modalOpen: () => false
		});
		editor.settings.General!.interval = 20;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		await flushPromises();
		expect(engine.error).toBe('Couldn’t reach the ImmichFrame server.');
		expect(engine.error).toBe(UNREACHABLE);
		expect(engine.errorRetry).toBe(true);
	});

	it('a failed save’s message goes once the change is set back by hand', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		editor.settings.General!.interval = 20;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'failed', message: 'Couldn’t save.' });
		await flushPromises();
		expect(engine.error).toBe('Couldn’t save.');
		editor.settings.General!.interval = 10;
		engine.edited();
		expect(engine.error).toBe('');
	});

	// REGRESSION: a refused save went quiet: ⌘S didn't send it again (it waited for a change),
	// and its message was dropped as the next try started, so the bar saying it flickered away.
	it('⌘S sends refused settings again, and the message stays until the answer', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		editor.settings.General!.interval = 20;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'failed', message: 'No key file at /x.', final: true });
		await flushPromises();
		expect(engine.error).toBe('No key file at /x.');
		expect(engine.errorRetry).toBe(false);
		// The autosave doesn't resend it as it is...
		engine.edited();
		await vi.advanceTimersByTimeAsync(1000);
		expect(server.calls).toHaveLength(1);
		// ...⌘S does, and the message stays while it's in flight.
		const flushed = engine.flush();
		await flushPromises();
		expect(server.calls).toHaveLength(2);
		expect(engine.error).toBe('No key file at /x.');
		server.calls[1].answer({ kind: 'failed', message: 'No key file at /x.', final: true });
		expect(await flushed).toBe(false);
		expect(engine.error).toBe('No key file at /x.');
	});

	it('a failure worth retrying says so, and a save that goes through clears it', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		editor.settings.General!.interval = 20;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'failed', message: 'Couldn’t save.' });
		await flushPromises();
		expect(engine.errorRetry).toBe(true);
		const flushed = engine.flush();
		await flushPromises();
		server.calls[1].answer(saved);
		expect(await flushed).toBe(true);
		expect(engine.error).toBe('');
		expect(engine.errorRetry).toBe(false);
	});

	it('an edit made after a refusal is sent with the refused one', async () => {
		const { editor, server, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		editor.settings.General!.interval = 20;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		server.calls[0].answer({ kind: 'failed', message: 'Refused.', final: true });
		await flushPromises();
		editor.settings.General!.showClock = false;
		engine.edited();
		await vi.advanceTimersByTimeAsync(450);
		expect(server.calls).toHaveLength(2);
		expect(server.calls[1].sent.General).toMatchObject({ interval: 20, showClock: false });
		expect(engine.error).toBe('Refused.');
	});

	it('a restore that keeps every key can be undone', () => {
		const { editor, engine } = setup({ General: { interval: 10 }, Accounts: [] });
		const before = editor.saved;
		editor.load({ General: { interval: 30 }, Accounts: [] });
		engine.restored(before, 'Restored');
		expect(engine.undoDepth).toBe(1);
		expect(engine.toast?.undo).toBe(true);
	});
});
