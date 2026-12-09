import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { AdminEditor } from './admin-editor.svelte';
import { SaveEngine } from './admin-save.svelte';
import AdminEditorShell from './admin-editor-shell.svelte';
import { bottomInset, easeDownMs } from './save-bar-inset';
import shellSource from './admin-editor-shell.svelte?raw';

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

describe('when the bar or toast goes', () => {
	// REGRESSION: the toast vanished without sliding and the page jumped up to 61 px in one
	// frame. Its transition was local to a {#key} inside an {#if}, so it never played (nor its
	// outro events, which hold the room while it leaves).
	it('lets the toast slide out: its transition is global', () => {
		const toast = shellSource.slice(shellSource.indexOf('{#key toast.id}'));
		expect(toast).toMatch(/^[\s\S]{0,400}transition:fly\|global=/);
	});

	it('eases the page down at an even pace, and makes room at once', () => {
		expect(easeDownMs(104, 0)).toBe(320); // a toast: 64 px over 2.5rem
		expect(easeDownMs(168, 0)).toBe(640); // the save bar
		expect(easeDownMs(300, 0)).toBe(650); // never slower than this
		expect(easeDownMs(50, 0)).toBe(300); // nor quicker
		expect(easeDownMs(0, 104)).toBe(0); // a toast arriving: room at once
		expect(easeDownMs(40, 0)).toBe(0); // under 2.5rem nothing moves
		expect(shellSource).toContain('shrinkMs = easeDownMs(lastInset, inset);');
		expect(shellSource).toMatch(
			/style:transition-duration=\{shrinkMs \? `\$\{shrinkMs\}ms` : null\}/
		);
	});
});
