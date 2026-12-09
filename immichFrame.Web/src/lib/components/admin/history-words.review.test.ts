import { describe, expect, it } from 'vitest';
import { describeHistoryChange, describeHistoryEntry, restoreMessage } from './history-words';

// Reviewer's tests for P4 (history wording). Each failed on r1-p4-pages at e861b59; the
// sentences were updated in round 2 (whole sentences with a subject), the assertions kept.
const names = ['Family', 'Grandma'];
const c = (line: string) => describeHistoryChange(line, names)!;

describe('restoreMessage: grammar', () => {
	// "Family’s videos turns back on", "Units goes back to Metric": a plural setting can't take
	// "turns"/"goes". Each setting says whether it's a plural, and the verb agrees.
	it('agrees with plural settings', () => {
		const said = [
			'Account 1 "Family": ShowVideos: true → false',
			'ShowTagsDesc: false → true',
			'UnitSystem: metric → imperial',
			'Account 1 "Family": ImagesFromDays: (empty) → 365'
		].map((line) => restoreMessage([c(line)]));
		for (const m of said) expect(m).not.toMatch(/(s|People) (turns|goes) back/);
		expect(said).toEqual([
			'Family’s videos turn back on.',
			'Tags turn back off.',
			'Units go back to °C.',
			'Family’s photo dates go back to Any Time.'
		]);
	});
});

describe('restoreMessage: what matters', () => {
	// Restoring to before an account was added (or after it was removed) takes that account's
	// server and key with it: the alert must say so, by name.
	it('warns when an account comes or goes', () => {
		const undone = [c('ShowClock: true → false'), c('Account 2 "Grandma" added')];
		expect(restoreMessage(undone)).toBe('Clock turns back on, and Grandma is removed.');
		const back = [c('ShowClock: true → false'), c('Account 2 "Grandma" removed')];
		expect(restoreMessage(back)).toBe('Clock turns back on, and Grandma comes back.');
	});

	// A restore's own line ("Restored settings from 5:37 PM") isn't a change of its own: one
	// setting changed by a restore is one change.
	it('counts a restore by what it changed', () => {
		const restore = describeHistoryEntry(['Restored version 3', 'Interval: 30 → 45'], names);
		expect(restoreMessage(restore)).toBe('Time on each photo goes back to 30 seconds.');
	});

	// The frame secret going back stops screens set up since then: a lone secret change says so.
	it('says what a restored frame secret does', () => {
		expect(restoreMessage([c('AuthenticationSecret changed')])).toMatch(/screen/i);
	});
});

describe('restoreMessage: accounts followed by identity (round 2)', () => {
	const rows = (...saves: string[][]) => saves.flatMap((l) => describeHistoryEntry(l, names));
	// REGRESSION: after a rename, a new account under the old name was taken for the renamed one,
	// so the alert said the existing account would be removed.
	it('a new account under an old name is another account', () => {
		const m = restoreMessage(
			rows(['Account 2 "Family" added'], ['Account 1 "Fam": Name: Family → Fam'])
		);
		expect(m).not.toBe('Fam is removed.');
		expect(m).toBe('Fam is renamed back to Family, and Family is removed.');
	});
	// Two accounts swapping names (no uniqueness rule) is a change, not nothing.
	it('a swap of names is not "nothing changed"', () => {
		const m = restoreMessage(
			rows(
				['Account 2 "Family": Name: Grandma → Family'],
				['Account 1 "Grandma": Name: Family → Grandma']
			)
		);
		expect(m).not.toBe('Nothing changed since then.');
	});
});
