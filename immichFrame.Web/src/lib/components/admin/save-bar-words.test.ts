import { describe, expect, it } from 'vitest';
import { AdminEditor } from './admin-editor.svelte';
import { errorSubject, problemSubject, revertedWords, waitingWords } from './save-bar-words';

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
});

describe('waitingWords', () => {
	// REGRESSION: “2 changes not saved: Webhook” read as two changes to Webhook.
	it('counts the other edits apart from the setting named', () => {
		expect(waitingWords(1)).toBe('');
		expect(waitingWords(2)).toBe(' · 1 more change waiting');
		expect(waitingWords(4)).toBe(' · 3 more changes waiting');
	});
});

describe('revertedWords', () => {
	// REGRESSION: Revert made the bar disappear with nothing said, on screen or to VoiceOver.
	it('says the changes went', () => {
		expect(revertedWords(1)).toBe('Change reverted');
		expect(revertedWords(3)).toBe('3 changes reverted');
	});
});
