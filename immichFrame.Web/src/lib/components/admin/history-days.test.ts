import { describe, expect, it } from 'vitest';
import { groupByDay } from './history-days';

const day = (iso: string) => iso.slice(0, 10);

describe('groupByDay', () => {
	// REGRESSION: a change saved on 25 Nov was listed under "Today" with the time "Now" after a
	// setting was turned off and back on today: the row took the date of the set-back saves.
	it('dates a row by its own save, not by later saves that were set back', () => {
		const days = groupByDay(
			[
				{ row: { savedAtUtc: '2026-11-25T11:29:14Z', latestUtc: '2026-12-04T17:28:06Z' } },
				{ row: { savedAtUtc: '2026-10-22T12:55:08Z' } }
			],
			day
		);
		expect(days.map((d) => d.label)).toEqual(['2026-11-25', '2026-10-22']);
	});

	it('keeps rows of the same day together, in order', () => {
		const days = groupByDay(
			[
				{ row: { savedAtUtc: '2026-12-04T17:00:00Z' }, n: 1 },
				{ row: { savedAtUtc: '2026-12-04T09:00:00Z' }, n: 2 },
				{ row: { savedAtUtc: '2026-12-03T09:00:00Z' }, n: 3 }
			],
			day
		);
		expect(days.map((d) => [d.label, d.items.map((i) => i.n)])).toEqual([
			['2026-12-04', [1, 2]],
			['2026-12-03', [3]]
		]);
	});
});
