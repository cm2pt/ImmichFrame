import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { AdminEditor } from './admin-editor.svelte';
import { SaveEngine } from './admin-save.svelte';
import AdminEditorShell from './admin-editor-shell.svelte';
import AdminSetup from './admin-setup.svelte';
import PageCard from './page-card.svelte';
import SettingRow from './setting-row.svelte';
import { newPasswordProblem, setupWrongField } from './sign-in';

// The components render on the server here (there is no DOM in these tests), which is enough to
// check the attributes and styles they're built with.

describe('the page keeps the save bar’s measured height clear', () => {
	// REGRESSION: <main> had a fixed pb-36 (144 px) while the bar grows with its message (155 px
	// on an iPhone 14, 176 px at 320 px wide), so at full scroll the bar still covered the last row
	// (Remove Account, the iPhone list's footer).
	it('pads <main> from the --if-savebar-h it is given, not from a constant', () => {
		const editor = new AdminEditor();
		editor.load({ General: {}, Accounts: [] });
		const engine = new SaveEngine(editor, {
			put: async () => ({ kind: 'saved', warnings: [] }),
			blocked: () => false,
			typingIn: () => null,
			modalOpen: () => false,
			names: (accounts) => accounts.map((a, i) => a.name || `Account ${i + 1}`)
		});
		const { body } = render(AdminEditorShell, {
			props: {
				editor,
				engine,
				onreload: async () => {},
				onreloadtheirs: () => {},
				onlogout: () => {}
			}
		});
		const main = /<main\b[^>]*>/.exec(body)![0];
		// Nothing is up yet: the measured height is 0, and the padding reads the variable.
		expect(main).toMatch(/style="[^"]*--if-savebar-h: 0px/);
		expect(main).toContain('pb-[max(9rem,var(--if-savebar-h))]');
		expect(main).not.toMatch(/\bpb-36\b/);
	});
});

describe('a dimmed row', () => {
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

describe('the first-run password fields', () => {
	// REGRESSION: "abc" in Password said "Use at least 8 characters." under the fields, but only
	// Repeat was tied to that message (and only on a mismatch): Password had no aria-invalid.
	it('marks Password invalid for its own problems, Repeat only for a mismatch', () => {
		const problem = newPasswordProblem('abc');
		expect(problem).toBeTruthy();
		const said = { problem, serverError: '', missing: false, mismatch: false };
		expect(setupWrongField(said)).toBe('password');
		expect(setupWrongField({ ...said, mismatch: true })).toBe('password');
		expect(setupWrongField({ ...said, problem: null, serverError: 'Refused.' })).toBe('password');
		expect(setupWrongField({ ...said, problem: null, missing: true })).toBe('password');
		expect(setupWrongField({ ...said, problem: null, mismatch: true })).toBe('repeat');
		expect(setupWrongField({ ...said, problem: null })).toBeNull();
	});

	it('points both fields at the message under them', () => {
		const { body } = render(AdminSetup, { props: { onsetup: () => {} } });
		const message = /<p\b[^>]*id="([^"]+)"[^>]*role="alert"/.exec(body)![1];
		const inputs = [...body.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]);
		expect(inputs).toHaveLength(2);
		for (const input of inputs) expect(input).toContain(`aria-describedby="${message}"`);
	});

	it('Change Password’s note can be pointed at too', () => {
		const { body } = render(PageCard, {
			props: { footer: 'Too short.', footerId: 'password-note' }
		});
		expect(body).toMatch(/<p\b[^>]*id="password-note"[^>]*>\s*Too short\./);
	});
});
