import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerSettings } from '$lib/immichFrameApi';
import { AdminEditor } from './admin-editor.svelte';
import { SaveFlow, undidText, type FlowToast } from './save-flow.svelte';

const account = { immichServerUrl: 'http://immich:2283', apiKey: 'k' };
const settings = (interval: number, layout = 'single'): ServerSettings => ({
	General: { interval, layout },
	Accounts: [account]
});

/** A page and its server: the server keeps versions and refuses a save from an older one. */
function setup() {
	const editor = new AdminEditor();
	const server = { versions: [settings(10)], fail: false, delay: 0, requests: 0 };
	let version = 1;
	const toasts: FlowToast[] = [];
	const page = {
		blocked: false,
		modal: false,
		weighty: true,
		/** Settings a save is refused for (a restore isn't), and a history without old versions. */
		refuses: (() => false) as (doc: ServerSettings) => boolean,
		forgotten: false
	};
	const put = async (next: () => ServerSettings) => {
		server.requests++;
		const from = version;
		const doc = JSON.parse(JSON.stringify(next()));
		await new Promise((r) => setTimeout(r, server.delay));
		if (server.fail) return 'failed' as const;
		if (from !== server.versions.length) return 'conflict' as const;
		server.versions.push(doc);
		version = server.versions.length;
		return 'saved' as const;
	};
	const load = async () => {
		editor.load(JSON.parse(JSON.stringify(server.versions.at(-1))));
		version = server.versions.length;
	};
	const flow = new SaveFlow({
		editor,
		send: async () => {
			const sent = editor.snapshot();
			if (page.refuses(sent)) return { result: 'failed', refused: true };
			const result = await put(() => sent);
			if (result === 'saved') editor.markSaved(sent);
			return { result };
		},
		restore: async (v) =>
			page.forgotten
				? { result: 'failed', refused: true }
				: { result: await put(() => server.versions[v - 1]) },
		load,
		rebase: async () => {
			editor.rebase(server.versions.at(-1)!);
			version = server.versions.length;
			return true;
		},
		version: () => String(version),
		blocked: () => page.blocked,
		modalOpen: () => page.modal,
		typingIn: () => null,
		describe: () => ({ what: 'a change', weighty: page.weighty }),
		notify: (t) => toasts.push(t)
	});
	load();
	const edit = (general: ServerSettings['General']) => {
		editor.settings = { ...editor.settings, General: { ...editor.settings.General, ...general } };
		flow.edited(); // the shell's effect
	};
	return {
		editor,
		server,
		flow,
		toasts,
		page,
		edit,
		now: () => server.versions.at(-1)!.General,
		/** Another device saves. */
		elsewhere: (general: ServerSettings['General']) =>
			server.versions.push({ ...settings(10), General: { ...settings(10).General, ...general } })
	};
}
const wait = (ms = 2000) => vi.advanceTimersByTimeAsync(ms);

describe('SaveFlow', () => {
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => void vi.useRealTimers());

	it('saves once, a moment after the last edit', async () => {
		const t = setup();
		t.edit({ interval: 20 });
		await wait(300);
		t.edit({ interval: 30 });
		await wait(300);
		expect(t.server.requests).toBe(0);
		await wait();
		expect(t.server.requests).toBe(1);
		expect(t.now()?.interval).toBe(30);
	});

	// REGRESSION: an ordinary change gave no sign that it was saved, and a phone has no ⌘Z.
	it('says Saved, with Undo, after an ordinary change', async () => {
		const t = setup();
		t.page.weighty = false;
		t.edit({ interval: 20 });
		await wait();
		expect(t.toasts).toEqual([{ text: 'Saved', undo: true, quiet: true }]);
		await Promise.all([t.flow.undo(), wait()]);
		expect(t.now()?.interval).toBe(10);
	});

	// REGRESSION: Revert after a cancelled conflict put back the values from before the other
	// device's change, as if they were the saved ones.
	it.each(['revert', 'undo'] as const)(
		'after Cancel, %s shows what the other device saved',
		async (how) => {
			const t = setup();
			t.elsewhere({ interval: 99 });
			t.edit({ layout: 'splitview' });
			await wait();
			t.flow.cancelConflict();
			expect(t.flow.held).not.toBeNull();
			await Promise.all([t.flow[how](), wait()]);
			expect(t.editor.settings.General).toMatchObject({ interval: 99, layout: 'single' });
			expect(t.editor.dirty).toBe(false);
			expect(t.flow.held).toBeNull();
			// In step again: the next change saves without a question.
			t.edit({ interval: 20 });
			await wait();
			expect(t.flow.conflict).toBeNull();
			expect(t.now()?.interval).toBe(20);
		}
	);

	it('Revert loads the other device’s settings after another edit too', async () => {
		const t = setup();
		t.elsewhere({ interval: 99 });
		t.edit({ layout: 'splitview' });
		await wait();
		t.flow.cancelConflict();
		t.page.blocked = true;
		t.edit({ interval: 0 });
		await Promise.all([t.flow.revert(), wait()]);
		expect(t.editor.settings.General?.interval).toBe(99);
	});

	// REGRESSION: a value that was wrong for a moment stopped the changes made meanwhile from ever
	// being saved: putting it right isn't an edit when the settings never had the wrong one.
	it('saves once what blocked it is gone, without another edit', async () => {
		const t = setup();
		t.page.blocked = true;
		t.edit({ interval: 20 });
		await wait();
		await t.flow.flush(); // ⌘S meanwhile
		expect(t.server.requests).toBe(0);
		t.page.blocked = false;
		await wait();
		expect(t.now()?.interval).toBe(20);
	});

	// REGRESSION: back to a value only a config file can have (0 seconds), Undo was refused each
	// time, and nothing before it could be undone either.
	it('undoes to a value that can only be restored', async () => {
		const t = setup();
		t.edit({ interval: 0 });
		await wait();
		t.edit({ interval: 20 });
		await wait();
		t.page.refuses = (doc) => doc.General?.interval === 0;
		await Promise.all([t.flow.undo(), wait()]);
		expect(t.now()?.interval).toBe(0);
		expect(t.editor.settings.General?.interval).toBe(0);
		expect(t.editor.dirty).toBe(false);
		expect(t.toasts.at(-1)?.tone).toBeUndefined();
		await Promise.all([t.flow.undo(), wait()]);
		expect(t.now()?.interval).toBe(10);
		expect(t.flow.canUndo).toBe(false);
	});

	it('steps past an undo the server never takes, and says which', async () => {
		const t = setup();
		t.edit({ interval: 20 });
		await wait();
		t.edit({ interval: 30 });
		await wait();
		t.page.refuses = (doc) => doc.General?.interval === 20;
		t.page.forgotten = true;
		await Promise.all([t.flow.undo(), wait()]);
		expect(t.toasts.at(-1)).toMatchObject({ tone: 'warn', text: 'Couldn’t undo “a change”.' });
		expect(t.toasts.at(-1)?.retry).toBeUndefined();
		expect(t.editor.settings.General?.interval).toBe(30);
		await Promise.all([t.flow.undo(), wait()]);
		expect(t.now()?.interval).toBe(10);
	});

	it.each([
		['Removed Grandma and Grandpa', 'Account restored'],
		['Removed 3 accounts', 'Accounts restored'],
		['Added Grandpa', 'Grandpa removed'],
		['Clock: off', 'Clock turned back on'],
		['Family › Videos: on', 'Family › Videos turned back off'],
		['Time on each photo: 30 s', 'Time on each photo changed back'],
		['Weather key removed', 'Weather key changed back'],
		['Renamed to Grandmother', 'Name changed back'],
		['Restored the settings from the file', 'Restore undone'],
		['4 changes', 'Change undone']
	])('undoing “%s” reads “%s”', (what, said) => expect(undidText(what)).toBe(said));

	// REGRESSION: the history of saves outlived a reload, so ⌘Z sent a document from before the
	// other device's change.
	it('has nothing to undo after a conflict and Reload', async () => {
		const t = setup();
		t.edit({ interval: 20 });
		await wait();
		t.elsewhere({ interval: 20, layout: 'splitview' });
		t.edit({ interval: 30 });
		await wait();
		expect(t.flow.conflict).not.toBeNull();
		await t.flow.reload();
		expect(t.editor.settings.General?.layout).toBe('splitview');
		expect(t.flow.canUndo).toBe(false);
		await t.flow.undo();
		expect(t.now()?.layout).toBe('splitview');
		expect(t.server.requests).toBe(2);
	});

	it('Keep Mine saves over the other change, and Undo brings that one back', async () => {
		const t = setup();
		t.elsewhere({ layout: 'splitview' });
		t.edit({ interval: 30 });
		await wait();
		await Promise.all([t.flow.keepConflict(), wait()]);
		expect(t.now()).toEqual({ interval: 30, layout: 'single' });
		await Promise.all([t.flow.undo(), wait()]);
		expect(t.now()).toEqual({ interval: 10, layout: 'splitview' });
	});

	// REGRESSION: Cancel tried again at once, and the question came straight back.
	it('waits for the next edit after Cancel', async () => {
		const t = setup();
		t.elsewhere({ layout: 'splitview' });
		t.edit({ interval: 30 });
		await wait();
		t.flow.cancelConflict();
		await wait(10_000);
		expect(t.flow.conflict).toBeNull();
		expect(t.flow.held).not.toBeNull();
		expect(t.server.requests).toBe(1);
		expect(t.editor.settings.General?.interval).toBe(30);
		t.edit({ interval: 40 });
		await wait();
		expect(t.flow.conflict).not.toBeNull();
	});

	// REGRESSION: ⌘S during a save sent a second one from the same version: a conflict with itself.
	it('⌘S during a save waits for it', async () => {
		const t = setup();
		t.server.delay = 1000;
		t.edit({ interval: 20 });
		await wait(500);
		expect(t.flow.saving).toBe(true);
		t.edit({ interval: 30 });
		const flushed = t.flow.flush();
		await wait(5000);
		await flushed;
		expect(t.flow.conflict).toBeNull();
		expect(t.now()?.interval).toBe(30);
		expect(t.server.requests).toBe(2);
	});

	// REGRESSION: undo during a save took the step off the list and did nothing.
	it('undo during a save undoes that save, and no step is lost', async () => {
		const t = setup();
		t.edit({ interval: 20 });
		await wait();
		t.server.delay = 1000;
		t.edit({ interval: 30 });
		await wait(500);
		const undone = t.flow.undo();
		await wait(5000);
		await undone;
		expect(t.now()?.interval).toBe(20);
		t.flow.undo();
		await wait(5000);
		expect(t.now()?.interval).toBe(10);
		expect(t.flow.canUndo).toBe(false);
	});

	it('a failed undo keeps its step and the settings', async () => {
		const t = setup();
		t.edit({ interval: 20 });
		await wait();
		t.server.fail = true;
		t.flow.undo();
		await wait();
		expect(t.editor.settings.General?.interval).toBe(20);
		expect(t.editor.dirty).toBe(false);
		expect(t.toasts.at(-1)?.tone).toBe('error');
		t.server.fail = false;
		t.toasts.at(-1)?.retry?.();
		await wait();
		expect(t.now()?.interval).toBe(10);
	});

	it('cancelling an undo that conflicts leaves everything as it was', async () => {
		const t = setup();
		t.edit({ interval: 20 });
		await wait();
		t.elsewhere({ interval: 99 });
		t.flow.undo();
		await wait();
		t.flow.cancelConflict();
		await wait();
		expect(t.editor.settings.General?.interval).toBe(20);
		expect(t.editor.dirty).toBe(false);
		expect(t.flow.canUndo).toBe(true);
		expect(t.now()?.interval).toBe(99);
	});

	it('undo drops an edit that isn’t saved yet, not the save before it', async () => {
		const t = setup();
		t.edit({ interval: 20 });
		await wait();
		t.edit({ interval: 30 });
		await t.flow.undo();
		await wait();
		expect(t.editor.settings.General?.interval).toBe(20);
		expect(t.now()?.interval).toBe(20);
	});

	it('a restore can be undone', async () => {
		const t = setup();
		t.edit({ interval: 20 });
		await wait();
		t.flow.restore(1, 'today');
		await wait();
		expect(t.editor.settings.General?.interval).toBe(10);
		await Promise.all([t.flow.undo(), wait()]);
		expect(t.now()?.interval).toBe(20);
	});

	it('a restore over another device’s change asks first', async () => {
		const t = setup();
		t.edit({ interval: 20 });
		await wait();
		t.elsewhere({ interval: 99 });
		t.flow.restore(1, 'today');
		await wait();
		expect(t.now()?.interval).toBe(99);
		expect(t.flow.conflict?.kind).toBe('restore');
		t.flow.keepConflict();
		await wait();
		expect(t.now()?.interval).toBe(10);
		t.flow.undo();
		await wait();
		expect(t.now()?.interval).toBe(99);
	});

	it('doesn’t save while something is invalid or a sheet is open', async () => {
		const t = setup();
		t.page.modal = true;
		t.edit({ interval: 20 });
		await wait();
		expect(t.server.requests).toBe(0);
		t.page.modal = false;
		await wait();
		expect(t.server.requests).toBe(1);
		t.page.blocked = true;
		t.edit({ interval: 30 });
		await wait();
		await t.flow.flush();
		expect(t.server.requests).toBe(1);
	});
});
