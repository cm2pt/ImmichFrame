import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { AdminEditor } from './admin-editor.svelte';
import { SaveEngine } from './admin-save.svelte';
import { UNREACHABLE } from './admin-library.svelte';
import AdminEditorShell from './admin-editor-shell.svelte';
import {
	errorSubject,
	lockWords,
	offersUndo,
	othersWaiting,
	problemSubject,
	revertedWords,
	toastMs,
	toastSpoken,
	waitingWords
} from './save-bar-words';

const names = ['Family', 'Grandma'];
const keyFile =
	'Grandma: ImmichFrame can’t read the key file. It must be a file ImmichFrame may read, holding just the API key on one line.';

describe('what the save bar names', () => {
	// REGRESSION: the bar repeated the key file's refusal word for word, in red, under the field
	// that already says it (about 155 pt of bar on an iPhone, covering the field at 320 px).
	it('names a refused key file briefly, with the account and where to fix it', () => {
		expect(errorSubject(keyFile, names)).toEqual({
			text: 'Grandma’s key file',
			at: { page: 'photos', title: 'Key file', account: 1 }
		});
	});

	it('leaves the account out of the place when there is only one', () => {
		expect(errorSubject(keyFile, ['Grandma'])?.at.account).toBeUndefined();
	});

	it('tells “Family 2” from “Family”', () => {
		const error = 'Family 2: ImmichFrame can’t read the key file.';
		expect(errorSubject(error, ['Family', 'Family 2'])?.text).toBe('Family 2’s key file');
	});

	// REGRESSION: “The saved API key was changed somewhere else. Reload the page…” became
	// “Not saved: Grandma’s API key”, and the link landed on Server address, where nothing says
	// why: the refusal is said nowhere but the bar, so the bar keeps the sentence.
	it('has no short name for a failure that is said nowhere else', () => {
		expect(
			errorSubject(
				'Grandma: the saved API key was changed somewhere else. Reload the page to get the current one.',
				names
			)
		).toBeNull();
		expect(errorSubject('Grandma: an API key has no spaces or line breaks.', names)).toBeNull();
		expect(errorSubject('Can’t reach the ImmichFrame server.', names)).toBeNull();
		expect(
			errorSubject('Two accounts are called Family: give each its own name.', names)
		).toBeNull();
	});

	it('names a problem by its short name only', () => {
		expect(problemSubject({ text: 'x', subject: 'Grandma’s dates' })).toBe('Grandma’s dates');
		expect(
			problemSubject({ text: 'x', at: { page: 'look', title: 'Time on each photo' } })
		).toBeNull();
	});

	// REGRESSION: “Time on each photo” out of range in the settings file read “Not saved: Time on
	// each photo”, and the row it linked to showed the value with no reason anywhere.
	it('keeps the full sentence for what the page doesn’t say at the row', () => {
		const editor = new AdminEditor();
		editor.load({ General: {}, Accounts: [] });
		editor.settings.General = { interval: 0, webhook: 'nope' };
		editor.settings.Accounts = [
			{ name: 'Grandma', immichServerUrl: 'ftp://nope', apiKey: 'k', rating: 9 },
			{ name: 'Family', immichServerUrl: 'http://immich:2283', apiKey: 'k', apiKeyFile: '/k' }
		];
		expect(editor.problems.map((p) => [p.text.slice(0, 24), problemSubject(p)])).toEqual([
			['Grandma: fix the server ', 'Grandma’s server address'],
			['Grandma: the minimum rat', null],
			['Family: use either an AP', null],
			['“Time on each photo” mus', null],
			['Fix the webhook address ', 'Webhook']
		]);
	});

	it('names the key only when it is asked for again, for a new server address', () => {
		const editor = new AdminEditor();
		const grandma = { name: 'Grandma', immichServerUrl: 'http://immich.example:2283' };
		editor.load({ General: {}, Accounts: [{ ...grandma, apiKey: 'saved-key:made-up' }] });
		editor.settings.Accounts = [{ ...grandma, immichServerUrl: 'http://photos.example:2283' }];
		expect(editor.problems.map(problemSubject)).toEqual(['Grandma’s API key']);
		editor.settings.Accounts = [{ ...grandma }];
		expect(editor.problems.map(problemSubject)).toEqual([null]);
	});
});

/** The save bar as the shell draws it, for these settings changed from a saved account. */
function bar(change: (editor: AdminEditor) => void) {
	const editor = new AdminEditor();
	editor.load({
		General: {},
		Accounts: [{ name: 'Grandma', immichServerUrl: 'http://immich.example:2283', apiKey: 'k' }]
	});
	change(editor);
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
	return body.slice(body.indexOf('aria-label="Change not saved"'));
}

describe('the save bar', () => {
	it('names the setting as a link, and counts the other changes after it', () => {
		const shown = bar((editor) => (editor.settings.General = { webhook: 'nope', interval: 30 }));
		expect(shown).toMatch(
			/<span[^>]*>Not saved:<\/span> <button type="button"[^>]*>Webhook<svg[\s\S]*?<\/button><!--\[0--><span class="text-label-2"> · 1 more change waiting<\/span>/
		);
	});

	// The link's padding is taken back by an equal negative margin: at rest, the words around it
	// are spaced as words are.
	it('spaces its link as a word, the padding only behind its ring', () => {
		const link = /Not saved:<\/span> <button type="button" class="([^"]*)"/
			.exec(bar((editor) => (editor.settings.General = { webhook: 'nope' })))![1]
			.split(' ');
		expect(link).toEqual(expect.arrayContaining(['-mx-1', 'px-1']));
		expect(link.filter((c) => /^-?m[lrx]?-|^p[lrx]-/.test(c)).sort()).toEqual(['-mx-1', 'px-1']);
		// REGRESSION: the focus ring (3 px, set 1 px outside) then reached over the colon before it:
		// it is drawn inside the padding instead, over the global ring's offset (hence the !).
		expect(link).toContain('focus-visible:-outline-offset-3!');
	});

	it('says the whole sentence as the link when the row doesn’t say why', () => {
		const shown = bar((editor) => (editor.settings.Accounts![0].rating = 9));
		expect(shown).toMatch(
			/<p class="text-\[0\.8125rem\] split:text-\[13px\] font-semibold">Not saved<\/p> <!--\[0--><button type="button"[^>]*>The minimum rating must be 0 to 5 stars\.<\/button>/
		);
	});
});

describe('othersWaiting', () => {
	// REGRESSION: “2 changes not saved: Webhook” read as two changes to Webhook.
	it('counts the other edits apart from the setting named', () => {
		expect(othersWaiting(1)).toBe('');
		expect(othersWaiting(2)).toBe(' · 1 more change waiting');
		expect(othersWaiting(4)).toBe(' · 3 more changes waiting');
	});
});

describe('revertedWords', () => {
	// REGRESSION: Revert made the bar disappear with nothing said, on screen or to VoiceOver.
	it('says the changes went', () => {
		expect(revertedWords(1)).toBe('Change reverted');
		expect(revertedWords(3)).toBe('3 changes reverted');
	});
});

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

describe('the save bar after a save that failed', () => {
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
