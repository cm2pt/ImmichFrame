import { andList, describeHistoryChange, type HistoryChange } from './history-words';

/** A History row's title when a save changed nothing you'd see. */
export const NO_CHANGE = 'No changes';

/** One save, as the server lists it: newest first. */
export interface HistoryEntry {
	version?: number;
	savedAtUtc?: string;
	changes?: string[] | null;
}

/**
 * Rows are versions, newest first, as in Time Machine: each says what changed and when, and
 * Restore… brings back the settings as they were right after it. A run of saves that only
 * flipped the same setting back and forth is one row.
 */
export interface HistoryRow {
	version: number;
	savedAtUtc: string;
	changes: HistoryChange[];
	saves: number;
	/** The newest save this row stands for, when it's newer than the row's own (saves that
	 * changed nothing in the end count with it). */
	latestUtc?: string;
	/** The settings later saves changed and set back ("frame secret"), each once. */
	setBack?: string[];
}

const arrow = /^(.*): (.*) → (.*)$/;
// A secret or list line with its values' numbers: "Account 1 "Family": ApiKey changed [1 → 2]".
const numbered = /^(.*) (changed|set|removed)(?: back)? \[(\d+) → (\d+)\]$/;
// Secrets are only ever "changed" without numbers from an older server: two such saves in a row
// may have put the old value back, so they're never one row.
const secretLine = /(?:^|: )(ApiKey|AuthenticationSecret|WeatherApiKey|AdminPassword) changed$/;

/**
 * History's rows from the server's entries. `summary` gives a save's changes in words (with
 * NO_CHANGE for a save with nothing you'd see); `names` are the accounts' names now.
 */
export function historyRows(
	entries: HistoryEntry[],
	summary: (entry: HistoryEntry) => HistoryChange[],
	names: string[]
): HistoryRow[] {
	const out: (HistoryRow & {
		key?: string;
		from?: string;
		to?: string;
		numbered?: boolean;
		changed?: string;
		setBack?: boolean;
	})[] = [];
	for (const entry of entries) {
		const changes = entry.changes ?? [];
		const n = changes.length === 1 ? numbered.exec(changes[0]) : null;
		const m = changes.length === 1 && !n ? arrow.exec(changes[0]) : null;
		const last = out.at(-1);
		if (n && last?.numbered && last.key === n[1] && !last.setBack) {
			// An older save of the same secret or list: the run now starts from its value.
			last.from = n[3];
			last.saves += 1;
			last.setBack = last.from === last.to;
			if (!last.setBack) {
				const did = last.from === '0' ? 'set' : last.to === '0' ? 'removed' : 'changed';
				const run = describeHistoryChange(`${n[1]} ${did} [${last.from} → ${last.to}]`, names);
				if (run) last.changes = [run];
			}
			continue;
		}
		if (m && last?.key === m[1] && !last.numbered) {
			// Older save of the same setting: the run now starts from its "from" value.
			last.from = m[2];
			last.saves += 1;
			const run = describeHistoryChange(`${m[1]}: ${last.from} → ${last.to}`, names);
			// Changed and changed back: nothing to show (the row goes, below).
			last.setBack = !run;
			if (run) last.changes = [run];
			continue;
		}
		// Saves that each changed the same list ("Calendars changed", "Family: Albums changed") are
		// one row, as repeated changes of one setting are.
		const listChange =
			changes.length === 1 && / changed$/.test(changes[0]) && !secretLine.test(changes[0])
				? changes[0]
				: undefined;
		if (listChange && last?.changed === listChange) {
			last.saves += 1;
			continue;
		}
		// A save with nothing you'd see isn't a row of its own, nor counted in "saved N times".
		const said = summary(entry);
		if (last && said[0].title === NO_CHANGE) continue;
		out.push({
			version: entry.version!,
			savedAtUtc: entry.savedAtUtc!,
			changes: said,
			saves: 1,
			...(n ? { key: n[1], from: n[3], to: n[4], numbered: true } : {}),
			...(m ? { key: m[1], from: m[2], to: m[3] } : {}),
			...(listChange ? { changed: listChange } : {})
		});
	}
	// A run that changed one setting and changed it back says nothing: it goes, and its saves
	// count with the version before it, which is what the settings equal now. So does a
	// newest save with nothing you'd see.
	const shown: HistoryRow[] = [];
	let carried = 0;
	let latestUtc: string | undefined;
	let setBack: string[] = [];
	for (const row of out) {
		const empty = shown.length === 0 && row.changes[0].title === NO_CHANGE;
		// A newest save that changed nothing isn't counted, nor named as the last save.
		if (empty && out.length > 1) continue;
		if (row.setBack) {
			carried += row.saves;
			latestUtc ??= row.savedAtUtc;
			// Named as a subject: "Frame secret", not "The frame secret".
			const name = (row.changes[0].setting ?? row.changes[0].title).replace(/^the /, '');
			if (!setBack.includes(name)) setBack.push(name);
			continue;
		}
		shown.push({
			version: row.version,
			savedAtUtc: row.savedAtUtc,
			changes: row.changes,
			saves: row.saves + carried,
			latestUtc,
			...(setBack.length ? { setBack } : {})
		});
		carried = 0;
		latestUtc = undefined;
		setBack = [];
	}
	return shown;
}

/**
 * The quiet line under a row when later saves changed something and set it back, naming what
 * they changed so it never reads as being about the row's own change: "Frame secret changed
 * and set back today at 11:46 PM". `when` is the newest of those saves, in a sentence.
 */
export function setBackLine(row: HistoryRow, when: string): string | null {
	if (!row.setBack?.length) return null;
	const what = andList(row.setBack);
	return `${what.charAt(0).toUpperCase()}${what.slice(1)} changed and set back ${when}`;
}
