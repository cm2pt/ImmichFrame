import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { AdminEditor } from './admin-editor.svelte';
import { SaveEngine } from './admin-save.svelte';
import { UNREACHABLE } from './admin-library.svelte';
import AdminEditorShell from './admin-editor-shell.svelte';
import { lockWords, offersUndo, toastMs, toastSpoken, waitingWords } from './save-bar-words';

describe('toasts', () => {
	// REGRESSION: a toast with Undo went after 5 seconds, too soon to reach its button.
	it('one with Undo stays 10 seconds, a plain confirmation 5', () => {
		expect(toastMs({ undo: true }, 1)).toBe(10_000);
		expect(toastMs({ undo: true, tone: 'warn' }, 1)).toBe(10_000);
		expect(toastMs({}, 1)).toBe(5_000);
		expect(toastMs({ tone: 'warn' }, 1)).toBe(9_000);
	});

	it('says Undo is available when it is, so it can be found by name', () => {
		expect(toastSpoken({ text: 'Changes saved', undo: true }, 1)).toBe(
			'Changes saved, Undo available'
		);
		expect(toastSpoken({ text: 'Settings changed again' }, 1)).toBe('Settings changed again');
	});

	// REGRESSION: a toast that offered Undo with nothing left to undo (no button shown) still
	// stayed 10 seconds and was read with “Undo available”.
	it('without a save to undo there’s no button, so no Undo time or words either', () => {
		const toast = { text: 'Changes saved', undo: true };
		expect(offersUndo(toast, 0)).toBe(false);
		expect(toastMs(toast, 0)).toBe(5_000);
		expect(toastSpoken(toast, 0)).toBe('Changes saved');
	});
});

describe('while ImmichFrame isn’t responding', () => {
	it('the bar says the change waits', () => {
		expect(waitingWords(1)).toEqual({
			title: 'Not saved yet',
			text: 'ImmichFrame isn’t responding. Your change will be saved when it’s back.'
		});
		expect(waitingWords(3).text).toBe(
			'ImmichFrame isn’t responding. Your changes will be saved when it’s back.'
		);
	});

	// REGRESSION: Lock said the change "can’t be saved" and repeated the bar's promise that it
	// would be, then that it would be lost.
	it('Lock asks plainly', () => {
		expect(lockWords(1, true, 'ignored')).toEqual({
			title: 'Lock Without Saving?',
			message: 'ImmichFrame isn’t responding. If you lock now, your change will be lost.'
		});
		expect(lockWords(2, true, 'ignored').message).toBe(
			'ImmichFrame isn’t responding. If you lock now, your changes will be lost.'
		);
	});

	it('a refused change keeps its own reason', () => {
		expect(lockWords(1, false, 'The key file can’t be read.')).toEqual({
			title: 'Your last change can’t be saved',
			message: 'The key file can’t be read. If you lock now, it will be lost.'
		});
	});
});

/** The save bar as drawn with one unsaved change that failed with `error`. */
function barWith(error: string, unreachable: boolean) {
	const editor = new AdminEditor();
	editor.load({ General: { showClock: true }, Accounts: [] });
	const engine = new SaveEngine(editor, {
		put: async () => ({ kind: 'saved', warnings: [] }),
		blocked: () => false,
		typingIn: () => null,
		modalOpen: () => false,
		names: (accounts) => accounts.map((a, i) => a.name || `Account ${i + 1}`)
	});
	editor.settings.General!.showClock = false;
	engine.error = error;
	engine.errorRetry = true;
	engine.errorUnreachable = unreachable;
	const { body } = render(AdminEditorShell, {
		props: {
			editor,
			engine,
			onreload: async () => {},
			onreloadtheirs: () => {},
			onlogout: () => {}
		}
	});
	const at = body.indexOf('aria-label="Change not saved"');
	return body.slice(at, body.indexOf('Revert', at));
}

describe('the save bar', () => {
	// REGRESSION: a change waiting for ImmichFrame was said in error red, with Try Again as
	// prominent as Revert, as if something needed fixing.
	it('waiting for ImmichFrame: secondary words, and Try Again as a plain button', () => {
		const bar = barWith(UNREACHABLE, true);
		expect(bar).toContain('Not saved yet');
		expect(bar).toMatch(/<p class="[^"]*text-label-2[^"]*">\s*ImmichFrame isn’t responding\./);
		expect(bar).not.toContain('text-[#d70015]');
		expect(bar).toMatch(
			/<button type="button" class="if-hit [^"]*text-primary[^"]*"[^>]*>Try Again/
		);
	});

	it('an error from ImmichFrame is still said in red', () => {
		const bar = barWith('The ImmichFrame server couldn’t save this change.', false);
		expect(bar).toMatch(/text-\[#d70015\][^>]*>\s*The ImmichFrame server couldn’t save/);
	});
});
