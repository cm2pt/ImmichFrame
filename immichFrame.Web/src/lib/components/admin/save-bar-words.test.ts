import { describe, expect, it } from 'vitest';
import { AdminEditor } from './admin-editor.svelte';
import { errorSubject, problemSubject, revertedWords } from './save-bar-words';

const names = ['Family', 'Grandma'];
const keyFile =
	'Grandma: ImmichFrame can’t read the key file. It must be a file ImmichFrame may read, holding just the API key on one line.';

describe('what the save bar names', () => {
	// REGRESSION: the bar repeated the key file's refusal word for word, in red, under the field
	// that already says it (about 155 pt of bar on an iPhone, covering the field at 320 px).
	it('names a refused key file briefly, with the account and where to fix it', () => {
		expect(errorSubject(keyFile, names)).toEqual({
			text: 'Grandma’s key file',
			at: { page: 'photos', title: 'Server and key', account: 1 }
		});
	});

	it('leaves the account out of the place when there is only one', () => {
		expect(errorSubject(keyFile, ['Grandma'])?.at.account).toBeUndefined();
	});

	it('tells “Family 2” from “Family”', () => {
		const error = 'Family 2: an API key has no spaces or line breaks.';
		expect(errorSubject(error, ['Family', 'Family 2'])?.text).toBe('Family 2’s API key');
	});

	it('has no short name for a failure that is said nowhere else', () => {
		expect(errorSubject('Can’t reach the ImmichFrame server.', names)).toBeNull();
		expect(
			errorSubject('Two accounts are called Family: give each its own name.', names)
		).toBeNull();
	});

	it('names a problem by its own short name, else by its row', () => {
		expect(problemSubject({ text: 'x', subject: 'Grandma’s dates' })).toBe('Grandma’s dates');
		expect(problemSubject({ text: 'x', at: { page: 'look', title: 'Time on each photo' } })).toBe(
			'Time on each photo'
		);
		expect(problemSubject({ text: 'x' })).toBeNull();
	});

	it('gives every account problem a short name with the account’s', () => {
		const editor = new AdminEditor();
		editor.load({ General: {}, Accounts: [] });
		editor.settings.Accounts = [
			{ name: 'Grandma', immichServerUrl: 'ftp://nope', apiKey: 'k', rating: 9 }
		];
		const subjects = editor.problems.map(problemSubject);
		expect(subjects).toEqual(['Grandma’s server address', 'Grandma’s minimum rating']);
	});
});

describe('revertedWords', () => {
	// REGRESSION: Revert made the bar disappear with nothing said, on screen or to VoiceOver.
	it('says the changes went', () => {
		expect(revertedWords(1)).toBe('Change reverted');
		expect(revertedWords(3)).toBe('3 changes reverted');
	});
});
