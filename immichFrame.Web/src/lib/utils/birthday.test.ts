import { afterEach, describe, expect, it, vi } from 'vitest';
import { isBirthday } from './birthday';

afterEach(() => {
	vi.unstubAllEnvs();
});

describe('isBirthday', () => {
	// REGRESSION: west of Greenwich the date was read as the evening before, so the confetti came a day early.
	it.each(['America/New_York', 'Europe/London', 'Australia/Sydney'])(
		'is that day in %s',
		(zone) => {
			vi.stubEnv('TZ', zone);
			expect(new Date(2026, 7, 25).toString()).toContain('Aug 25 2026 00:00:00');

			expect(isBirthday('1990-08-25', new Date(2026, 7, 25, 9))).toBe(true);
			expect(isBirthday('1990-08-25', new Date(2026, 7, 24, 9))).toBe(false);
			expect(isBirthday('1990-08-25', new Date(2026, 7, 26, 9))).toBe(false);
		}
	);

	it('is never without a birth date', () => {
		expect(isBirthday(null, new Date(2026, 7, 25))).toBe(false);
		expect(isBirthday(undefined, new Date(2026, 7, 25))).toBe(false);
	});
});
