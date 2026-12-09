import { describe, expect, it } from 'vitest';
import { MAC_MEDIA } from './motion';

// Read as files: Vitest hands stylesheets imported with ?raw over empty. (Node's types aren't
// installed, so the module name isn't a literal.)
const fs = 'node:fs';
const { readdirSync, readFileSync } = await import(/* @vite-ignore */ fs);
const css: string = readFileSync(new URL('../../../app.css', import.meta.url), 'utf8');
const components: [string, string][] = readdirSync(new URL('.', import.meta.url))
	.filter((f: string) => f.endsWith('.svelte'))
	.map((f: string) => [f, readFileSync(new URL(f, import.meta.url), 'utf8')]);

/** The body of the rule (an @media block) that starts at `start` in the stylesheet. */
function bodyAt(start: number): string {
	const open = css.indexOf('{', start);
	let depth = 0;
	for (let i = open; i < css.length; i++) {
		if (css[i] === '{') depth++;
		if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
	}
	throw new Error('unbalanced');
}
/** The bodies of every rule whose prelude matches, in order. */
const blocks = (prelude: RegExp): string[] =>
	[...css.matchAll(new RegExp(prelude, 'g'))].map((m) => bodyAt(m.index));
/** The body of the first rule whose prelude matches. */
function block(prelude: RegExp): string {
	const [first] = blocks(prelude);
	expect(first, String(prelude)).toBeDefined();
	return first;
}

describe('which idiom a window gets', () => {
	it('REGRESSION: a Mac gets the Mac idiom wherever the sidebar is, from 768 px', () => {
		// The Mac sizes started at 1024 px: a half-screen Mac window got iOS switches, 15 px
		// labels and 53 px rows, with an iPad title instead of the toolbar.
		expect(MAC_MEDIA).toBe('(min-width: 768px) and (pointer: fine)');
		expect(css).toContain(`@custom-variant mac (@media ${MAC_MEDIA});`);
		const macBlock = block(
			/@media \(min-width: 768px\) and \(pointer: fine\) \{\s*\/\* Text sizes/
		);
		expect(macBlock).toContain("[role='switch']");
		expect(macBlock).toContain('.if-mac-only');
		expect(css).not.toMatch(/min-width:\s*1024px/);
	});

	it('REGRESSION: switches are green everywhere but a Mac, an iPad included', () => {
		// Only phones had green switches; an iPad's were the Mac's blue.
		const green = block(/@media not \(\(min-width: 768px\) and \(pointer: fine\)\)/);
		expect(green).toMatch(/\[role='switch'\]\.bg-accent\s*\{\s*background: #34c759/);
		expect(css).not.toMatch(/@media \(max-width: 767px\)\s*\{\s*\.if-admin \[role='switch'\]/);
	});

	it('REGRESSION: an iPad’s text is set in px at iPadOS sizes, not in rem on the 17 px root', () => {
		// md:text-[0.875rem] came out at 14.875 px on an iPad, where iPadOS Settings uses 17 pt.
		for (const [file, text] of components) {
			expect(text, file).not.toMatch(/(?<![\w-])md:text-\[[\d.]+rem\]/);
		}
		const row = components.find(([f]) => f === 'setting-row.svelte')![1];
		expect(row).toMatch(/text-\[0\.9375rem\] mac:text-\[13px\][^"]*md:text-\[17px\]/);
	});

	it('the Mac’s compact control heights stay off an iPad, which keeps touch sizes', () => {
		const btn = components.find(([f]) => f === 'btn.svelte')![1];
		expect(btn).not.toMatch(/(?<![\w-])md:h-/);
		expect(btn).toMatch(/small:\s*'[^']*mac:h-7/);
	});

	it('REGRESSION: a Mac’s bar and toast words are 13 px, not 0.8125–0.875 rem', () => {
		// On the 17 px root they came out at 13.8 and 14.9 px, the toast's Undo larger than its
		// message.
		const macBlock = block(
			/@media \(min-width: 768px\) and \(pointer: fine\) \{\s*\/\* Text sizes/
		);
		expect(macBlock).toMatch(
			/:is\(\.if-savebar, \.if-savebar-toast\) :is\(p, button:not\(\[data-size\]\)\)\s*\{\s*font-size: 13px/
		);
		expect(macBlock).toMatch(/aside \.text-\\\[0\\\.75rem\\\],[^{]*\{\s*font-size: 11px/);
	});
});

describe('dark mode on a Mac or iPad', () => {
	it('REGRESSION: the bar’s fade ends in the window’s own grey, not black', () => {
		// It faded to #000 over a #1e1e1e window: a black band behind "Not saved".
		const wide = blocks(/@media \(min-width: 768px\) \{/);
		const fade = wide.join('').match(/\.dark \.if-admin \.if-savebar-fade\s*\{([^}]*)\}/)![1];
		const window = wide
			.join('')
			.match(/\.dark \.if-admin,\s*html\.dark\.if-admin-root\s*\{([^}]*)\}/)![1];
		const grey = /background:\s*(#[0-9a-f]{6})/i.exec(window)![1];
		expect(grey).toBe('#1e1e1e');
		expect(fade).toContain(`linear-gradient(to top, ${grey} 45%, rgb(30 30 30 / 0))`);
	});
});
