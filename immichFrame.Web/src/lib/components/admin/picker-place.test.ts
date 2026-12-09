import { describe, expect, it } from 'vitest';
import { placePopover, pushedBackText } from './picker-place';

const win = { width: 1440, height: 900 };
const row = (top: number) => ({ top, bottom: top + 40, left: 560 });

describe('placePopover', () => {
	it('REGRESSION: a row low in a sheet opens the list upward, inside the window (D-F1)', () => {
		// Add Album… near the bottom of the Albums sheet opened the popover off the top of the
		// window: room was measured against the sheet, and the list shrank to 120 px.
		const p = placePopover(row(760), win);
		expect(p.up).toBe(true);
		expect(p.maxList).toBeGreaterThanOrEqual(200);
		const topEdge = p.top - (p.maxList + 70);
		expect(topEdge).toBeGreaterThanOrEqual(8);
		expect(p.top).toBeLessThanOrEqual(760 - 6);
	});

	it('opens downward when there is more room below', () => {
		const p = placePopover(row(300), win);
		expect(p.up).toBe(false);
		expect(p.top).toBe(346);
		expect(p.maxList).toBe(288);
	});

	it('keeps at least five rows and stays inside a short window', () => {
		const short = { width: 1000, height: 420 };
		for (const top of [20, 180, 360]) {
			const p = placePopover(row(top), short);
			expect(p.maxList).toBeGreaterThanOrEqual(200);
			const [t, b] = p.up ? [p.top - p.maxList - 70, p.top] : [p.top, p.top + p.maxList + 70];
			expect(t).toBeGreaterThanOrEqual(8);
			expect(b).toBeLessThanOrEqual(short.height - 8);
		}
	});

	it('keeps clear of the left and right edges', () => {
		expect(placePopover({ top: 300, bottom: 340, left: 1300 }, win).left).toBe(1440 - 352 - 12);
		expect(placePopover({ top: 300, bottom: 340, left: 0 }, win).left).toBe(12);
	});
});

describe('pushedBackText', () => {
	// REGRESSION: the picker pushed inside the Albums sheet on a phone said a hard-coded “Back”
	// although “Albums” fitted, unlike every other pushed page.
	it('says the sheet’s name while it fits', () => {
		expect(pushedBackText('Albums', { parent: 52, back: 38, room: 110 })).toBe('Albums');
	});

	it('falls back to Back, then to the chevron alone, as iOS does', () => {
		expect(pushedBackText('A Very Long Sheet Name', { parent: 180, back: 38, room: 110 })).toBe(
			'Back'
		);
		expect(pushedBackText('Albums', { parent: 52, back: 38, room: 20 })).toBe('');
		expect(pushedBackText('', { parent: 0, back: 38, room: 110 })).toBe('Back');
	});
});
