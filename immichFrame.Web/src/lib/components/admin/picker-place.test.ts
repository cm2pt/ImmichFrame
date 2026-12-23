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

const sources = import.meta.glob(['./item-picker.svelte', './sheet.svelte'], {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;
// The class list of the first element after `marker` that has `grid-cols-[1fr_auto_1fr]`.
const navBar = (text: string, marker: string) =>
	text
		.slice(text.indexOf(marker))
		.match(/class="([^"]*grid-cols-\[1fr_auto_1fr\][^"]*)"/)![1]
		.split(/\s+/)
		.filter((c) => c && c !== 'mac:hidden')
		.sort();

describe('a picker pushed inside a sheet on a phone', () => {
	// REGRESSION: it dropped the sheet's grabber, hairline and nav-bar height, so the title
	// jumped when it slid in, and its search field sat inside the card.
	it('keeps the sheet’s grabber and nav bar', () => {
		const picker = sources['./item-picker.svelte'];
		expect(navBar(picker, '{#if pushed}')).toEqual(navBar(sources['./sheet.svelte'], 'grabber'));
		expect(picker).not.toMatch(/\{#if !pushed\}\s*<span\s+class="mx-auto mt-1\.5 h-\[5px\]/);
		expect(picker).toMatch(/<span class="mx-auto mt-1\.5 h-\[5px\] w-9/);
	});

	it('puts the search field on the sheet and the list in a card', () => {
		const picker = sources['./item-picker.svelte'];
		expect(picker).toMatch(/\{pushed\s*\? 'bg-group rounded-group mt-3 min-h-0 flex-initial p-2'/);
	});
});
