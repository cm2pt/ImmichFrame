import { describe, expect, it } from 'vitest';
import { glyphs, type GlyphName } from './glyphs';
import screensSource from './page-screens.svelte?raw';

/** The glyph the Screens list draws for a kind of screen. */
const glyphFor = (kind: string) =>
	new RegExp(`\\b${kind}: \\{ glyph: '(\\w+)'`).exec(screensSource)![1] as GlyphName;
/** Width over height of a glyph's outline (its first rectangle). */
function aspect(name: GlyphName): number {
	const rect = /<rect\b([^>]*)>/.exec(glyphs[name])![1];
	const [w, h] = ['width', 'height'].map((a) => +new RegExp(`\\b${a}="([\\d.]+)"`).exec(rect)![1]);
	return w / h;
}

describe('the Screens list’s device glyphs', () => {
	// REGRESSION: an iPad was a 16×20 upright rectangle and an iPhone a 14×20 one: at 17 px the
	// two were the same icon.
	it('draws a tablet and a phone with clearly different shapes', () => {
		const tablet = glyphFor('tablet');
		const phone = glyphFor('phone');
		expect(tablet).not.toBe(phone);
		expect(aspect(tablet) / aspect(phone)).toBeGreaterThanOrEqual(2);
	});

	it('keeps the tablet apart from the TV', () => {
		expect(glyphs[glyphFor('tablet')]).not.toBe(glyphs[glyphFor('tv')]);
		expect(glyphs[glyphFor('tv')]).toContain('<polyline');
		expect(glyphs[glyphFor('tablet')]).not.toContain('<polyline');
	});
});
