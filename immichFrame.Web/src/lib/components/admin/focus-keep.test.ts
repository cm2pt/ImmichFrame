import { describe, expect, it } from 'vitest';
import { asDocument, asElement, FakeDocument, FakeElement } from './fake-dom';
import {
	findMarked,
	firstShown,
	focusMarked,
	FocusKeeper,
	focusLost,
	initialFocusIn,
	markFocus,
	openerOrTitle,
	restoreFocus,
	rowToLandOn,
	type FocusDocument,
	WAITING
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

	it('tells two controls in one row apart by role and name', () => {
		// The Secret row has Show and Copy: focus on Copy comes back to Copy, not to Show.
		const secretRow = () =>
			el('div', { 'data-setting': 'Secret' }, [
				el('button', { text: 'Show' }),
				el('button', { text: 'Copy' })
			]);
		const doc = new FakeDocument(secretRow());
		const mark = { id: null, row: 'Secret', name: 'Copy', role: null };
		expect(findMarked(mark, asDocument<FocusDocument>(doc))?.textContent).toBe('Copy');
		expect(findMarked({ ...mark, name: 'Gone' }, asDocument<FocusDocument>(doc))?.textContent).toBe(
			'Show'
		);
	});

	it('passes over controls inside something on its way out (inert)', () => {
		const leaving = progressRow();
		leaving.setAttribute('inert', '');
		const staying = progressRow();
		const doc = new FakeDocument(
			leaving,
			staying,
			el('div', { inert: '' }, [el('button', { id: 'x' })])
		);
		const doc2 = asDocument<FocusDocument>(doc);
		const mark = { id: null, row: 'Progress bar', name: 'Progress bar', role: 'switch' };
		expect(findMarked(mark, doc2)).toBe(staying.querySelector('[role=switch]'));
		expect(findMarked({ ...mark, id: 'x', row: null }, doc2)).toBeNull();
		expect(firstShown(doc2, 'x')).toBeNull();
	});

	it('reports nothing focused when the browser ignored the call', () => {
		// A title without tabindex can't take focus: the helper says so rather than claim it.
		const doc = new FakeDocument(el('h1', { 'data-page-title': '', text: 'Advanced' }));
		expect(restoreFocus(null, asDocument<FocusDocument>(doc))).toBeNull();
		expect(doc.activeElement).toBe(doc.body);
	});

	// REGRESSION: Undo of Turn Off Secret (in the toast, or ⌘Z) left focus on the page title, or
	// on Create New Secret…, rather than on Turn Off Secret…, where the change came from.
	it('moves focus to where the change came from, even off a control still on the page', () => {
		const off = el('button', { id: 'secret-off', text: 'Turn Off Secret…' });
		const create = el('button', { id: 'secret-new', text: 'Create New Secret…' });
		const doc = new FakeDocument(title(), create, off);
		create.focus();
		const mark = { id: 'secret-off', row: null, name: 'Turn Off Secret…', role: null };
		expect(focusMarked(mark, asDocument<FocusDocument>(doc))).toBe(off);
		expect(doc.activeElement).toBe(off);
		doc.remove(off);
		expect(focusMarked(mark, asDocument<FocusDocument>(doc))).toBe(doc.querySelectorAll('h1')[0]);
	});

	it('marks nothing for <body>', () => {
		const doc = new FakeDocument();
		expect(markFocus(asElement(doc.body), asElement(doc.body))).toBeNull();
	});
});

describe('openerOrTitle', () => {
	// REGRESSION: Add with a second account opens that account, so the button that opened the
	// sheet was gone and focus fell to <body>.
	it('goes back to what opened the sheet, or to the title once that’s gone', () => {
		const add = el('button', { id: 'photos-add-account' });
		const heading = title();
		const doc = new FakeDocument(heading, add);
		expect(openerOrTitle(asDocument<FocusDocument>(doc), 'photos-add-account')).toBe(add);
		doc.remove(add);
		expect(openerOrTitle(asDocument<FocusDocument>(doc), 'photos-add-account')).toBe(heading);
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
	// REGRESSION: the weather Location sheet focused the sheet itself, so typing “Montreal” went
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

describe('the stand-in DOM', () => {
	it('refuses selectors it would only half understand', () => {
		const doc = new FakeDocument(el('button'));
		expect(() => doc.querySelectorAll('button:not([disabled])')).toThrow();
		expect(() => doc.querySelectorAll('[aria-label="a, b"]')).toThrow();
		expect(() => doc.querySelectorAll('div button')).toThrow();
	});

	it('focuses only what a browser would', () => {
		const text = el('p', { text: 'Note' });
		const inert = el('div', { inert: '' }, [el('button')]);
		const off = el('button', { disabled: '' });
		const doc = new FakeDocument(text, inert, off);
		for (const target of [text, inert.querySelector('button')!, off]) {
			target.focus();
			expect(doc.activeElement).toBe(doc.body);
		}
	});
});

describe('FocusKeeper: focus after an undo or Revert', () => {
	const securityCard = (secret: boolean) =>
		el(
			'div',
			{},
			secret
				? [
						el('button', { id: 'secret-new', text: 'Create New Secret…' }),
						el('button', { id: 'secret-off', text: 'Turn Off Secret…' })
					]
				: [el('button', { id: 'secret-new', text: 'Create Secret…' })]
		);
	const keeperFor = (doc: FakeDocument) => new FocusKeeper(() => asDocument<FocusDocument>(doc));
	const focusOn = (keeper: FocusKeeper, target: FakeElement) => {
		target.focus();
		keeper.focused(asElement(target));
	};

	// REGRESSION: after Turn Off Secret, ⌘Z (or the toast's Undo) put focus on Create New Secret…
	// or the page title, not back on Turn Off Secret…, where the change came from.
	it('brings focus back to the control a saved change came from', () => {
		let card = securityCard(true);
		const doc = new FakeDocument(title(), card);
		const keeper = keeperFor(doc);
		focusOn(keeper, card.querySelector('[id=secret-off]')!);
		// The alert's own button has focus while the change is made: not where it came from.
		const alert = doc.add(el('div', { role: 'alertdialog' }, [el('button', { text: 'Turn Off' })]));
		focusOn(keeper, alert.querySelector('button')!);
		keeper.edited();
		doc.remove(alert);
		doc.remove(card);
		card = doc.add(securityCard(false));
		focusOn(keeper, card.querySelector('[id=secret-new]')!);
		keeper.undoable(1);
		// ⌘Z: the old document comes back and the page re-renders.
		keeper.undoing(false);
		keeper.undoable(0);
		keeper.replacing(0);
		doc.remove(card);
		card = doc.add(securityCard(true));
		expect(keeper.settle()).toBe(card.querySelector('[id=secret-off]'));
		expect(doc.activeElement).toBe(card.querySelector('[id=secret-off]'));
	});

	// REGRESSION: Revert left focus on the page title, not on the Webhook field it set back.
	it('brings focus back to the setting the save bar was about after Revert', () => {
		const webhookRow = () =>
			el('div', { 'data-setting': 'Webhook' }, [el('label', { text: 'Webhook' }), el('input')]);
		let row = webhookRow();
		const heading = title();
		const doc = new FakeDocument(heading, row, el('button', { text: 'Clear Cache' }));
		const keeper = keeperFor(doc);
		focusOn(keeper, row.querySelector('input')!);
		keeper.edited();
		keeper.barShown(true);
		// The keyboard moves on, then to the bar's Revert (the bar isn't on the page).
		focusOn(keeper, doc.querySelectorAll('button')[0]);
		const bar = doc.add(el('div', { class: 'if-savebar' }, [el('button', { text: 'Revert' })]));
		focusOn(keeper, bar.querySelector('button')!);
		heading.focus();
		keeper.reverting();
		keeper.replacing(0);
		doc.remove(row);
		row = doc.add(webhookRow());
		expect(keeper.settle()).toBe(row.querySelector('input'));
	});

	it('goes to the page title when the change’s control is gone, or came from elsewhere', () => {
		const heading = title();
		const doc = new FakeDocument(heading);
		const keeper = keeperFor(doc);
		// A restore from History: the document is replaced from elsewhere, with one Undo.
		keeper.replacing(1);
		keeper.settle();
		keeper.undoing(false);
		keeper.replacing(0);
		expect(keeper.settle()).toBe(heading);
	});

	// The secret card's page with focus on Turn Off Secret…, and a Clear Cache button elsewhere:
	// one saved change (Turn Off) that can be undone.
	const afterTurnOff = () => {
		const heading = title();
		let card = securityCard(true);
		const other = el('button', { text: 'Clear Cache' });
		const doc = new FakeDocument(heading, card, other);
		const keeper = keeperFor(doc);
		focusOn(keeper, card.querySelector('[id=secret-off]')!);
		keeper.edited();
		doc.remove(card);
		card = doc.add(securityCard(false));
		keeper.undoable(1);
		const rerender = () => {
			doc.remove(card);
			card = doc.add(securityCard(true));
			return card;
		};
		return { doc, keeper, heading, other, rerender };
	};

	// REGRESSION: an undo that put nothing back (it asked about a conflict first) left its target
	// set, and the next replacement (Reload) moved focus there from wherever it was.
	it('forgets an undo that replaced nothing', () => {
		const { doc, keeper, other, rerender } = afterTurnOff();
		focusOn(keeper, other);
		keeper.undone(keeper.undoing(false), false);
		keeper.replacing(1);
		rerender();
		expect(keeper.settle()).toBeNull();
		expect(doc.activeElement).toBe(other);
	});

	it('keeps an undo that replaced something, and the latest of two', () => {
		const { keeper, heading, rerender } = afterTurnOff();
		heading.focus();
		const first = keeper.undoing(false);
		const second = keeper.undoing(false);
		keeper.undone(first, false);
		keeper.undone(second, true);
		keeper.undoable(0);
		keeper.replacing(0);
		const card = rerender();
		expect(keeper.settle()).toBe(card.querySelector('[id=secret-off]'));
	});

	// REGRESSION: focus moved to the undo's control even when the keyboard had moved on while
	// the undo ran.
	it('leaves focus where it was put while the undo ran', () => {
		const { doc, keeper, heading, other, rerender } = afterTurnOff();
		heading.focus();
		keeper.undoing(false);
		focusOn(keeper, other);
		keeper.undoable(0);
		keeper.replacing(0);
		rerender();
		expect(keeper.settle()).toBeNull();
		expect(doc.activeElement).toBe(other);
	});

	// REGRESSION: Safari doesn't focus a clicked button, so focusin never named the control a
	// change came from, and the toast's Undo put focus on the page title.
	it('takes a pressed control as where a change comes from, though it took no focus', () => {
		const heading = title();
		let card = securityCard(true);
		const doc = new FakeDocument(heading, card);
		const keeper = keeperFor(doc);
		const off = card.querySelector('[id=secret-off]')!;
		off.append(el('span', { text: 'Turn Off Secret…' }));
		keeper.pressed(asElement(off.querySelector('span')));
		keeper.pressed(asElement(heading));
		keeper.edited();
		doc.remove(card);
		card = doc.add(securityCard(false));
		keeper.undoable(1);
		heading.focus();
		keeper.undoing(false);
		keeper.undoable(0);
		keeper.replacing(0);
		doc.remove(card);
		card = doc.add(securityCard(true));
		expect(keeper.settle()).toBe(card.querySelector('[id=secret-off]'));
	});

	// REGRESSION: Reload in “Settings changed somewhere else” settled focus while the alert still
	// kept the page inert, and focus stayed on <body>.
	it('waits for an open alert to close, then settles', () => {
		const { doc, keeper, heading } = afterTurnOff();
		const alert = doc.add(
			el('div', { role: 'alertdialog', 'data-if-modal': '' }, [el('button', { text: 'Reload' })])
		);
		alert.querySelector('button')!.focus();
		keeper.replacing(0);
		expect(keeper.settle()).toBe(WAITING);
		doc.remove(alert);
		expect(keeper.settle()).toBe(heading);
	});

	// REGRESSION: Reload replaces the document twice (theirs, then the server's); the second time
	// focus had already fallen to <body>, so the keeper forgot it had been on the alert's button
	// and left it there.
	it('settles a Reload that replaces the document twice on the page title', () => {
		const { doc, keeper, heading } = afterTurnOff();
		const alert = doc.add(
			el('div', { role: 'alertdialog', 'data-if-modal': '' }, [el('button', { text: 'Reload' })])
		);
		alert.querySelector('button')!.focus();
		keeper.replacing(0);
		expect(keeper.settle()).toBe(WAITING);
		doc.remove(alert);
		doc.activeElement = doc.body;
		keeper.replacing(0);
		expect(keeper.settle()).toBe(heading);
	});

	// REGRESSION: on an iPhone, a tapped Reload took no focus (Safari doesn't focus a tapped
	// button), so nothing was marked and focus stayed on <body> once the alert went.
	it('puts focus on the page title after a Reload tapped in an alert', () => {
		const { doc, keeper, heading } = afterTurnOff();
		const alert = doc.add(
			el('div', { role: 'alertdialog', 'data-if-modal': '' }, [el('button', { text: 'Reload' })])
		);
		doc.activeElement = doc.body;
		keeper.replacing(0);
		expect(keeper.settle()).toBe(WAITING);
		doc.remove(alert);
		keeper.replacing(0);
		expect(keeper.settle()).toBe(heading);
		// The next replacement with nothing focused and no alert takes nothing again.
		doc.activeElement = doc.body;
		keeper.replacing(0);
		expect(keeper.settle()).toBeNull();
	});

	it('marks focus afresh for each replacement once the last one has settled', () => {
		const field = (name: string) =>
			el('div', { 'data-setting': name }, [el('label', { text: name }), el('input')]);
		const doc = new FakeDocument(title(), field('Webhook'), field('Weather'));
		const keeper = keeperFor(doc);
		const fresh = () => doc.querySelectorAll('input');
		fresh()[0].focus();
		keeper.replacing(0);
		keeper.settle();
		fresh()[1].focus();
		keeper.replacing(0);
		const [webhook, weather] = doc.querySelectorAll('[data-setting]');
		doc.remove(webhook);
		doc.remove(weather);
		doc.add(field('Webhook'));
		doc.add(field('Weather'));
		expect(keeper.settle()).toBe(fresh()[1]);
	});

	it('keeps the first place the save bar was about, and Revert goes there over the last edit', () => {
		const field = (name: string) =>
			el('div', { 'data-setting': name }, [el('label', { text: name }), el('input')]);
		const heading = title();
		const doc = new FakeDocument(heading, field('Webhook'), field('Weather'));
		const keeper = keeperFor(doc);
		const [webhook, weather] = doc.querySelectorAll('input');
		focusOn(keeper, webhook);
		keeper.edited();
		keeper.barShown(true);
		focusOn(keeper, weather);
		keeper.edited();
		keeper.barShown(true);
		heading.focus();
		keeper.reverting();
		keeper.replacing(0);
		expect(keeper.settle()).toBe(webhook);
	});

	it('undoes two saves in turn, each back to where it came from', () => {
		const field = (name: string) =>
			el('div', { 'data-setting': name }, [el('label', { text: name }), el('input')]);
		const heading = title();
		const doc = new FakeDocument(heading, field('Webhook'), field('Weather'));
		const keeper = keeperFor(doc);
		const [webhook, weather] = doc.querySelectorAll('input');
		focusOn(keeper, webhook);
		keeper.edited();
		keeper.undoable(1);
		focusOn(keeper, weather);
		keeper.edited();
		keeper.undoable(2);
		for (const [depth, to] of [
			[1, weather],
			[0, webhook]
		] as const) {
			heading.focus();
			keeper.undoing(false);
			keeper.undoable(depth);
			keeper.replacing(depth);
			expect(keeper.settle()).toBe(to);
		}
	});

	it('forgets where saves came from once the document is replaced from elsewhere', () => {
		const field = el('div', { 'data-setting': 'Webhook' }, [el('input')]);
		const heading = title();
		const doc = new FakeDocument(heading, field);
		const keeper = keeperFor(doc);
		focusOn(keeper, field.querySelector('input')!);
		keeper.edited();
		keeper.undoable(1);
		// A restore from History: still one Undo, but of the restore, which came from nowhere here.
		keeper.replacing(1);
		keeper.settle();
		heading.focus();
		keeper.undoing(false);
		keeper.replacing(0);
		expect(keeper.settle()).toBeNull();
		expect(doc.activeElement).toBe(heading);
	});

	it('takes nothing on the first render, with nothing focused before', () => {
		const doc = new FakeDocument(title());
		const keeper = keeperFor(doc);
		keeper.replacing(0);
		expect(keeper.settle()).toBeNull();
		expect(doc.activeElement).toBe(doc.body);
	});
});

describe('where a search lands', () => {
	const row = (title: string, children: FakeElement[] = []) =>
		el('div', { 'data-setting': title }, [el('button', { 'aria-label': title }), ...children]);

	// REGRESSION: a search for Weather put the focus on °C, where an arrow key saved °F.
	it('in a group, on its first row', () => {
		const key = row('API key');
		const weather = el('section', { 'aria-label': 'Weather' }, [key, row('Units')]);
		expect(rowToLandOn(asElement(weather))).toBe(key);
	});

	it('on a row itself, also with another row inside', () => {
		const cache = row('Keep images on disk', [row('Download again after')]);
		expect(rowToLandOn(asElement(cache))).toBe(cache);
	});

	it('on a group without rows itself', () => {
		const layout = el('section', { 'aria-label': 'Layout' }, [el('button', {})]);
		expect(rowToLandOn(asElement(layout))).toBe(layout);
	});
});

// The shell does the wiring: read from its source, since rendering it needs the whole app.
const shell = (
	import.meta.glob('./admin-editor-shell.svelte', {
		query: '?raw',
		import: 'default',
		eager: true
	}) as Record<string, string>
)['./admin-editor-shell.svelte'];

describe('the shell keeps focus', () => {
	it('looks for a search’s control where rowToLandOn says', () => {
		expect(shell).toContain('const within = rowToLandOn(target);');
		expect(shell.match(/\.\.\.within\.querySelectorAll/g)).toHaveLength(2);
	});

	// REGRESSION: a search for Location took its button out of the Tab order.
	it('leaves a button it lands on in the Tab order', () => {
		expect(shell).toContain(`if (!target.matches('button, a[href]')) target.tabIndex = -1;`);
	});

	it('settles focus a frame after every document replacement', () => {
		expect(shell).toMatch(
			/void editor\.version;[^}]*let frame = requestAnimationFrame\(function settle\(\) \{\s*if \(keeper\.settle\(\) === WAITING\) frame = requestAnimationFrame\(settle\);/
		);
		expect(shell).toMatch(
			/void editor\.version;\s*untrack\(\(\) => keeper\.replacing\(engine\.undoDepth\)\)/
		);
	});

	it('tells the keeper about focus, edits, saves, the bar, undos and Revert', () => {
		expect(shell).toMatch(/addEventListener\('focusin', onFocusIn\)/);
		expect(shell).toMatch(/if \(untrack\(\(\) => editor\.dirty\)\) keeper\.edited\(\)/);
		expect(shell).toMatch(/keeper\.undoable\(engine\.undoDepth\)/);
		expect(shell).toMatch(/keeper\.barShown\(barVisible\)/);
		expect(shell).toMatch(/addEventListener\('pointerdown', onPress, true\)/);
		expect(shell).toMatch(/onPress = \(e: PointerEvent\) => [^;]*keeper\.pressed\(e\.target\)/);
		expect(shell).toMatch(
			/function undo\(\) \{\s*const version = editor\.version;\s*const undoing = keeper\.undoing\(editor\.dirty\);\s*engine\.dismiss\(\);\s*void engine\.undo\(\)\.then\(\(\) => keeper\.undone\(undoing, editor\.version !== version\)\);/
		);
		// Focus waits on the title before Revert starts: it is what had focus as it began.
		expect(shell).toMatch(
			/function revert\(\) \{[^}]*pageTitle\(document\)\?\.focus\([^)]*\);\s*keeper\.reverting\(\);\s*editor\.discard\(\)/
		);
		// ⌘Z and the toast's Undo both go through undo().
		expect(shell).toMatch(/e\.preventDefault\(\);\s*if \(edit === 'undo'\) undo\(\);/);
		expect(shell).toMatch(/onclick=\{undoFromToast\}/);
	});

	// REGRESSION: the bar's effect read barVisible before it was declared ($effect.pre runs as
	// the shell starts), and the admin stopped at the sign-in page.
	it('reads what the bar shows only after declaring it', () => {
		expect(shell.indexOf('keeper.barShown(barVisible)')).toBeGreaterThan(
			shell.indexOf('let barVisible = $derived(')
		);
	});

	// REGRESSION: Revert made the bar disappear with nothing said, on screen or to VoiceOver.
	it('says what Revert did in a toast', () => {
		expect(shell).toMatch(
			/function revert\(\) \{[\s\S]*?engine\.show\(\{ text: revertedWords\(count\) \}\);\s*\}/
		);
	});
});

const pages = import.meta.glob(['./page-security.svelte', './weather-location.svelte'], {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

describe('where a sheet or an alert sends focus', () => {
	// REGRESSION: Turn Off Secret… removed its own button, so focus fell to <body> once the alert
	// closed.
	it('the secret alert returns it to its opener, or to what took its place', () => {
		const security = pages['./page-security.svelte'];
		expect(security).toMatch(/returnFocusTo=\{afterSecretAlert\}/);
		expect(security).toMatch(
			/const afterSecretAlert = \(\) => firstShown\(document, openedFrom, 'secret-new'\)/
		);
		expect(security).toMatch(/id="secret-off"[\s\S]*?openedFrom = 'secret-off';/);
	});

	// REGRESSION: the Location sheet focused itself, so typing a town went nowhere.
	it('the Location sheet opens in its search field', () => {
		const location = pages['./weather-location.svelte'];
		expect(location).toMatch(/<Sheet[^>]*initialFocus="place-search"/);
		expect(location).toMatch(/id="place-search"/);
	});
});

/** The script's top-level `let` and `const` names, with where each is declared. */
function declarations(script: string): Map<string, number> {
	const names = new Map<string, number>();
	for (const m of script.matchAll(/^\t(?:let|const) (\{[^}]*\}|\w+)/gm)) {
		for (const name of m[1].replace(/[{}]/g, '').split(',')) {
			const id = name.split(/[:=]/).pop()!.trim().split(/\s/)[0];
			if (id && !names.has(id)) names.set(id, m.index);
		}
	}
	return names;
}

/** Each top-level $effect.pre, with where it starts. */
function preEffects(script: string): { at: number; body: string }[] {
	return [...script.matchAll(/^\t\$effect\.pre\(\(\) => (?:\{[\s\S]*?^\t\}\);|.*;$)/gm)].map(
		(m) => ({ at: m.index, body: m[0] })
	);
}

const svelteSources = import.meta.glob('./*.svelte', {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

describe('effects that run as a component starts', () => {
	// REGRESSION: the shell's $effect.pre read barVisible before its declaration: it runs as the
	// shell starts, so the admin threw and stopped at the sign-in page (no test caught it).
	it('read only what is declared above them', () => {
		const late: string[] = [];
		for (const [file, source] of Object.entries(svelteSources)) {
			const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(source)?.[1] ?? '';
			const declared = declarations(script);
			for (const effect of preEffects(script))
				for (const id of new Set(effect.body.match(/\b[A-Za-z_$][\w$]*\b/g)))
					if ((declared.get(id) ?? -1) > effect.at) late.push(`${file}: ${id}`);
		}
		expect(late).toEqual([]);
	});

	it('finds the shell’s, and what they read', () => {
		const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(shell)![1];
		expect(preEffects(script).length).toBeGreaterThanOrEqual(5);
		expect(declarations(script).has('barVisible')).toBe(true);
		expect(declarations(script).has('keeper')).toBe(true);
	});
});
