import { describe, expect, it } from 'vitest';
import { FakeElement } from './fake-dom';
import {
	describedBy,
	describedControls,
	linkDescription,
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

	it('works out lists of ids', () => {
		expect(withId(null, 'a')).toBe('a');
		expect(withId('a b', 'b')).toBe('a b');
		expect(withoutId('a b', 'a')).toBe('b');
		expect(withoutId('a', 'a')).toBeNull();
		expect(describedBy('x', false, null, 'y')).toBe('x y');
		expect(describedBy(undefined)).toBeUndefined();
	});
});
