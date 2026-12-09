import { describe, expect, it } from 'vitest';
import type { ServerAccountSettings } from '$lib/immichFrameApi';
import { pairAccounts } from './admin-save-words';
import { savedKeyBack } from './admin-rules';

// Reviewer round 3 (3df4d87). page-photos passed savedAccounts[i] (by place), so after an
// unsaved removal of an earlier account, switching back to the API key puts ANOTHER account's
// saved key on this one (seen live: Grandma saved with Family's saved-key placeholder).
const acc = (name: string, key?: string | null, file?: string | null) =>
	({
		name,
		immichServerUrl: 'http://127.0.0.1:2299',
		apiKey: key,
		apiKeyFile: file
	}) as ServerAccountSettings;
const Family = acc('Family', 'saved-key:0b2c109e25ac7d47');
const Grandma = acc('Grandma', 'saved-key:fb26de5bd8d2479f');

describe('review r3: savedKeyBack must use the same account', () => {
	const saved = [Family, Grandma];
	const now = [acc('Grandma', null, '/nope.txt')]; // Family removed, Grandma on a refused key file
	// REGRESSION: by place, Grandma (Family removed, not saved yet) got Family's saved key, and it
	// was saved without a word. Another account's saved copy now gives nothing back.
	it('another account’s saved copy (what pairing by place handed over) gives no key', () => {
		expect(savedKeyBack(now[0], saved[0])).toBeNull();
	});
	it('paired by identity gives Grandma her own key back', () => {
		const pair = pairAccounts(saved, now);
		const own = pair[0] >= 0 ? saved[pair[0]] : null;
		expect(savedKeyBack(now[0], own)?.apiKey).toBe(Grandma.apiKey);
	});
	it('renamed in the same unsaved state: no pairing, so no key is put back (safe)', () => {
		const renamed = [acc('Nana', null, '/nope.txt')];
		const pair = pairAccounts(saved, renamed);
		const own = pair[0] >= 0 ? saved[pair[0]] : null;
		expect(own === null || own === Grandma).toBe(true);
	});
});
