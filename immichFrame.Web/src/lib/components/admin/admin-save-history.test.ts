import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import { AdminEditor } from './admin-editor.svelte';
import { SaveEngine, type PutResult } from './admin-save.svelte';

type General = Record<string, number>;

// A server that checks versions as the real one does: each page sends the version it last
// loaded or saved (If-Match), or the one it was given with a conflict. Like the real one, it
// sends keys as placeholders ("saved-key:" and the key, here) and takes them back for the key.
function versionedServer(initial: ServerSettings) {
	let doc = structuredClone(initial);
	let version = 1;
	let puts = 0;
	let down = false;
	const masked = (settings: ServerSettings): ServerSettings => ({
		...structuredClone(settings),
		Accounts: (settings.Accounts ?? []).map((a) => ({
			...a,
			apiKey: a.apiKey ? `saved-key:${a.apiKey}` : a.apiKey
		}))
	});
	const resolved = (settings: ServerSettings): ServerSettings => ({
		...structuredClone(settings),
		Accounts: (settings.Accounts ?? []).map((a) => ({
			...a,
			apiKey: a.apiKey?.replace(/^saved-key:/, '') ?? a.apiKey
		}))
	});
	return {
		get general() {
			return doc.General as General;
		},
		get accounts() {
			return doc.Accounts ?? [];
		},
		get puts() {
			return puts;
		},
		/** What the page loads (GET). */
		get forAdmin() {
			return masked(doc);
		},
		/** It stops answering (after checking the version, so a conflict still comes back). */
		set down(value: boolean) {
			down = value;
		},
		/** Another device saves a change. */
		other(change: (g: General) => void) {
			change(doc.General as General);
			version++;
		},
		page() {
			let loaded = version;
			return (sent: ServerSettings, basedOn: boolean | string): Promise<PutResult> => {
				puts++;
				const expected = typeof basedOn === 'string' ? Number(basedOn) : basedOn ? null : loaded;
				if (expected !== null && expected !== version)
					return Promise.resolve({
						kind: 'conflict',
						theirs: masked(doc),
						version: String(version)
					});
				if (down) return Promise.resolve({ kind: 'failed', message: 'Down.' });
				doc = resolved(sent);
				version++;
				loaded = version;
				return Promise.resolve({ kind: 'saved', warnings: [], forAdmin: masked(doc) });
			};
		}
	};
}

function pageOn(
	put: ReturnType<ReturnType<typeof versionedServer>['page']>,
	start: ServerSettings
) {
	const editor = new AdminEditor();
	editor.load(structuredClone(start));
	const engine = new SaveEngine(editor, {
		put,
		blocked: () => false,
		typingIn: () => null,
		modalOpen: () => false,
		names: (accounts) => accounts.map((a, i) => a.name || `Account ${i + 1}`),
		outlivesPage: () => true
	});
	const set = async (change: (g: General) => void) => {
		change(editor.settings.General as General);
		engine.edited();
		await vi.advanceTimersByTimeAsync(500);
	};
	const account = async (change: (accounts: ServerAccountSettings[]) => void) => {
		editor.settings.Accounts ??= [];
		change(editor.settings.Accounts);
		engine.edited();
		await vi.advanceTimersByTimeAsync(500);
	};
	return { editor, engine, set, account };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const start = (general: General): ServerSettings => ({
	General: general as never,
	Accounts: []
});

describe('Undo and Redo after the other device’s changes were merged in', () => {
	// REGRESSION: undo steps were whole documents from before the merge, sent with the new
	// version: the server took them, and the other device's change was gone.
	it('undoing past a merged save keeps the other device’s change', async () => {
		const server = versionedServer(start({ a: 1, p: 1, c: 1 }));
		const { engine, set } = pageOn(server.page(), start({ a: 1, p: 1, c: 1 }));
		await set((g) => (g.a = 2));
		server.other((g) => (g.p = 2));
		await set((g) => (g.c = 2)); // merged without asking
		expect(server.general).toEqual({ a: 2, p: 2, c: 2 });
		await engine.undo();
		expect(server.general).toEqual({ a: 2, p: 2, c: 1 });
		await engine.undo();
		expect(server.general).toEqual({ a: 1, p: 2, c: 1 });
	});

	// REGRESSION: the redo step of an undo that was merged was the document from before it.
	it('redoing a merged undo keeps the other device’s change', async () => {
		const server = versionedServer(start({ a: 1, p: 1 }));
		const { engine, set } = pageOn(server.page(), start({ a: 1, p: 1 }));
		await set((g) => (g.a = 2));
		server.other((g) => (g.p = 2));
		await engine.undo(); // merged
		expect(server.general).toEqual({ a: 1, p: 2 });
		await engine.redo();
		expect(server.general).toEqual({ a: 2, p: 2 });
	});

	it('a step that would undo the other device’s change goes, with the ones before it', async () => {
		const server = versionedServer(start({ a: 1, b: 1 }));
		const { engine, set } = pageOn(server.page(), start({ a: 1, b: 1 }));
		await set((g) => (g.a = 2));
		await set((g) => (g.b = 2));
		server.other((g) => (g.a = 3)); // the same setting as the first save
		await set((g) => (g.b = 3)); // merged: nothing changed on both sides here
		expect(server.general).toEqual({ a: 3, b: 3 });
		expect(engine.undoDepth).toBe(2); // the merged save, and b = 2's (a = 2's step is gone)
		await engine.undo();
		await engine.undo();
		expect(server.general).toEqual({ a: 3, b: 1 });
		expect(engine.undoDepth).toBe(0);
		// ⌘Z then says why there's nothing left, rather than nothing.
		expect(engine.canUndo).toBe(true);
		await engine.undo();
		expect(engine.toast?.text).toBe('Can’t undo further. a was changed on another device.');
		expect(server.general).toEqual({ a: 3, b: 1 });
	});

	it('two pages editing in turn merge every time, without asking or losing a change', async () => {
		const server = versionedServer(start({ a: 1, b: 1 }));
		const one = pageOn(server.page(), start({ a: 1, b: 1 }));
		const two = pageOn(server.page(), start({ a: 1, b: 1 }));
		for (let i = 2; i < 8; i++) {
			await one.set((g) => (g.a = i));
			await two.set((g) => (g.b = i));
		}
		await vi.advanceTimersByTimeAsync(10_000);
		expect(server.general).toEqual({ a: 7, b: 7 });
		// Each saves at most twice a turn (the conflict, then the merge).
		expect(server.puts).toBeLessThanOrEqual(6 * 2 * 2);
		expect(one.engine.conflict).toBe('none');
		expect(two.engine.conflict).toBe('none');
	});

	// The count of merges made without asking starts again after each save that goes through:
	// only conflicts in a row, with nothing saved between them, end up asking.
	it('merges without asking again after a save goes through', async () => {
		const server = versionedServer(start({ a: 1, p: 1 }));
		const { engine, set } = pageOn(server.page(), start({ a: 1, p: 1 }));
		for (let i = 2; i < 7; i++) {
			server.other((g) => (g.p = i));
			await set((g) => (g.a = i));
			expect(engine.conflict).toBe('none');
		}
		expect(server.general).toEqual({ a: 6, p: 6 });
	});
});

describe('more Undo and Redo after merges', () => {
	// The merge happens during the second undo: the step the first undo left for Redo moves too.
	it('a merge during an undo moves what Redo can do, too', async () => {
		const server = versionedServer(start({ a: 1, b: 1, p: 1 }));
		const { engine, set } = pageOn(server.page(), start({ a: 1, b: 1, p: 1 }));
		await set((g) => (g.a = 2));
		await set((g) => (g.b = 2));
		await engine.undo();
		server.other((g) => (g.p = 2));
		await engine.undo(); // merged
		expect(server.general).toEqual({ a: 1, b: 1, p: 2 });
		await engine.redo();
		await engine.redo();
		expect(server.general).toEqual({ a: 2, b: 2, p: 2 });
	});

	it('a redo that failed after a merge is tried again on top of the other device’s change', async () => {
		const server = versionedServer(start({ a: 1, p: 1 }));
		const { editor, engine, set } = pageOn(server.page(), start({ a: 1, p: 1 }));
		await set((g) => (g.a = 2));
		await engine.undo();
		server.other((g) => (g.p = 2));
		server.down = true;
		await engine.redo(); // merged, then not answered
		expect(engine.redoDepth).toBe(1);
		server.down = false;
		editor.discard(); // Revert
		engine.edited();
		await engine.redo();
		expect(server.general).toEqual({ a: 2, p: 2 });
	});

	it('every step older than one a merge can’t move goes too', async () => {
		const server = versionedServer(start({ a: 1, b: 1, c: 1 }));
		const { engine, set } = pageOn(server.page(), start({ a: 1, b: 1, c: 1 }));
		await set((g) => (g.c = 2));
		await set((g) => (g.a = 2));
		await set((g) => (g.b = 2));
		server.other((g) => (g.a = 3)); // the second save's setting
		await set((g) => (g.b = 3)); // merged
		// The merged save and b = 2's step; a = 2's goes, and so does c = 2's, older still.
		expect(engine.undoDepth).toBe(2);
	});

	// Steps are whole documents, so an older one usually changes the same setting too; not when
	// the page set it back since. Even then it goes: Undo never skips over a step.
	it('an older step goes even when it could move by itself', async () => {
		const server = versionedServer(start({ a: 1, b: 1 }));
		const { engine, set } = pageOn(server.page(), start({ a: 1, b: 1 }));
		await set((g) => (g.a = 2));
		await set((g) => (g.a = 1)); // back: the first save's step no longer changes a
		server.other((g) => (g.a = 3));
		await set((g) => (g.b = 2)); // merged
		expect(engine.undoDepth).toBe(1);
	});

	it('Redo loses every step when a merge can’t move one of them, and ⇧⌘Z says why', async () => {
		const server = versionedServer(start({ a: 1, b: 1, c: 1 }));
		const { engine, set } = pageOn(server.page(), start({ a: 1, b: 1, c: 1 }));
		await set((g) => (g.c = 2));
		await set((g) => (g.a = 2));
		await set((g) => (g.b = 2));
		await engine.undo(); // b back to 1
		await engine.undo(); // a back to 1
		server.other((g) => (g.b = 9)); // the setting the first redo would set again
		await engine.undo(); // c back to 1, merged
		expect(server.general).toEqual({ a: 1, b: 9, c: 1 });
		// Only this undo's own redo is left (a = 2's could move, b = 2's couldn't: both go).
		expect(engine.redoDepth).toBe(1);
		await engine.redo();
		expect(server.general).toEqual({ a: 1, b: 9, c: 2 });
		expect(engine.canRedo).toBe(true);
		await engine.redo();
		expect(engine.toast?.text).toBe('Can’t redo further. b was changed on another device.');
	});

	it('with nothing to undo or redo and no merge in the way, ⌘Z and ⇧⌘Z say nothing', async () => {
		const server = versionedServer(start({ a: 1 }));
		const { engine, set } = pageOn(server.page(), start({ a: 1 }));
		await set((g) => (g.a = 2));
		await engine.undo();
		await engine.redo();
		engine.dismiss();
		expect(engine.canRedo).toBe(false);
		await engine.redo();
		await engine.undo();
		await engine.undo();
		expect(engine.toast?.text).not.toMatch(/^Can’t/);
		expect(engine.canUndo).toBe(false);
	});

	it('a new change ends “can’t undo further”', async () => {
		const server = versionedServer(start({ a: 1, b: 1 }));
		const { engine, set } = pageOn(server.page(), start({ a: 1, b: 1 }));
		await set((g) => (g.a = 2));
		server.other((g) => (g.a = 3));
		await set((g) => (g.b = 2)); // merged; a = 2's step goes
		await set((g) => (g.b = 3)); // a new change
		await engine.undo();
		await engine.undo();
		engine.dismiss();
		expect(engine.canUndo).toBe(false);
		await engine.undo();
		expect(engine.toast).toBeNull();
	});
});

describe('keys typed on this page, through a merge', () => {
	const immich = 'http://immich.test';

	// REGRESSION: the page kept a key as typed, the server's version had its placeholder, so a
	// merge took an unnamed account for one removed there and two added: it saved both.
	it('an unnamed account given a new key here stays one account', async () => {
		const server = versionedServer({
			General: { a: 1 } as never,
			Accounts: [{ immichServerUrl: immich, apiKey: 'old-key' }]
		});
		const { editor, account } = pageOn(server.page(), server.forAdmin);
		await account((a) => (a[0].apiKey = 'new-key'));
		server.other((g) => (g.a = 2));
		await account((a) => (a[0].showFavorites = true)); // merged
		expect(server.accounts).toEqual([
			{ immichServerUrl: immich, apiKey: 'new-key', showFavorites: true }
		]);
		expect(server.general).toEqual({ a: 2 });
		// The page keeps the key as typed: nothing on it jumps.
		expect(editor.settings.Accounts?.[0].apiKey).toBe('new-key');
	});

	// REGRESSION: undoing an account added here, after a merge, kept the account.
	it('undoing an account added here, after a merge, removes it', async () => {
		const server = versionedServer({ General: { a: 1, b: 1 } as never, Accounts: [] });
		const { engine, set, account } = pageOn(server.page(), server.forAdmin);
		await account((a) => a.push({ immichServerUrl: immich, apiKey: 'typed-key' }));
		server.other((g) => (g.a = 2));
		await set((g) => (g.b = 2)); // merged
		await engine.undo();
		await engine.undo();
		expect(server.accounts).toEqual([]);
		expect(server.general).toEqual({ a: 2, b: 1 });
	});
});

describe('closing the page', () => {
	// REGRESSION: visibilitychange (hidden) after pagehide queued a second save of the same edits.
	it('sends once, though the page is hidden after it’s closed and the first send fails', async () => {
		const editor = new AdminEditor();
		editor.load(start({ a: 1 }));
		const calls: { reject: (e: unknown) => void }[] = [];
		const engine = new SaveEngine(editor, {
			put: () => new Promise<PutResult>((_resolve, reject) => calls.push({ reject })),
			blocked: () => false,
			typingIn: () => null,
			modalOpen: () => false,
			names: (accounts) => accounts.map(() => 'Account'),
			outlivesPage: () => true
		});
		(editor.settings.General as General).a = 2;
		engine.leaving(); // pagehide
		await vi.advanceTimersByTimeAsync(0);
		engine.leaving(false); // visibilitychange, hidden
		calls[0].reject(new TypeError('Failed to fetch')); // the document unloading
		await vi.advanceTimersByTimeAsync(1000);
		expect(calls).toHaveLength(1);
	});

	it('settings changed after the closing send are still sent', async () => {
		const editor = new AdminEditor();
		editor.load(start({ a: 1 }));
		const calls: { resolve: (r: PutResult) => void; sent: ServerSettings }[] = [];
		const engine = new SaveEngine(editor, {
			put: (sent) => new Promise<PutResult>((resolve) => calls.push({ resolve, sent })),
			blocked: () => false,
			typingIn: () => null,
			modalOpen: () => false,
			names: (accounts) => accounts.map(() => 'Account'),
			outlivesPage: () => true
		});
		(editor.settings.General as General).a = 2;
		engine.leaving();
		await vi.advanceTimersByTimeAsync(0);
		(editor.settings.General as General).a = 3; // a field's commit as it blurs
		engine.leaving();
		calls[0].resolve({ kind: 'saved', warnings: [] });
		await vi.advanceTimersByTimeAsync(0);
		expect(calls.map((c) => (c.sent.General as General).a)).toEqual([2, 3]);
	});
});

describe('Undo and Redo to a value no save can hold (one from a config file)', () => {
	function page(general: General) {
		const editor = new AdminEditor();
		editor.load(start(general));
		const versions: (ServerSettings | null)[] = [start(general)];
		const engine = new SaveEngine(editor, {
			put: async (sent) => {
				versions.push(sent);
				return { kind: 'saved' };
			},
			restore: async (version) => {
				const doc = versions[version - 1];
				if (!doc) return { kind: 'failed', message: 'Not in the history.', final: true };
				versions.push(doc);
				editor.load(doc);
				return { kind: 'saved' };
			},
			version: () => `W/"${versions.length}"`,
			blocked: () => editor.problems.length > 0,
			typingIn: () => null,
			modalOpen: () => false,
			names: () => []
		});
		const set = async (general: General) => {
			editor.settings.General = general as never;
			engine.edited();
			await vi.advanceTimersByTimeAsync(500);
		};
		return { editor, engine, versions, set, now: () => versions.at(-1)?.General };
	}

	// REGRESSION: "0 seconds" can only come from a config file: once changed, Undo was refused.
	it('goes back to it as the version it was, and forward again', async () => {
		const { editor, engine, set, now } = page({ interval: 0 });
		await set({ interval: 20 });
		await engine.undo();
		expect(now()).toEqual({ interval: 0 });
		expect(editor.settings.General).toEqual({ interval: 0 });
		expect(editor.dirty).toBe(false);
		expect(engine.undoDepth).toBe(0);
		await engine.redo();
		expect(now()).toEqual({ interval: 20 });
		await engine.undo();
		expect(now()).toEqual({ interval: 0 });
	});

	it('stays an edit the bar explains when that version is gone', async () => {
		const { editor, engine, versions, set, now } = page({ interval: 0 });
		await set({ interval: 20 });
		versions[0] = null;
		await engine.undo();
		expect(now()).toEqual({ interval: 20 });
		expect(editor.problems).toHaveLength(1);
		await engine.undo();
		expect(editor.settings.General).toEqual({ interval: 20 });
		expect(editor.dirty).toBe(false);
	});
});
