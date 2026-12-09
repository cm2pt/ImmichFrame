import { describe, expect, it } from 'vitest';
import { asDocument, asElement, FakeDocument, FakeElement } from './fake-dom';
import {
	findMarked,
	firstShown,
	focusLost,
	initialFocusIn,
	markFocus,
	restoreFocus,
	type FocusDocument
} from './focus-keep';

const el = (tag: string, attrs: Record<string, string> = {}, children: FakeElement[] = []) =>
	new FakeElement(tag, attrs, children);
const progressRow = () =>
	el('div', { 'data-setting': 'Progress bar' }, [
		el('p', { text: 'Progress bar' }),
		el('button', { role: 'switch', 'aria-label': 'Progress bar' })
	]);
const title = () => el('h1', { 'data-page-title': '', tabindex: '-1', text: 'Clock & Captions' });

describe('keeping focus when the page re-renders', () => {
	// REGRESSION: ⌘Z with focus on the Progress bar switch re-rendered the page and left focus on
	// <body>: VoiceOver's cursor jumped to the top and Tab started again at Search.
	it('puts focus back on the same switch after an undo replaces it', () => {
		const before = progressRow();
		const doc = new FakeDocument(title(), before);
		const sw = before.querySelector('[role=switch]')!;
		sw.focus();
		const mark = markFocus(asElement(sw), asElement(doc.body));
		// The undo re-renders the page: the old switch goes, a new one takes its place.
		doc.remove(before);
		const after = doc.add(progressRow());
		doc.activeElement = doc.body;
		const focused = restoreFocus(mark, asDocument<FocusDocument>(doc));
		expect(focused).toBe(after.querySelector('[role=switch]'));
		expect(doc.activeElement).toBe(after.querySelector('[role=switch]'));
	});

	// REGRESSION: Undo in the toast after a History restore removed the toast's button and left
	// focus on <body>.
	it('falls back to the page title when the control is gone for good', () => {
		const toast = el('div', {}, [el('button', { text: 'Undo' })]);
		const heading = title();
		const doc = new FakeDocument(heading, toast);
		const undo = toast.querySelector('button')!;
		undo.focus();
		const mark = markFocus(asElement(undo), asElement(doc.body));
		doc.remove(toast);
		expect(restoreFocus(mark, asDocument<FocusDocument>(doc))).toBe(heading);
		expect(doc.activeElement).toBe(heading);
	});

	it('leaves focus alone when it is still on something', () => {
		const field = el('input', { id: 'name' });
		const doc = new FakeDocument(title(), field);
		field.focus();
		expect(restoreFocus(null, asDocument<FocusDocument>(doc))).toBeNull();
		expect(doc.activeElement).toBe(field);
	});

	it('counts focus inside an element on its way out (inert) as lost', () => {
		const leaving = el('div', { inert: '' }, [el('button', { text: 'Undo' })]);
		const doc = new FakeDocument(leaving);
		const button = asElement(leaving.querySelector('button'));
		expect(focusLost(button, asElement(doc.body))).toBe(true);
		expect(focusLost(asElement(doc.body), asElement(doc.body))).toBe(true);
		expect(focusLost(null, null)).toBe(true);
	});

	it('finds a control by its id first, and skips rows that are hidden', () => {
		const hidden = progressRow();
		hidden.visible = false;
		const shownRow = progressRow();
		const doc = new FakeDocument(hidden, shownRow, el('button', { id: 'secret-new' }));
		const doc2 = asDocument<FocusDocument>(doc);
		const mark = { id: null, row: 'Progress bar', name: 'Progress bar', role: 'switch' };
		expect(findMarked(mark, doc2)).toBe(shownRow.querySelector('[role=switch]'));
		expect(findMarked({ ...mark, id: 'secret-new' }, doc2)).toBe(doc.getElementById('secret-new'));
	});

	it('marks nothing for <body>', () => {
		const doc = new FakeDocument();
		expect(markFocus(asElement(doc.body), asElement(doc.body))).toBeNull();
	});
});

describe('firstShown', () => {
	// REGRESSION: Turn Off Secret… removed its own button, so when the alert closed focus fell to
	// <body>; Create Secret… takes its place.
	it('names what took the opener’s place when the opener is gone', () => {
		const doc = new FakeDocument(el('button', { id: 'secret-new', text: 'Create Secret…' }));
		expect(firstShown(asDocument<FocusDocument>(doc), 'secret-off', 'secret-new')).toBe(
			doc.getElementById('secret-new')
		);
	});

	it('prefers the opener while it is still there', () => {
		const doc = new FakeDocument(
			el('button', { id: 'secret-new' }),
			el('button', { id: 'secret-off' })
		);
		expect(firstShown(asDocument<FocusDocument>(doc), 'secret-off', 'secret-new')).toBe(
			doc.getElementById('secret-off')
		);
		expect(firstShown(asDocument<FocusDocument>(doc), null, 'nothing')).toBeNull();
	});
});

describe('initialFocusIn', () => {
	// REGRESSION: the weather Location sheet focused the sheet itself, so typing “Lisbon” went
	// nowhere; a search sheet focuses its field.
	it('finds the field inside a row that carries the id', () => {
		const field = el('input');
		const doc = new FakeDocument(el('div', { id: 'place-search' }, [el('label'), field]));
		expect(initialFocusIn(asDocument<FocusDocument>(doc), 'place-search')).toBe(field);
	});

	it('takes the element itself when it can be focused', () => {
		const doc = new FakeDocument(el('input', { id: 'q' }));
		expect(initialFocusIn(asDocument<FocusDocument>(doc), 'q')).toBe(doc.getElementById('q'));
		expect(initialFocusIn(asDocument<FocusDocument>(doc), 'none')).toBeNull();
	});
});
