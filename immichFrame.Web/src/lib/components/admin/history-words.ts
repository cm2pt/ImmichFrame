import { labels, valueLabel } from './admin-history';

/**
 * One change in History & Backup, from the server's summary line ("Account 1 "Family":
 * ImmichServerUrl: http://a → http://b"). The title is plain words in one pattern for every
 * setting ("Changed Family’s server address", "Turned off clock", "Added Grandma"): no
 * addresses, values or second colons. The rest is kept apart, for the restore alert to say
 * what comes back.
 */
export interface HistoryChange {
	title: string;
	/** The setting's key in the summary line ("ShowVideos"). */
	key?: string;
	/** The setting as the page names it, with its account ("Family’s server address"). */
	setting?: string;
	/** The setting without its account ("server address"): one control can store two keys. */
	noun?: string;
	/** The setting reads as a plural ("videos", "units"): "turn back on", not "turns". */
	plural?: boolean;
	/** What happened to it: switched, a value changed, set where there was none, removed. */
	kind?: 'switch' | 'value' | 'changed' | 'set' | 'removed' | 'rename';
	/** The value before and after, in the words of its control ("45 seconds"). */
	from?: string;
	to?: string;
	/** For a secret or a list, which value it had before and after, as the server numbers them
	 * (0 for none): equal numbers are equal values, which are never sent. */
	fromId?: number;
	toId?: number;
	/** The new value is one the setting had before (an undo, or a restore). */
	back?: boolean;
	/** A server address, API key or key file: who can see the photos. */
	access?: 'address' | 'key';
	/** The account a setting belongs to, as it was named then. */
	owner?: string;
	/** The frame secret, which screens need to show photos. */
	secret?: boolean;
	/** An account added or removed, by the name it had then. */
	account?: { name: string; added: boolean };
	/** Not a change of its own: a restore's own line, the first or oldest version. */
	marker?: boolean;
	/** A restore's own line: the version it brought back (History says when that was saved). */
	restored?: number;
	/** The account's place in the list in that save ("Account 2"), to tell two accounts apart. */
	slot?: number;
	/** Which save it came in: lines of one save happened together, in their own order. */
	save?: number;
}

// Where a setting's label doesn't read as a noun after "Changed" or "Turned on", the words used
// instead. The rest use the label, lower-cased ("Time on each photo" → "time on each photo").
const nouns: Record<string, string> = {
	TransitionDuration: 'transition',
	Style: 'caption background',
	ImageZoom: 'movement',
	ImagePan: 'movement',
	ShowOnThisDayMemories: 'On This Day memories',
	ShowBirthdayMemories: 'birthday memories',
	ShowAssetsInAlbums: 'photos in any album',
	ImagesFromDays: 'photo dates',
	ImagesFromDate: 'photo dates',
	ImagesUntilDate: 'photo dates',
	CalendarDaysAhead: 'calendar days',
	DownloadImages: 'keeping images on disk',
	RenewImagesDuration: 'image downloads',
	RefreshAlbumPeopleInterval: 'album and people refresh',
	WeatherIconUrl: 'weather icons',
	AuthenticationSecret: 'the frame secret',
	Rating: 'minimum rating'
};

// The settings whose names are plurals, so a sentence about them agrees ("Tags turn back off").
const PLURAL = new Set([
	'ShowVideos',
	'ShowTagsDesc',
	'ShowPeopleDesc',
	'ShowMemories',
	'ShowOnThisDayMemories',
	'ShowBirthdayMemories',
	'ShowFavorites',
	'ShowAssetsInAlbums',
	'ShowArchived',
	'ShowPeopleAge',
	'ImagesFromDays',
	'ImagesFromDate',
	'ImagesUntilDate',
	'CalendarDaysAhead',
	'UnitSystem',
	'WeatherIconUrl',
	'RenewImagesDuration',
	'Webcalendars',
	'Albums',
	'ExcludedAlbums',
	'ExcludedPeople',
	'ExcludedTags',
	'People',
	'Tags'
]);

// "API key" keeps its capitals; "Server address" → "server address".
const lowerFirst = (s: string) =>
	/^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1);
const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const nounOf = (key: string) => nouns[key] ?? lowerFirst(labels[key] ?? key);

const ACCESS: Record<string, 'address' | 'key'> = {
	ImmichServerUrl: 'address',
	ApiKey: 'key',
	ApiKeyFile: 'key'
};

/**
 * The words for one summary line, or null when it changes nothing you'd see (a setting going
 * from "not set" to its own default).
 */
export function describeHistoryChange(line: string, accountNames: string[]): HistoryChange | null {
	const change = describeLine(line, accountNames);
	const slot = /^Account (\d+)/.exec(line)?.[1];
	if (change && slot) change.slot = Number(slot);
	return change;
}

function describeLine(line: string, accountNames: string[]): HistoryChange | null {
	const restored = /^Restored version (\d+)$/.exec(line);
	if (restored)
		return { title: 'Restored earlier settings', marker: true, restored: Number(restored[1]) };
	if (line === 'First settings') return { title: 'First setup', marker: true };
	if (line === 'Oldest kept version') return { title: 'Oldest saved version', marker: true };

	let who = '';
	let rest = line;
	// "Account 2 "Grandma": …" carries the name it had then; older lines without one are named
	// as the account is called now.
	const account = /^Account (\d+)(?: "([^"]*)")?(: | added| removed)(.*)$/.exec(line);
	if (account) {
		const name = account[2] || accountNames[Number(account[1]) - 1] || `Account ${account[1]}`;
		if (account[3] === ' added') return { title: `Added ${name}`, account: { name, added: true } };
		if (account[3] === ' removed')
			return { title: `Removed ${name}`, account: { name, added: false } };
		who = name;
		rest = account[4];
	}
	const owner = who ? `${who}’s ` : '';

	const arrow = /^(\w+): (.*) → (.*)$/.exec(rest);
	if (arrow) {
		const [, key, rawFrom, rawTo] = arrow;
		const from = valueLabel(key, rawFrom);
		const to = valueLabel(key, rawTo);
		if (from === to) return null;
		const about = aboutOf(key, who, owner);
		if (key === 'Name' && from !== 'not set')
			return { title: `Renamed ${from} to ${to}`, ...about, kind: 'rename', from, to };
		if (key === 'WeatherLatLong')
			return { title: 'Changed weather location', ...about, kind: 'changed' };
		// Movement is one control over two switches: its value isn't either switch's.
		if (key === 'ImageZoom' || key === 'ImagePan')
			return { title: 'Changed movement', ...about, kind: 'changed' };
		if ((from === 'on' || from === 'off') && (to === 'on' || to === 'off'))
			return { title: `Turned ${to} ${about.setting}`, ...about, kind: 'switch', from, to };
		return { title: `Changed ${about.setting}`, ...about, kind: 'value', from, to };
	}

	// "AuthenticationSecret set back [0 → 1]": a secret or list, with its values' numbers and
	// "back" when the new value is one it had before.
	const verb = /^(\w+) (changed|set|removed)( back)?(?: \[(\d+) → (\d+)\])?$/.exec(rest);
	if (verb) {
		const [, key, did, again, fromId, toId] = verb;
		const about = {
			...aboutOf(key, who, owner),
			...(fromId !== undefined ? { fromId: Number(fromId), toId: Number(toId) } : {}),
			...(again ? { back: true } : {})
		};
		const kind = did === 'set' ? 'set' : did === 'removed' ? 'removed' : 'changed';
		const back = again ? ' back' : '';
		if (key === 'WeatherApiKey')
			return {
				title:
					kind === 'set'
						? again
							? 'Turned weather back on'
							: 'Set up weather'
						: kind === 'removed'
							? 'Turned off weather'
							: `Changed weather key${back}`,
				...about,
				kind
			};
		// The frame secret, in the words of the buttons that do it (Create Secret…, Create New
		// Secret…, Turn Off Secret…), and of an undo: a secret that comes back wasn't created.
		if (key === 'AuthenticationSecret')
			return {
				title:
					kind === 'set'
						? again
							? 'Turned frame secret back on'
							: 'Created frame secret'
						: kind === 'removed'
							? 'Turned off frame secret'
							: again
								? 'Changed frame secret back'
								: 'Replaced frame secret',
				...about,
				kind
			};
		const verbText = kind === 'set' ? 'Added' : kind === 'removed' ? 'Removed' : 'Changed';
		return { title: `${verbText} ${about.setting}${back}`, ...about, kind };
	}
	return { title: line };
}

function aboutOf(key: string, who: string, owner: string): Partial<HistoryChange> {
	const noun = nounOf(key);
	return {
		key,
		noun,
		setting: `${owner}${noun}`,
		...(PLURAL.has(key) ? { plural: true } : {}),
		...(ACCESS[key] ? { access: ACCESS[key] } : {}),
		...(key === 'AuthenticationSecret' ? { secret: true } : {}),
		...(who ? { owner: who } : {})
	};
}

let saves = 0;

/**
 * The words for a save's whole summary: one change per line, in order, with changes that read
 * the same said once (Movement stores zoom and pan; Taken stores a day count and two dates).
 */
export function describeHistoryEntry(lines: string[], accountNames: string[]): HistoryChange[] {
	const out: HistoryChange[] = [];
	const save = ++saves;
	for (const line of lines) {
		const change = describeHistoryChange(line, accountNames);
		if (!change) continue;
		change.save = save;
		const same = out.find((c) => c.title === change.title);
		if (same) {
			// Two stored values behind one control: no single "from" to give back.
			same.from = same.to = undefined;
			same.fromId = same.toId = undefined;
			if (same.kind === 'value' || same.kind === 'switch') same.kind = 'changed';
			continue;
		}
		out.push(change);
	}
	return out;
}

// "Family", "Family and Grandma", "Family, Grandma and Ann".
export function andList(items: string[]): string {
	return items.length < 2
		? (items[0] ?? '')
		: `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** A change as a clause with its subject first: "Family’s videos turn back on". */
function clause(c: HistoryChange): string {
	const p = !!c.plural;
	const verb = (one: string, many: string) => (p ? many : one);
	const s = c.setting ?? c.title;
	if (c.key === 'WeatherApiKey')
		return c.kind === 'set'
			? 'weather turns off'
			: c.kind === 'removed'
				? 'weather turns back on'
				: 'the weather key goes back to how it was';
	switch (c.kind) {
		case 'rename':
			return `${c.to} is renamed back to ${c.from}`;
		case 'switch':
			return `${s} ${verb('turns', 'turn')} back ${c.from}`;
		case 'set':
			// A secret created since then is turned off, as its button says.
			if (c.secret) return `${s} is turned off`;
			return `${s} ${verb('is', 'are')} removed`;
		case 'removed':
			return `${s} ${verb('comes', 'come')} back`;
		case 'value':
			// An address, a key or a secret is never read out; nor is "not set".
			if (!c.access && !c.secret && c.from && c.from !== 'not set')
				return `${s} ${verb('goes', 'go')} back to ${c.from}`;
	}
	return `${s} ${verb('goes', 'go')} back to how ${verb('it was', 'they were')}`;
}

/**
 * What a restore really changes, once the changes since then are put side by side, oldest
 * first: accounts followed through renames (so "Granny" is the "Grandma" added earlier), pairs
 * that cancel out dropped (weather set up and turned off, an account added and removed), and a
 * setting changed several times said once, from the value it had then.
 */
function netEffect(undone: HistoryChange[]) {
	// Oldest save first, but each save's lines in their own order, renames first (the other
	// lines of that save already carry the new name).
	const saved: HistoryChange[][] = [];
	for (const c of undone.filter((c) => !c.marker)) {
		const last = saved.at(-1);
		if (last && c.save !== undefined && last[0].save === c.save) last.push(c);
		else saved.push([c]);
	}
	const isRename = (c: HistoryChange) => c.kind === 'rename';
	const chron = saved
		.reverse()
		.flatMap((save) => [...save.filter(isRename), ...save.filter((c) => !isRename(c))]);

	// Accounts: one id per account, carried over a rename. A sequence that doesn't add up (an
	// account added twice, or removed and added again under the same name) can't be followed.
	let unreliable = false;
	const idOf = new Map<string, number>();
	const names: string[][] = [];
	const events: boolean[][] = [];
	const id = (name: string) => {
		if (!idOf.has(name)) {
			idOf.set(name, names.length);
			names.push([name]);
			events.push([]);
		}
		return idOf.get(name)!;
	};
	// Where each account sat in the list, while no account was added or removed: a rename's
	// account at another place is another account that had the same name (a swap of names).
	let layout = 0;
	const seatOf: { slot: number; layout: number }[] = [];
	const seat = (i: number, slot: number | undefined) => {
		if (slot === undefined) return;
		const known = seatOf[i];
		if (known && known.layout === layout && known.slot !== slot) unreliable = true;
		seatOf[i] = { slot, layout };
	};
	const owned: { change: HistoryChange; owner: number | null }[] = [];
	for (const c of chron) {
		if (c.account) {
			layout++;
			const i = id(c.account.name);
			if (events[i].at(-1) === c.account.added || (events[i].at(-1) === false && c.account.added))
				unreliable = true;
			events[i].push(c.account.added);
			continue;
		}
		if (c.kind === 'rename' && c.from && c.to) {
			const i = id(c.from);
			seat(i, c.slot);
			// The new name is another live account's: two accounts swapped names.
			const other = idOf.get(c.to);
			if (other !== undefined && other !== i && events[other].at(-1) !== false) unreliable = true;
			// The old name is free again: an account added under it later is another account.
			idOf.delete(c.from);
			idOf.set(c.to, i);
			names[i].push(c.to);
			owned.push({ change: c, owner: i });
			continue;
		}
		const owner = c.owner === undefined ? null : id(c.owner);
		if (owner !== null) seat(owner, c.slot);
		owned.push({ change: c, owner });
	}

	const removed: string[] = [];
	const back: string[] = [];
	const gone = new Set<number>();
	events.forEach((list, i) => {
		if (!list.length) return;
		gone.add(i);
		const existedThen = list[0] === false;
		const existsNow = list.at(-1) === true;
		if (existsNow && !existedThen) removed.push(names[i].at(-1)!);
		if (existedThen && !existsNow) back.push(names[i][0]);
	});

	// The rest, grouped by setting (an account's settings under its id, whatever its name).
	const groups = new Map<string, HistoryChange[]>();
	for (const { change, owner } of owned) {
		if (owner !== null && gone.has(owner) && !unreliable) continue;
		const k = `${owner ?? ''}|${change.noun ?? change.title}`;
		groups.set(k, [...(groups.get(k) ?? []), change]);
	}
	const changes: HistoryChange[] = [];
	for (const list of groups.values()) {
		const first = list[0];
		const last = list.at(-1)!;
		if (list.length === 1) {
			changes.push(first);
			continue;
		}
		if (list.every((c) => c.kind === 'set' || c.kind === 'removed' || c.kind === 'changed')) {
			// Something that's there or not (a key, the weather): compare then with now. With the
			// values' numbers, a secret replaced and put back (an undo) is no change at all.
			const known = first.fromId !== undefined && last.toId !== undefined;
			if (known && first.fromId === last.toId) continue;
			const thenHad = known ? first.fromId !== 0 : first.kind !== 'set';
			const nowHas = known ? last.toId !== 0 : last.kind !== 'removed';
			if (!thenHad && !nowHas) continue;
			const kind = thenHad && nowHas ? 'changed' : nowHas ? 'set' : 'removed';
			changes.push({ ...last, kind, fromId: first.fromId });
			continue;
		}
		if (list.every((c) => c.from !== undefined && c.kind === first.kind)) {
			if (first.from === last.to) continue;
			changes.push({ ...last, from: first.from });
			continue;
		}
		changes.push({ ...last, kind: 'changed', from: undefined, to: undefined });
	}
	// Named in the order History lists them (accounts added in one save in their own order).
	const order = (name: string) => undone.findIndex((c) => c.account?.name === name);
	const byListing = (a: string, b: string) => order(a) - order(b);
	return {
		// Newest first again, as History lists them.
		changes: changes.reverse(),
		removed: unreliable ? [] : removed.sort(byListing),
		back: unreliable ? [] : back.sort(byListing),
		unreliable
	};
}

/**
 * The server addresses and API keys among `changes`, by account: "Family’s server address",
 * "Family’s server address and API key", or, past two accounts, "server addresses and an API
 * key" (a plural only for two or more).
 */
function accessPhrases(changes: HistoryChange[]): { text: string; plural: boolean }[] {
	const byOwner = new Map<string, Set<'address' | 'key'>>();
	for (const c of changes) {
		if (!c.access) continue;
		const owner = c.owner ?? '';
		byOwner.set(owner, (byOwner.get(owner) ?? new Set()).add(c.access));
	}
	const kinds = (set: Set<'address' | 'key'>) =>
		[set.has('address') && 'server address', set.has('key') && 'API key'].filter(
			(x): x is string => !!x
		);
	if (byOwner.size <= 2)
		return [...byOwner].map(([owner, set]) => ({
			text: `${owner ? `${owner}’s` : 'the'} ${andList(kinds(set))}`,
			plural: set.size > 1
		}));
	const count = (k: 'address' | 'key') => [...byOwner.values()].filter((s) => s.has(k)).length;
	const addresses = count('address');
	const keys = count('key');
	return [
		addresses && { text: addresses === 1 ? 'a server address' : 'server addresses', plural: true },
		keys && { text: keys === 1 ? 'an API key' : 'API keys', plural: keys > 1 }
	].filter((x): x is { text: string; plural: boolean } => !!x);
}

// What a frame secret coming back (or going back to an older one) does. Only a lone secret change
// says it: next to anything else it would take the alert past three lines.
const SECRET_NOTE = 'Screens added since then will need it.';

/**
 * What restoring an earlier version does, in whole sentences of at most three lines. One or
 * two changes are said one by one ("Family’s videos turn back on."); more say what matters as
 * outcomes in one sentence ("Ann is removed, and Grandma, the frame secret and Family’s server
 * address come back."), or just how many changes go when none of them matters. A restore's own
 * line isn't a change; changes that cancel out aren't either.
 *
 * `accountsNow` (how many accounts there are now) lets it say when no account would be left;
 * then `destructive` is true, for the alert's Restore button. `nothing` is true when the restore
 * changes nothing: the alert then just says so.
 */
export function restoreOutcome(
	undone: HistoryChange[],
	options: boolean | { unsaved?: boolean; accountsNow?: number } = {}
): { message: string; destructive: boolean; nothing?: boolean } {
	const { unsaved = false, accountsNow } =
		typeof options === 'boolean' ? { unsaved: options } : options;
	// On a line of its own, so it never pushes what the restore does past three lines.
	const lost = unsaved ? '\nUnsaved changes will be lost.' : '';
	const { changes, removed, back, unreliable } = netEffect(undone);
	const total = changes.length + removed.length + back.length;
	if (!total && !unreliable)
		return { message: `Nothing changed since then.${lost}`, destructive: false, nothing: true };

	const noneLeft =
		accountsNow !== undefined &&
		removed.length > 0 &&
		accountsNow - removed.length + back.length <= 0;
	const removedClause =
		removed.length &&
		`${andList(removed)} ${removed.length === 1 ? 'is' : 'are'} removed${noneLeft ? ', leaving no accounts' : ''}`;
	const backClause = (items: { text: string; plural: boolean }[]) =>
		items.length
			? `${andList(items.map((i) => i.text))} ${items.length > 1 || items[0].plural ? 'come' : 'comes'} back`
			: '';
	const sentence = (clauses: (string | false | 0)[]) => {
		const said = clauses.filter((x): x is string => !!x);
		const text =
			said.length < 3 ? said.join(', and ') : `${said.slice(0, -1).join(', ')}, and ${said.at(-1)}`;
		return `${upperFirst(text)}.`;
	};
	const done = (message: string) => ({ message: `${message}${lost}`, destructive: noneLeft });

	if (total <= 2 && !unreliable) {
		const plain = (c: HistoryChange) =>
			!c.access && !c.secret && ['switch', 'value', 'changed'].includes(c.kind ?? '');
		if (changes.length === 2 && !removed.length && !back.length && changes.every(plain))
			return done(
				`${upperFirst(changes[0].setting!)} and ${changes[1].setting} go back to how they were.`
			);
		const said = sentence([
			...changes.map(clause),
			removedClause,
			backClause(back.map((text) => ({ text, plural: false })))
		]);
		// Only a secret that comes back is needed again; one turned off isn't.
		const note =
			total === 1 && changes[0]?.secret && changes[0].kind !== 'set' ? ` ${SECRET_NOTE}` : '';
		return done(`${said}${note}`);
	}

	// What matters: accounts, the frame secret, addresses and keys. A key or address added since
	// then goes; one changed or removed comes back.
	const weighty = changes.filter((c) => c.secret || c.access);
	const goes = weighty.filter((c) => c.kind === 'set' && !c.secret);
	const returns = weighty.filter((c) => c.kind !== 'set');
	const goesClause = goes.length
		? `${andList(goes.map((c) => c.setting!))} ${goes.length > 1 ? 'are' : 'is'} removed`
		: '';
	// A secret created since then is turned off, as its button says.
	const secretOff =
		weighty.some((c) => c.secret && c.kind === 'set') && 'the frame secret is turned off';
	// When the accounts can't be followed, neither can their addresses and keys: only the
	// frame secret is named.
	const backItems = [
		...back.map((text) => ({ text, plural: false })),
		...(returns.some((c) => c.secret) ? [{ text: 'the frame secret', plural: false }] : []),
		...(unreliable ? [] : accessPhrases(returns))
	];
	const clauses = [
		unreliable && 'changes to accounts are undone',
		removedClause,
		!unreliable && goesClause,
		secretOff,
		backClause(backItems)
	];
	// The rest are counted, so the alert doesn't read as if only what it names changes.
	const others = changes.filter((c) => !c.secret && !c.access).length;
	const rest = !others
		? ''
		: others === 1
			? ' It also undoes another change.'
			: ` It also undoes ${others} other changes.`;
	if (clauses.some(Boolean)) return done(`${sentence(clauses)}${rest}`);
	return done(`${total} changes will be undone.`);
}

/** The restore alert's message (see restoreOutcome). */
export function restoreMessage(
	undone: HistoryChange[],
	options: boolean | { unsaved?: boolean; accountsNow?: number } = {}
): string {
	return restoreOutcome(undone, options).message;
}

/**
 * When a version was saved (savedAt: "Today, 6:32 PM"), in a sentence: "today at 6:32 PM",
 * "yesterday at 6:32 PM", "Monday at 6:32 PM", "12 Nov at 6:32 PM". The time keeps its AM or
 * PM on the same line.
 */
export function whenInSentence(when: string): string {
	return keepMeridiem(
		when
			.replace(/^(Today|Yesterday), /, (_, day: string) => `${day.toLowerCase()} at `)
			.replace(/, /, ' at ')
	);
}

/**
 * The restore alert's title, in the same words as the toast after it ("Settings restored from
 * today at 6:32 PM"): "Restore settings from today at 6:32 PM?".
 */
export function restoreTitle(when: string): string {
	return `Restore settings from ${whenInSentence(when)}?`;
}

/** The toast once a version is restored: "Settings restored from today at 6:32 PM". */
export function restoredToast(when: string): string {
	return `Settings restored from ${whenInSentence(when)}`;
}

/**
 * A restore's row in History, verb first as the log is: "Restored settings from 6:32 PM" when
 * the version brought back is from the row's own day (the day is its heading), with its day
 * otherwise ("from yesterday at 6:32 PM"). `when` and `rowWhen` are savedAt() texts; `when` is
 * missing when that version is no longer kept.
 */
export function restoredRowTitle(when: string | undefined, rowWhen: string): string {
	if (!when) return 'Restored earlier settings';
	const day = (w: string) => w.slice(0, w.indexOf(', '));
	return `Restored settings from ${
		day(when) === day(rowWhen)
			? keepMeridiem(when.slice(when.indexOf(', ') + 2))
			: whenInSentence(when)
	}`;
}

/**
 * A History row's restores, dated: "Restored settings from 6:32 PM" (from the version it brought
 * back, found in `entries`), as the restore's alert and toast said it. `when` turns a saved time
 * into the page's words ("Today, 6:32 PM"). What a restore brought back is listed in its alert's
 * order: accounts, the frame secret, server addresses and keys, then the rest.
 */
export function datedRestores(
	changes: HistoryChange[],
	entries: { version?: number; savedAtUtc?: string | null }[],
	rowSavedAtUtc: string,
	when: (iso: string) => string
): HistoryChange[] {
	const dated = changes.map((c) => {
		if (c.restored === undefined) return c;
		const then = entries.find((e) => e.version === c.restored)?.savedAtUtc;
		return { ...c, title: restoredRowTitle(then ? when(then) : undefined, when(rowSavedAtUtc)) };
	});
	if (!dated.some((c) => c.restored !== undefined)) return dated;
	const rank = (c: HistoryChange) =>
		c.marker ? 0 : c.account ? 1 : c.secret ? 2 : c.access ? 3 : 4;
	return dated.sort((a, b) => rank(a) - rank(b));
}

/** A time keeps its AM or PM on the same line: "6:32\u00a0PM". */
export function keepMeridiem(text: string): string {
	return text.replace(/(\d) (AM|PM)\b/gi, '$1\u00a0$2');
}
