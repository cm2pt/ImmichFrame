import { describe, expect, it } from 'vitest';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import Sheet from './sheet.svelte';

const children = createRawSnippet(() => ({ render: () => '<p>Fields</p>' }));
const buttons = (busy: boolean, disabled = false) =>
	[
		...render(Sheet, {
			props: {
				title: 'Add Immich Account',
				onclose: () => {},
				confirm: { label: busy ? 'Verifying…' : 'Add', busy, disabled, onconfirm: () => {} },
				children
			}
		}).body.matchAll(/<button[^>]*>(?:Verifying…|Add)<\/button>/g)
	].map((m) => m[0]);

describe('a sheet’s confirm button', () => {
	// REGRESSION: Add was disabled while “Verifying…”, so pressing it (or Return) dropped keyboard
	// and VoiceOver focus to <body> until the check came back.
	it('stays focusable while it works: aria-disabled, not disabled', () => {
		const shown = buttons(true);
		expect(shown).toHaveLength(2); // the phone's nav bar and the Mac's bottom row
		for (const b of shown) {
			expect(b).toContain('aria-disabled="true"');
			expect(b).not.toMatch(/\sdisabled(=""|\s|>)/);
		}
	});

	it('is disabled while the sheet can’t be confirmed yet', () => {
		for (const b of buttons(false, true)) {
			expect(b).toMatch(/\sdisabled(=""|\s|>)/);
			expect(b).not.toContain('aria-disabled=');
		}
	});
});
