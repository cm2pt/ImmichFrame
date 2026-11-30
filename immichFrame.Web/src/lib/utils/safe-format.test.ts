import { describe, expect, it } from 'vitest';
import { readablePattern, safeFormat } from './safe-format';

const date = new Date(2025, 11, 25, 14, 30);

describe('safeFormat', () => {
	it('formats with a readable pattern', () => {
		expect(safeFormat(date, 'HH:mm', 'hh:mm')).toBe('14:30');
	});

	// REGRESSION: a clock pattern date-fns can't read ("Hello") threw and left the frame blank.
	it('falls back when the pattern can’t be read', () => {
		expect(safeFormat(date, 'Hello', 'HH:mm')).toBe('14:30');
		expect(safeFormat(date, 'eee Hello', 'HH:mm')).toBe('14:30');
		expect(readablePattern('YYYY', 'yyyy')).toBe('yyyy');
		expect(readablePattern('HH:mm', 'hh:mm')).toBe('HH:mm');
	});
});
