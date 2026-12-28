import { describe, expect, it } from 'vitest';
import { reloadDue, secretToUse } from './frame-address';

// (Node's types aren't installed, so the module name isn't a literal.)
const fs = 'node:fs';
const { readFileSync } = await import(/* @vite-ignore */ fs);

describe('a home-screen icon', () => {
	// REGRESSION: the manifest's start_url made every icon open "/", without the screen's name
	// and secret. Left out, an icon opens the address it was added from.
	it('opens the address it was added from', () => {
		const manifest = readFileSync(
			new URL('../../../static/manifest.webmanifest', import.meta.url),
			'utf8'
		);
		expect(JSON.parse(manifest)).not.toHaveProperty('start_url');
	});
});

describe('secretToUse', () => {
	it('takes the one in the address, else the one saved on this screen', () => {
		expect(secretToUse('new', 'old', null)).toBe('new');
		expect(secretToUse('new', null, null)).toBe('new');
		expect(secretToUse(null, 'saved', null)).toBe('saved');
		expect(secretToUse(null, null, null)).toBe(null);
	});

	// An icon's address can't be changed: once the secret in it has been typed over, it mustn't
	// come back the next time the icon is opened.
	it('keeps a secret typed on the screen over the old one in its address', () => {
		expect(secretToUse('old', 'typed', 'old')).toBe('typed');
		expect(secretToUse('newer', 'typed', 'old')).toBe('newer');
	});
});

describe('reloadDue', () => {
	// REGRESSION: the page that asks for the secret reloaded every 30 seconds, wiping what was
	// typed. Left alone, it reloads again, so the screen still comes back by itself.
	it('waits while the secret is being typed', () => {
		const now = 10 * 60_000;
		expect(reloadDue(true, 0, now)).toBe(true);
		expect(reloadDue(true, now - 20_000, now)).toBe(false);
		expect(reloadDue(true, now - 3 * 60_000, now)).toBe(true);
		expect(reloadDue(false, 0, now)).toBe(false);
	});
});
