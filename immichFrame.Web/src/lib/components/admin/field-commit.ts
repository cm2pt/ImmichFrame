/** The part of a text field the committer reads and marks. */
export interface CommitField {
	value: string;
	dataset: DOMStringMap;
}

/**
 * When a text row's value counts as entered: on Return or when the field is left, as in iOS and
 * macOS, and only once per change (Return and then leaving the field don't commit it twice).
 * A committed field is marked `data-committed` until the next keystroke, which tells the
 * autosave that the field is no longer being typed in, so it can save while focus stays there.
 */
export function fieldCommitter(onchange?: (value: string) => void) {
	let committed = '';
	return {
		/** Focus arrived: the value as it is now is the one already entered. */
		focus(field: CommitField) {
			committed = field.value;
		},
		/** A keystroke: the field is being typed in again. */
		input(field: CommitField) {
			delete field.dataset.committed;
		},
		/** Return, or the field's change event (it was left with a new value). */
		commit(field: CommitField) {
			field.dataset.committed = '';
			if (field.value === committed) return;
			committed = field.value;
			onchange?.(field.value);
		}
	};
}

/**
 * What a Mac field's invisible sizer holds, so the field (and its hover fill) is as wide as
 * its text: the text as typed (a password as its dots), or the placeholder when empty. Fed the
 * live text, not the saved value: some rows keep what's typed to themselves until it's
 * committed (an account's server address, a key entered again).
 */
export function sizerText(type: string, text: string, placeholder: string): string {
	return type === 'password' && text ? '•'.repeat(text.length) : text || placeholder;
}
