import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AccountDetail from './account-detail.svelte';

const refused = { testing: false, success: false, message: 'Immich didn’t accept the API key.' };
const draft = (status?: typeof refused) =>
	render(AccountDetail, {
		props: {
			// A new account: the key typed after the sheet opened (nothing saved to replace).
			account: { immichServerUrl: 'http://immich.example:2283' },
			status,
			ontest: () => {},
			onedit: () => {},
			testButton: false
		}
	}).body;
const describedByOf = (body: string, name: string) => {
	const input = body.match(new RegExp(`<label[^>]*for="([^"]+)"[^>]*>${name}</label>`))!;
	return body.match(new RegExp(`id="${input[1]}"[^>]*aria-describedby="([^"]+)"`))?.[1] ?? '';
};
const textOf = (body: string, id: string) =>
	body
		.match(new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)</p>`))?.[1]
		.replace(/<!---->/g, '')
		.trim();

describe('a new account whose check failed', () => {
	// REGRESSION: after Add found the key refused, the key field still read its note, and focus
	// stayed on the button that had turned into Add Anyway (a second Return added the account).
	it('describes the key field, and the address, by why the check failed', () => {
		const body = draft(refused);
		const key = describedByOf(body, 'API key');
		expect(textOf(body, key)).toBe('Immich didn’t accept the API key.');
		expect(describedByOf(body, 'Server address')).toBe(key);
		// Read with the field, where focus goes: not announced a second time on its own.
		expect(body).not.toMatch(/aria-live="polite"[^>]*>\s*Immich didn’t accept/);
	});

	it('describes the key field by its note before any check', () => {
		const key = describedByOf(draft(), 'API key');
		expect(textOf(draft(), key)).toMatch(/^Read access to assets/);
	});
});

const source = (
	import.meta.glob('./account-detail.svelte', {
		query: '?raw',
		import: 'default',
		eager: true
	}) as Record<string, string>
)['./account-detail.svelte'];

describe('focus after a failed check', () => {
	it('moves to the key, never staying on Add Anyway', () => {
		expect(source).toMatch(
			/\$effect\(\(\) => \{\s*if \(sheetProblem\) untrack\(\(\) => tick\(\)\.then\(\(\) => keyControl\(\)\?\.focus\(\)\)\);/
		);
		expect(source).toMatch(/title="API key"\s+id="\{uid\}-key"/);
	});
});

describe('Return in the new-key field', () => {
	// REGRESSION: Return moved focus to Replace…, and the same key press then pressed it, opening
	// the field again.
	it('is kept from pressing Replace… once focus is back on it', () => {
		expect(source).toMatch(
			/e\.key === 'Enter'\) \{[^}]*e\.preventDefault\(\);\s*commitReplace\(\);\s*backToReplace\(\);/
		);
	});
});
