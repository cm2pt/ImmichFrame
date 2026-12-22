import type { AdminEditor } from './admin-editor.svelte';
import type { ServerSettings } from '$lib/immichFrameApi';

/** How a save, or a restore, went. */
export interface SaveOutcome {
	/** `invalid`: not sent, the save bar says why. `signed-out`: the sign-in page is showing. */
	result: 'saved' | 'invalid' | 'conflict' | 'signed-out' | 'failed';
	/** Why it failed, in words. */
	error?: string;
	/** The server won't take these settings: trying again gets the same answer. */
	refused?: boolean;
	/** Accounts it reconnected that can't be reached. */
	warnings?: string[];
}

export interface FlowToast {
	text: string;
	tone?: 'warn' | 'error';
	undo?: boolean;
	/** An ordinary "Saved": it stays put while the next edit saves, instead of blinking. */
	quiet?: boolean;
	/** For an error: what Try Again does. */
	retry?: () => void;
}

/** What the flow needs from the page around it. */
export interface SaveFlowPage {
	editor: AdminEditor;
	/** Sends the settings as edited, checked against the version they were loaded with. */
	send: () => Promise<SaveOutcome>;
	/** Brings an earlier version back on the server (the editor isn't touched). */
	restore: (version: number) => Promise<SaveOutcome>;
	/** Loads the server's settings into the editor, dropping any edits. */
	load: () => Promise<void>;
	/** Takes the server's settings as the saved ones, keeping the edits. False when it can't. */
	rebase: () => Promise<boolean>;
	/** The version the page's settings are at (the server's ETag). */
	version: () => string | null;
	/** Something that can't be saved as it is (the save bar says what). */
	blocked: () => boolean;
	/** A sheet or an alert is open. */
	modalOpen: () => boolean;
	/** The text field being typed in, if any. */
	typingIn: () => EventTarget | null;
	/** What the unsaved changes are, in a few words, and whether to spell them out (costly to redo). */
	describe: () => { what: string; weighty: boolean };
	/** Shows a toast in place of the last one. */
	notify: (toast: FlowToast) => void;
}

/** "Settings changed somewhere else", and what each answer does. */
export interface Conflict {
	kind: 'save' | 'restore';
	/** Go ahead over the other device's changes. */
	keep: () => Promise<void>;
	/** Leave everything as it was before trying. */
	cancel: () => void;
}

/**
 * Saving as you go: when edits are sent, undoing them, and what happens when the settings
 * changed on another device. One thing at a time: a save, undo or restore waits for the one
 * before it, so the page never conflicts with itself.
 */
export class SaveFlow {
	saving = $state(false);
	/** Bumped by everything that changed the saved settings. */
	savedAt = $state(0);
	conflict: Conflict | null = $state.raw(null);
	/** A conflict that was cancelled: nothing is saved by itself until the next edit. */
	held: Conflict | null = $state.raw(null);
	/** Another device saved since the page's settings were loaded: "as last saved" isn't what it has. */
	private behind = false;
	/** The settings before each save, and the version they were, newest last. */
	private undoable: { saved: string; version: number | null; what: string }[] = $state.raw([]);
	/** The next save's toast instead of the change itself ("Restored the settings…"). */
	note: string | null = null;

	private timer: ReturnType<typeof setTimeout> | undefined;
	private queue: Promise<unknown> = Promise.resolve();

	constructor(private page: SaveFlowPage) {}

	get canUndo() {
		return this.undoable.length > 0;
	}

	private inTurn<T>(task: () => Promise<T>): Promise<T> {
		const run = this.queue.then(task);
		this.queue = run.catch(() => {});
		return run;
	}

	/** After every edit: the wait before saving starts over. */
	edited() {
		this.held = null;
		this.schedule();
	}

	private schedule(ms = 450) {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.autosave(), ms);
	}

	stop() {
		clearTimeout(this.timer);
	}

	// Changes apply as they're made, as in System Settings: a moment after the last one, or once
	// a text field is left (never half-typed), and never while a sheet or an alert is open (it
	// saves when that closes). A change that can't be saved waits, with the bar saying why.
	private async autosave() {
		const { editor, blocked, modalOpen, typingIn } = this.page;
		if (!editor.dirty || this.conflict || this.held) return;
		if (this.saving || modalOpen()) return this.schedule(400);
		// Not every fix is an edit (deleting a wrong letter from a time format goes back to what the
		// settings had), so it looks again until it can.
		if (blocked()) return this.schedule(400);
		const field = typingIn();
		if (field) {
			// Saved once the field is left or Return commits it.
			const go = () => {
				field.removeEventListener('change', go);
				field.removeEventListener('focusout', go);
				this.schedule(120);
			};
			field.addEventListener('change', go);
			field.addEventListener('focusout', go);
			return;
		}
		await this.flush();
	}

	/** Saves whatever is waiting now (⌘S, Lock, Try Again), after a save already on its way. */
	async flush() {
		this.stop();
		this.held = null;
		await this.inTurn(async () => {
			if (this.page.editor.dirty && !this.page.blocked() && !this.conflict) await this.save();
		});
		if (this.page.blocked()) this.schedule();
	}

	private async send(task: () => Promise<SaveOutcome>): Promise<SaveOutcome> {
		this.saving = true;
		try {
			return await task();
		} finally {
			this.saving = false;
		}
	}

	private async save() {
		const { editor, describe, notify, send } = this.page;
		const before = { saved: editor.saved, version: this.versionNumber() };
		const change = describe();
		const note = this.note;
		const { result, error, warnings } = await this.send(send);
		if (result === 'conflict') {
			this.ask({ kind: 'save', keep: () => this.keepMine(), cancel: () => {} });
		} else if (result === 'failed') {
			notify({ text: error || 'Couldn’t save.', tone: 'error', retry: () => this.flush() });
		} else if (result === 'saved') {
			this.note = null;
			this.savedAt = Date.now();
			this.undoable = [...this.undoable, { ...before, what: note ?? change.what }];
			if (warnings?.length) notify({ text: warnings.join(' '), tone: 'warn', undo: true });
			else if (note || change.weighty) notify({ text: note ?? change.what, undo: true });
			else notify({ text: 'Saved', undo: true, quiet: true });
		}
	}

	/** Steps back one save, or drops an edit that isn't saved yet (that one came last). */
	undo(): Promise<void> {
		this.stop();
		return this.inTurn(async () => {
			const { editor, blocked, notify, send } = this.page;
			if (this.conflict) return;
			if (editor.dirty) {
				await this.revertNow();
				return;
			}
			const last = this.undoable.at(-1);
			if (!last) return;
			const now = editor.saved;
			editor.loadUnsaved(JSON.parse(last.saved));
			const sent = JSON.stringify(editor.settings);
			// Only taken off the list once it's undone, and the settings as they are come back
			// otherwise (unless something was edited meanwhile).
			const putBack = () => {
				if (JSON.stringify(editor.settings) === sent) editor.load(JSON.parse(now));
			};
			const { result, error, warnings, refused }: SaveOutcome = blocked()
				? { result: 'failed', refused: true }
				: await this.send(send);
			if (refused) {
				putBack();
				await this.undoByRestoring(last);
			} else if (result === 'conflict') {
				this.ask({ kind: 'save', keep: () => this.keepMine(), cancel: putBack });
			} else if (result === 'saved') {
				this.undoable = this.undoable.slice(0, -1);
				this.savedAt = Date.now();
				notify(
					warnings?.length
						? { text: warnings.join(' '), tone: 'warn' }
						: { text: undidText(last.what) }
				);
			} else if (result !== 'signed-out') {
				putBack();
				notify({ text: error || 'Couldn’t undo that.', tone: 'error', retry: () => this.undo() });
			}
		});
	}

	/**
	 * Undoes to settings that can't be saved as they are: an unusual value from a config file, which
	 * was changed since. As a version the server had, it takes them back whole (all but the admin
	 * password, which restoring never changes).
	 */
	private async undoByRestoring({ version, what }: { version: number | null; what: string }) {
		const { notify, restore } = this.page;
		const { result, error, warnings, refused }: SaveOutcome =
			version === null
				? { result: 'failed', refused: true }
				: await this.send(() => restore(version));
		if (result === 'conflict') {
			this.ask({
				kind: 'restore',
				keep: () => this.restoreOver(version!, 'before that change'),
				cancel: () => {}
			});
		} else if (result === 'saved') {
			this.undoable = this.undoable.slice(0, -1);
			await this.loadRestored();
			notify(
				warnings?.length ? { text: warnings.join(' '), tone: 'warn' } : { text: undidText(what) }
			);
		} else if (refused) {
			// It will never work: the steps before it can still be undone.
			this.undoable = this.undoable.slice(0, -1);
			notify({ text: `Couldn’t undo “${what}”. ${error ?? ''}`.trim(), tone: 'warn' });
		} else if (result === 'failed') {
			notify({ text: error || 'Couldn’t undo that.', tone: 'error', retry: () => this.undo() });
		}
	}

	/** The version number in the page's ETag ("12" or W/"12"). */
	private versionNumber() {
		const digits = /\d+/.exec(this.page.version() ?? '');
		return digits ? Number(digits[0]) : null;
	}

	/** Shows what was just restored. */
	private async loadRestored() {
		this.note = null;
		this.held = null;
		const restored = this.page.version();
		await this.page.load();
		// Someone saved in between: going back past that would take their changes along.
		if (this.page.version() !== restored) this.undoable = [];
		this.savedAt = Date.now();
	}

	/** Restores over another device's changes. */
	private restoreOver(version: number, when: string) {
		return this.inTurn(async () => {
			// From what the other device saved, so that's what Undo goes back to.
			await this.loadFresh();
			await this.restoreNow(version, when);
		});
	}

	/** Drops the edits that aren't saved. When another device saved since, shows what it did. */
	revert(): Promise<void> {
		this.stop();
		return this.inTurn(() => this.revertNow());
	}

	private async revertNow() {
		if (this.behind) await this.loadFresh();
		else this.discard();
	}

	private discard() {
		this.stop();
		this.note = null;
		this.held = null;
		this.page.editor.discard();
	}

	/** Brings back an earlier version, which can be undone. Whether it did. */
	restore(version: number, when: string): Promise<boolean> {
		this.stop();
		return this.inTurn(() => this.restoreNow(version, when));
	}

	private async restoreNow(version: number, when: string): Promise<boolean> {
		const { editor, notify, restore } = this.page;
		if (this.conflict) return false;
		const before = { saved: editor.saved, version: this.versionNumber() };
		const { result, error, warnings } = await this.send(() => restore(version));
		if (result === 'conflict') {
			this.ask({
				kind: 'restore',
				keep: () => this.restoreOver(version, when),
				cancel: () => {}
			});
			return false;
		}
		if (result !== 'saved') {
			if (result === 'failed')
				notify({
					text: error || 'Couldn’t restore that version.',
					tone: 'error',
					retry: () => this.restore(version, when)
				});
			return false;
		}
		this.undoable = [...this.undoable, { ...before, what: 'Restore' }];
		await this.loadRestored();
		notify(
			warnings?.length
				? { text: warnings.join(' '), tone: 'warn', undo: true }
				: { text: `Restored the settings from ${when}`, undo: true }
		);
		return true;
	}

	private ask(conflict: Conflict) {
		this.held = null;
		this.behind = true;
		this.conflict = conflict;
	}

	/** Shows the question again after Cancel. */
	review() {
		if (this.held) this.ask(this.held);
	}

	cancelConflict() {
		const conflict = this.conflict;
		this.conflict = null;
		conflict?.cancel();
		if (this.page.editor.dirty) this.held = conflict;
	}

	/** Shows what the other device saved; the edits, and undoing earlier ones, go. */
	reload(): Promise<void> {
		this.conflict = null;
		return this.inTurn(() => this.loadFresh());
	}

	async keepConflict() {
		const conflict = this.conflict;
		this.conflict = null;
		await conflict?.keep();
	}

	private async loadFresh() {
		this.undoable = [];
		this.discard();
		this.behind = false;
		await this.page.load();
	}

	// The other device's settings become what these edits are made on: Undo then brings those back.
	private keepMine() {
		return this.inTurn(async () => {
			const { editor, blocked, notify, rebase } = this.page;
			this.undoable = [];
			if (!(await rebase())) {
				notify({ text: 'Couldn’t save.', tone: 'error', retry: () => this.flush() });
				return;
			}
			this.behind = false;
			if (editor.dirty && !blocked()) await this.save();
			else this.schedule();
		});
	}

	/** Loads a settings file as edits to save; false when it matches what's saved. */
	loadFile(settings: ServerSettings): boolean {
		const { editor } = this.page;
		editor.loadUnsaved(settings);
		if (editor.dirty) this.note = 'Restored the settings from the file';
		return editor.dirty;
	}
}

/** What undoing a change did, from the change's own words ("Removed Grandma", "Clock: off"). */
export function undidText(what: string) {
	const switched = /^(.+): (on|off)$/.exec(what);
	if (switched) return `${switched[1]} turned back ${switched[2] === 'on' ? 'off' : 'on'}`;
	// "Removed Family and Grandma", "Removed 3 accounts": an account's own name may have "and" too.
	if (/^Removed \d+ accounts$/.test(what)) return 'Accounts restored';
	if (what.startsWith('Removed ')) return 'Account restored';
	if (what.startsWith('Added ')) return `${what.slice(6)} removed`;
	if (what.startsWith('Restore')) return 'Restore undone';
	if (/(^|› )Renamed to /.test(what)) return 'Name changed back';
	const setting = /^(.+?)(?:: .+| changed| removed)$/.exec(what);
	return setting ? `${setting[1]} changed back` : 'Change undone';
}
