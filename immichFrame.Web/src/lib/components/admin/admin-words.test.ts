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

	// People copy it into a bug report, so it says whose version it is.
	it('says that this version isn’t the official one, wherever it shows the version', () => {
		const lines = shown.flatMap(({ text }) => text.match(/ImmichFrame \$\{.*?`/g) ?? []);
		expect(lines).not.toEqual([]);
		for (const line of lines) expect(line).toBe('ImmichFrame ${frameVersion} (unofficial)`');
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

	// A wrong paste was told to be "an ID or an address", and later not to be a link from Immich,
	// which a share link is.
	it('REGRESSION: a wrong paste is told what to paste', () => {
		expect(filesWith(/look like (an ID|a link from Immich)/)).toEqual([]);
		expect(filesWith(/Open it in Immich and copy the address from the browser\./)).toEqual([
			'item-checklist.svelte'
		]);
	});

	it('REGRESSION: examples say "like", never "e.g."', () => {
		expect(filesWith(/\be\.g\./)).toEqual([]);
	});

	it('REGRESSION: a negative coordinate is written with a minus sign', () => {
		// Written for people, with a space after the comma (a stored value has none).
		expect(filesWith(/\d\.\d+, -\d/)).toEqual([]);
	});

	// The row, the menu and the words say "Never show"; its sheet's title is Title Case, as a
	// title is ("Never Show", beside "Albums" and "People").
	it('REGRESSION: "Never show" has one capitalisation, and its sheet a title’s', () => {
		expect(filesWith(/Never-show/)).toEqual([]);
		expect(filesWith(/Never Show/)).toEqual(['account-photos.svelte']);
		const photos = shown.find((c) => c.file === 'account-photos.svelte')!.text;
		expect(photos.match(/Never Show/g)).toHaveLength(1);
		expect(photos).toMatch(/<Sheet\s+title=\{picking === 'never'\s+\? 'Never Show'/);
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

	it('REGRESSION: History says so when nothing has been saved yet', () => {
		// A new install had only the page's title over an empty page.
		expect(source('recent-activity.svelte')).toMatch(
			/\{:else if !rows\.length\}[\s\S]{0,400}No changes yet/
		);
	});

	// The page's answers to setting up, signing in and saving are sorted by tested functions
	// (setupAnswer, signInAnswer, failedPut: sign-in.test.ts, admin-save-words.test.ts). These
	// tests have no DOM to set up, sign in or save through, so for each of those moments one
	// check reads that the page goes by its function.
	it('REGRESSION: a setup that couldn’t reach the server says the one sentence for it', () => {
		// It said "Setup failed. Is the server reachable?", and blamed the password.
		expect(source('admin-page.svelte')).toContain('const answer = setupAnswer(res);');
		expect(filesWith(/Is the server reachable/)).toEqual([]);
	});

	it('REGRESSION: signing in goes by signInAnswer, and counts a lockout down', () => {
		// The page dropped the 429's Retry-After, and the lockout never counted down.
		expect(source('admin-page.svelte')).toMatch(
			/const answer = signInAnswer\(res\);[\s\S]{0,300}countDownLockout\(\s*answer\.lockout,/
		);
	});

	it('REGRESSION: a failed save is said by failedPut', () => {
		// The page built its own message ("Couldn’t reach…" for every failure).
		expect(source('admin-page.svelte')).toContain('return failedPut(res.status, res.data);');
	});

	it('REGRESSION: the location field stores a typed minus sign as the server reads it', () => {
		// "45.51, −73.57" pasted from the page's own placeholder was stored with U+2212, which the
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
		expect(coordinatesText('45.51,-73.57')).toBe('45.51, −73.57');
		expect(coordinatesText('-33.87, 151.21')).toBe('−33.87, 151.21');
		expect(coordinatesText('')).toBe('');
	});

	it('typed or pasted with a minus sign, are stored as the server reads them', () => {
		expect(typedCoordinates('45.51, −73.57')).toBe('45.51, -73.57');
		expect(typedCoordinates('45.51, -73.57')).toBe('45.51, -73.57');
	});
});
