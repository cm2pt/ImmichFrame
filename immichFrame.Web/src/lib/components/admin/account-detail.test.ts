import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AccountDetail from './account-detail.svelte';
import { keyPermissions } from './account-messages';

const refused = { testing: false, success: false, message: 'Immich didn’t accept the API key.' };
const draft = (status?: typeof refused, onaddanyway?: () => void) =>
	render(AccountDetail, {
		props: {
			// A new account: the key typed after the sheet opened (nothing saved to replace).
			account: { immichServerUrl: 'http://immich.example:2283' },
			status,
			ontest: () => {},
			onedit: () => {},
			onaddanyway,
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
	// stayed on the button.
	it('describes the key field, and the address, by why the check failed', () => {
		const body = draft(refused);
		const key = describedByOf(body, 'API key');
		expect(textOf(body, key)).toBe('Immich didn’t accept the API key.');
		expect(describedByOf(body, 'Server address')).toBe(key);
		// Read with the field, where focus goes: not announced a second time on its own.
		expect(body).not.toMatch(/aria-live="polite"[^>]*>\s*Immich didn’t accept/);
	});

	// The sheet's button tries again (Immich may be back, or the key is right now); adding an
	// account that can't connect takes a click of its own, under the reason.
	it('offers Try Again first, and Add Anyway under the reason', () => {
		const body = draft(refused, () => {});
		expect(body.indexOf('>Add Anyway</button>')).toBeGreaterThan(
			body.indexOf('Immich didn’t accept the API key.')
		);
		expect(draft(refused)).not.toContain('Add Anyway');
		expect(photos).toMatch(/label: verifying \? 'Verifying…' : draftFailed \? 'Try Again' : 'Add'/);
		expect(photos).toMatch(/onaddanyway=\{draftFailed \? \(\) => addDraft\(true\) : undefined\}/);
	});

	it('describes the key field by its note before any check', () => {
		const key = describedByOf(draft(), 'API key');
		const note = textOf(draft(), key);
		for (const permission of keyPermissions) expect(note).toContain(permission);
	});
});

const source = (
	import.meta.glob('./account-detail.svelte', {
		query: '?raw',
		import: 'default',
		eager: true
	}) as Record<string, string>
)['./account-detail.svelte'];

const photos = (
	import.meta.glob('./page-photos.svelte', {
		query: '?raw',
		import: 'default',
		eager: true
	}) as Record<string, string>
)['./page-photos.svelte'];

describe('focus after a failed check', () => {
	// REGRESSION: an effect moved focus whenever the failed answer showed, so putting the address
	// back to the same value sent the typing into the key field; and a check started from Return
	// in a field left focus there, with nothing said.
	it('is moved once, by Add’s check, whatever started it', () => {
		expect(photos).toMatch(
			/if \(!draftStatus\?\.success\) \{\s*failedFor = key;[^}]*await draftDetail\?\.focusKey\(\);\s*return;/
		);
		expect(photos).toMatch(/<AccountDetail\s+bind:this=\{draftDetail\}/);
		expect(photos).toMatch(/onconfirm: addDraft/);
	});

	it('is never moved by the answer showing (an edit can bring the same one back)', () => {
		// The key's field (whichever is shown), else Replace… for a saved key, once drawn.
		expect(source).toMatch(
			/export async function focusKey\(\) \{\s*await tick\(\);\s*const field = document\.querySelector<HTMLElement>\(\s*\['keyfile', 'keyagain', 'newkey', 'key'\][^;]*;\s*\(field \?\? document\.getElementById\(`\$\{uid\}-replace`\)\)\?\.focus\(\);/
		);
		const effects = source.match(/\$effect(\.pre)?\(\(\) => \{[\s\S]*?\n\t\}\);/g) ?? [];
		expect(effects.length).toBeGreaterThan(0);
		for (const effect of effects) expect(effect).not.toMatch(/sheetProblem|keyControl|-key/);
		expect(source).toMatch(/title="API key"\s+id="\{uid\}-key"/);
	});
});

describe('a saved key Immich refused, on the account’s page', () => {
	// REGRESSION: Replace… read only “Replace…”: not that the key is Not Accepted, nor why.
	it('describes Replace… by the key’s state and the reason', () => {
		const body = render(AccountDetail, {
			props: {
				account: { immichServerUrl: 'http://immich.example:2283', apiKey: 'saved-key:made-up' },
				status: undefined,
				problem: 'Immich didn’t accept the API key. Check that it’s copied in full.',
				ontest: () => {},
				onedit: () => {},
				inline: true
			}
		}).body;
		const ids = body.match(/<button[^>]*aria-describedby="([^"]+)"[^>]*>Replace…/)![1].split(' ');
		const text = (id: string) => body.match(new RegExp(`id="${id}"[^>]*>([^<]*)<`))?.[1];
		expect(ids.map(text)).toEqual([
			'Not Accepted',
			'Immich didn’t accept the API key. Check that it’s copied in full.'
		]);
	});
});

describe('an Immich newer than this version was made for', () => {
	const page = (note?: string) =>
		render(AccountDetail, {
			props: {
				account: { immichServerUrl: 'http://immich.example:2283', apiKey: 'saved-key:made-up' },
				status: { testing: false, success: true, version: '4.0.1', note },
				ontest: () => {},
				onedit: () => {},
				inline: true
			}
		}).body;

	// REGRESSION: Immich 4 was accepted without a word, and nothing told a problem with it apart
	// from a wrong setting.
	it('is said on the account’s page, although it’s connected', () => {
		expect(page('Immich 4.0.1 is newer.')).toMatch(
			/role="status"[^>]*>[\s\S]*Immich 4\.0\.1 is newer\./
		);
		expect(page()).not.toContain('role="status"');
		expect(photos).toContain('note: res.data.note');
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
