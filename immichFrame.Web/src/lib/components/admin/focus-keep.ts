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

/** What to focus first in a sheet: the element with this id, or, for a row that holds a field
 * (a FieldRow carries the id on its row), the first field or control inside it. */
export function initialFocusIn(doc: FocusDocument, id: string): HTMLElement | null {
	const el = doc.getElementById(id);
	if (!el) return null;
	if (el.matches('input, select, textarea, button, [tabindex]')) return el;
	return el.querySelector<HTMLElement>('input, select, textarea') ?? el.querySelector(CONTROLS);
}
