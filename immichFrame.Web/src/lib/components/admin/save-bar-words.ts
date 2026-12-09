import type { Problem } from './admin-editor.svelte';

// The save bar's words. The bar names what can't be saved, briefly, as a link to it ("Not
// saved: Grandma’s key file"): the full reason is said in red at the setting itself, so the bar
// doesn't repeat it word for word.

/** What the bar names for a problem: its own short name, else the row it's about. */
export function problemSubject(problem: Problem): string | null {
	return problem.subject ?? problem.at?.title ?? null;
}

/**
 * What the bar names for a save the server refused, when the refusal is about one account
 * ("Grandma: ImmichFrame can’t read the key file…"), with where to fix it. Null for anything
 * else (the server couldn't be reached, a setting it can't read): the bar then says the whole
 * sentence, as nothing else on the page does.
 */
export function errorSubject(
	error: string,
	names: string[]
): { text: string; at: NonNullable<Problem['at']> } | null {
	// The longest name first, so "Family 2" isn't taken for "Family".
	const order = names.map((name, i) => ({ name, i })).sort((a, b) => b.name.length - a.name.length);
	const hit = order.find(({ name }) => !!name && error.startsWith(`${name}: `));
	if (!hit) return null;
	const rest = error.slice(hit.name.length + 2);
	const what = /key file/i.test(rest)
		? 'key file'
		: /api key/i.test(rest)
			? 'API key'
			: /server address/i.test(rest)
				? 'server address'
				: 'account';
	return {
		text: `${hit.name}’s ${what}`,
		at: {
			page: 'photos',
			title: 'Server and key',
			account: names.length > 1 ? hit.i : undefined
		}
	};
}

/** The toast after Revert, so it's clear (and VoiceOver says) that the changes went. */
export function revertedWords(count: number): string {
	return count > 1 ? `${count} changes reverted` : 'Change reverted';
}
