import { describe, expect, it } from 'vitest';

// Read as a file: Vitest hands stylesheets imported with ?raw over empty. (Node's types aren't
// installed, so the module name isn't a literal.)
const fs = 'node:fs';
const { readFileSync } = await import(/* @vite-ignore */ fs);
const css: string = readFileSync(new URL('../../app.css', import.meta.url), 'utf8');

// REGRESSION: opened from a home-screen icon on an iPhone, the frame's last captions were cut off
// and a black strip as tall as the status bar stayed at the bottom.
describe('the height of the frame', () => {
	it('follows the window by itself: iOS changes it without telling a script', () => {
		const rules = [...css.matchAll(/@utility ((?:min-|max-)?h)-dvh-safe \{([^}]*)\}/g)];
		expect(rules).toHaveLength(3);
		for (const [, , rule] of rules) {
			const heights = [...rule.matchAll(/height: ([^;]+);/g)].map(([, height]) => height);
			// (The measured one is for browsers that don't know dvh, such as a Frameo's WebView 106.)
			expect(heights).toEqual(['calc(var(--vh) * 100)', '100dvh']);
		}
	});

	it('reaches the bottom of the screen from a home-screen icon', () => {
		const installed = '@media (display-mode: fullscreen), (display-mode: standalone)';
		const rule = css.slice(css.indexOf(installed)).replace(/\s+/g, ' ');
		expect(css).toContain(installed);
		expect(rule).toMatch(/^[^{]+\{ html \{ min-height: 100lvh; \} \}/);
	});
});
