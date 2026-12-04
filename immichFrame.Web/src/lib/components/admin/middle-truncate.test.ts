import { describe, expect, it } from 'vitest';
import { fontOf, middleTruncate } from './middle-truncate';

// One unit per character: easy to reason about.
const w = (s: string) => s.length;

describe('middleTruncate', () => {
	it('leaves a path that fits alone', () => {
		expect(middleTruncate('/run/immich.key', 20, w)).toBe('/run/immich.key');
	});

	it('keeps the whole file name and as much of the folder as fits, like Finder', () => {
		expect(middleTruncate('/private/tmp/claude/immich.key', 20, w)).toBe('/private…/immich.key');
	});

	it('REGRESSION: a long file name shows its start and end, never running over the label', () => {
		// On iPhone "/run/secrets/immich-api-key-for-the-family-frame" was drawn whole, over the
		// "Key file" label, because the file name alone was wider than the value column.
		const out = middleTruncate('/run/secrets/immich-api-key-for-the-family-frame', 21, w);
		expect(out).toBe('/run/secre…mily-frame');
		expect(out.length).toBeLessThanOrEqual(21);
	});

	it('gives up gracefully when there is almost no room', () => {
		expect(middleTruncate('/run/secrets/key', 1, w)).toBe('…');
	});

	it('REGRESSION: finds the cut by halving, not one measurement per character (N3)', () => {
		// Each render of a long path measured it once per character dropped.
		let calls = 0;
		const counting = (t: string) => (calls++, t.length);
		const path = `/volume1/${'very-long-folder-name/'.repeat(10)}${'a'.repeat(200)}.key`;
		const out = middleTruncate(path, 40, counting);
		expect(out.length).toBeLessThanOrEqual(40);
		expect(out.startsWith('/vol')).toBe(true);
		expect(calls).toBeLessThan(40);
	});

	it('keeps the same cuts as measuring every length would', () => {
		const path = '/run/secrets/immich-api-key-for-the-family-frame';
		for (let room = 3; room <= path.length; room++) {
			const out = middleTruncate(path, room, w);
			expect(out.length).toBeLessThanOrEqual(room);
			// One more character would not have fitted.
			expect(out === path || out.length >= room - 1).toBe(true);
		}
	});
});

describe('fontOf', () => {
	it('REGRESSION: builds the canvas font from longhands (N3)', () => {
		// WebKit serialises the `font` shorthand as "", so the canvas measured in its default font.
		expect(
			fontOf({ fontStyle: 'normal', fontWeight: '400', fontSize: '13px', fontFamily: 'Inter' })
		).toBe('normal 400 13px Inter');
	});
});
