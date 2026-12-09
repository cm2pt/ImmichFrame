import { describe, expect, it } from 'vitest';
import { describeHistoryEntry } from './history-words';
import { historyRows, NO_CHANGE, type HistoryEntry } from './history-rows';

const names = ['Family'];
// Saves, newest first, a minute apart.
const entries = (...saves: string[][]): HistoryEntry[] =>
	saves.map((changes, i) => ({
		version: saves.length - i,
		savedAtUtc: new Date(Date.UTC(2026, 0, 1, 12, 59 - i)).toISOString(),
		changes
	}));
const summary = (entry: HistoryEntry) => {
	const said = describeHistoryEntry(entry.changes ?? [], names);
	return said.length ? said : [{ title: NO_CHANGE }];
};
const titles = (list: HistoryEntry[]) =>
	historyRows(list, summary, names).map((r) => r.changes.map((c) => c.title).join(' · '));

describe('historyRows', () => {
	// REGRESSION: Create New Secret… then Undo were two "changed" saves, merged into one row that
	// read "Replaced frame secret · Current" although the secret was the original again.
	it('drops a secret replaced and put back, as a setting changed and changed back', () => {
		const list = entries(
			['AuthenticationSecret changed back [2 → 1]'],
			['AuthenticationSecret changed [1 → 2]'],
			['Layout: single → splitview']
		);
		expect(titles(list)).toEqual(['Changed layout']);
		expect(historyRows(list, summary, names)[0]).toMatchObject({
			saves: 3,
			latestUtc: list[0].savedAtUtc
		});
	});

	it('keeps two new secrets in a row as one replacement', () => {
		expect(
			titles(
				entries(
					['AuthenticationSecret changed [2 → 3]'],
					['AuthenticationSecret changed [1 → 2]'],
					['Layout: single → splitview']
				)
			)
		).toEqual(['Replaced frame secret', 'Changed layout']);
	});

	it('says a turned-off secret that was turned back on in an undo in those words', () => {
		expect(
			titles(
				entries(
					['ShowClock: true → false'],
					['AuthenticationSecret set back [0 → 1]'],
					['ShowClock: false → true']
				)
			)
		).toEqual(['Turned off clock', 'Turned frame secret back on', 'Turned on clock']);
	});

	it('nets out a list changed and changed back', () => {
		expect(
			titles(
				entries(
					['Webcalendars changed back [0 → 1]'],
					['Webcalendars changed [1 → 0]'],
					['Layout: single → splitview']
				)
			)
		).toEqual(['Changed layout']);
	});

	// Without the values' numbers (an older server), two secret changes may have been an undo:
	// they stay two rows rather than one that claims a replacement.
	it('never merges secret changes it cannot compare', () => {
		expect(
			titles(
				entries(
					['AuthenticationSecret changed'],
					['AuthenticationSecret changed'],
					['Layout: single → splitview']
				)
			)
		).toEqual(['Replaced frame secret', 'Replaced frame secret', 'Changed layout']);
		expect(
			titles(entries(['Webcalendars changed'], ['Webcalendars changed'], ['First settings']))
		).toEqual(['Changed calendars', 'First setup']);
	});
});
