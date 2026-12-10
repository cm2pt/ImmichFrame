import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import PaneBar from './pane-bar.svelte';
import { AdminEditor } from './admin-editor.svelte';
import { SaveEngine } from './admin-save.svelte';
import AdminEditorShell from './admin-editor-shell.svelte';
import { SPLIT_MEDIA } from './idiom';
import shellSource from './admin-editor-shell.svelte?raw';

const fs = 'node:fs';
const { readFileSync } = await import(/* @vite-ignore */ fs);
const css: string = readFileSync(new URL('../../../app.css', import.meta.url), 'utf8');

const bar = (props: { title: string; back?: string | null; scrolled?: boolean }) =>
	render(PaneBar, { props: { scrolled: false, onback: () => {}, ...props } }).body;

function shell(): string {
	const editor = new AdminEditor();
	editor.load({ General: {}, Accounts: [] });
	const engine = new SaveEngine(editor, {
		put: async () => ({ kind: 'saved', warnings: [] }),
		blocked: () => false,
		typingIn: () => null,
		modalOpen: () => false,
		names: (accounts) => accounts.map((a, i) => a.name || `Account ${i + 1}`)
	});
	return render(AdminEditorShell, {
		props: {
			editor,
			engine,
			onreload: async () => {},
			onreloadtheirs: () => {},
			onlogout: () => {}
		}
	}).body;
}

// REGRESSION: a touch iPad had no nav bar. The in-page "‹ Photos" link and the 34 px large title
// scrolled away with the page, and nothing stayed pinned to say where you were or go back.
describe('a touch iPad’s nav bar', () => {
	it('is pinned over the page, on an iPad only', () => {
		const body = bar({ title: 'Clock & Captions' });
		const root = /<div class="if-pane-bar ([^"]*)"/.exec(body)![1];
		expect(root).toMatch(/\bsticky top-0\b/);
		expect(root).toMatch(/\bhidden\b/);
		expect(root).toMatch(/\bipad:flex\b/);
		expect(root).not.toMatch(/(?<![\w-])(split|mac):flex/);
	});

	it('centres the title in 17 pt semibold, in px', () => {
		const body = bar({ title: 'Clock & Captions' });
		expect(body).toMatch(
			/<span class="[^"]*left-1\/2 -translate-x-1\/2[^"]*text-\[17px\][^"]*font-semibold[^"]*"[^>]*>Clock &amp; Captions<\/span>/
		);
	});

	it('goes back to the parent by name on a pushed page', () => {
		const body = bar({ title: 'Clock & Captions', back: 'Slideshow & Look' });
		expect(body).toMatch(
			/<button type="button" class="[^"]*text-\[17px\][^"]*text-primary[^"]*" aria-label="Back to Slideshow &amp; Look"/
		);
		// Server-side nothing is measured yet, so the words wait for the room to be known.
		expect(body).toContain('aria-hidden="true">Slideshow &amp; Look</span>');
		expect(body).toMatch(/min-h-11/);
	});

	it('REGRESSION: never cuts the title off; the back button gives way to it', () => {
		// On an iPad mini held upright the title was truncated to "Weath…" beside a back button
		// allowed 40% of the bar.
		const body = bar({ title: 'Weather & Calendars', back: 'Slideshow & Look' });
		const shown =
			/<span class="([^"]*)" style="width: max-content; max-width: calc\(100% - \d+px\)"/.exec(
				body
			)!;
		expect(shown[1]).not.toMatch(/\btruncate\b/);
		expect(shown[1]).toMatch(/\btext-balance\b/);
		expect(body).not.toMatch(/max-w-\[40%\]/);
	});

	it('REGRESSION: spans an iPad pane with 20 pt margins, as iPadOS gives one', () => {
		// The pane kept a Mac's 2.5 rem (42.5 px) margins: on an iPad mini held upright "No screens online"
		// wrapped word by word and account summaries were cut short.
		expect(/<main\b[^>]*class="([^"]*)"/.exec(shell())![1]).toMatch(/(\s|^)ipad:px-\[20px\](\s|$)/);
		expect(/<div class="if-pane-bar ([^"]*)"/.exec(bar({ title: 'Photos' }))![1]).toMatch(
			/(\s|^)ipad:-mx-\[20px\](\s|$)/
		);
	});

	it('has no back button at a section’s top level', () => {
		expect(bar({ title: 'Photos' })).not.toContain('<button');
	});

	it('turns solid once the page scrolls under it', () => {
		expect(bar({ title: 'Photos', scrolled: true })).toMatch(/if-pane-bar [^"]*border-sep/);
		expect(bar({ title: 'Photos' })).toMatch(/if-pane-bar [^"]*border-transparent/);
	});

	it('is in every pane, and the page has no back link of its own that scrolls away', () => {
		const body = shell();
		expect(body).toMatch(/<div class="if-pane-bar [^"]*"[^>]*>.*?Photos<\/span>/s);
		expect(body).not.toMatch(/if-not-mac/);
	});

	it('takes over the large title beside the sidebar: the heading stays, out of sight', () => {
		const split = css.indexOf(
			`@media ${SPLIT_MEDIA.replace(/, /g, ',\n\t')} {\n\t/* Beside the sidebar`
		);
		expect(split).toBeGreaterThan(-1);
		const rule = css.slice(split, css.indexOf('}', split));
		expect(rule).toMatch(/h1\[data-page-title\]\s*\{\s*position: absolute;/);
	});
});

describe('the sidebar in a short window', () => {
	// REGRESSION: the sidebar was the window's height with no overflow: in a short window (an
	// iPhone on its side then, a short Mac window still) History & Backup, Advanced, Open Frame
	// and Lock were below the bottom edge and couldn't be scrolled to.
	it('scrolls on its own, so every row and Lock stay in reach', () => {
		const aside = /<aside class="([^"]*)"/.exec(shell())![1].split(/\s+/);
		expect(aside).toEqual(expect.arrayContaining(['sticky', 'h-dvh', 'overflow-y-auto']));
	});

	// REGRESSION: the whole sidebar scrolled, search field and app name with it, and Open Frame
	// and Lock followed the list. As in System Settings, only the list scrolls: the search field
	// stays at the top and the window actions at the bottom.
	it('scrolls only the list, between the search field and the window actions', () => {
		const body = shell();
		const aside = body.slice(body.indexOf('<aside'), body.indexOf('</aside>'));
		const nav = /<nav class="([^"]*)" aria-label="Sections"/.exec(aside)![1].split(/\s+/);
		// Sized by the room it's given, not by its rows (contain: size), so the column above it can
		// shrink: without it the list asked for all its rows and the whole sidebar scrolled.
		expect(nav).toEqual(expect.arrayContaining(['[contain:size]', 'flex-1', 'overflow-y-auto']));
		// A few rows stay in view however short the window; below that the sidebar itself scrolls.
		expect(nav.some((c) => /^min-h-\[\d+px\]$/.test(c))).toBe(true);
		const top = /<div class="([^"]*)">\s*<div class="mb-4 flex items-center/.exec(aside)![1];
		expect(top.split(/\s+/)).toEqual(expect.arrayContaining(['flex', 'flex-1', 'flex-col']));
		const search = aside.indexOf('type="search"');
		expect(search).toBeGreaterThan(-1);
		expect(search).toBeLessThan(aside.indexOf('aria-label="Sections"'));
		expect(aside.indexOf('Lock')).toBeGreaterThan(aside.indexOf('</nav>'));
		// The results take the list's place while searching, and scroll the same way.
		const searchSource: string = readFileSync(
			new URL('./settings-search.svelte', import.meta.url),
			'utf8'
		);
		expect(searchSource).toMatch(
			/'mt-3 flex min-h-\[\d+px\] flex-1 flex-col gap-3 overflow-y-auto overscroll-contain \[contain:size\]'/
		);
		expect(searchSource).toMatch(/`relative flex flex-col \$\{query\.trim\(\) \? 'flex-1' : ''\}`/);
	});
});

describe('a touch iPad’s sidebar', () => {
	// REGRESSION: it was the Mac's 240 px column of 36 px rows, headed by a 15 px app name, with
	// the large title in the page beside it.
	it('is iPadOS Settings’ column: 320 px, 44 pt rows, headed by the large title', () => {
		const body = shell();
		expect(body).toMatch(/class="bg-sidebar [^"]*split:block[^"]*ipad:w-\[320px\]/);
		expect(body).toMatch(
			/<p class="[^"]*hidden[^"]*text-\[34px\][^"]*font-bold[^"]*ipad:block[^"]*">\s*ImmichFrame\s*<\/p>/
		);
		const rows = [...body.matchAll(/<a href="#[a-z]+" class="([^"]*)"[^>]*id="sidebar-/g)];
		expect(rows.length).toBeGreaterThan(3);
		for (const [, cls] of rows) expect(cls).toMatch(/\bipad:min-h-11\b/);
		// The save bar and the toast clear the wider column (they're only drawn while up).
		expect(shellSource.match(/split:ml-\[15rem\] ipad:ml-\[320px\]/g)).toHaveLength(2);
	});
});
