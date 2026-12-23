/** What a key press is judged by: a KeyboardEvent, or a stand-in for one. */
export interface DefaultActionKey {
	key: string;
	/** 229 while an input method handles the key: Safari's Return that commits a word says only this. */
	keyCode?: number;
	isComposing?: boolean;
	defaultPrevented: boolean;
	metaKey: boolean;
	ctrlKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
	target: EventTarget | null;
}

/** A sheet's confirm button, as far as Return is concerned. */
export interface DefaultButton {
	disabled?: boolean;
	/** A check is running: the button can't be pressed yet. */
	busy?: boolean;
	/** Drawn as a plain button, not the default one (Add Anyway): only a click presses it. */
	plain?: boolean;
	onconfirm: () => void;
}

// Inputs that aren't typed in: Return does what they do (or nothing), not the sheet's action.
const notText = new Set([
	'button',
	'submit',
	'reset',
	'checkbox',
	'radio',
	'file',
	'image',
	'range'
]);

/**
 * Whether a key press is a plain Return typed in a one-line text field: no modifier, and not
 * one an input method is using (to commit a word, say). A field that answers Return itself
 * (and so calls preventDefault) keeps it, and so do buttons, which Return already presses.
 */
export function pressesDefault(e: DefaultActionKey): boolean {
	if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.defaultPrevented) return false;
	if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
	const target = e.target as { tagName?: string; type?: string } | null;
	return target?.tagName === 'INPUT' && !notText.has((target.type ?? 'text').toLowerCase());
}

/**
 * What Return in a sheet's field does, as in a macOS sheet or with the iOS keyboard's return
 * key: presses the default button when it can be pressed; while it can't (something required is
 * still empty), goes on to the next field that needs filling in; nothing while a check runs or
 * when the button isn't the default one.
 */
export function returnAction(
	e: DefaultActionKey,
	button: DefaultButton | undefined
): 'confirm' | 'next' | null {
	if (!button || !pressesDefault(e) || button.busy || button.plain) return null;
	return button.disabled ? 'next' : 'confirm';
}

/**
 * What the on-screen keyboard's return key says in a sheet's field, given the other required
 * fields' values: "next" while one of them is still empty (Return goes there), else "done".
 */
export function returnKeyHint(others: (string | null | undefined)[]): 'next' | 'done' {
	return others.some((value) => !value?.trim()) ? 'next' : 'done';
}

/** The next required field still empty after `current` (else before it), in the order given. */
export function nextRequired<T extends { value: string }>(fields: T[], current: unknown): T | null {
	const at = fields.indexOf(current as T);
	const empty = (field: T) => field !== current && !field.value.trim();
	return fields.slice(at + 1).find(empty) ?? fields.slice(0, Math.max(at, 0)).find(empty) ?? null;
}

/** The field Return was pressed in. */
export interface ReturnField {
	dispatchEvent(event: Event): boolean;
	focus(): void;
	isConnected: boolean;
}

/**
 * Whether focus has been lost (nothing has it, or what had it is gone), rather than taken by
 * something on purpose, such as a field a failed check points at.
 */
export function focusLost(
	active: { isConnected: boolean } | null | undefined,
	body: unknown
): boolean {
	return !active || active === body || !active.isConnected;
}

/**
 * Presses the default button from a field, as a click would: the field's change is committed
 * first, while the sheet's content still exists (it may change whether the button can be
 * pressed), then the button acts. Focus stays in the field throughout, so the iPhone keyboard
 * doesn't drop and come back. If the sheet stays open and focus was lost meanwhile, it goes
 * back to the field once the page has caught up; focus something else took on purpose (the API
 * key field after a failed check) is left there.
 */
export async function pressFromField(
	field: ReturnField,
	button: () => DefaultButton | undefined,
	settle: () => Promise<void>,
	lost: () => boolean
): Promise<boolean> {
	field.dispatchEvent(new Event('change', { bubbles: true }));
	const now = button();
	if (!now || now.disabled || now.busy || now.plain) {
		if (lost()) field.focus();
		return false;
	}
	now.onconfirm();
	await settle();
	if (field.isConnected && lost()) field.focus();
	return true;
}
