import { describe, expect, it } from 'vitest';
import {
	focusLost,
	nextRequired,
	pressesDefault,
	pressFromField,
	returnAction,
	returnKeyHint,
	type DefaultActionKey,
	type DefaultButton
} from './sheet-default';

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
const button = (over: Partial<DefaultButton> = {}): DefaultButton => ({
	onconfirm: () => {},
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

	// REGRESSION: Safari's Return that commits an input method's word arrives with isComposing
	// false; only keyCode 229 says an input method has it.
	it('Safari’s input method Return (keyCode 229) isn’t the default action', () => {
		expect(pressesDefault(press({ keyCode: 229 }))).toBe(false);
		expect(pressesDefault(press({ keyCode: 13 }))).toBe(true);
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

describe('returnAction', () => {
	it('presses a button that can be pressed', () => {
		expect(returnAction(press(), button())).toBe('confirm');
		expect(returnAction(press(), undefined)).toBeNull();
	});

	// REGRESSION: a second Return after a refused key pressed Add Anyway and added the account
	// that had just failed its check.
	it('never presses a plain button (Add Anyway), nor one whose check is running', () => {
		expect(returnAction(press(), button({ plain: true }))).toBeNull();
		expect(returnAction(press(), button({ busy: true }))).toBeNull();
		expect(returnAction(press(), button({ busy: true, disabled: true }))).toBeNull();
	});

	it('while the button is off, goes on to the next field to fill in', () => {
		expect(returnAction(press(), button({ disabled: true }))).toBe('next');
		expect(returnAction(press({ key: 'a' }), button({ disabled: true }))).toBeNull();
	});
});

describe('nextRequired', () => {
	const f = (value: string) => ({ value });
	it('the next empty one after the field, else the first empty one before it', () => {
		const [server, key, file] = [f('immich:2283'), f(''), f('')];
		expect(nextRequired([server, key, file], server)).toBe(key);
		const [a, b] = [f(''), f('x')];
		expect(nextRequired([a, b], b)).toBe(a);
	});

	it('nothing left to fill in: nothing', () => {
		const [a, b] = [f('x'), f('y')];
		expect(nextRequired([a, b], a)).toBeNull();
		// The field itself, still empty, isn't "next".
		const empty = f(' ');
		expect(nextRequired([empty], empty)).toBeNull();
	});
});

describe('returnKeyHint', () => {
	// REGRESSION: Server address always said "next", even with the key already entered, where
	// Return adds the account.
	it('"next" while another required field is empty, "done" once they’re all filled in', () => {
		expect(returnKeyHint([''])).toBe('next');
		expect(returnKeyHint([null, 'demo-key'])).toBe('next');
		expect(returnKeyHint(['  '])).toBe('next');
		expect(returnKeyHint(['demo-key'])).toBe('done');
		expect(returnKeyHint(['http://immich:2283', '/run/secrets/key'])).toBe('done');
	});
});

describe('pressFromField', () => {
	const fieldLog = (log: string[], connected = () => true) => ({
		dispatchEvent: (e: Event) => log.push(`${e.type}${e.bubbles ? '' : ' (not bubbling)'}`) > 0,
		blur: () => log.push('blur'),
		focus: () => log.push('focus'),
		get isConnected() {
			return connected();
		}
	});

	// REGRESSION: in Chromium, Return in Server address added the account, then the field's own
	// change event fired on its way out of the closed sheet and read the account that was gone
	// (a TypeError). The change is now committed before the button acts, as a click commits it.
	// REGRESSION: leaving the field to commit it (blur, then focus again) made the iPhone
	// keyboard drop and come back; the field keeps focus now.
	it('commits the field’s change before the button acts, without leaving the field', async () => {
		const log: string[] = [];
		const ok = await pressFromField(
			fieldLog(log),
			() => button({ onconfirm: () => log.push('confirm') }),
			async () => void log.push('settle'),
			() => false
		);
		expect(ok).toBe(true);
		expect(log).toEqual(['change', 'confirm', 'settle']);
	});

	it('focus lost while the button acted goes back to the field', async () => {
		const log: string[] = [];
		await pressFromField(
			fieldLog(log),
			() => button({ onconfirm: () => log.push('confirm') }),
			async () => void log.push('settle'),
			() => true
		);
		expect(log).toEqual(['change', 'confirm', 'settle', 'focus']);
	});

	// REGRESSION: after a failed check the page moves focus to the API key field; putting it back
	// on the field Return was pressed in undid that.
	it('focus something else took on purpose stays there', async () => {
		const log: string[] = [];
		await pressFromField(
			fieldLog(log),
			() => button({ onconfirm: () => log.push('confirm') }),
			async () => {},
			() => false
		);
		expect(log).toEqual(['change', 'confirm']);
	});

	it('the sheet closed: focus isn’t put back', async () => {
		const log: string[] = [];
		await pressFromField(
			fieldLog(log, () => false),
			() => button({ onconfirm: () => log.push('confirm') }),
			async () => {},
			() => true
		);
		expect(log).toEqual(['change', 'confirm']);
	});

	it('the committed change turned the button off: it isn’t pressed', async () => {
		const log: string[] = [];
		let committed = false;
		const ok = await pressFromField(
			{ ...fieldLog(log), dispatchEvent: () => (committed = true) },
			() => button({ disabled: committed, onconfirm: () => log.push('confirm') }),
			async () => {},
			() => true
		);
		expect(ok).toBe(false);
		expect(log).toEqual(['focus']);
	});

	it('the button turned off and focus still in the field: nothing moves', async () => {
		const log: string[] = [];
		let committed = false;
		const ok = await pressFromField(
			{ ...fieldLog(log), dispatchEvent: () => (committed = true) },
			() => button({ disabled: committed, onconfirm: () => log.push('confirm') }),
			async () => {},
			() => false
		);
		expect(ok).toBe(false);
		expect(log).toEqual([]);
	});
});

describe('focusLost', () => {
	const body = { isConnected: true };
	it('nothing has focus, the page itself has it, or what had it is gone', () => {
		expect(focusLost(null, body)).toBe(true);
		expect(focusLost(undefined, body)).toBe(true);
		expect(focusLost(body, body)).toBe(true);
		expect(focusLost({ isConnected: false }, body)).toBe(true);
	});

	it('a field that took focus on purpose: not lost', () => {
		expect(focusLost({ isConnected: true }, body)).toBe(false);
	});
});
