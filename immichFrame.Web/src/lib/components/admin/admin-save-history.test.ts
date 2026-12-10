import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerSettings } from '$lib/immichFrameApi';
import { AdminEditor } from './admin-editor.svelte';
import { SaveEngine, type PutResult } from './admin-save.svelte';

type General = Record<string, number>;

// A server that checks versions as the real one does: each page sends the version it last
// loaded or saved (If-Match), or the one it was given with a conflict.
function versionedServer(initial: ServerSettings) {
	let doc = structuredClone(initial);
	let version = 1;
	let puts = 0;
	return {
		get general() {
			return doc.General as General;
		},
		get puts() {
			return puts;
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
						theirs: structuredClone(doc),
						version: String(version)
					});
				doc = structuredClone(sent);
				version++;
				loaded = version;
				return Promise.resolve({ kind: 'saved', warnings: [] });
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
	return { editor, engine, set };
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
		expect(engine.canUndo).toBe(false);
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
});
