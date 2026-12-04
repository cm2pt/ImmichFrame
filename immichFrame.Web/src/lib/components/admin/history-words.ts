import { labels, value } from './admin-history';

/**
 * One change in History & Backup, from the server's summary line ("Account 1 "Family":
 * ImmichServerUrl: http://a → http://b"). The title is plain words in one pattern for every
 * setting ("Changed Family’s server address", "Turned off clock", "Added Grandma"): no
 * addresses, values or second colons. The old and new values are kept apart, for the restore
 * alert to say what comes back.
 */
export interface HistoryChange {
	title: string;
	/** The setting as the page names it, with its account ("Family’s server address"). */
	setting?: string;
	/** The value before and after, in the words of its control ("45 seconds"). */
	from?: string;
	to?: string;
	/** A server address, API key or key file: who can see the photos. */
	access?: 'address' | 'key';
	/** The account a setting belongs to, as it was named then. */
	owner?: string;
	/** The frame secret, which screens need to show photos. */
	secret?: boolean;
	/** An account added or removed, by name. */
	account?: { name: string; added: boolean };
	/** Not a change of its own: a restore's own line, the first or oldest version. */
	marker?: boolean;
	/**
	 * What undoing it does, as a sentence without a subject, lower-case: "turns Family’s videos
	 * back on", "sets time on each photo back to 30 seconds". Subject-free, so it reads right
	 * for every setting, singular or plural.
	 */
	undo?: string;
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
	Rating: 'minimum rating'
};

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
	if (/^Restored version \d+$/.test(line))
		return { title: 'Went back to an earlier version', marker: true };
	if (line === 'First settings') return { title: 'First setup', marker: true };
	if (line === 'Oldest kept version') return { title: 'Oldest saved version', marker: true };

	let who = '';
	let rest = line;
	// "Account 2 "Grandma": …" carries the name it had then; older lines without one are named
	// as the account is called now.
	const account = /^Account (\d+)(?: "([^"]*)")?(: | added| removed)(.*)$/.exec(line);
	if (account) {
		const name = account[2] || accountNames[Number(account[1]) - 1] || `Account ${account[1]}`;
		if (account[3] === ' added')
			return { title: `Added ${name}`, account: { name, added: true }, undo: `removes ${name}` };
		if (account[3] === ' removed')
			return {
				title: `Removed ${name}`,
				account: { name, added: false },
				undo: `brings back ${name}`
			};
		who = name;
		rest = account[4];
	}
	const owner = who ? `${who}’s ` : '';

	const arrow = /^(\w+): (.*) → (.*)$/.exec(rest);
	if (arrow) {
		const [, key, rawFrom, rawTo] = arrow;
		const from = value(key, rawFrom);
		const to = value(key, rawTo);
		if (from === to) return null;
		const flags = flagsOf(key, who);
		if (key === 'Name' && from !== 'not set')
			return { title: `Renamed ${from} to ${to}`, undo: `renames ${to} back to ${from}` };
		if (key === 'WeatherLatLong')
			return {
				title: 'Changed weather location',
				setting: 'weather location',
				undo: 'changes weather location back',
				...flags
			};
		// Movement is one control over two switches: its value isn't either switch's.
		if (key === 'ImageZoom' || key === 'ImagePan')
			return { title: 'Changed movement', setting: 'movement', undo: 'changes movement back' };
		const setting = `${owner}${nounOf(key)}`;
		if ((from === 'on' || from === 'off') && (to === 'on' || to === 'off'))
			return {
				title: `Turned ${to} ${setting}`,
				setting,
				from,
				to,
				undo: `turns ${setting} back ${from}`,
				...flags
			};
		// An address, a key or a secret is never read out; nor is "not set".
		const readable = !flags.access && !flags.secret && from !== 'not set';
		return {
			title: `Changed ${setting}`,
			setting,
			from,
			to,
			undo: readable ? `sets ${setting} back to ${from}` : `changes ${setting} back`,
			...flags
		};
	}

	const verb = /^(\w+) (changed|set|removed)$/.exec(rest);
	if (verb) {
		const [, key, did] = verb;
		if (key === 'WeatherApiKey')
			return did === 'set'
				? { title: 'Set up weather', undo: 'turns off weather' }
				: did === 'removed'
					? { title: 'Turned off weather', undo: 'turns weather back on' }
					: { title: 'Changed weather key', undo: 'changes weather key back' };
		const flags = flagsOf(key, who);
		const setting = `${owner}${nounOf(key)}`;
		if (key === 'AuthenticationSecret') {
			const title = `${did === 'set' ? 'Added' : did === 'removed' ? 'Removed' : 'Changed'} frame secret`;
			const undo =
				did === 'set'
					? 'removes the frame secret'
					: did === 'removed'
						? 'brings back the frame secret'
						: 'sets the frame secret back';
			return { title, setting: 'the frame secret', undo, ...flags };
		}
		if (did === 'set')
			return { title: `Added ${setting}`, setting, undo: `removes ${setting}`, ...flags };
		if (did === 'removed')
			return { title: `Removed ${setting}`, setting, undo: `brings back ${setting}`, ...flags };
		return { title: `Changed ${setting}`, setting, undo: `changes ${setting} back`, ...flags };
	}
	return { title: line };
}

function flagsOf(key: string, who: string): Partial<HistoryChange> {
	return {
		...(ACCESS[key] ? { access: ACCESS[key] } : {}),
		...(key === 'AuthenticationSecret' ? { secret: true } : {}),
		...(who ? { owner: who } : {})
	};
}

/**
 * The words for a save's whole summary: one change per line, in order, with changes that read
 * the same said once (Movement stores zoom and pan; Taken stores a day count and two dates).
 */
export function describeHistoryEntry(lines: string[], accountNames: string[]): HistoryChange[] {
	const out: HistoryChange[] = [];
	for (const line of lines) {
		const change = describeHistoryChange(line, accountNames);
		if (!change) continue;
		const same = out.find((c) => c.title === change.title);
		if (same) {
			// Two stored values behind one control: no single "from" to give back.
			same.from = same.to = undefined;
			if (same.setting && !same.access && !same.secret) same.undo = `changes ${same.setting} back`;
			continue;
		}
		out.push(change);
	}
	return out;
}

// "Family", "Family and Grandma", "Family, Grandma and Ann".
function andList(items: string[]): string {
	return items.length < 2
		? (items[0] ?? '')
		: `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/**
 * The accounts a restore takes away or brings back, by name: what they were then against what
 * they are now. `undone` is newest first, as History lists it.
 */
function accountsChanged(undone: HistoryChange[]) {
	const events = new Map<string, boolean[]>();
	for (const c of [...undone].reverse())
		if (c.account)
			events.set(c.account.name, [...(events.get(c.account.name) ?? []), c.account.added]);
	const removed: string[] = [];
	const back: string[] = [];
	for (const [name, added] of events) {
		const existedThen = added[0] === false;
		const existsNow = added.at(-1) === true;
		if (existsNow && !existedThen) removed.push(name);
		if (existedThen && !existsNow) back.push(name);
	}
	// Named in the order History lists them (accounts added in one save in their own order).
	const order = (name: string) => undone.findIndex((c) => c.account?.name === name);
	const byListing = (a: string, b: string) => order(a) - order(b);
	return { removed: removed.sort(byListing), back: back.sort(byListing) };
}

/**
 * The server addresses and API keys a restore puts back, by account: "Family’s server
 * address", "Family’s server address and API key", or, past two accounts, "server addresses
 * and an API key" (a plural only for two or more).
 */
function accessChanged(changes: HistoryChange[], skip: Set<string>): string[] {
	const byOwner = new Map<string, Set<'address' | 'key'>>();
	for (const c of changes) {
		if (!c.access || (c.owner && skip.has(c.owner))) continue;
		const owner = c.owner ?? '';
		byOwner.set(owner, (byOwner.get(owner) ?? new Set()).add(c.access));
	}
	if (byOwner.size <= 2)
		return [...byOwner].map(([owner, kinds]) => {
			const what = andList(
				[kinds.has('address') && 'server address', kinds.has('key') && 'API key'].filter(
					(x): x is string => !!x
				)
			);
			return owner ? `${owner}’s ${what}` : `the ${what}`;
		});
	const count = (k: 'address' | 'key') => [...byOwner.values()].filter((s) => s.has(k)).length;
	const addresses = count('address');
	const keys = count('key');
	return [
		andList(
			[
				addresses && (addresses === 1 ? 'a server address' : 'server addresses'),
				keys && (keys === 1 ? 'an API key' : 'API keys')
			].filter((x): x is string => !!x)
		)
	];
}

// What a frame secret going back does. Only a lone secret change says it: next to anything else
// it would take the alert past three lines.
const SECRET_NOTE = 'Screens added since then will need it.';

/**
 * What restoring an earlier version does, in at most three lines of an alert. One change says
 * what comes back ("Turns Family’s videos back on."); two name both; more give the count and
 * the ones that matter: the frame secret, server addresses and API keys, and the accounts that
 * go or come back ("Grandma is removed."). A restore's own line isn't counted as a change.
 *
 * `accountsNow` (how many accounts there are now) lets it say when no account would be left.
 */
export function restoreMessage(
	undone: HistoryChange[],
	options: boolean | { unsaved?: boolean; accountsNow?: number } = {}
): string {
	const { unsaved = false, accountsNow } =
		typeof options === 'boolean' ? { unsaved: options } : options;
	const lost = unsaved ? ' Unsaved changes will be lost.' : '';
	const changes = undone.filter((c) => !c.marker);
	if (!changes.length) return `Nothing changed since then.${lost}`;

	const { removed, back } = accountsChanged(changes);
	const noneLeft =
		accountsNow !== undefined &&
		removed.length > 0 &&
		accountsNow - removed.length + back.length <= 0;
	const accounts = [
		removed.length &&
			`${andList(removed)} ${removed.length === 1 ? 'is' : 'are'} removed${noneLeft ? ', leaving no accounts' : ''}`,
		back.length && `${andList(back)} ${back.length === 1 ? 'comes' : 'come'} back`
	].filter((x): x is string => !!x);
	const others = changes.filter((c) => !c.account);
	const secret = others.some((c) => c.secret);
	const sentence = (s: string) => (s ? `${upperFirst(s)}.` : '');

	if (changes.length <= 2) {
		let said: string;
		if (!others.length)
			said = sentence(andList(accounts) || changes.map((c) => c.undo).join(' and '));
		else if (others.length === 1)
			said = accounts.length
				? sentence(`${others[0].undo}, and ${andList(accounts)}`)
				: sentence(others[0].undo ?? `undoes “${others[0].title}”`);
		else if (others.every((c) => c.setting))
			said = sentence(`${others[0].setting} and ${others[1].setting} go back to how they were`);
		else said = sentence(others.map((c) => c.undo ?? `undoes “${c.title}”`).join(' and '));
		return `${said}${secret && changes.length === 1 ? ` ${SECRET_NOTE}` : ''}${lost}`;
	}

	const including = [
		secret && 'the frame secret',
		...accessChanged(others, new Set([...removed, ...back]))
	].filter((x): x is string => !!x);
	const head = `Undoes ${changes.length} changes${including.length ? `, including ${andList(including)}` : ''}.`;
	return `${head}${accounts.length ? ` ${sentence(andList(accounts))}` : ''}${lost}`;
}

/** The alert's title: "Restore settings from 6:32 PM?" ("from yesterday at 6:32 PM" for older). */
export function restoreTitle(when: string): string {
	const short = when
		.replace(/^Today, /, '')
		.replace(/^Yesterday, /, 'yesterday at ')
		.replace(/, /, ' at ');
	return `Restore settings from ${short}?`;
}
