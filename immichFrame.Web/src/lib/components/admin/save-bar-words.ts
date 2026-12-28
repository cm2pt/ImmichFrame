import type { Problem } from './admin-editor.svelte';

// The save bar's words. When the setting that can't be saved says why itself, in red, the bar
// names it briefly, as a link to it ("Not saved: Grandma’s key file"), rather than repeat the
// reason word for word. Anything said nowhere else (a value from the settings file the page
// can't show, a refusal about the whole document) keeps its full sentence in the bar.

/** What the bar names for a problem whose row says why (it has a short name); else null. */
export function problemSubject(problem: Problem): string | null {
	return problem.subject ?? null;
}

/**
 * What the bar names for a save the server refused, when its account page says why at the field
 * (a key file the server can't read, marked in red under Key file), with where to fix it. Null
 * for anything else (the server couldn't be reached, "the saved API key was changed somewhere
 * else"): the bar then says the whole sentence, as nothing else on the page does.
 */
export function errorSubject(
	error: string,
	names: string[]
): { text: string; at: NonNullable<Problem['at']> } | null {
	const i = names.findIndex((name) => !!name && error.startsWith(`${name}: `));
	if (i < 0 || !/key file/i.test(error.slice(names[i].length + 2))) return null;
	return {
		text: `${names[i]}’s key file`,
		at: { page: 'photos', title: 'Key file', account: names.length > 1 ? i : undefined }
	};
}

/** After the bar's short name, the other edits waiting with it: the count is said apart, so it
 * isn't read as more changes to that one setting. */
export function othersWaiting(changeCount: number): string {
	const more = changeCount - 1;
	return more > 0 ? ` · ${more} more change${more > 1 ? 's' : ''} waiting` : '';
}

/** The toast after Revert, so it's clear (and VoiceOver says) that the changes went. */
export function revertedWords(count: number): string {
	return count > 1 ? `${count} changes reverted` : 'Change reverted';
}

/** What the save bar, its toasts and the Lock alert say, and how long a toast stays. */

/** Whether a toast shows its Undo button: it offers one, and there is a save to undo. */
export function offersUndo(toast: { undo?: boolean }, undoDepth: number): boolean {
	return !!toast.undo && undoDepth > 0;
}

/** A toast with Undo stays long enough to reach it; a warning, long enough to read. */
export function toastMs(toast: { undo?: boolean; tone?: string }, undoDepth: number): number {
	return offersUndo(toast, undoDepth) ? 10_000 : toast.tone === 'warn' ? 9_000 : 5_000;
}

/** What VoiceOver reads for a toast: its words, and that Undo is there (to find it by name). */
export function toastSpoken(toast: { text: string; undo?: boolean }, undoDepth: number): string {
	return offersUndo(toast, undoDepth) ? `${toast.text}, Undo available` : toast.text;
}

/** The bar while ImmichFrame doesn't answer: the change waits, nothing to fix. */
export function waitingWords(changes: number): { title: string; text: string } {
	const several = changes > 1;
	return {
		title: 'Not saved yet',
		text:
			'ImmichFrame isn’t responding. ' +
			`Your ${several ? 'changes' : 'change'} will be saved when it’s back.`
	};
}

/** Lock while a change can't be saved: the bar's reason, or, while ImmichFrame doesn't answer,
 * just that (it isn't a change that can't be saved, only one that hasn't been yet). */
export function lockWords(
	changes: number,
	waiting: boolean,
	reason: string
): { title: string; message: string } {
	const several = changes > 1;
	if (waiting)
		return {
			title: 'Lock Without Saving?',
			message:
				'ImmichFrame isn’t responding. ' +
				`If you lock now, your ${several ? 'changes' : 'change'} will be lost.`
		};
	return {
		title: several ? 'These changes can’t be saved' : 'Your last change can’t be saved',
		message: `${reason} If you lock now, ${several ? 'they' : 'it'} will be lost.`
	};
}
