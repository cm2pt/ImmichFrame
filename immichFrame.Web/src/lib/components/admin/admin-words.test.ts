import { describe, expect, it } from 'vitest';
import { describeUnsavedChange } from './admin-history';
import { coordinatesText, typedCoordinates } from './look-summaries';

// The page's own words, read from its components: wordings settled on one form, so a second
// form doesn't creep back.
const sources = import.meta.glob('./*.svelte', {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;
const components = Object.entries(sources).map(([path, text]) => ({
	file: path.slice(2),
	text
}));
const source = (file: string) => components.find((c) => c.file === file)!.text;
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

describe('one wording each', () => {
	it('REGRESSION: every tab title ends in " – ImmichFrame Admin"', () => {
		// Sign In, Set Up and Can’t Connect said "– ImmichFrame", the editor "– ImmichFrame Admin".
		const titles = components.flatMap(({ text }) =>
			[...text.matchAll(/document\.title = ([^;]+);/g)].map((m) => m[1])
		);
		expect(titles.length).toBeGreaterThan(3);
		for (const title of titles.flatMap((t) => t.match(/'[^']*'|`[^`]*`/g) ?? []))
			expect(title).toMatch(/ImmichFrame Admin['`]$/);
	});

	// REGRESSION: the turned-off and config-file screens kept the previous screen's tab title.
	it('names each screen before the editor in its tab, by its heading', () => {
		const page = source('admin-page.svelte');
		const headings = [...page.matchAll(/<h1\b[^>]*>([^<]+)<\/h1>/g)].map((m) => m[1].trim());
		expect(headings).toEqual(
			expect.arrayContaining(['Admin Page Is Turned Off', 'Settings Come from a Config File'])
		);
		for (const heading of headings)
			expect(page).toContain(`document.title = '${heading} – ImmichFrame Admin'`);
	});

	it('REGRESSION: examples say "like", never "e.g."', () => {
		expect(filesWith(/\be\.g\./)).toEqual([]);
	});

	it('REGRESSION: a negative coordinate is written with a minus sign', () => {
		// Written for people, with a space after the comma (a stored value has none).
		expect(filesWith(/\d\.\d+, -\d/)).toEqual([]);
	});

	it('REGRESSION: "Never show" has one capitalisation', () => {
		expect(filesWith(/Never Show|Never-show/)).toEqual([]);
		expect(describeUnsavedChange('Accounts.0.excludedAlbums', ['Family'], ['x'])).toBe(
			'Never show albums changed'
		);
	});

	it('REGRESSION: no straight apostrophe in the preview’s sample calendar', () => {
		expect(filesWith(/grandma's|Grandma's/)).toEqual([]);
	});

	it('REGRESSION: the secret, the account sheet and Remove Account… keep their names', () => {
		expect(filesWith(/Set a Frame Secret|>Create…<|"New Account"/)).toEqual([]);
		expect(filesWith(/>\s*Remove Account\s*</)).toEqual([]);
	});
});

describe('the words each moment uses', () => {
	it('REGRESSION: a restore’s toast and History row say when the settings were from', () => {
		// The toast said "Restored the settings from …" and the row "Restored version 12".
		expect(source('admin-editor-shell.svelte')).toContain('restoredToast(when)');
		expect(source('recent-activity.svelte')).toContain('datedRestores(');
		expect(filesWith(/Restored the settings from|Restored version/)).toEqual([]);
	});

	it('REGRESSION: turning weather off is said "Weather turned off"', () => {
		// Its toast said "Turned off weather", in another order from every other toast.
		expect(source('admin-editor-shell.svelte')).toContain("noteNext('Weather turned off')");
		expect(filesWith(/Turned off weather|Weather removed/)).toEqual([]);
	});

	it('REGRESSION: a setup that couldn’t reach the server says the one sentence for it', () => {
		// It said "Setup failed. Is the server reachable?". The sentence itself is setupAnswer's
		// (sign-in.test.ts); the page says what it gives.
		expect(source('admin-page.svelte')).toMatch(/= setupAnswer\(res\)/);
	});

	// REGRESSION: the page built its own messages for these and the tested helpers went unused
	// (no DOM in these tests to sign in or save through, so the page's calls are read instead).
	it('says save failures and sign-in lockouts through their tested helpers', () => {
		const page = source('admin-page.svelte');
		expect(page).toContain('return failedPut(res.status, res.data);');
		expect(page).toMatch(
			/stopLockout = countDownLockout\(res\.headers, \(words\) => \(loginError = words\)\)/
		);
		expect(filesWith(/Is the server reachable/)).toEqual([]);
	});

	it('REGRESSION: the location field stores a typed minus sign as the server reads it', () => {
		// "38.72, −9.14" pasted from the page's own placeholder was stored with U+2212, which the
		// server can't parse.
		expect(source('weather-location.svelte')).toMatch(
			/oninput=\{\(v\) => \(general\.weatherLatLong = typedCoordinates\(v\)\)\}/
		);
	});

	it('REGRESSION: no "admin UI" or "declaratively" in what the page says', () => {
		// The file and disabled screens said "configured declaratively" and "the admin UI".
		expect(filesWith(/admin UI|declaratively/i)).toEqual([]);
	});
});

describe('coordinates', () => {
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
