import { describe, expect, it } from 'vitest';
import { pressesDefault, type DefaultActionKey } from './sheet-default';

const field = (type = 'text') => ({ tagName: 'INPUT', type }) as unknown as EventTarget;
const press = (over: Partial<DefaultActionKey> = {}): DefaultActionKey => ({
	key: 'Enter',
	isComposing: false,
	defaultPrevented: false,
	metaKey: false,
	ctrlKey: false,
	altKey: false,
	shiftKey: false,
	target: field(),
	...over
});

describe('pressesDefault', () => {
	// REGRESSION: Return in the Add Immich Account sheet did nothing: the sheet had no default
	// action, so after typing the address and key you had to reach for Add.
	it('Return in a text field presses the default button', () => {
		expect(pressesDefault(press())).toBe(true);
		expect(pressesDefault(press({ target: field('url') }))).toBe(true);
		expect(pressesDefault(press({ target: field('password') }))).toBe(true);
	});

	it('leaves other keys, modifiers and an input method’s Return alone', () => {
		expect(pressesDefault(press({ key: 'a' }))).toBe(false);
		expect(pressesDefault(press({ key: 'Escape' }))).toBe(false);
		expect(pressesDefault(press({ isComposing: true }))).toBe(false);
		expect(pressesDefault(press({ metaKey: true }))).toBe(false);
		expect(pressesDefault(press({ shiftKey: true }))).toBe(false);
	});

	it('a field that answers Return itself keeps it', () => {
		// The Change Password sheet moves on to Repeat, and calls preventDefault.
		expect(pressesDefault(press({ defaultPrevented: true }))).toBe(false);
	});

	it('only one-line text fields: not buttons, switches or text areas', () => {
		expect(pressesDefault(press({ target: field('checkbox') }))).toBe(false);
		expect(pressesDefault(press({ target: field('button') }))).toBe(false);
		const button = { tagName: 'BUTTON', type: 'button' } as unknown as EventTarget;
		const area = { tagName: 'TEXTAREA' } as unknown as EventTarget;
		expect(pressesDefault(press({ target: button }))).toBe(false);
		expect(pressesDefault(press({ target: area }))).toBe(false);
		expect(pressesDefault(press({ target: null }))).toBe(false);
	});
});
