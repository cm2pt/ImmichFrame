import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import PageCard from './page-card.svelte';

describe('a group’s note', () => {
	it('can be pointed at by a field', () => {
		const { body } = render(PageCard, { props: { footer: 'Too short.', footerId: 'note' } });
		expect(body).toMatch(/<p\b[^>]*id="note"[^>]*>\s*Too short\./);
	});

	it('has an id of its own when none is given, for its only setting to point at', () => {
		const { body } = render(PageCard, { props: { footer: 'Called each time.' } });
		expect(body).toMatch(/<p\b[^>]*id="[^"]+-note"[^>]*>\s*Called each time\./);
	});

	// REGRESSION: Change Password said its errors in grey, where setup says the same ones in red.
	it('is red when it says what’s wrong', () => {
		const note = (footerError: boolean) =>
			/<p\b[^>]*>\s*Too short\./.exec(
				render(PageCard, { props: { footer: 'Too short.', footerError } }).body
			)![0];
		expect(note(true)).toContain('text-[#d70015]');
		expect(note(true)).toContain('dark:text-[#ff6961]');
		expect(note(false)).not.toContain('text-[#d70015]');
		expect(note(false)).toContain('text-label-2');
	});
});
