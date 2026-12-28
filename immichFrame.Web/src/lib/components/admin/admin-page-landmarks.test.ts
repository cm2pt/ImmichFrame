import { describe, expect, it } from 'vitest';
import pageSource from './admin-page.svelte?raw';

/** The markup of one of the page's states, from its {#if}/{:else if} branch to the next. */
function state(name: string): string {
	const start = pageSource.search(new RegExp(`\\{(#if|:else if) pageState === '${name}'`));
	expect(start, name).toBeGreaterThan(-1);
	const next = pageSource.indexOf('{:else if pageState', start + 1);
	return pageSource.slice(start, next > -1 ? next : pageSource.indexOf('</AppShell>', start));
}

describe('the admin page’s states before the editor', () => {
	// REGRESSION: Can't Connect had neither a main landmark nor a heading (its title was a <p>),
	// which axe flags and VoiceOver users can't jump to.
	it('Can’t Connect has a main landmark and its title as the heading', () => {
		const error = state('error');
		expect(error).toMatch(/<main\b/);
		expect(error).toMatch(/<h1\b[^>]*>\s*Can’t Connect to ImmichFrame\s*<\/h1>/);
		expect(error).toMatch(/role="alert"/);
	});

	it('every state the page draws itself has one main landmark', () => {
		for (const name of ['loading', 'error', 'disabled']) {
			expect(state(name).match(/<main\b/g), name).toHaveLength(1);
		}
		// Sign-in and first run bring their own.
		expect(state('login')).not.toMatch(/<main\b/);
		expect(state('setup')).not.toMatch(/<main\b/);
		expect(pageSource).toMatch(/<div class="p-4 pb-24">/);
	});
});
