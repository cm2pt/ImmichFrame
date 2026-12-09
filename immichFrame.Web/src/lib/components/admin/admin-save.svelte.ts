import type { GeneralSettings, ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import type { AdminEditor } from './admin-editor.svelte';
import { normalize } from './admin-editor.svelte';
import { UNREACHABLE, accountLabel, peekLibrary } from './admin-library.svelte';
import { invalidFormats } from './format-presets';
import { weatherKeyRefused } from './weather-place.svelte';
import { changedKeys, letsGoOfKey, pairAccounts, saveWords, undoWords } from './admin-save-words';
import { keyRefused } from './account-messages';

/** How the server answered a save. */
export type PutResult =
	| { kind: 'saved'; warnings?: string[] }
	/** Changed somewhere else since this page loaded them; `theirs` is what the server holds now
	 * (when it could be read), so undoing Keep Mine brings it back. */
	| { kind: 'conflict'; theirs?: ServerSettings | null }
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
	/** A warning's save, in the words it has without the warning (where the warning is already
	 * on screen, as on the account's own page, this is said instead). */
	plain?: string;
}

/** Where the page meets the world: the server, and what's on screen. */
export interface SaveEnvironment {
	put(settings: ServerSettings, overwrite: boolean): Promise<PutResult>;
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
}

interface UndoEntry {
	/** The settings before the save (normalized), to go back to. */
	saved: string;
	/** Said instead of the change itself when undone ("Settings back to how they were"). */
	whole?: boolean;
}

// A failed save's bar already says "Not saved": its message doesn't say it again.
const COULD_NOT_SAVE = UNREACHABLE;
const SETTINGS_BACK = 'Settings back to how they were';

// The text fields typed in since they were last committed ('change': left, or Return). Only
// these hold a save: a field that merely has the focus (Tab landed in it) doesn't.
const typed = new WeakSet<EventTarget>();
let watching = false;
function watchTyping() {
	if (watching || typeof document === 'undefined') return;
	watching = true;
	document.addEventListener('input', (e) => e.target && typed.add(e.target), true);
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
export const modalInPage = () =>
	typeof document !== 'undefined' &&
	!!document.querySelector('[data-if-modal], [aria-modal="true"]');

/**
 * Saving, as System Settings does it: each change applies a moment after it's made (a text
 * field once it's left), one save at a time, and every save can be undone (⌘Z, or the toast's
 * Undo for the weighty ones).
 *
 * - One queue: a save (autosave, ⌘S, Lock, Undo, Keep Mine) waits for the one in flight, then
 *   sends only what is still unsaved. Two PUTs are never in flight, so each carries the version
 *   the last one got back.
 * - Undo pressed during a save waits for it, then undoes it.
 * - The undo history belongs to the document it was made on: replacing that from the server
 *   (Reload, signing in, a restore) clears it.
 * - "Changed somewhere else" stops saving: the alert asks; Cancel pauses saving until the next
 *   edit (the bar keeps Reload and Keep Mine at hand).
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
	/** The connection warnings the last save came back with. */
	warnings: string[] = $state([]);
	/** When the last save went through (0 before any). */
	savedAt = $state(0);
	toast: Toast | null = $state(null);
	/** How many saves can be undone. */
	undoDepth = $state(0);

	private readonly editor: AdminEditor;
	private readonly env: Required<SaveEnvironment>;
	private undoStack: UndoEntry[] = [];
	private timer: ReturnType<typeof setTimeout> | undefined;
	private queue: Promise<unknown> = Promise.resolve();
	private queuedSave: Promise<SaveOutcome> | null = null;
	private waitingUndos = 0;
	private waitingField: EventTarget | null = null;
	/** Said instead of the change for the next save ("Settings restored from the file"). */
	private note: string | null = null;
	/** What the server held when it answered "changed somewhere else" (normalized). */
	private theirs: string | null = null;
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
			blocked: () => editor.problems.length > 0 || invalidFormats.size > 0,
			typingIn: typingInPage,
			modalOpen: modalInPage,
			names: (accounts) => accounts.map((a, i) => accountLabel(a, i, peekLibrary(a))),
			weatherKeyRefused,
			...env
		};
	}

	/** Undo has something to do now, or will once the save in flight is back. */
	get canUndo() {
		return this.undoDepth > 0 || this.saving || this.editor.dirty;
	}

	/** An edit was made: save a moment after the last one. */
	edited() {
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
		if (this.signedOut) return;
		this.timer = setTimeout(() => this.autosave(force), ms);
	}

	/** Saves what's waiting unless something stops it: a field still being typed in (saved once
	 * left), an open sheet or alert (saved once closed), a problem, or the conflict. */
	async autosave(force = false): Promise<SaveOutcome | undefined> {
		const editor = this.editor;
		if (!editor.dirty || this.conflict !== 'none' || this.env.blocked()) return;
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
		await this.save();
		return !this.editor.dirty;
	}

	/** Queues a save; one waiting save serves every caller until it starts. */
	save(overwrite = false): Promise<SaveOutcome> {
		if (this.queuedSave && !overwrite) return this.queuedSave;
		const run = this.enqueue(() => {
			if (this.queuedSave === run) this.queuedSave = null;
			return this.send({ overwrite });
		});
		if (!overwrite) this.queuedSave = run;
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
				// The latest change isn't saved yet: dropping it is the undo.
				const from = editor.snapshot();
				editor.discard();
				this.show({ text: undoWords(from, JSON.parse(editor.saved), names) });
				return;
			}
			const last = this.undoStack.pop();
			this.undoDepth = this.undoStack.length;
			if (!last) return;
			const now = editor.saved;
			editor.load(JSON.parse(last.saved));
			editor.saved = now;
			const text = last.whole
				? SETTINGS_BACK
				: undoWords(JSON.parse(now), editor.snapshot(), names);
			await this.send({ undoText: text });
		});
	}

	/** The document was replaced from the server (Reload, signing in, a restore): what could be
	 * undone was made on the old one, and the old one's conflict no longer applies. */
	reset() {
		clearTimeout(this.timer);
		this.refused = null;
		this.signedOut = false;
		this.undoStack = [];
		this.undoDepth = 0;
		this.conflict = 'none';
		this.theirs = null;
		this.pausedAt = null;
		this.note = null;
		this.error = '';
		this.errorRetry = false;
		if (this.toast?.undo) this.toast = null;
		// A toast still waiting on an answer (a weather key's) belonged to the old document.
		this.toastId++;
	}

	/** A failed save's message goes once its edits are saved or set back. */
	private clearError() {
		this.error = '';
		this.errorRetry = false;
	}

	/** After restoring an older version from History (already loaded): Undo puts back `before`. */
	restored(before: string, text: string) {
		this.reset();
		// Going back would need a key the restore let go of: no Undo then (see letsGoOfKey).
		const undoable = !letsGoOfKey(JSON.parse(before), this.editor.snapshot());
		if (undoable) this.undoStack.push({ saved: before, whole: true });
		this.undoDepth = this.undoStack.length;
		this.show({ text, undo: undoable });
	}

	/** The next save is announced with this instead of its changes (a restore from a file). */
	noteNext(text: string) {
		this.note = text;
	}

	/** The answer to "Settings changed somewhere else". Reload is the page's (it loads them). */
	keepMine() {
		this.conflict = 'none';
		this.pausedAt = null;
		return this.save(true);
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
		overwrite = false,
		undoText
	}: {
		overwrite?: boolean;
		undoText?: string;
	}): Promise<SaveOutcome> {
		const editor = this.editor;
		if (!editor.dirty) return 'saved';
		if (this.signedOut) return 'signed-out';
		// Refused as it is: sent again once it changes (Try Again is for failures, not refusals).
		if (normalize(editor.settings) === this.refused) return 'failed';
		if (this.env.blocked()) return 'invalid';
		if (this.conflict !== 'none' && !overwrite) return 'conflict';
		// Keep Mine replaces their version: undoing it brings theirs back, not this page's old one.
		const before = overwrite && this.theirs ? this.theirs : editor.saved;
		const sent = editor.snapshot();
		const from = JSON.parse(before) as ServerSettings;
		const note = this.note;
		this.note = null;
		const words = note
			? { text: note, weighty: true }
			: overwrite
				? { text: 'Kept your changes', weighty: true }
				: saveWords(from, sent, this.env.names);
		const dropsKey = letsGoOfKey(from, sent);
		// The accounts whose connection this save changed: only their warnings belong in its toast
		// (the status card already says when another account can't connect). Accounts are matched
		// by who they are, so removing one doesn't make the ones after it look reconnected.
		const names = this.env.names(sent.Accounts ?? []);
		const old = JSON.parse(normalize(from)) as ServerSettings;
		const now = JSON.parse(normalize(sent)) as ServerSettings;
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
		let result: PutResult;
		try {
			result = await this.env.put(sent, overwrite);
		} catch {
			result = { kind: 'failed', message: COULD_NOT_SAVE };
		} finally {
			this.saving = false;
		}

		if (result.kind === 'conflict') {
			this.conflict = 'asking';
			this.theirs = result.theirs ? normalize(result.theirs) : null;
			if (note) this.note = note;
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
			if (note) this.note = note;
			// No toast: the edits are still unsaved, so the bar says it (see Toast.tone).
			this.toast = null;
			return 'failed';
		}

		editor.markSaved(sent);
		this.refused = null;
		this.clearError();
		this.savedAt = Date.now();
		this.warnings = result.warnings ?? [];
		this.theirs = null;
		// A key the server let go of can't come back from here (nor can any older save, which
		// would send it): no Undo for this one or those before it.
		if (dropsKey) this.undoStack = [];
		else if (!undoText) this.undoStack.push({ saved: before, whole: !!note });
		this.undoDepth = this.undoStack.length;

		// A warning names its accounts first ("Family and Grandma: Can’t connect…").
		const whose = (w: string) => w.slice(0, Math.max(0, w.indexOf(': '))).split(/, | and /);
		const own = this.warnings.filter((w) => reconnected.some((n) => n && whose(w).includes(n)));
		// A refused key is fixed by entering it again, not by Undo.
		const refusedKey = own.some(keyRefused);
		const undoable = !undoText && !dropsKey && !refusedKey;
		const announce = () => {
			if (own.length)
				this.show({
					text: own.join(' '),
					tone: 'warn',
					undo: undoable,
					// A refused key isn't a success to announce: the row says Not Accepted.
					plain: refusedKey
						? undefined
						: (undoText ?? (words.weighty || dropsKey ? words.text : undefined))
				});
			else if (undoText) this.show({ text: undoText });
			else if (words.weighty || dropsKey) this.show({ text: words.text, undo: undoable });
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
			!undoText &&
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
