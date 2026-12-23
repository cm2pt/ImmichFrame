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
export function waitingWords(changeCount: number): string {
	const more = changeCount - 1;
	return more > 0 ? ` · ${more} more change${more > 1 ? 's' : ''} waiting` : '';
}

/** The toast after Revert, so it's clear (and VoiceOver says) that the changes went. */
export function revertedWords(count: number): string {
	return count > 1 ? `${count} changes reverted` : 'Change reverted';
}
