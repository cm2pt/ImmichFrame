import { describe, expect, it } from 'vitest';
import { byName, unnamedNumbers } from './screen-names';

const ipad = (id: string, firstSeen: string, name: string | null = null) => ({
	clientIdentifier: id,
	name,
	kind: 'iPad',
	firstSeen
});

describe('unnamedNumbers', () => {
	// REGRESSION: renaming "Unnamed iPad" turned "Unnamed iPad 2" into "Unnamed iPad", so the
	// screen you were looking for changed its name under you.
	it('keeps every number when a screen of the same kind is renamed', () => {
		const before = unnamedNumbers([
			ipad('a', '2026-12-01T10:00:00Z'),
			ipad('b', '2026-12-02T10:00:00Z'),
			ipad('c', '2026-12-03T10:00:00Z')
		]);
		const after = unnamedNumbers([
			ipad('a', '2026-12-01T10:00:00Z', 'Kitchen'),
			ipad('b', '2026-12-02T10:00:00Z'),
			ipad('c', '2026-12-03T10:00:00Z')
		]);
		expect(before).toEqual({ a: 1, b: 2, c: 3 });
		expect(after).toEqual({ b: 2, c: 3 });
	});

	it('numbers by first seen, per kind, whatever order they are listed in', () => {
		const numbers = unnamedNumbers([
			ipad('late', '2026-12-05T10:00:00Z'),
			{ clientIdentifier: 'tv', name: null, kind: 'Apple TV', firstSeen: '2026-12-04T10:00:00Z' },
			ipad('early', '2026-12-01T10:00:00Z')
		]);
		expect(numbers).toEqual({ early: 1, late: 2, tv: 1 });
	});

	it('counts a screen listed twice once', () => {
		expect(
			unnamedNumbers([ipad('a', '2026-12-01T10:00:00Z'), ipad('a', '2026-12-01T10:00:00Z')])
		).toEqual({ a: 1 });
	});
});

describe('byName', () => {
	// REGRESSION: the list was ordered by last use, so rows moved while you were about to click one
	// and the question that opened was about another screen.
	it('keeps every row where it is, whichever screen was seen last', () => {
		const names = ['Unnamed iPad 10', 'kitchen', 'Unnamed iPad 2', 'Bedroom', 'Living Room'];
		const sorted = ['Bedroom', 'kitchen', 'Living Room', 'Unnamed iPad 2', 'Unnamed iPad 10'];
		expect(byName(names, (n) => n)).toEqual(sorted);
		expect(byName([...names].reverse(), (n) => n)).toEqual(sorted);
	});
});
