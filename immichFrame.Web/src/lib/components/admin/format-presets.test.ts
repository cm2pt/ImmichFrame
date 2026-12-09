import { describe, expect, it } from 'vitest';
import { formatHint } from './format-presets';

describe('formatHint', () => {
	// REGRESSION: the pop-up values read "12/25/2025 · Month first" and "02:30 · 12-hour"; Mac
	// menu items are title case.
	it('names the order and the clock in title case, as menu items are', () => {
		expect(formatHint('hh:mm')).toBe('12-Hour');
		expect(formatHint('HH:mm')).toBe('24-Hour');
		expect(formatHint('MM/dd/yyyy')).toBe('Month First');
		expect(formatHint('dd/MM/yyyy')).toBe('Day First');
		expect(formatHint('yyyy-MM-dd')).toBe('Year First');
	});

	it('says nothing when the example says it all', () => {
		expect(formatHint('MMMM yyyy')).toBe('');
	});
});
