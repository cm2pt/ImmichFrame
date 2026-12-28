/** A history row as the day list needs it: when its change was saved, and the newest save it
 * stands for when later saves changed something and set it back. */
export interface DatedRow {
	savedAtUtc: string;
	latestUtc?: string;
}

/**
 * Rows grouped by the day their change was saved, newest first, as Time Machine and Notes group
 * them. A row is dated by its own save, never by a later change that was set back: a change from
 * 25 November stays under 25 November, even if a setting was flipped and flipped back today.
 */
export function groupByDay<T extends { row: DatedRow }>(
	items: T[],
	dayLabel: (iso: string) => string
): { label: string; items: T[] }[] {
	const out: { label: string; items: T[] }[] = [];
	for (const item of items) {
		const label = dayLabel(item.row.savedAtUtc);
		if (out.at(-1)?.label === label) out.at(-1)!.items.push(item);
		else out.push({ label, items: [item] });
	}
	return out;
}
