import { describe, expect, it } from 'vitest';
import { hasSource, memoriesOnly, showsMemories } from './admin-defaults';

describe('what an account shows', () => {
	it('is memories only when nothing is picked from the library', () => {
		expect(memoriesOnly({ showMemories: true })).toBe(true);
		expect(memoriesOnly({ showMemories: true, showFavorites: true })).toBe(false);
		expect(memoriesOnly({ showMemories: true, tags: ['Family'] })).toBe(false);
		expect(memoriesOnly({ showMemories: true, albums: [] })).toBe(true);
		expect(memoriesOnly({})).toBe(false);
	});

	it('has no memories with both kinds off, as the frame reads it', () => {
		const off = { showMemories: true, showOnThisDayMemories: false, showBirthdayMemories: false };
		expect(showsMemories(off)).toBe(false);
		expect(showsMemories({ ...off, showBirthdayMemories: true })).toBe(true);
		expect(hasSource(off)).toBe(false);
	});
});
