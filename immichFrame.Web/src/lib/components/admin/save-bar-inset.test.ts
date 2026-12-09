import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { AdminEditor } from './admin-editor.svelte';
import { SaveEngine } from './admin-save.svelte';
import AdminEditorShell from './admin-editor-shell.svelte';
import { bottomInset } from './save-bar-inset';

const none = { bar: false, barHeight: 0, toast: false, toastHeight: 0, leaving: 0 };

describe('the room the page keeps clear at the bottom', () => {
	// REGRESSION: <main> had a fixed pb-36 (144 px) while the bar grows with its message (155 px
	// on an iPhone 14, 176 px at 320 px wide), so at full scroll the bar still covered the last
	// row (Remove Account, the iPhone list's footer).
	it('is the save bar’s measured height while it’s up', () => {
		expect(bottomInset({ ...none, bar: true, barHeight: 176, toast: true, toastHeight: 60 })).toBe(
			176
		);
	});

	it('is the toast’s while it’s up without the bar', () => {
		expect(bottomInset({ ...none, toast: true, toastHeight: 72 })).toBe(72);
	});

	it('is nothing with neither (the page’s own padding then applies)', () => {
		expect(bottomInset(none)).toBe(0);
		expect(bottomInset({ ...none, barHeight: 176, toastHeight: 72 })).toBe(0);
	});

	// The page didn't shrink under a toast as it slid away (the content jumped).
	it('holds a leaving bar or toast’s height until it has gone', () => {
		expect(bottomInset({ ...none, leaving: 72 })).toBe(72);
		expect(bottomInset({ ...none, toast: true, toastHeight: 50, leaving: 72 })).toBe(72);
	});

	it('pads <main> from --if-savebar-h, with a little room when nothing is up', () => {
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
		expect(main).toMatch(/style="[^"]*--if-savebar-h: 0px/);
		expect(main).toContain(
			'pb-[max(calc(2.5rem_+_env(safe-area-inset-bottom)),var(--if-savebar-h))]'
		);
		expect(main).not.toMatch(/\bpb-36\b|9rem/);
	});
});
