import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import LargeTitle from './large-title.svelte';

const headings = (collapsed: boolean) =>
	[
		...render(LargeTitle, { props: { title: 'ImmichFrame', collapsed } }).body.matchAll(
			/<h1[^>]*>/g
		)
	].map((m) => m[0]);

describe('the phone’s large title', () => {
	it('shows as the page’s heading', () => {
		const [h1, ...rest] = headings(false);
		expect(rest).toEqual([]);
		expect(h1).toContain('data-page-title');
		expect(h1).not.toContain('sr-only');
	});

	it('REGRESSION: keeps a heading out of sight while search collapses it', () => {
		// The page had no h1 at all while the search field was in use.
		const [h1, ...rest] = headings(true);
		expect(rest).toEqual([]);
		expect(h1).toContain('class="sr-only"');
	});
});
