/** What a key press is judged by: a KeyboardEvent, or a stand-in for one. */
export interface DefaultActionKey {
	key: string;
	isComposing?: boolean;
	defaultPrevented: boolean;
	metaKey: boolean;
	ctrlKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
	target: EventTarget | null;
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
 * Whether a key press should press a sheet's default button (Add, Change), as Return does in a
 * macOS sheet or with the iOS keyboard's return key: Return, with no modifier, typed in a
 * one-line text field, while no input method is composing. A field that answers Return itself
 * (and so calls preventDefault) keeps it, and so do buttons, which Return already presses.
 */
export function pressesDefault(e: DefaultActionKey): boolean {
	if (e.key !== 'Enter' || e.isComposing || e.defaultPrevented) return false;
	if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
	const target = e.target as { tagName?: string; type?: string } | null;
	return target?.tagName === 'INPUT' && !notText.has((target.type ?? 'text').toLowerCase());
}
