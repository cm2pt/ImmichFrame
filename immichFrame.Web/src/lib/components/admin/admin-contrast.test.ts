import { describe, expect, it } from 'vitest';
import { sidebarLabel, sidebarSelected } from './sidebar-row';

// Read as a file: Vitest hands stylesheets imported with ?raw over empty. (Node's types aren't
// installed, so the module name isn't a literal.)
const fs = 'node:fs';
const { readdirSync, readFileSync } = await import(/* @vite-ignore */ fs);
const css: string = readFileSync(new URL('../../../app.css', import.meta.url), 'utf8');
const source = (file: string): string => readFileSync(new URL(file, import.meta.url), 'utf8');
const components: string[] = readdirSync(new URL('.', import.meta.url)).filter((f: string) =>
	f.endsWith('.svelte')
);
/** The opening tag of the element that carries `marker` (an id, a label's text…). */
function tagWith(file: string, marker: string): string {
	const text = source(file);
	const at = text.indexOf(marker);
	expect(at, `${marker} in ${file}`).toBeGreaterThan(-1);
	const start = text.lastIndexOf('<', at);
	return text.slice(start, text.indexOf('>', at) + 1);
}

/** WCAG 2 contrast ratio between two #rrggbb colours. */
function contrast(a: string, b: string): number {
	const lum = (hex: string) => {
		const [r, g, bl] = [1, 3, 5]
			.map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
			.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
	return (x + 0.05) / (y + 0.05);
}

describe('admin colours', () => {
	it('REGRESSION: the selected sidebar row keeps white text at 4.5:1 in both appearances (Q-F11)', () => {
		// It was white on #007aff (4.0:1) and #0a84ff (3.6:1). The row's classes (sidebar-row.ts)
		// carry its blue for each appearance.
		const light = /(?:^|\s)bg-\[(#[0-9a-f]{6})\]/i.exec(sidebarSelected)![1];
		const dark = /(?:^|\s)dark:bg-\[(#[0-9a-f]{6})\]/i.exec(sidebarSelected)![1];
		expect(sidebarSelected).toContain('text-white');
		expect(contrast('#ffffff', light)).toBeGreaterThanOrEqual(4.5);
		expect(contrast('#ffffff', dark)).toBeGreaterThanOrEqual(4.5);
	});

	it('fills with white text (Done, the highlighted result) reach 4.5:1', () => {
		const strong = /--if-accent-strong:\s*(#[0-9a-f]{6})/i.exec(css)![1];
		expect(contrast('#ffffff', strong)).toBeGreaterThanOrEqual(4.5);
	});

	it('REGRESSION: the big blue buttons (Add Immich Account…, Try Again) take the deeper blue', () => {
		// They were white on the control blue: 4.0:1 in light, 3.6:1 in dark, on the first page
		// a new owner sees. `.bg-accent` is the strong accent with white text.
		const strong = /--if-accent-strong:\s*(#[0-9a-f]{6})/i.exec(css)![1];
		const darkStrong =
			/\.dark \.if-admin\s*\{[^}]*--if-accent-strong:\s*(#[0-9a-f]{6})/i.exec(css)?.[1] ?? strong;
		for (const [file, marker] of [
			['page-photos.svelte', 'mt-5 min-h-11 rounded-full'],
			['admin-page.svelte', 'onclick={loadStatus}>Try Again']
		]) {
			const tag = tagWith(file, marker);
			expect(tag).toMatch(/(^|\s|")bg-accent(\s|")/);
			expect(tag).not.toContain('accent-fill');
		}
		expect(contrast('#ffffff', strong)).toBeGreaterThanOrEqual(4.5);
		expect(contrast('#ffffff', darkStrong)).toBeGreaterThanOrEqual(4.5);
	});

	it('no white text sits on the control blue anywhere in the admin', () => {
		for (const file of components) {
			for (const m of source(file).matchAll(/class="[^"]*"/g)) {
				const cls = m[0];
				const fills = /(?:^|[\s"])((?:[\w-]+:)*)bg-\[var\(--if-accent-fill\)\]/g;
				for (const [, variant] of cls.matchAll(fills)) {
					// The same state (plain, hover:, focus-visible:…) mustn't also turn the text white.
					expect(cls, file).not.toContain(`${variant}text-white`);
				}
			}
		}
	});

	it('REGRESSION: a Mac alert’s destructive button label reaches 4.5:1 in both appearances', () => {
		// Red on the push button's grey was 4.1:1 in light and 3.4:1 in dark. The grey is the
		// alert's own (rgb 242 242 247 / 44 44 46) under the button's 6% black / 12% white tint,
		// as the browser draws it.
		const mac =
			/'(bg-black\/\[0\.06\] text-\[(#[0-9a-f]{6})\] dark:bg-white\/\[0\.12\] dark:text-\[(#[0-9a-f]{6})\])'/i.exec(
				source('alert-dialog.svelte')
			)!;
		expect(contrast(mac[2], '#e1e1e6')).toBeGreaterThanOrEqual(4.5);
		expect(contrast(mac[3], '#454547')).toBeGreaterThanOrEqual(4.5);
	});

	it('REGRESSION: the sidebar’s small print reaches 4.5:1 on its own grey', () => {
		// Search result groups ("Photos › Family") used the page's secondary grey: 4.3:1 on the
		// sidebar's light surface (rgb 232 232 237 / 0.7 over the window, #ececf0).
		const light = /(?:^|\s)text-\[(#[0-9a-f]{6})\]/i.exec(sidebarLabel)![1];
		const dark = /(?:^|\s)dark:text-\[(#[0-9a-f]{6})\]/i.exec(sidebarLabel)![1];
		expect(contrast(light, '#ececf0')).toBeGreaterThanOrEqual(4.5);
		expect(contrast(dark, '#1c1c1e')).toBeGreaterThanOrEqual(4.5);
		// Used by the search results' group labels and reasons, and the no-results line.
		expect(source('settings-search.svelte').match(/\bsidebarLabel\b/g)!.length).toBeGreaterThan(3);
	});
});
