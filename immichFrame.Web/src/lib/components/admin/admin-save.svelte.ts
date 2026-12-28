import type { GeneralSettings, ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import type { AdminEditor } from './admin-editor.svelte';
import { normalize } from './admin-editor.svelte';
import { UNREACHABLE, accountLabel, peekLibrary } from './admin-library.svelte';
import { invalidFormats } from './format-presets';
import { weatherKeyRefused } from './weather-place.svelte';
import {
	changedKeys,
	pairAccounts,
	redoWords,
	SAVED_KEY,
	saveWords,
	undoWords
} from './admin-save-words';
import { serverKey } from './admin-rules';
import { keyRefused } from './account-messages';
import { keepMineWords, mergeSettings } from './settings-merge';
import { fitsKeepalive } from '$lib/services/admin';

/** How the server answered a save. */
export type PutResult =
	/** `forAdmin`: the settings as saved, as the server would now send them (keys as
	 * placeholders), when it said. */
	| { kind: 'saved'; warnings?: string[]; forAdmin?: ServerSettings | null }
	/** Changed somewhere else since this page loaded them; `theirs` is what the server holds now
	 * and `version` its version (when they could be read): this page's changes are merged into
	 * it and saved as based on that version, and undoing that brings theirs back. */
	| { kind: 'conflict'; theirs?: ServerSettings | null; version?: string | null }
	| { kind: 'signed-out' }
	/** `final`: the server refused these settings (trying again won't help until they change). */
	| { kind: 'failed'; message: string; final?: boolean };

export type SaveOutcome = 'saved' | 'invalid' | 'conflict' | 'signed-out' | 'failed';

export interface Toast {
	id: number;
	text: string;
	/** A failed save has no toast: the page is still unsaved, so the save bar says it (with Try
	 * Again and Revert), in one place, read out once. */
	tone?: 'warn';
	/** Offers Undo (for the save it confirms). */
	undo?: boolean;
	/** An ordinary "Saved": it stays put while the next edit saves, instead of blinking. */
	quiet?: boolean;
	/** A warning's save, in the words it has without the warning (where the warning is already
	 * on screen, as on the account's own page, this is said instead). */
	plain?: string;
}

/** Where the page meets the world: the server, and what's on screen. */
export interface SaveEnvironment {
	/** Sends the settings. `basedOn`: false for the version this page has; a version (the one a
	 * merge was made from) to be checked instead; true to save whatever the server has now. */
	put(settings: ServerSettings, basedOn: boolean | string): Promise<PutResult>;
	/** Makes an earlier version current again (`basedOn` as for put) and loads it into the editor. */
	restore?: (version: number, basedOn: boolean | string) => Promise<PutResult>;
	/** The version of the settings this page has, as the server writes it (`"8"`). */
	version?: () => string | null;
	/** Something can't be saved as it is (the bar says what): nothing is sent. */
	blocked?: () => boolean;
	/** The text field being typed in: its value saves once it's committed (left, or Return). */
	typingIn?: () => EventTarget | null;
	/** A sheet or an alert is open: saving waits until it closes. */
	modalOpen?: () => boolean;
	/** What each account is called, for the toasts. */
	names?: (accounts: ServerAccountSettings[]) => string[];
	/** Whether OpenWeatherMap refuses the weather key in these settings (by default the Look
	 * page's own lookup): a save that set it then says nothing, as the Weather row says Not
	 * Accepted. */
	weatherKeyRefused?: (general: GeneralSettings) => Promise<boolean>;
	/** Whether a save of these settings still arrives if the page is closed while it's out (by
	 * default: small enough for a keepalive request, see updateSettings). */
	outlivesPage?: (settings: ServerSettings) => boolean;
}

interface UndoEntry {
	/** The settings before the save (normalized), to go back to. */
	saved: string;
	/** The version they were, while they're still just that (a merge changes them). */
	version?: string | null;
	/** Said instead of the change itself when undone ("Settings back to how they were"). */
	whole?: boolean;
}

// A failed save's bar already says "Not saved": its message doesn't say it again.
const COULD_NOT_SAVE = UNREACHABLE;
const SETTINGS_BACK = 'Settings back to how they were';
// "Changed somewhere else" with nothing changed on both sides is saved without asking, at most
// this many times in a row (the other device may keep saving).
const MERGES_WITHOUT_ASKING = 3;

// The text fields typed in since they were last committed ('change': left, or Return). Only
// these hold a save: a field that merely has the focus (Tab landed in it) doesn't.
const typed = new WeakSet<EventTarget>();
// The text fields with a redo of their own waiting: an undo was made in the field itself (its
// own ⌘Z while typing), and nothing typed since. ⇧⌘Z there is the field's.
const ownRedo = new WeakSet<EventTarget>();
/** Notes a field's input: an undo in it leaves it a redo of its own; typing takes that away. */
export function noteFieldInput(field: EventTarget, inputType: string | undefined) {
	if (inputType === 'historyUndo') ownRedo.add(field);
	else if (inputType !== 'historyRedo') ownRedo.delete(field);
}
/** Whether ⇧⌘Z in this element is its own (a text field's redo after its own undo). */
export const fieldHasOwnRedo = (el: EventTarget | null) => !!el && ownRedo.has(el);
let watching = false;
function watchTyping() {
	if (watching || typeof document === 'undefined') return;
	watching = true;
	document.addEventListener(
		'input',
		(e) => {
			if (!e.target) return;
			typed.add(e.target);
			noteFieldInput(e.target, (e as InputEvent).inputType);
		},
		true
	);
	document.addEventListener('change', (e) => e.target && typed.delete(e.target), true);
}

/**
 * The text field whose typing isn't committed yet, if any: its edit saves once it's committed.
 * What it uses, so other parts can join in:
 * - 'input' since the last 'change' on the focused field (a field Tab just landed in holds
 *   nothing);
 * - `data-committed` on the field (field-commit.ts sets it when Return commits a FieldRow, and
 *   removes it on the next keystroke): committed, whatever the events say.
 * The shell asks too: ⌘Z in a field still being typed in is the field's own undo.
 */
export function typingInPage(): HTMLElement | null {
	if (typeof document === 'undefined') return null;
	watchTyping();
	const el = document.activeElement as HTMLElement | null;
	if (!el?.closest('.if-shell')) return null;
	if (el.hasAttribute('data-committed') || !typed.has(el)) return null;
	const text =
		el.matches(
			'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=button])'
		) && el.getAttribute('aria-label') !== 'Search settings';
	return text || el.matches('textarea, [contenteditable="true"]') ? el : null;
}
/**
 * Whether a key press is the page's Undo (⌘Z) or Redo (⇧⌘Z; Ctrl on other systems), as a Mac
 * app's Edit menu has them. Neither while a text field is being typed in (its own undo and redo
 * apply), nor in a field that has a redo of its own (after its own undo), nor behind a sheet or
 * an alert, nor when there's nothing to undo or redo (the browser keeps the keys).
 */
export function editShortcut(
	e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
	page: { typing: boolean; ownRedo: boolean; modal: boolean; canUndo: boolean; canRedo: boolean }
): 'undo' | 'redo' | null {
	if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'z') return null;
	if (page.typing || page.modal) return null;
	if (!e.shiftKey) return page.canUndo ? 'undo' : null;
	return page.canRedo && !page.ownRedo ? 'redo' : null;
}
export const modalInPage = () =>
	typeof document !== 'undefined' &&
	!!document.querySelector('[data-if-modal], [aria-modal="true"]');

/**
 * Saving, as System Settings does it: each change applies a moment after it's made (a text
 * field once it's left), one save at a time, and every save can be undone (⌘Z, or the toast's
 * Undo). The toast says "Saved", or what changed where that is costly to redo.
 *
 * - One queue: a save (autosave, ⌘S, Lock, Undo, Keep Mine) waits for the one in flight, then
 *   sends only what is still unsaved. Two PUTs are never in flight, so each carries the version
 *   the last one got back.
 * - Undo pressed during a save waits for it, then undoes it; Redo (⇧⌘Z) does an undone save
 *   again, until a new change is saved.
 * - The undo history belongs to the document it was made on: replacing that from the server
 *   (Reload, signing in, a restore) clears it.
 * - "Changed somewhere else" stops saving: the alert asks; Cancel pauses saving until the next
 *   edit (the bar keeps Reload and Keep Mine at hand). Keep Mine saves this page's changes over
 *   the server's version, keeping the other device's changes to everything else.
 * - A save that failed because the server didn't answer is sent again once it does (retry()).
 */
export class SaveEngine {
	saving = $state(false);
	/** "Changed somewhere else": none, the alert asking, or paused after Cancel. */
	conflict: 'none' | 'asking' | 'paused' = $state('none');
	/** Why the last save failed (cleared once the edits are saved or reverted; kept while the
	 * next try is in flight, so the bar saying it doesn't flicker away and back). */
	error = $state('');
	/** The failure may go through if tried again (not one the server refused as it is). */
	errorRetry = $state(false);
	/** The failure was the server not answering: the save is sent again once it does. */
	errorUnreachable = $state(false);
	/** The connection warnings the last save came back with. */
	warnings: string[] = $state([]);
	/** When the last save went through (0 before any). */
	savedAt = $state(0);
	toast: Toast | null = $state(null);
	/** How many saves can be undone. */
	undoDepth = $state(0);
	/** How many undone saves can be done again. */
	redoDepth = $state(0);
	/** What Keep Mine will do, said in "Settings changed somewhere else". */
	keepMineText = $state('');

	private readonly editor: AdminEditor;
	private readonly env: Required<SaveEnvironment>;
	private undoStack: UndoEntry[] = [];
	private redoStack: UndoEntry[] = [];
	private timer: ReturnType<typeof setTimeout> | undefined;
	private queue: Promise<unknown> = Promise.resolve();
	private queuedSave: Promise<SaveOutcome> | null = null;
	private waitingUndos = 0;
	private waitingField: EventTarget | null = null;
	/** Said instead of the change for the next save ("Settings restored from the file"). */
	private note: string | null = null;
	/** What the server held when it answered "changed somewhere else" (normalized), and its
	 * version. */
	private theirs: string | null = null;
	private theirsVersion: string | null = null;
	private merges = 0;
	/** The settings in the save that's out (normalized). */
	private sending: string | null = null;
	/** The page is going away and its last edits were sent: nothing more is sent (a second
	 * leave event, a field's commit as it blurs) until it's back or edited again. */
	private closingSent: string | null = null;
	private closingOk = true;
	/** The step the undo or redo being sent will push onto the Redo stack (or back onto it, if
	 * it fails): a merge during that send moves it with the rest (see rebaseHistory). */
	private pending: UndoEntry | null = null;
	/** Why Undo or Redo has nothing left when a merge took its steps ("Order was changed on
	 * another device."), said by ⌘Z or ⇧⌘Z instead of nothing; null when it simply has none. */
	private cantUndo: string | null = null;
	private cantRedo: string | null = null;
	/** Set by a merge that took steps, until the save it happened in has gone through: that save
	 * isn't the new change that makes the reason stale. */
	private tookSteps = false;
	/** The placeholders that stand for keys this page typed (see KeyMasks). */
	private readonly keys = new KeyMasks();
	/** The edits as they were when saving paused (Cancel): saving resumes once they change. */
	private pausedAt: string | null = null;
	private toastId = 0;
	/** What the server refused (normalized): not sent again until it changes. */
	private refused: string | null = null;
	/** The session ended: nothing is sent until the document is loaded again (reset). */
	private signedOut = false;

	constructor(editor: AdminEditor, env: SaveEnvironment) {
		this.editor = editor;
		watchTyping();
		this.env = {
			restore: async () => ({ kind: 'failed', message: COULD_NOT_SAVE }),
			version: () => null,
			blocked: () => editor.problems.length > 0 || invalidFormats.size > 0,
			typingIn: typingInPage,
			modalOpen: modalInPage,
			names: (accounts) => accounts.map((a, i) => accountLabel(a, i, peekLibrary(a))),
			weatherKeyRefused,
			outlivesPage: fitsKeepalive,
			...env
		};
	}

	/** Undo has something to do now, or will once the save in flight is back. */
	get canUndo() {
		// Nothing left because a merge took the older steps: ⌘Z says so (see cantUndo).
		return this.undoDepth > 0 || this.saving || this.editor.dirty || !!this.cantUndo;
	}

	/** The last save failed because the server didn't answer, and is waiting for it. */
	get waitingForServer() {
		return !!this.error && this.errorUnreachable && this.editor.dirty;
	}

	/** Redo has something to do now, or will once the undo waiting is done. A new change, even
	 * one not saved yet, ends what could be done again. */
	get canRedo() {
		return !this.editor.dirty && (this.redoDepth > 0 || this.waitingUndos > 0 || !!this.cantRedo);
	}

	/** An edit was made: save a moment after the last one. */
	edited() {
		this.closingSent = null;
		if (!this.editor.dirty) {
			// Set back by hand: a failed save's message no longer applies.
			this.clearError();
			return;
		}
		if (this.conflict === 'paused' && normalize(this.editor.settings) !== this.pausedAt)
			this.conflict = 'none';
		this.schedule();
	}

	schedule(ms = 450, force = false) {
		clearTimeout(this.timer);
		if (this.signedOut || this.closingSent !== null) return;
		this.timer = setTimeout(() => this.autosave(force), ms);
	}

	/** Saves what's waiting unless something stops it: a field still being typed in (saved once
	 * left), an open sheet or alert (saved once closed), a problem, or the conflict. */
	async autosave(force = false): Promise<SaveOutcome | undefined> {
		const editor = this.editor;
		if (!editor.dirty || this.conflict !== 'none' || this.env.blocked()) return;
		if (this.closingSent !== null) return;
		if (this.env.modalOpen()) {
			this.schedule(400);
			return;
		}
		const field = force ? null : this.env.typingIn();
		if (field) {
			if (this.waitingField === field) return;
			this.waitingField = field;
			// 'change' is the commit (left, or Return while still focused): save then, without
			// asking about the focus again. Leaving without a change re-checks.
			const go = (e: Event) => {
				field.removeEventListener('change', go);
				field.removeEventListener('focusout', go);
				this.waitingField = null;
				this.schedule(120, e.type === 'change');
			};
			field.addEventListener('change', go);
			field.addEventListener('focusout', go);
			return;
		}
		return this.save();
	}

	/** Saves now whatever is waiting (⌘S, Try Again, Lock): after the save in flight, if anything
	 * is still unsaved. Asked for by hand, settings the server refused are sent again too. True
	 * once nothing is unsaved. */
	async flush(): Promise<boolean> {
		clearTimeout(this.timer);
		this.refused = null;
		this.closingSent = null;
		await this.save();
		return !this.editor.dirty;
	}

	/** The server may be back (it answered, the browser went online, the page got the focus):
	 * a save that failed because it didn't answer is sent again. Nothing happens otherwise (a
	 * server that answered with an error is tried again by hand: Try Again, ⌘S). */
	retry(): Promise<SaveOutcome> | undefined {
		if (!this.waitingForServer || this.conflict !== 'none') return;
		if (this.saving || this.queuedSave) return;
		clearTimeout(this.timer);
		return this.save();
	}

	/**
	 * The page is being closed (or reloaded): what's waiting is sent at once, a text field's
	 * typing included (the request outlives the page: see updateSettings). Only hidden (another
	 * tab, another app; it may not come back), the same, but a field still being typed in waits
	 * to be left, as ever. False when an edit would be lost: it can't be sent (a problem, the
	 * conflict, a refusal, a sheet open), the last try didn't reach the server, or the request
	 * can't outlive the page (too big for keepalive, or waiting behind a save that's out).
	 */
	leaving(closing = true): boolean {
		const editor = this.editor;
		if (!editor.dirty) return true;
		const now = normalize(editor.settings);
		// Already sent as the page closes (beforeunload, then pagehide, then visibilitychange):
		// once is enough. Still false if that send couldn't outlive the page or has failed since
		// (Stay, then close).
		if (this.closingSent === now) return this.closingOk && !this.error;
		if (!closing && this.env.typingIn()) return true;
		if (
			this.signedOut ||
			this.conflict !== 'none' ||
			this.env.blocked() ||
			this.env.modalOpen() ||
			now === this.refused
		)
			return false;
		clearTimeout(this.timer);
		// Edits behind a save that's out wait for its answer, which a closing page won't get.
		const queued = this.saving && this.sending !== now;
		const outlives = this.env.outlivesPage(editor.snapshot());
		// A save already waiting sends these edits too; otherwise one starts now.
		void this.save();
		const ok = !this.error && !queued && outlives;
		if (closing) {
			this.closingSent = now;
			this.closingOk = ok;
		}
		return ok;
	}

	/** The page is shown again (back from the back-forward cache, a leave that didn't happen):
	 * saving goes on as before. */
	shown() {
		this.closingSent = null;
		if (this.editor.dirty) this.schedule();
	}

	/** Queues a save; one waiting save serves every caller until it starts. */
	save(basedOn?: string | true): Promise<SaveOutcome> {
		if (this.queuedSave && basedOn === undefined) return this.queuedSave;
		const run = this.enqueue(() => {
			if (this.queuedSave === run) this.queuedSave = null;
			return this.send({ basedOn });
		});
		if (basedOn === undefined) this.queuedSave = run;
		return run;
	}

	/** Steps back one save (⌘Z, Undo): edits not saved yet go first, then each save in turn. */
	undo(): Promise<void> {
		clearTimeout(this.timer);
		this.waitingUndos++;
		return this.enqueue(async () => {
			this.waitingUndos--;
			const editor = this.editor;
			if (this.conflict !== 'none') return;
			const names = this.env.names;
			if (editor.dirty) {
				// The latest change isn't saved yet: dropping it is the undo (Redo saves it).
				const from = editor.snapshot();
				editor.discard();
				// A change made after an undo ends the older redos: this one is all Redo can do.
				this.redoStack = [{ saved: normalize(from) }];
				this.redoDepth = 1;
				this.show({ text: undoWords(from, JSON.parse(editor.saved), names) });
				return;
			}
			const last = this.undoStack.pop();
			this.undoDepth = this.undoStack.length;
			if (!last) {
				if (this.cantUndo) this.show({ text: `Can’t undo further. ${this.cantUndo}` });
				return;
			}
			const now = editor.saved;
			editor.load(JSON.parse(last.saved));
			editor.saved = now;
			const text = last.whole
				? SETTINGS_BACK
				: undoWords(JSON.parse(now), editor.snapshot(), names);
			this.pending = { saved: now, version: this.env.version(), whole: last.whole };
			const done = (await this.send({ undoText: text, was: last.version })) === 'saved';
			const redo = this.pending;
			this.pending = null;
			if (done && redo) {
				this.redoStack.push(redo);
				this.redoDepth = this.redoStack.length;
			}
		});
	}

	/** Does the last undone save again (⇧⌘Z), announced as the change itself. */
	redo(): Promise<void> {
		clearTimeout(this.timer);
		this.waitingUndos++;
		return this.enqueue(async () => {
			this.waitingUndos--;
			const editor = this.editor;
			if (this.conflict !== 'none' || editor.dirty) return;
			const next = this.redoStack.pop();
			this.redoDepth = this.redoStack.length;
			if (!next) {
				if (this.cantRedo) this.show({ text: `Can’t redo further. ${this.cantRedo}` });
				return;
			}
			const now = editor.saved;
			editor.load(JSON.parse(next.saved));
			editor.saved = now;
			const text = next.whole
				? 'Settings changed again'
				: redoWords(JSON.parse(now), editor.snapshot(), this.env.names);
			this.pending = next;
			const done = (await this.send({ redoText: text, was: next.version })) === 'saved';
			const again = this.pending;
			this.pending = null;
			if (!done && again) {
				// Not done (the bar says why): it can be tried again once that's sorted.
				this.redoStack.push(again);
				this.redoDepth = this.redoStack.length;
			}
		});
	}

	/** The document was replaced from the server (Reload, signing in, a restore): what could be
	 * undone was made on the old one, and the old one's conflict no longer applies. */
	reset() {
		clearTimeout(this.timer);
		this.refused = null;
		this.signedOut = false;
		this.forget();
		this.conflict = 'none';
		this.theirs = null;
		this.theirsVersion = null;
		this.merges = 0;
		this.pending = null;
		this.tookSteps = false;
		this.keys.clear();
		this.closingSent = null;
		this.pausedAt = null;
		this.note = null;
		this.error = '';
		this.errorRetry = false;
		this.errorUnreachable = false;
		// A toast still waiting on an answer (a weather key's) belonged to the old document.
		this.toastId++;
	}

	/** Nothing can be undone or redone any more. */
	private forget() {
		this.undoStack = [];
		this.undoDepth = 0;
		this.redoStack = [];
		this.redoDepth = 0;
		this.cantUndo = null;
		this.cantRedo = null;
		if (this.toast?.undo) this.toast = null;
	}

	/** Clears History (`clear` asks the server to), after the save that's out. Undo goes with it:
	 * the earlier versions hold the keys it would bring back. */
	clearHistory(clear: () => Promise<void>): Promise<void> {
		return this.enqueue(async () => {
			await clear();
			this.forget();
		});
	}

	/** A failed save's message goes once its edits are saved or set back. */
	private clearError() {
		this.error = '';
		this.errorRetry = false;
		this.errorUnreachable = false;
	}

	/**
	 * Brings back an earlier version from History, after the save that's out. `over`: its answer
	 * when the settings had changed somewhere else, to restore over those changes after all (Undo
	 * then brings them back).
	 */
	restore(version: number, text: string, over?: PutResult): Promise<PutResult> {
		clearTimeout(this.timer);
		return this.enqueue(async () => {
			const conflict = over?.kind === 'conflict' ? over : null;
			const before = conflict?.theirs ? normalize(conflict.theirs) : this.editor.saved;
			const was = conflict ? conflict.version : this.env.version();
			let result: PutResult;
			try {
				result = await this.env.restore(version, conflict ? (conflict.version ?? true) : false);
			} catch {
				result = { kind: 'failed', message: COULD_NOT_SAVE };
			}
			if (result.kind === 'saved') this.restored(before, text, was);
			return result;
		});
	}

	/** After restoring an older version from History (already loaded): Undo puts back `before`. */
	restored(before: string, text: string, version?: string | null) {
		this.reset();
		this.undoStack.push({ saved: before, version, whole: true });
		this.undoDepth = 1;
		this.show({ text, undo: true });
	}

	/** The next save is announced with this instead of its changes (a restore from a file). */
	noteNext(text: string) {
		this.note = text;
	}

	/** The answer to "Settings changed somewhere else". Reload is the page's (it loads them).
	 * This page's changes go over the server's version, and the other device's changes to the
	 * settings this page didn't touch stay (shown on the page as they're saved). */
	keepMine() {
		this.conflict = 'none';
		this.pausedAt = null;
		this.merges = 0;
		// Said as a merge when anything of theirs is still in what's saved.
		const merged = !!this.merge()?.keptTheirs;
		const basedOn = this.useMerge();
		return this.enqueue(() => this.send({ basedOn, merged }));
	}
	/** Puts this page's edits merged into the server's version on the page, and says what the
	 * save is based on: that version (checked again, so a newer change is caught), or, when the
	 * server's version couldn't be read, whatever it has now. */
	private useMerge(): string | true {
		const merge = this.merge();
		if (!merge || !this.theirs) return true;
		this.rebaseHistory(this.editor.saved, this.theirs);
		this.editor.settings = merge.settings;
		// What the server holds now is theirs: a newer conflict merges against it.
		this.editor.saved = this.theirs;
		this.editor.version++;
		return this.theirsVersion ?? true;
	}
	/**
	 * The other device's changes now lie under this page's: every step Undo and Redo can take is
	 * moved onto them (the step's own changes, made over theirs), so going back or forward never
	 * takes theirs away. A step that changes a setting they changed too can't be moved: it goes,
	 * with every older one (or, for Redo, the whole stack), as after Reload.
	 */
	private rebaseHistory(from: string, onto: string) {
		const move = (entry: UndoEntry) => rebased(entry, from, onto, this.keys);
		const undo: UndoEntry[] = [];
		for (let i = this.undoStack.length - 1; i >= 0; i--) {
			const moved = move(this.undoStack[i]);
			if ('both' in moved) {
				this.cantUndo = changedThere(moved.both);
				this.tookSteps = true;
				break;
			}
			undo.unshift(moved.entry);
		}
		this.undoStack = undo;
		this.undoDepth = undo.length;
		// The step this undo or redo will leave for Redo is the next one: it stays if it can move.
		const next = this.pending && move(this.pending);
		const redo = this.redoStack.map(move);
		const stuck = [...redo, ...(next ? [next] : [])].find((r) => 'both' in r);
		if (stuck && 'both' in stuck) {
			this.cantRedo = changedThere(stuck.both);
			this.tookSteps = true;
		}
		this.redoStack = stuck ? [] : redo.flatMap((r) => ('entry' in r ? [r.entry] : []));
		this.pending = next && 'entry' in next ? next.entry : null;
		this.redoDepth = this.redoStack.length;
	}
	/** This page's edits merged into the server's version, when that could be read. */
	private merge() {
		if (!this.theirs) return null;
		const names = this.env.names;
		const editor = this.editor;
		const keys = this.keys;
		const merge = mergeSettings(
			keys.mask(JSON.parse(editor.saved)),
			keys.mask(editor.snapshot()),
			JSON.parse(this.theirs),
			(account, i) => names([account])[0] || `Account ${i + 1}`
		);
		// The keys this page typed stay as typed on the page (the server takes either).
		return { ...merge, settings: keys.unmask(merge.settings) };
	}
	cancelConflict() {
		this.conflict = 'paused';
		this.pausedAt = normalize(this.editor.settings);
		clearTimeout(this.timer);
	}

	show(t: Omit<Toast, 'id'>) {
		this.toast = { ...t, id: ++this.toastId };
	}
	dismiss() {
		this.toast = null;
	}

	private enqueue<T>(task: () => Promise<T>): Promise<T> {
		const run = this.queue.then(task);
		this.queue = run.catch(() => undefined);
		return run;
	}

	private async send({
		basedOn,
		merged = false,
		undoText,
		redoText,
		was
	}: {
		basedOn?: string | true;
		/** Merged with the other device's changes without asking (nothing both changed). */
		merged?: boolean;
		undoText?: string;
		/** Said for a redo, which (like an undo) has no Undo button: ⌘Z takes it back. */
		redoText?: string;
		/** The version an undo or a redo goes to. */
		was?: string | null;
	}): Promise<SaveOutcome> {
		const editor = this.editor;
		if (!editor.dirty) return 'saved';
		if (this.signedOut) return 'signed-out';
		// Refused as it is: sent again once it changes (Try Again is for failures, not refusals).
		if (normalize(editor.settings) === this.refused) return 'failed';
		// What no save may hold (a value that came from a config file) can still come back as the
		// version it was.
		const version = this.env.blocked() ? Number(/\d+/.exec(was ?? '')?.[0] ?? 0) : null;
		if (version === 0) return 'invalid';
		const overwrite = basedOn !== undefined;
		if (this.conflict !== 'none' && !overwrite) return 'conflict';
		// Saved over their version: undoing it brings theirs back, not this page's old one.
		const before = overwrite && this.theirs ? this.theirs : editor.saved;
		const beforeVersion = overwrite && this.theirs ? this.theirsVersion : this.env.version();
		// It went through after failing: said plainly (the bar that said it wasn't saved goes).
		const recovering = !!this.error;
		const sent = editor.snapshot();
		const from = JSON.parse(before) as ServerSettings;
		const note = this.note;
		this.note = null;
		const words = note
			? { text: note, weighty: true }
			: redoText
				? { text: redoText, weighty: true }
				: merged
					? { text: 'Saved, with changes from another device', weighty: true }
					: recovering
						? { text: 'Changes saved', weighty: true }
						: overwrite
							? { text: 'Kept your changes', weighty: true }
							: saveWords(from, sent, this.env.names);
		// The accounts whose connection this save changed: only their warnings belong in its toast
		// (the status card already says when another account can't connect). Accounts are matched
		// by who they are, so removing one doesn't make the ones after it look reconnected, and with
		// the keys typed here as their placeholders: theirs (after a merge) has those.
		const names = this.env.names(sent.Accounts ?? []);
		const old = JSON.parse(normalize(this.keys.mask(from))) as ServerSettings;
		const now = JSON.parse(normalize(this.keys.mask(sent))) as ServerSettings;
		const pair = pairAccounts(old.Accounts ?? [], now.Accounts ?? []);
		const reconnected = (now.Accounts ?? []).flatMap((a, i) => {
			const was = pair[i] >= 0 ? old.Accounts?.[pair[i]] : undefined;
			const same =
				was &&
				was.immichServerUrl === a.immichServerUrl &&
				was.apiKey === a.apiKey &&
				was.apiKeyFile === a.apiKeyFile;
			return same ? [] : [names[i]];
		});

		this.saving = true;
		this.sending = normalize(sent);
		let result: PutResult;
		try {
			result = version
				? await this.env.restore(version, false)
				: await this.env.put(sent, basedOn ?? false);
		} catch {
			result = { kind: 'failed', message: COULD_NOT_SAVE };
		} finally {
			this.saving = false;
			this.sending = null;
		}

		if (result.kind === 'conflict') {
			this.theirs = result.theirs ? normalize(result.theirs) : null;
			this.theirsVersion = result.version ?? null;
			if (note) this.note = note;
			const merge = this.merge();
			// Nothing changed on both sides: saved along with theirs, without asking (and checked
			// against their version, so a newer change still comes back here).
			if (merge && !merge.both.length && this.merges < MERGES_WITHOUT_ASKING) {
				this.merges++;
				return this.send({ basedOn: this.useMerge(), merged: true, undoText, redoText });
			}
			this.conflict = 'asking';
			this.toast = null; // the last save's "Saved": this one isn't
			this.keepMineText = keepMineWords(merge);
			return 'conflict';
		}
		if (result.kind === 'signed-out') {
			// Nothing more is sent from a page that's no longer signed in (reset() on the next load).
			this.signedOut = true;
			clearTimeout(this.timer);
			return 'signed-out';
		}
		if (result.kind === 'failed') {
			if (result.final) this.refused = normalize(sent);
			this.error = result.message || COULD_NOT_SAVE;
			this.errorRetry = !result.final;
			this.errorUnreachable = this.error === UNREACHABLE;
			if (note) this.note = note;
			// No toast: the edits are still unsaved, so the bar says it (see Toast.tone).
			this.toast = null;
			return 'failed';
		}

		// (Restoring has loaded what the server now holds.)
		if (!version) editor.markSaved(sent);
		this.refused = null;
		this.merges = 0;
		this.clearError();
		this.savedAt = Date.now();
		this.warnings = result.warnings ?? [];
		this.theirs = null;
		this.keys.learn(sent, result.forAdmin);
		// A new change makes "can't undo further" stale (not the save a merge took steps in); it
		// ends what could be redone in any case.
		if (!undoText && !redoText) {
			if (!this.tookSteps) this.cantUndo = null;
			this.cantRedo = null;
		}
		this.tookSteps = false;
		if (!undoText) this.undoStack.push({ saved: before, version: beforeVersion, whole: !!note });
		this.undoDepth = this.undoStack.length;
		// A new change ends what could be done again.
		if (!undoText && !redoText) this.redoStack = [];
		this.redoDepth = this.redoStack.length;

		// A warning names its accounts first ("Family and Grandma: Can’t connect…").
		const whose = (w: string) => w.slice(0, Math.max(0, w.indexOf(': '))).split(/, | and /);
		const own = this.warnings.filter((w) => reconnected.some((n) => n && whose(w).includes(n)));
		// A refused key is fixed by entering it again, not by Undo.
		const refusedKey = own.some(keyRefused);
		const said = undoText ?? redoText;
		const undoable = !said && !refusedKey;
		const announce = () => {
			if (own.length)
				this.show({
					text: own.join(' '),
					tone: 'warn',
					undo: undoable,
					// A refused key isn't a success to announce: the row says Not Accepted.
					plain: refusedKey ? undefined : (said ?? (words.weighty ? words.text : 'Saved'))
				});
			else if (said) this.show({ text: said });
			else if (words.weighty) this.show({ text: words.text, undo: undoable });
			else this.show({ text: 'Saved', undo: undoable, quiet: true });
		};
		// A save that only entered a weather key: nothing is said until OpenWeatherMap has answered,
		// and nothing at all if it refuses the key (the Weather row says Not Accepted), as for an
		// account's refused key. A save that did more (a removal, a restore, Keep Mine) is
		// announced as ever, with its Undo. Asked outside the queue, so later saves don't wait for
		// it; a toast another save showed meanwhile isn't replaced by this older one.
		const changed = changedKeys(from, sent);
		const onlyWeatherKey =
			!note &&
			!overwrite &&
			!said &&
			!own.length &&
			!!sent.General?.weatherApiKey &&
			changed.length === 1 &&
			changed[0] === 'General.weatherApiKey';
		if (onlyWeatherKey) {
			const shown = this.toastId;
			this.env.weatherKeyRefused(sent.General!).then(
				(refused) => !refused && this.toastId === shown && announce(),
				() => this.toastId === shown && announce()
			);
		} else announce();
		// Edited while it was in flight: that waits its turn.
		if (editor.dirty && !this.waitingUndos) this.schedule();
		return 'saved';
	}
}

/** An undo or redo step made on `from`, moved onto `onto`: its own changes over theirs. Not
 * moved (`both` names why) when it changes a setting `onto` changed too: that would undo theirs. */
function rebased(
	entry: UndoEntry,
	from: string,
	onto: string,
	keys: KeyMasks
): { entry: UndoEntry } | { both: string[] } {
	const merge = mergeSettings(
		keys.mask(JSON.parse(from)),
		keys.mask(JSON.parse(entry.saved)),
		JSON.parse(onto)
	);
	if (merge.both.length) return { both: merge.both };
	return { entry: { ...entry, saved: normalize(keys.unmask(merge.settings)), version: null } };
}

/** Why a merge took Undo or Redo's steps, in the words ⌘Z says it with. */
function changedThere(both: string[]): string {
	return both.length === 1
		? `${both[0]} was changed on another device.`
		: 'Settings were changed on another device.';
}

/**
 * Which placeholder ("saved-key:…") stands for each key this page typed, as the server said
 * when it saved them. The server's version, read after a conflict, has placeholders where this
 * page still has the keys as typed: a merge compares them as placeholders (so an account isn't
 * taken for two), then gives the page its keys back.
 */
export class KeyMasks {
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
	private readonly masks = new Map<string, string>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
	private readonly keys = new Map<string, string>();

	/** What a save sent, and the settings as the server would now send them. */
	learn(sent: ServerSettings, forAdmin: ServerSettings | null | undefined) {
		if (!forAdmin) return;
		const saved = forAdmin.Accounts ?? [];
		(sent.Accounts ?? []).forEach((account, i) => {
			const there = saved[i];
			const where = serverKey(account.immichServerUrl);
			if (there && serverKey(there.immichServerUrl) === where)
				this.add(where, account.apiKey, there.apiKey);
		});
		this.add(WEATHER, sent.General?.weatherApiKey, forAdmin.General?.weatherApiKey);
	}
	mask(settings: ServerSettings): ServerSettings {
		return this.map(settings, (where, key) => this.masks.get(`${where}\n${key}`));
	}
	unmask(settings: ServerSettings): ServerSettings {
		return this.map(settings, (where, key) => this.keys.get(`${where}\n${key}`));
	}
	clear() {
		this.masks.clear();
		this.keys.clear();
	}

	private add(where: string, key: string | null | undefined, mask: string | null | undefined) {
		if (!key || key.startsWith(SAVED_KEY) || !mask?.startsWith(SAVED_KEY)) return;
		this.masks.set(`${where}\n${key}`, mask);
		this.keys.set(`${where}\n${mask}`, key);
	}
	private map(
		settings: ServerSettings,
		to: (where: string, key: string) => string | undefined
	): ServerSettings {
		if (!this.masks.size) return settings;
		const out = structuredClone(settings);
		for (const account of out.Accounts ?? []) {
			if (account.apiKey)
				account.apiKey = to(serverKey(account.immichServerUrl), account.apiKey) ?? account.apiKey;
		}
		const weather = out.General?.weatherApiKey;
		if (weather) out.General!.weatherApiKey = to(WEATHER, weather) ?? weather;
		return out;
	}
}
/** Where the weather key's placeholders are kept: a place no server address can name. */
const WEATHER = '\u0000weather';
