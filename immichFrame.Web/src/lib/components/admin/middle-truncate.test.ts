import { describe, expect, it } from 'vitest';
import { middleTruncate } from './middle-truncate';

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
});
