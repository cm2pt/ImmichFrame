import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import SettingRow from './setting-row.svelte';

// Rendered on the server (these tests have no DOM): enough to check the attributes it's built with.
describe('a dimmed setting row', () => {
	// REGRESSION: Video sound's dimmed title (#8e8e93 on white) failed axe's colour-contrast: it
	// read as faint body text, not as part of a control that can't be used.
	it('is a disabled group named by its title', () => {
		const { body } = render(SettingRow, { props: { title: 'Video sound', disabled: true } });
		const row = /<div\b[^>]*data-setting="Video sound"[^>]*>/.exec(body)![0];
		expect(row).toContain('role="group"');
		expect(row).toContain('aria-disabled="true"');
		const titleId = /aria-labelledby="([^"]+)"/.exec(row)![1];
		expect(body).toMatch(new RegExp(`<p[^>]*id="${titleId}"[^>]*>\\s*Video sound`));
	});

	it('stays a plain row while it can be used', () => {
		const { body } = render(SettingRow, { props: { title: 'Video sound' } });
		const row = /<div\b[^>]*data-setting="Video sound"[^>]*>/.exec(body)![0];
		expect(row).not.toContain('role=');
		expect(row).not.toContain('aria-disabled');
	});
});
