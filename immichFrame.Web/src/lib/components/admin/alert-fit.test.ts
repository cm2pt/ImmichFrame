import { describe, expect, it } from 'vitest';
import { mustStack } from './alert-fit';

describe('mustStack', () => {
	it('REGRESSION: a label wider than its half stacks the buttons instead of cutting it (G-F5)', () => {
		// "Turn Off Weather" in a 135 px half on iPhone was cut off mid-word.
		expect(
			mustStack([
				{ label: 50, room: 111 },
				{ label: 127, room: 111 }
			])
		).toBe(true);
	});

	it('REGRESSION: a label that fits its button stays side by side (D-F6)', () => {
		// "Create Secret" (about 84 px) stacked "Create a new secret?" for no reason: the check
		// compared the button's overflow, which counted its 12 px padding against the label.
		expect(
			mustStack([
				{ label: 45, room: 93 },
				{ label: 84, room: 93 }
			])
		).toBe(false);
	});

	it('allows half a pixel of rounding', () => {
		expect(mustStack([{ label: 93.4, room: 93 }])).toBe(false);
		expect(mustStack([{ label: 94, room: 93 }])).toBe(true);
	});

	it('still stacks a 30-character label on a Mac, with the narrower padding', () => {
		// "Remove Every Album From Screen" at 13 px is about 200 px; a Mac alert's half has about
		// 112 px inside its 8 px padding.
		expect(
			mustStack([
				{ label: 45, room: 112 },
				{ label: 200, room: 112 }
			])
		).toBe(true);
	});
});
