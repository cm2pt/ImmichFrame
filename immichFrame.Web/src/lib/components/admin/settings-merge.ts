import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import { changeOf, normalize } from './admin-editor.svelte';
import { settingLabel } from './admin-history';
import { cleanName, nameKey, pairAccounts } from './admin-rules';

// "Settings changed somewhere else", answered with Keep Mine: the settings this page changed
// are saved over the version the server holds now, and the other device's changes to anything
// else stay. Worked out from three documents: what this page loaded (the base), its edits
// (mine) and the server's current version (theirs).

export interface MergedSettings {
	settings: ServerSettings;
	/** The settings both sides changed, to different values (mine is kept), as the page names
	 * them: "Progress bar", "Grandma › Albums", or an account's name for the whole account. */
	both: string[];
	/** Theirs changed something this keeps. */
	keptTheirs: boolean;
}

type Fields = Record<string, unknown>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const groupLabels: Record<string, string> = {
	movement: 'Movement',
	taken: 'Taken',
	key: 'API key'
};

/**
 * Merges one object's fields (General, or one account). Fields a control writes together
 * (Movement's zoom and pan, an account's address and key: a saved key only works for its own
 * server) move as one, so the result never pairs one side's address with the other's key.
 */
function mergeFields(
	base: Fields,
	mine: Fields,
	theirs: Fields,
	scope: string,
	prefix: string,
	both: string[]
): { fields: Fields; keptTheirs: boolean } {
	const keys = [...new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])];
	const group = (key: string) => changeOf(`${scope}.${key}`);
	const groups = (doc: Fields) => new Set(keys.filter((k) => !same(doc[k], base[k])).map(group));
	const mineChanged = groups(mine);
	const theirsChanged = groups(theirs);
	const fields: Fields = {};
	for (const key of keys) {
		const value = (mineChanged.has(group(key)) ? mine : theirs)[key];
		if (value !== undefined) fields[key] = value;
	}
	for (const g of mineChanged) {
		const differ = keys.some((k) => group(k) === g && !same(mine[k], theirs[k]));
		if (!theirsChanged.has(g) || !differ) continue;
		const field = g.slice(g.lastIndexOf('.') + 1);
		both.push(prefix + (groupLabels[field] ?? settingLabel(field)));
	}
	return { fields, keptTheirs: [...theirsChanged].some((g) => !mineChanged.has(g)) };
}

/**
 * Keep Mine's settings: mine for every setting this page changed, theirs for the rest. When
 * both changed the same setting, mine is kept (and `both` names it). Accounts are matched by
 * who they are, not their place: an account added on either side is kept, one removed here is
 * removed, and one removed there stays removed unless this page changed it.
 */
export function mergeSettings(
	baseDoc: ServerSettings,
	mineDoc: ServerSettings,
	theirsDoc: ServerSettings,
	nameOf: (account: ServerAccountSettings, index: number) => string = (a, i) =>
		cleanName(a.name) || `Account ${i + 1}`
): MergedSettings {
	const [base, mine, theirs] = [baseDoc, mineDoc, theirsDoc].map(
		(doc) => JSON.parse(normalize(doc)) as ServerSettings
	);
	const both: string[] = [];
	const general = mergeFields(
		(base.General ?? {}) as Fields,
		(mine.General ?? {}) as Fields,
		(theirs.General ?? {}) as Fields,
		'General',
		'',
		both
	);
	let keptTheirs = general.keptTheirs;

	const from = base.Accounts ?? [];
	const ours = mine.Accounts ?? [];
	const others = theirs.Accounts ?? [];
	const minePair = pairAccounts(from, ours);
	const theirsPair = pairAccounts(from, others);
	const named = ours.length > 1;
	const accounts: ServerAccountSettings[] = [];
	ours.forEach((account, i) => {
		const j = minePair[i];
		const t = j < 0 ? -1 : theirsPair.indexOf(j);
		if (j < 0) {
			// Added here (theirs can't have it: it isn't in the base).
			accounts.push(account);
		} else if (t < 0) {
			// Removed there: it stays removed, unless this page changed it (then mine is kept).
			if (same(account, from[j])) keptTheirs = true;
			else {
				accounts.push(account);
				both.push(nameOf(account, i));
			}
		} else {
			const merged = mergeFields(
				from[j] as Fields,
				account as Fields,
				others[t] as Fields,
				`Accounts.${accounts.length}`,
				named ? `${nameOf(account, i)} › ` : '',
				both
			);
			accounts.push(merged.fields as ServerAccountSettings);
			keptTheirs ||= merged.keptTheirs;
		}
	});
	// Removed here: gone, even if theirs changed it (said, as mine replacing theirs).
	from.forEach((account, j) => {
		const t = theirsPair.indexOf(j);
		if (!minePair.includes(j) && t >= 0 && !same(others[t], account)) both.push(nameOf(account, j));
	});
	// Added there: kept, after this page's own; one this page added too (the same settings, or
	// the same name) is this page's.
	const added = ours.filter((_, i) => minePair[i] < 0);
	others.forEach((account, t) => {
		if (theirsPair[t] >= 0) return;
		const twin = added.find(
			(a) => same(a, account) || (!!nameKey(a.name) && nameKey(a.name) === nameKey(account.name))
		);
		if (!twin) {
			accounts.push(account);
			keptTheirs = true;
		} else if (!same(twin, account)) both.push(nameOf(twin, ours.indexOf(twin)));
	});

	return { settings: { General: general.fields, Accounts: accounts }, both, keptTheirs };
}

/**
 * What Keep Mine will do, for the "Settings changed somewhere else" alert. Without the server's
 * version (it couldn't be read) nothing can be merged: Keep Mine then replaces it.
 */
export function keepMineWords(merge: MergedSettings | null): string {
	if (!merge) return 'Keep Mine replaces the changes made on the other device.';
	const { both, keptTheirs } = merge;
	if (!both.length) return 'Keep Mine saves your changes and keeps theirs.';
	const what = both.length <= 2 ? both.join(' and ') : `${both.length} settings`;
	if (!keptTheirs)
		return `Keep Mine replaces their ${both.length === 1 ? 'change' : 'changes'} to ${what} with yours.`;
	return `Keep Mine saves your changes and keeps theirs. Where you both changed ${what}, yours is kept.`;
}
