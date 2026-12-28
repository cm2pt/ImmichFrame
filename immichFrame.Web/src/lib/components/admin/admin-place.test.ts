import { describe, expect, it } from 'vitest';
import { hashOf, parsePlace } from './admin-place';

describe('parsePlace / hashOf', () => {
	it('reads each level of the hash', () => {
		expect(parsePlace('#photos/account-2')).toEqual({
			page: 'photos',
			account: 1,
			captions: false,
			weather: false
		});
		expect(parsePlace('#look/captions')).toMatchObject({ page: 'look', captions: true });
		expect(parsePlace('')).toMatchObject({ page: null });
	});

	it('old links land on the pages that replaced them', () => {
		expect(parsePlace('#access').page).toBe('security');
		expect(parsePlace('#security/advanced').page).toBe('advanced');
	});

	it('an address it can’t show reads as what it shows, and writes back corrected', () => {
		expect(hashOf(parsePlace('#photos/account-1x'))).toBe('#photos');
		expect(hashOf(parsePlace('#nowhere'))).toBe('');
		expect(hashOf(parsePlace('#screens/captions'))).toBe('#screens');
	});

	it('round-trips every place it writes', () => {
		for (const hash of ['#photos', '#photos/account-3', '#look/weather', '#history', ''])
			expect(hashOf(parsePlace(hash))).toBe(hash);
	});
});
