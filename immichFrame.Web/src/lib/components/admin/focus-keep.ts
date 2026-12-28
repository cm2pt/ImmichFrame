/**
 * Keeping keyboard and VoiceOver focus on something when an action re-renders or removes the
 * control that had it. An undo or a revert replaces the page's controls with new ones, and a
 * Turn Off removes its own button: browsers then drop focus to <body>, VoiceOver's cursor jumps
 * to the top of the page, and the next Tab starts again at the search field.
 */

/** The parts of a document these helpers read (a stand-in in tests). */
export type FocusDocument = Pick<Document, 'getElementById' | 'querySelectorAll'> & {
	readonly activeElement: Element | null;
	readonly body: HTMLElement | null;
};

const CONTROLS =
	'button, [href], input, select, textarea, [tabindex], [role=switch], [role=radio], [role=slider]';

/** What a focused control is, so the same control can be found again once it's re-rendered. */
export interface FocusMark {
	id: string | null;
	/** The settings row it sits in (its data-setting), if any. */
	row: string | null;
	/** Its accessible name, as far as it can be read: its aria-label, else its text. */
	name: string;
	role: string | null;
}

const nameOf = (el: Element) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
// On screen, and not inside something on its way out (inert can't take focus).
const shown = (el: Element) => el.getClientRects().length > 0 && !el.closest('[inert]');
const usable = (el: Element) =>
	shown(el) && !el.hasAttribute('disabled') && el.getAttribute('tabindex') !== '-1';
/** Focuses `el` and says whether focus actually went there (a browser ignores the call for
 * something it can't focus). */
function moveFocus(el: HTMLElement | null, doc: FocusDocument): HTMLElement | null {
	el?.focus({ preventScroll: true });
	return el && doc.activeElement === el ? el : null;
}
// For an attribute selector's quoted value (CSS.escape isn't there outside a browser).
const quoted = (value: string) => `"${value.replace(/["\\]/g, '\\$&')}"`;

/** Focus is on nothing a keyboard user can act from: nothing, <body>, a control no longer in the
 * page, or one inside something on its way out (an element leaving with a transition is inert). */
export function focusLost(active: Element | null, body: Element | null): boolean {
	return !active || active === body || !active.isConnected || !!active.closest('[inert]');
}

/** Describes the focused element, to find its replacement later; null for <body> or nothing. */
export function markFocus(el: Element | null, body: Element | null): FocusMark | null {
	if (!el || el === body) return null;
	return {
		id: el.id || null,
		row: el.closest('[data-setting]')?.getAttribute('data-setting') ?? null,
		name: nameOf(el),
		role: el.getAttribute('role')
	};
}

/** The control a mark describes, as the page is now: the element with its id, else the control
 * with the same role and name in the same settings row, else that row's first usable control. */
export function findMarked(mark: FocusMark, doc: FocusDocument): HTMLElement | null {
	if (mark.id) {
		const el = doc.getElementById(mark.id);
		if (el && shown(el)) return el;
	}
	if (!mark.row) return null;
	for (const row of doc.querySelectorAll<HTMLElement>(`[data-setting=${quoted(mark.row)}]`)) {
		if (!shown(row)) continue;
		const controls = [...row.querySelectorAll<HTMLElement>(CONTROLS)].filter(usable);
		const same = controls.find(
			(c) => c.getAttribute('role') === mark.role && nameOf(c) === mark.name
		);
		if (same ?? controls[0]) return same ?? controls[0];
	}
	return null;
}

/** The large title of the screen on show (the Mac and the phone layouts each have one). */
export function pageTitle(doc: FocusDocument): HTMLElement | null {
	return [...doc.querySelectorAll<HTMLElement>('[data-page-title]')].find(shown) ?? null;
}

/**
 * After the page has re-rendered: when focus has fallen to nothing, puts it on the control the
 * mark describes, else on the page title. Returns the element it focused, if any.
 */
export function restoreFocus(mark: FocusMark | null, doc: FocusDocument): HTMLElement | null {
	if (!focusLost(doc.activeElement, doc.body)) return null;
	return focusMarked(mark, doc);
}

/** Puts focus on the control the mark describes, else (it's gone) on the page title, wherever
 * focus is now: after an undo, focus goes back to the control the change came from. */
export function focusMarked(mark: FocusMark | null, doc: FocusDocument): HTMLElement | null {
	const marked = mark && findMarked(mark, doc);
	return (marked && moveFocus(marked, doc)) || moveFocus(pageTitle(doc), doc);
}

/** The first of these elements (by id) that is on screen: for a modal whose action replaced the
 * button that opened it, so focus goes to what took its place. */
export function firstShown(doc: FocusDocument, ...ids: (string | null | undefined)[]) {
	for (const id of ids) {
		const el = id ? doc.getElementById(id) : null;
		if (el?.isConnected && shown(el)) return el;
	}
	return null;
}

/** Where focus goes back to when a sheet closes: the control that opened it, else (its action
 * took the page elsewhere: Add with a second account opens that account) the title of the
 * screen now on show, as on landing on any screen. */
export function openerOrTitle(doc: FocusDocument, id: string): HTMLElement | null {
	return firstShown(doc, id) ?? pageTitle(doc);
}

/** What to focus first in a sheet: the element with this id, or, for a row that holds a field
 * (a FieldRow carries the id on its row), the first field or control inside it. */
export function initialFocusIn(doc: FocusDocument, id: string): HTMLElement | null {
	const el = doc.getElementById(id);
	if (!el) return null;
	if (el.matches('input, select, textarea, button, [tabindex]')) return el;
	return el.querySelector<HTMLElement>('input, select, textarea') ?? el.querySelector(CONTROLS);
}

/** Where a search result looks for its control: a group in its first row, as an arrow key would
 * change a choice further down; a row in itself, also when it holds another one. */
export function rowToLandOn(target: HTMLElement): HTMLElement {
	return (
		(target.matches('section') && target.querySelector<HTMLElement>('[data-setting]')) || target
	);
}

/** An undo or Revert under way: where focus goes after it, and what had focus as it began. */
export interface Undoing {
	to: FocusMark | null;
	from: Element | null;
}

/** What settle() returns while a sheet or an alert keeps the page from taking focus. */
export const WAITING = 'waiting';

// Focus on these isn't where a change comes from: a sheet, an alert or a popover (its opener
// is), the save bar and the toast, and the page title (where focus waits during an undo).
const OFF_PAGE =
	'[role=dialog], [role=alertdialog], .if-savebar, .if-savebar-toast, [data-page-title]';

/**
 * Where focus goes when the document is replaced. After an undo (⌘Z, or the toast's Undo) or
 * Revert, to the control the change came from (Turn Off Secret…, the Webhook field); after any
 * other replacement, back to the control that had focus, in its new form; when that control is
 * gone, to the page title.
 */
export class FocusKeeper {
	private readonly doc: () => FocusDocument;
	/** The page control the keyboard was last on. */
	private page: FocusMark | null = null;
	/** Where the latest edit came from. */
	private edit: FocusMark | null = null;
	/** Where each save that can be undone came from, oldest first. */
	private origins: (FocusMark | null)[] = [];
	/** Where the change the save bar is about came from, while the bar is up. */
	private bar: FocusMark | null = null;
	private before: FocusMark | null = null;
	/** A replacement is still to settle. */
	private unsettled = false;
	/** It came while a sheet or an alert was open (Reload in “Settings changed somewhere
	 * else”): the page had no focus to keep, and gets some once the alert is gone. */
	private behindModal = false;
	/** Set by an undo or Revert: where focus goes once the page has re-rendered, and what had
	 * focus when it started. */
	private next: Undoing | null = null;

	constructor(doc: () => FocusDocument) {
		this.doc = doc;
	}

	/** Focus moved to `el` (a focusin anywhere in the document). */
	focused(el: Element) {
		if (!el.closest(OFF_PAGE)) this.page = markFocus(el, this.doc().body);
	}
	/** Something was pressed (a pointerdown): Safari doesn't focus a clicked button, so focusin
	 * doesn't say which control a change came from. */
	pressed(target: Element) {
		const control = target.closest(CONTROLS);
		if (control) this.focused(control);
	}
	/** An edit was made: it came from the control the keyboard was last on. */
	edited() {
		this.edit = this.page;
	}
	/** How many saves can be undone now (a save adds one, an undo takes one). */
	undoable(depth: number) {
		this.origins =
			depth > this.origins.length
				? [...this.origins, ...Array<FocusMark | null>(depth - this.origins.length).fill(this.edit)]
				: this.origins.slice(0, depth);
	}
	/** The save bar came up, or went. */
	barShown(shown: boolean) {
		this.bar = shown ? (this.bar ?? this.page) : null;
	}
	/** An undo is about to run: of the edits not saved yet (`unsaved`), else of the last save.
	 * Returns it, for undone() once it has run. */
	undoing(unsaved: boolean): Undoing {
		return (this.next = {
			to: unsaved ? this.edit : (this.origins.at(-1) ?? null),
			from: this.doc().activeElement
		});
	}
	/** The undo has run; `replaced` says whether it put anything back (one that asks about a
	 * conflict first, or finds nothing to undo, doesn't, and then moves no focus later). */
	undone(undo: Undoing, replaced: boolean) {
		if (!replaced && this.next === undo) this.next = null;
	}
	/** Revert is about to put back the saved settings. */
	reverting() {
		this.next = { to: this.bar ?? this.edit, from: this.doc().activeElement };
	}
	/** The document is being replaced, before the page re-renders. Replaced from elsewhere (a
	 * restore, Reload), it brings no changes of this page's to go back to. */
	replacing(depth: number) {
		const doc = this.doc();
		// Replaced again before settling (Reload puts theirs back, then loads the server's): what
		// had focus is what had it before the first.
		if (!this.unsettled) this.before = markFocus(doc.activeElement, doc.body);
		this.unsettled = true;
		if (!this.next) this.origins = Array<FocusMark | null>(depth).fill(null);
	}
	/** Once the page has re-rendered: puts focus where it belongs, and returns that element.
	 * While a sheet or an alert is open the page is inert and can't take focus: it returns
	 * WAITING, and is asked again. */
	settle(): HTMLElement | null | typeof WAITING {
		const doc = this.doc();
		if (doc.querySelectorAll('[data-if-modal]').length) {
			this.behindModal = true;
			return WAITING;
		}
		const behindModal = this.behindModal;
		this.unsettled = this.behindModal = false;
		const next = this.next;
		this.next = null;
		if (next?.to) {
			// Moved on while the undo ran (Tab, a click): focus stays where it was put.
			const active = doc.activeElement;
			if (!focusLost(active, doc.body) && active !== next.from) return null;
			return focusMarked(next.to, doc);
		}
		// Safari doesn't focus a tapped button, so a tapped Reload leaves nothing marked: the
		// page title takes focus then, as after Revert.
		return this.before || next || behindModal ? restoreFocus(this.before, doc) : null;
	}
}
