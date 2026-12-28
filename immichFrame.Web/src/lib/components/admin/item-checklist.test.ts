import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type { LibraryItem } from './admin-library.svelte';
import ItemChecklist from './item-checklist.svelte';

const id = (n: number) => `3f2504e0-4f89-41d3-9a0c-${String(n).padStart(12, '0')}`;
const guid = /^[0-9a-f-]{36}$/i;
const album = (n: number, name = `Album ${n}`): LibraryItem => ({ id: id(n), name });
const list = (
	items: LibraryItem[] | null,
	selected: string[],
	more: { loading?: boolean; usedElsewhere?: Map<string, string>; manualPattern?: RegExp } = {}
) => {
	const body = render(ItemChecklist, {
		props: { noun: 'albums', items, selected, onchange: () => {}, ...more }
	}).body;
	const rows = [...body.matchAll(/<button[^>]*role="checkbox"[^>]*>[\s\S]*?<\/button>/g)].map(
		([row]) => ({
			ticked: row.includes('aria-checked="true"'),
			off: /\sdisabled(=""|\s|>)/.test(row.match(/^<button[^>]*>/)![0]),
			words: row
				.replace(/<!--[\s\S]*?-->|<svg[\s\S]*?<\/svg>|<[^>]+>/g, ' ')
				.replace(/\s+/g, ' ')
				.trim()
		})
	);
	return { body, rows };
};

describe('one list to tick albums, people or tags in', () => {
	it('lists everything, what’s ticked first', () => {
		const { rows } = list([album(1), album(2), album(3)], [id(3)]);
		expect(rows.map((r) => [r.words.includes('Album 3'), r.ticked])).toEqual([
			[true, true],
			[false, false],
			[false, false]
		]);
	});

	// REGRESSION: an album listed twice (a hand-written file) stopped the Albums sheet from
	// opening at all.
	it('opens with an album listed twice, as one row', () => {
		const { rows } = list([album(1), album(2)], [id(1), id(1).toUpperCase()]);
		expect(rows.map((r) => r.ticked)).toEqual([true, false]);
	});

	// REGRESSION: choosing "Travel" ticked "travel", and the other couldn't be chosen.
	it('tells tags apart by case, as Immich does', () => {
		const tags = ['Travel', 'travel'].map((name) => ({ id: name, name }));
		expect(list(tags, ['travel']).rows.map((r) => r.ticked)).toEqual([true, false]);
		expect(list(tags, ['travel']).rows[0].words).toContain('travel');
	});

	it('says why one can’t be ticked', () => {
		const { rows } = list([album(1), album(2)], [], {
			usedElsewhere: new Map([[id(2), 'In Never show']])
		});
		expect(rows.map((r) => r.off)).toEqual([false, true]);
		expect(rows[1].words).toMatch(/In Never show$/);
	});

	it('keeps one that’s gone from Immich, to untick it', () => {
		const { rows } = list([album(1)], [id(9)]);
		expect(rows[0]).toMatchObject({ ticked: true, off: false });
		expect(rows[0].words).toContain('Not found in Immich');
	});

	// REGRESSION: the picker showed the first 80 and didn't say there were more.
	it('shows a big library a part at a time, and says how much is left', () => {
		const { rows, body } = list(
			Array.from({ length: 150 }, (_, n) => album(n)),
			[]
		);
		expect(rows).toHaveLength(100);
		expect(body).toMatch(/Show More \(50\)/);
	});

	// Not why: Immich may answer and still give no list (too old for ImmichFrame, a key it refuses).
	it('takes a link while there’s no list, and keeps what’s chosen', () => {
		const { rows, body } = list(null, [id(1)], { manualPattern: guid });
		expect(rows).toMatchObject([{ ticked: true }]);
		expect(body).toContain('Paste a link from Immich');
		expect(body).toContain(
			'The list can’t be loaded right now. To add one, open it in Immich and paste its link\u00a0here.'
		);
		expect(list(null, [], { loading: true }).body).not.toContain('can’t be loaded');
	});
});
