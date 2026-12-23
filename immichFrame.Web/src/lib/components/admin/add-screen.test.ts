import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AddScreen from './add-screen.svelte';

/** Each device tile's drawing, by its label. */
function tiles(): Map<string, string> {
	const { body } = render(AddScreen, {
		props: { secret: 'made-up', ongotoaccess: () => {}, screens: null }
	});
	const found = new Map<string, string>();
	for (const m of body.matchAll(
		/<svg\b[^>]*>([\s\S]*?)<\/svg>\s*(?:<!---->)*\s*<span[^>]*>([^<]+)<\/span>/g
	))
		found.set(m[2].trim(), m[1].replace(/<!--[^>]*-->/g, '').trim());
	return found;
}

describe('the device tiles', () => {
	it('REGRESSION: draws “iPad or iPhone” and “Android” differently', () => {
		// Both were a lone portrait rectangle, which read as the same icon at tile size.
		const drawn = tiles();
		expect([...drawn.keys()]).toEqual(['Apple TV', 'iPad or iPhone', 'Android', 'Browser']);
		expect(new Set(drawn.values()).size).toBe(4);
		// The Apple tile shows two devices, a tablet and a phone: more shapes than the one phone.
		const shapes = (svg: string) => svg.match(/<(rect|path|line|circle|polyline)\b/g)!.length;
		expect(shapes(drawn.get('iPad or iPhone')!)).toBeGreaterThan(shapes(drawn.get('Android')!));
	});
});
