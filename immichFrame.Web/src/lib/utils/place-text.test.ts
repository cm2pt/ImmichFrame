import { describe, expect, it } from 'vitest';
import { placeText } from './place-text';

describe('the place line under a photo', () => {
	it('gives the parts the format names, in its order', () => {
		expect(placeText('City,State,Country', 'Bergen', 'Vestland', 'Norway')).toBe(
			'Bergen, Vestland, Norway'
		);
		expect(placeText('country, CITY', 'Bergen', 'Vestland', 'Norway')).toBe('Norway, Bergen');
	});

	it('leaves out what Immich doesn’t know, and words that aren’t a part', () => {
		expect(placeText('City,State,Country', null, undefined, 'Norway')).toBe('Norway');
		expect(placeText('City,Planet', 'Bergen')).toBe('Bergen');
		expect(placeText('City,Country')).toBe('');
	});
});
