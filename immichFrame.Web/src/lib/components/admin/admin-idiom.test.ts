import { describe, expect, it } from 'vitest';
import { IPAD_MEDIA, MAC_MEDIA, PHONE_MEDIA, SPLIT_MEDIA } from './idiom';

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
		expect(MAC_MEDIA).toBe('(width >= 768px) and (pointer: fine)');
		expect(css).toContain(`@custom-variant mac (@media ${MAC_MEDIA});`);
		const macBlock = block(/@media \(width >= 768px\) and \(pointer: fine\) \{\s*\/\* Text sizes/);
		expect(macBlock).toContain("[role='switch']");
		expect(macBlock).toContain('.if-mac-only');
		expect(css).not.toMatch(/min-width:\s*1024px/);
	});

	it('REGRESSION: switches are green everywhere but a Mac, an iPad included', () => {
		// Only phones had green switches; an iPad's were the Mac's blue.
		const green = block(/@media not \(\(width >= 768px\) and \(pointer: fine\)\)/);
		expect(green).toMatch(/\[role='switch'\]\.bg-accent\s*\{\s*background: #34c759/);
		expect(css).not.toMatch(/@media \(max-width: 767px\)\s*\{\s*\.if-admin \[role='switch'\]/);
	});

	it('REGRESSION: an iPad’s text is set in px at iPadOS sizes, not in rem on the 17 px root', () => {
		// md:text-[0.875rem] came out at 14.875 px on an iPad, where iPadOS Settings uses 17 pt.
		for (const [file, text] of components) {
			expect(text, file).not.toMatch(/(?<![\w-])(md|split|ipad):text-\[[\d.]+rem\]/);
		}
		const row = components.find(([f]) => f === 'setting-row.svelte')![1];
		expect(row).toMatch(/text-\[0\.9375rem\] mac:text-\[13px\][^"]*split:text-\[17px\]/);
	});

	it('REGRESSION: every rem text size has a px size beside it for the iPad', () => {
		// Base sizes (text-[0.8125rem], text-sm) came out fractional on an iPad too, on the 17 px
		// root: 13.8125 px group headers and segmented controls, 14.875 px counts, 12.75 px labels.
		// Each class string that sets one also sets the iPad's px size, as split: or ipad:.
		const base = /(?<![\w:[-])(text-\[[\d.]+rem\]|text-(xs|sm|base|lg|xl))(?![\w-])/g;
		const quotes = ['"', "'", '`'];
		const missing: string[] = [];
		for (const [file, text] of components) {
			for (const m of text.matchAll(base)) {
				const from = Math.max(...quotes.map((q) => text.lastIndexOf(q, m.index)));
				const ends = quotes.map((q) => text.indexOf(q, m.index)).filter((i) => i > -1);
				const string = text.slice(from + 1, Math.min(...ends));
				if (!/(?<![\w-])(split|ipad):text-\[\d+px\]/.test(string)) missing.push(`${file}: ${m[0]}`);
			}
		}
		expect(missing).toEqual([]);
	});

	it('REGRESSION: an iPad’s group headers are iPadOS’s: small capitals, secondary grey, 13 px', () => {
		// From 640 px they took the Mac's sentence case, semibold, in the label colour, at 13.8 px.
		const card = components.find(([f]) => f === 'page-card.svelte')![1];
		const header = /<h2\s+class="if-group-header ([^"]*)"/.exec(card)![1].split(/\s+/);
		expect(header).toEqual(expect.arrayContaining(['uppercase', 'text-label-2', 'text-[13px]']));
		expect(header.filter((c) => /^(sm|md|split|ipad):/.test(c))).toEqual([]);
		expect(header).toEqual(expect.arrayContaining(['mac:normal-case', 'mac:font-semibold']));
		expect(header.some((c) => /^font-(semibold|bold|medium)$/.test(c))).toBe(false);
	});

	it('REGRESSION: an iPhone’s group headers are 13 pt too, not 0.8125 rem', () => {
		// On the 17 px root text-[0.8125rem] came out at 13.81 px on a phone.
		const card = components.find(([f]) => f === 'page-card.svelte')![1];
		const headers = [...card.matchAll(/class="if-group-header ([^"]*)"/g)].map((m) =>
			m[1].split(/\s+/)
		);
		expect(headers).toHaveLength(2);
		for (const header of headers) {
			expect(header).toContain('text-[13px]');
			expect(header.filter((c) => /text-\[[\d.]+rem\]/.test(c))).toEqual([]);
		}
		// The phone's search results are grouped the same way.
		const search = components.find(([f]) => f === 'settings-search.svelte')![1];
		const results = /'(text-label-2 [^']*uppercase[^']*)'/.exec(search)![1].split(/\s+/);
		expect(results).toContain('text-[13px]');
		expect(results.filter((c) => /text-\[[\d.]+rem\]/.test(c))).toEqual([]);
	});

	it('REGRESSION: pop-up buttons and the status card’s action keep 44 pt touch targets on an iPad', () => {
		// popup-select shrank to 28 px (md:h-7) and the status action dropped its 44 pt minimum
		// (md:min-h-0) from 768 px, an iPad included.
		const popup = components.find(([f]) => f === 'popup-select.svelte')![1];
		const status = components.find(([f]) => f === 'frame-status.svelte')![1];
		for (const [file, text] of [
			['popup-select.svelte', popup],
			['frame-status.svelte', status]
		]) {
			expect(text, file).not.toMatch(/(?<![\w-])(md|split|ipad):(h-[\d[]|my-0|min-h-0|py-1\b)/);
		}
		expect(popup).toMatch(/\bh-11 -my-1\.5\b/);
		expect(popup).toMatch(/mac:my-0/);
		expect(status).toMatch(/mac:min-h-0[^"]*mac:py-1/);
	});

	it('the Mac’s compact control heights stay off an iPad, which keeps touch sizes', () => {
		const btn = components.find(([f]) => f === 'btn.svelte')![1];
		expect(btn).not.toMatch(/(?<![\w-])(md|split|ipad):h-/);
		expect(btn).toMatch(/small:\s*'[^']*mac:h-7/);
	});

	it('REGRESSION: a Mac’s bar and toast words are 13 px, not 0.8125–0.875 rem', () => {
		// On the 17 px root they came out at 13.8 and 14.9 px, the toast's Undo larger than its
		// message.
		const macBlock = block(/@media \(width >= 768px\) and \(pointer: fine\) \{\s*\/\* Text sizes/);
		expect(macBlock).toMatch(
			/:is\(\.if-savebar, \.if-savebar-toast\) :is\(p, button:not\(\[data-size\]\)\)\s*\{\s*font-size: 13px/
		);
		expect(macBlock).toMatch(/aside \.text-\\\[0\\\.75rem\\\],[^{]*\{\s*font-size: 11px/);
	});
});

/** A media list as a pattern that allows the line breaks Prettier puts after its commas. */
const mediaPattern = (media: string) => media.replace(/[()]/g, '\\$&').replace(/, /g, ',\\s*');
/** Every @custom-variant in the stylesheet, one-line or block form, as written. */
const variantRules = (): string =>
	[...css.matchAll(/^@custom-variant [\w-]+ /gm)]
		.map((m) => {
			const end =
				css[css.indexOf(' ', m.index + 16) + 1] === '{' ? null : css.indexOf(';', m.index);
			return end === null
				? `${css.slice(m.index, css.indexOf('{', m.index))}{${bodyAt(m.index)}}`
				: css.slice(m.index, end + 1);
		})
		.join('\n');

describe('the order Tailwind writes the idiom variants in', () => {
	// Compiled with Tailwind itself: which utility wins when two apply is the order of the rules
	// it writes, not the order of the classes in the markup.
	it('puts split: after md:, and mac: and ipad: after split:, each under its own media', async () => {
		const { compile } = await import('tailwindcss');
		const compiler = await compile(
			`@theme { --spacing: 0.25rem; --breakpoint-md: 48rem; }\n@tailwind utilities;\n${variantRules()}`
		);
		const out = compiler.build(['ipad:p-4', 'mac:p-3', 'split:p-2', 'md:p-1', 'max-split:p-5']);
		const at = (cls: string) => {
			const i = out.indexOf(`.${cls.replace(':', '\\:')} {`);
			expect(i, cls).toBeGreaterThan(-1);
			return i;
		};
		expect(at('md:p-1')).toBeLessThan(at('split:p-2'));
		expect(at('split:p-2')).toBeLessThan(at('mac:p-3'));
		expect(at('split:p-2')).toBeLessThan(at('ipad:p-4'));
		// REGRESSION: the one-line form split a media list at its commas, as if it were a list of
		// selectors, and wrote the coarse-pointer half as a selector that matched nothing.
		for (const [cls, media] of [
			['split:p-2', SPLIT_MEDIA],
			['mac:p-3', MAC_MEDIA],
			['ipad:p-4', IPAD_MEDIA]
		]) {
			expect(out, cls).toMatch(
				new RegExp(`@media ${mediaPattern(media)} \\{\\s*\\.${cls.replace(':', '\\\\:')} \\{`)
			);
		}
		expect(out).not.toMatch(/\\:p-\d \(/);
	});
});

describe('which windows get the sidebar', () => {
	type Pointer = 'fine' | 'coarse' | 'none';
	/** Whether a window of this size and pointer matches a media list (width, height, pointer). */
	const query = (media: string, width: number, height: number, pointer: Pointer) =>
		media.split(/,\s*/).some((part) =>
			[
				...part.matchAll(
					/\((min|max)-(width|height): ([\d.]+)px\)|\((width|height) (>=|<) ([\d.]+)px\)|\(pointer: (\w+)\)/g
				)
			].every((m) => {
				if (m[7]) return m[7] === pointer;
				if (m[4]) {
					const size = m[4] === 'width' ? width : height;
					return m[5] === '>=' ? size >= +m[6] : size < +m[6];
				}
				const size = m[2] === 'width' ? width : height;
				return m[1] === 'min' ? size >= +m[3] : size <= +m[3];
			})
		);
	const pointers = ['fine', 'coarse', 'none'] as const;
	// Fractional sizes too: a zoomed window is measured in fractions of a CSS pixel.
	const widths = [
		320, 390, 699, 699.99, 700, 744, 750, 767, 767.99, 768, 814, 834, 932, 1024, 1133, 1194, 1440
	];
	const heights = [340, 380, 430, 599, 599.99, 600, 744, 834, 900, 1133, 1194];

	it('REGRESSION: an iPad mini held upright (744 pt) keeps the sidebar', () => {
		// The split view started at 768 px for every pointer, so an iPad mini held upright got the
		// phone's list.
		for (const [w, h] of [
			[744, 1133],
			[1133, 744],
			[834, 1194],
			[1194, 834]
		]) {
			expect(query(SPLIT_MEDIA, w, h, 'coarse'), `${w}×${h}`).toBe(true);
			expect(query(IPAD_MEDIA, w, h, 'coarse'), `${w}×${h}`).toBe(true);
		}
		expect(query(SPLIT_MEDIA, 744, 1133, 'fine')).toBe(false);
		expect(query(SPLIT_MEDIA, 390, 844, 'coarse')).toBe(false);
	});

	it('REGRESSION: an iPhone on its side never gets the split view', () => {
		// From 700 px wide (768 before that) a touch window split whatever its height: an iPhone
		// on its side got a sidebar it couldn't scroll and iPad form sheets. iOS Settings never
		// splits on an iPhone.
		for (const [w, h] of [
			[750, 340],
			[814, 380],
			[844, 390],
			[932, 430]
		]) {
			for (const pointer of ['coarse', 'none'] as const) {
				expect(query(SPLIT_MEDIA, w, h, pointer), `${w}×${h} ${pointer}`).toBe(false);
				expect(query(IPAD_MEDIA, w, h, pointer), `${w}×${h} ${pointer}`).toBe(false);
			}
		}
	});

	it('REGRESSION: every window is exactly one of a Mac, an iPad or a phone', () => {
		// The iPad sizes asked for a coarse pointer: a wide window with no pointer got neither. And
		// the phone's question stopped at 767.98 px (699.98, 599.98): a window 767.99 px wide, as
		// a zoomed one can be, was neither a Mac nor a phone.
		for (const pointer of pointers) {
			for (const width of widths) {
				for (const height of heights) {
					const at = `${width}×${height} ${pointer}`;
					const mac = query(MAC_MEDIA, width, height, pointer);
					const ipad = query(IPAD_MEDIA, width, height, pointer);
					const phone = query(PHONE_MEDIA, width, height, pointer);
					expect([mac, ipad, phone].filter(Boolean), at).toHaveLength(1);
					expect(query(SPLIT_MEDIA, width, height, pointer), at).toBe(mac || ipad);
					if (width >= 768 && height >= 600) expect(phone, at).toBe(false);
				}
			}
		}
	});

	it('asks app.css’s questions in script, and a phone is everything else', () => {
		for (const [variant, media] of [
			['split', SPLIT_MEDIA],
			['max-split', PHONE_MEDIA],
			['ipad', IPAD_MEDIA]
		]) {
			expect(css, variant).toMatch(
				new RegExp(`@custom-variant ${variant} \\{\\s*@media ${mediaPattern(media)} \\{`)
			);
		}
		// The raw @media copies of the same questions in the stylesheet ask them the same way.
		const preludes = [...css.matchAll(/^\s*@media ([^{;]+) \{/gm)].map((m) =>
			m[1].replace(/,\s+/g, ', ')
		);
		const sized = preludes.filter((m) => /\b(width|height)\b/.test(m));
		expect(sized.length).toBeGreaterThan(5);
		for (const m of sized) {
			expect([SPLIT_MEDIA, PHONE_MEDIA, IPAD_MEDIA, MAC_MEDIA, `not (${MAC_MEDIA})`], m).toContain(
				m
			);
		}
		for (const file of ['admin-editor-shell.svelte', 'frame-status.svelte']) {
			const text = components.find(([f]) => f === file)![1];
			expect(text, file).not.toMatch(/48rem|768px/);
			expect(text, file).toContain('SPLIT_MEDIA');
		}
	});

	it('REGRESSION: no script asks its own size question instead of idiom.ts’s', () => {
		// The item picker asked (max-width: 47.99rem): an iPad mini held upright got the phone's
		// full-screen picker, and an iPhone on its side a popover.
		const sources = readdirSync(new URL('.', import.meta.url))
			.filter((f: string) => /\.(svelte|ts)$/.test(f) && !/\.test\.ts$/.test(f))
			.map((f: string) => [f, readFileSync(new URL(f, import.meta.url), 'utf8')]);
		const asked: string[] = [];
		for (const [file, text] of sources) {
			for (const m of text.matchAll(/(?:matchMedia|MediaQuery)\(\s*(['"`])([^'"`]*)\1/g)) {
				if (/\b(width|height)\b/.test(m[2])) asked.push(`${file}: ${m[2]}`);
			}
		}
		expect(asked).toEqual([]);
		const picker = sources.find(([f]: string[]) => f === 'item-picker.svelte')![1];
		expect(picker).toMatch(/matchMedia\(PHONE_MEDIA\)/);
	});
});

describe('dark mode on a Mac or iPad', () => {
	it('REGRESSION: a Mac’s bar fade ends in the window’s own grey, not black', () => {
		// It faded to #000 over a #1e1e1e window: a black band behind "Not saved".
		const mac = blocks(new RegExp(`@media ${mediaPattern(MAC_MEDIA)} \\{`)).join('');
		const fade = mac.match(/\.dark \.if-admin \.if-savebar-fade\s*\{([^}]*)\}/)![1];
		const window = mac.match(/\.dark \.if-admin,\s*html\.dark\.if-admin-root\s*\{([^}]*)\}/)![1];
		const grey = /background:\s*(#[0-9a-f]{6})/i.exec(window)![1];
		expect(grey).toBe('#1e1e1e');
		expect(fade).toContain(`linear-gradient(to top, ${grey} 45%, rgb(30 30 30 / 0))`);
	});

	it('REGRESSION: the canvas painted before any script is a Mac’s grey only on a Mac', () => {
		// app.html painted #1e1e1e from 768 px for any pointer, so a dark iPad flashed the Mac's
		// grey before the page's own black.
		const html: string = readFileSync(new URL('../../../app.html', import.meta.url), 'utf8');
		const grey = [...html.matchAll(/@media ([^{]+?)\s*\{[^{}]*\{[^}]*#1e1e1e/g)].map((m) => m[1]);
		expect(grey).toEqual([MAC_MEDIA]);
	});

	it('REGRESSION: an iPad keeps iPadOS’s black page and #1c1c1e groups', () => {
		// The Mac's #1e1e1e window and #2a2a2a groups applied from 768 px, a touch iPad included.
		for (const body of blocks(/@media [^{]*\{/)) {
			if (/#1e1e1e|#2a2a2a/.test(body)) {
				const start = css.indexOf(body);
				expect(css.slice(css.lastIndexOf('@media', start), start)).toContain(MAC_MEDIA);
			}
		}
		const split = blocks(new RegExp(`@media ${mediaPattern(SPLIT_MEDIA)} \\{`)).join('');
		expect(split).toMatch(
			/\.dark \.if-admin \.if-savebar-fade\s*\{\s*background: linear-gradient\(to top, #000 45%/
		);
	});
});

describe('Reduce Motion', () => {
	const reduced = block(/@media \(prefers-reduced-motion: reduce\) \{\s*\.if-admin \* \{/);
	/** The duration Reduce Motion leaves an element with these classes, in seconds. */
	function duration(classes: string[]): number {
		let seconds: number | null = null;
		for (const [, selector, body] of reduced.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
			const set = /animation-duration:\s*([\d.]+)s/.exec(body);
			if (!set) continue;
			const sel = selector.trim();
			const not = /^\.if-admin \*:not\(([^)]*)\)$/.exec(sel);
			const applies = not
				? !not[1].split(/,\s*/).some((c) => classes.includes(c.slice(1)))
				: sel === '.if-admin *' || classes.some((c) => sel === `.if-admin .${c}`);
			if (applies) seconds = +set[1];
		}
		return seconds ?? Infinity;
	}

	// REGRESSION: the arc spinners (a button's, sign-in's, first-run's, and the page-load one from
	// @immich/ui) stopped dead under Reduce Motion: only the spokes were spared, so a frozen arc
	// looked like nothing was happening.
	it('keeps every activity indicator turning, slowly', () => {
		const spinners = new Set<string>();
		for (const [file, text] of components) {
			for (const m of text.matchAll(/\b(animate-spin|if-spokes)\b/g)) spinners.add(m[1]);
			if (text.includes('LoadingSpinner')) {
				const ui = readFileSync(
					new URL(
						'../../../../node_modules/@immich/ui/dist/components/LoadingSpinner/LoadingSpinner.svelte',
						import.meta.url
					),
					'utf8'
				);
				expect(ui, file).toContain('animate-spin');
				spinners.add('animate-spin');
			}
		}
		expect([...spinners].sort()).toEqual(['animate-spin', 'if-spokes']);
		const spin = duration(['animate-spin']);
		expect(spin).toBeGreaterThanOrEqual(1.5);
		expect(spin).toBeLessThan(Infinity);
		// The spokes keep their own slowed rule (2.4 s, in activity-spinner.svelte).
		expect(duration(['if-spokes'])).toBe(Infinity);
		expect(duration(['other'])).toBe(0);
	});

	it('says so where the rule is', () => {
		const comment = css.slice(0, css.indexOf('@media (prefers-reduced-motion: reduce)'));
		expect(comment.slice(comment.lastIndexOf('/*'))).toMatch(/animate-spin/);
	});
});
