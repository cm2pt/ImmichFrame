import { describe, expect, it } from 'vitest';
import { describeUnsavedChange } from './admin-history';
import { coordinatesText, typedCoordinates } from './look-summaries';

// The page's own words, read from its components: wordings the design-consistency pass settled
// on one form for, so a second form doesn't creep back. (Node's types aren't installed, so the
// module names aren't literals.)
const fs = 'node:fs';
const { readFileSync, readdirSync } = await import(/* @vite-ignore */ fs);
const dir = new URL('./', import.meta.url);
const components: { file: string; text: string }[] = readdirSync(dir)
	.filter((f: string) => f.endsWith('.svelte'))
	.map((file: string) => ({ file, text: readFileSync(new URL(file, dir), 'utf8') as string }));
// What can be shown: the components without their comments.
const shown = components.map(({ file, text }) => ({
	file,
	text: text
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^\s*\/\/.*$/gm, '')
}));
const filesWith = (pattern: RegExp) =>
	shown.filter(({ text }) => pattern.test(text)).map(({ file }) => file);

describe('one wording each (C1)', () => {
	it('REGRESSION: every tab title ends in " – ImmichFrame Admin" (F20)', () => {
		// Sign In, Set Up and Can’t Connect said "– ImmichFrame", the editor "– ImmichFrame Admin".
		const titles = components.flatMap(({ text }) =>
			[...text.matchAll(/document\.title = ([^;]+);/g)].map((m) => m[1])
		);
		expect(titles.length).toBeGreaterThan(3);
		for (const title of titles.flatMap((t) => t.match(/'[^']*'|`[^`]*`/g) ?? []))
			expect(title).toMatch(/ImmichFrame Admin['`]$/);
	});

	it('REGRESSION: examples say "like", never "e.g." (F18)', () => {
		expect(filesWith(/\be\.g\./)).toEqual([]);
	});

	it('REGRESSION: a negative coordinate is written with a minus sign (F18)', () => {
		// Written for people, with a space after the comma (a stored value has none).
		expect(filesWith(/\d\.\d+, -\d/)).toEqual([]);
	});

	it('REGRESSION: "Never show" has one capitalisation (F12)', () => {
		expect(filesWith(/Never Show|Never-show/)).toEqual([]);
		expect(describeUnsavedChange('Accounts.0.excludedAlbums', ['Family'], ['x'])).toBe(
			'Never show albums changed'
		);
	});

	it('REGRESSION: no straight apostrophe in the preview’s sample calendar (F17)', () => {
		expect(filesWith(/grandma's|Grandma's/)).toEqual([]);
	});

	it('REGRESSION: the secret, the account sheet and Remove Account… keep their names (F7, F14, F21)', () => {
		expect(filesWith(/Set a Frame Secret|>Create…<|"New Account"/)).toEqual([]);
		expect(filesWith(/>\s*Remove Account\s*</)).toEqual([]);
	});
});

describe('coordinates (C1 F18)', () => {
	it('are shown with a space and a true minus sign', () => {
		expect(coordinatesText('38.72,-9.14')).toBe('38.72, −9.14');
		expect(coordinatesText('-33.87, 151.21')).toBe('−33.87, 151.21');
		expect(coordinatesText('')).toBe('');
	});

	it('typed or pasted with a minus sign, are stored as the server reads them', () => {
		expect(typedCoordinates('38.72, −9.14')).toBe('38.72, -9.14');
		expect(typedCoordinates('38.72, -9.14')).toBe('38.72, -9.14');
	});
});
