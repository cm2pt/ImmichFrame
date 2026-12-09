import { describe, expect, it } from 'vitest';

// Read as a file: Vitest hands stylesheets imported with ?raw over empty. (Node's types aren't
// installed, so the module name isn't a literal.)
const fs = 'node:fs';
const { readFileSync } = await import(/* @vite-ignore */ fs);
const css: string = readFileSync(new URL('../../../app.css', import.meta.url), 'utf8');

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

/** The background a rule gives, by its exact selector. */
function background(selector: string): string {
	const at = css.indexOf(`${selector} {`);
	expect(at, selector).toBeGreaterThan(-1);
	return /background:\s*(#[0-9a-f]{6})/i.exec(css.slice(at, css.indexOf('}', at)))![1];
}

describe('admin colours', () => {
	it('REGRESSION: the selected sidebar row keeps white text at 4.5:1 in both appearances (Q-F11)', () => {
		// It was white on #007aff (4.0:1) and #0a84ff (3.6:1).
		expect(contrast('#ffffff', background('.if-admin aside .bg-accent'))).toBeGreaterThanOrEqual(
			4.5
		);
		expect(
			contrast('#ffffff', background('.dark .if-admin aside .bg-accent'))
		).toBeGreaterThanOrEqual(4.5);
	});

	it('fills with white text (Done, the highlighted result) reach 4.5:1', () => {
		const strong = /--if-accent-strong:\s*(#[0-9a-f]{6})/i.exec(css)![1];
		expect(contrast('#ffffff', strong)).toBeGreaterThanOrEqual(4.5);
	});
});
