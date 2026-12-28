import { describe, expect, it } from 'vitest';
import { peopleText } from './people-text';

const taken = new Date(2024, 3, 11);
const anna = { name: 'Anna', birthDate: '2017-04-11' };
const baby = { name: 'Max', birthDate: '2023-12-01' };
const leo = { name: 'Leo', birthDate: null };

describe('the people line under a photo', () => {
	it('gives the names alone without Ages', () => {
		expect(peopleText([anna, leo], taken, false)).toBe('Anna, Leo');
	});

	it('gives each age on the day the photo was taken', () => {
		expect(peopleText([anna, leo], taken, true)).toBe('Anna, 7 · Leo');
		expect(peopleText([anna], new Date(2024, 3, 10), true)).toBe('Anna, 6');
	});

	it('leaves the age out under a year, and without a date taken', () => {
		expect(peopleText([baby], taken, true)).toBe('Max');
		expect(peopleText([anna], null, true)).toBe('Anna');
	});
});
