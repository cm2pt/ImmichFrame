import { describe, expect, it } from 'vitest';
import { FakeElement } from './fake-dom';
import {
	describedBy,
	describedControls,
	linkDescription,
	loneControls,
	relink,
	unlinkDescription,
	withId,
	withoutId
} from './describe-controls';

const el = (tag: string, attrs: Record<string, string> = {}, children: FakeElement[] = []) =>
	new FakeElement(tag, attrs, children);
const asEl = (e: FakeElement) => e as unknown as Element;

describe('a row’s explanation on its controls', () => {
	// REGRESSION: the Favorites switch read “Favorites, switch, on” with an empty description;
	// its “28 photos with a heart” wasn’t tied to it.
	it('describes the switch by the row’s subtitle', () => {
		const sw = el('button', { role: 'switch', 'aria-label': 'Favorites' });
		const area = el('div', {}, [sw]);
		linkDescription(asEl(area), 'row-description');
		expect(sw.getAttribute('aria-describedby')).toBe('row-description');
	});

	it('keeps a control’s own description (an error) and adds the row’s once', () => {
		const field = el('input', { 'aria-describedby': 'days-error' });
		const area = el('div', {}, [field]);
		linkDescription(asEl(area), 'row-description');
		linkDescription(asEl(area), 'row-description');
		expect(field.getAttribute('aria-describedby')).toBe('days-error row-description');
		unlinkDescription(asEl(area), 'row-description');
		expect(field.getAttribute('aria-describedby')).toBe('days-error');
	});

	it('describes a radio group, not each radio in it', () => {
		const radios = [el('button', { role: 'radio' }), el('button', { role: 'radio' })];
		const group = el('div', { role: 'radiogroup' }, radios);
		expect(describedControls(asEl(el('div', {}, [group])))).toEqual([group]);
	});

	// REGRESSION: Download again after (a row nested under Keep images on disk) was described by
	// its parent's “Downloads each photo once…” instead of by nothing of its own.
	it('leaves out the controls of a row nested inside it', () => {
		const own = el('button', { role: 'switch', 'aria-label': 'Keep images on disk' });
		const nestedSelect = el('select', { 'aria-label': 'Download again after' });
		const children = el('div', {}, [
			el('div', { 'data-setting': 'Download again after' }, [nestedSelect])
		]);
		const row = el('div', { 'data-setting': 'Keep images on disk' }, [
			el('div', {}, [own]),
			children
		]);
		expect(describedControls(asEl(row.children[0]))).toEqual([own]);
		expect(describedControls(asEl(children))).toEqual([]);
	});

	it('works out lists of ids', () => {
		expect(withId(null, 'a')).toBe('a');
		expect(withId('a b', 'b')).toBe('a b');
		expect(withoutId('a b', 'a')).toBe('b');
		expect(withoutId('a', 'a')).toBeNull();
		expect(describedBy('x', false, null, 'y')).toBe('x y');
		expect(describedBy(undefined)).toBeUndefined();
	});
});

describe('a group’s note on its only setting', () => {
	const fieldRow = (title: string) =>
		el('div', { 'data-setting': title }, [el('label', { text: title }), el('input')]);

	// REGRESSION: the Webhook field didn't read its group's “Called each time a screen loads a
	// photo”, though the note is about nothing else.
	it('describes the one row in a group by the note', () => {
		const group = el('div', {}, [fieldRow('Webhook')]);
		const input = group.querySelector('input')!;
		expect(loneControls(asEl(group))).toEqual([input]);
		linkDescription(asEl(group), 'note', loneControls);
		expect(input.getAttribute('aria-describedby')).toBe('note');
	});

	it('describes a single control on its own, or a row that is itself the control', () => {
		const add = el('button', { text: 'Add Album…' });
		expect(loneControls(asEl(el('div', {}, [add])))).toEqual([add]);
		const location = el('button', { 'data-setting': 'Location' });
		expect(loneControls(asEl(el('div', {}, [location])))).toEqual([location]);
	});

	it('lets go of a control it no longer picks, and keeps the others', () => {
		const group = el('div', {}, [fieldRow('Webhook')]);
		const webhook = group.querySelector('input')!;
		let linked = relink(asEl(group), 'note', loneControls, []);
		expect(webhook.getAttribute('aria-describedby')).toBe('note');
		// A second setting comes into the group: the note is about neither of them now.
		group.append(fieldRow('Weather'));
		linked = relink(asEl(group), 'note', loneControls, linked);
		expect(linked).toEqual([]);
		expect(webhook.hasAttribute('aria-describedby')).toBe(false);
		const row = el('div', { 'data-setting': 'Name' }, [el('input'), el('button')]);
		const [input, button] = row.children;
		linked = relink(asEl(row), 'name-note', describedControls, []);
		row.children = [input];
		relink(asEl(row), 'name-note', describedControls, linked);
		expect(input.getAttribute('aria-describedby')).toBe('name-note');
		expect(button.hasAttribute('aria-describedby')).toBe(false);
	});

	it('describes nothing in a group of several settings', () => {
		expect(loneControls(asEl(el('div', {}, [fieldRow('Name'), fieldRow('Server')])))).toEqual([]);
		const mixed = el('div', {}, [fieldRow('Name'), el('button', { text: 'Remove' })]);
		expect(loneControls(asEl(mixed))).toEqual([]);
	});
});

// The components that use the actions: a description only reaches VoiceOver if the action is
// on the element (the server-side render can't run it, so the source is read).
const sources = import.meta.glob(['./setting-row.svelte', './page-card.svelte'], {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

describe('where the actions are used', () => {
	it('a settings row describes its control and its full-width part by its subtitle', () => {
		const row = sources['./setting-row.svelte'];
		expect(row.match(/use:describeControls=\{describedBy\}/g)).toHaveLength(2);
		expect(row).toMatch(/id="\{uid\}-description"/);
	});

	it('a group describes its only setting by its note', () => {
		const card = sources['./page-card.svelte'];
		expect(card).toMatch(
			/class="bg-group[^"]*"\s+use:describeLoneControl=\{note \? noteId : null\}/
		);
		expect(card.match(/<p id=\{noteId\}/g)).toHaveLength(2);
	});
});
