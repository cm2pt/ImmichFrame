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
	/** The value before and after, as the page shows it ("45 s"). */
	from?: string;
	to?: string;
	/** A server address, API key or key file: who can see the photos. */
	access?: boolean;
	/** The frame secret, which screens need to show photos. */
	secret?: boolean;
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

const ACCESS = new Set(['ImmichServerUrl', 'ApiKey', 'ApiKeyFile']);

/**
 * The words for one summary line, or null when it changes nothing you'd see (a setting going
 * from "not set" to its own default).
 */
export function describeHistoryChange(line: string, accountNames: string[]): HistoryChange | null {
	if (/^Restored version \d+$/.test(line)) return { title: 'Went back to an earlier version' };
	if (line === 'First settings') return { title: 'First setup' };
	if (line === 'Oldest kept version') return { title: 'Oldest saved version' };

	let who = '';
	let rest = line;
	// "Account 2 "Grandma": …" carries the name it had then; older lines without one are named
	// as the account is called now.
	const account = /^Account (\d+)(?: "([^"]*)")?(: | added| removed)(.*)$/.exec(line);
	if (account) {
		const name = account[2] || accountNames[Number(account[1]) - 1] || `Account ${account[1]}`;
		if (account[3] === ' added') return { title: `Added ${name}` };
		if (account[3] === ' removed') return { title: `Removed ${name}` };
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
		const flags = { access: ACCESS.has(key), secret: key === 'AuthenticationSecret' };
		if (key === 'Name' && from !== 'not set') return { title: `Renamed ${from} to ${to}` };
		if (key === 'WeatherLatLong') return { title: 'Changed weather location', ...flags };
		// Movement is one control over two switches: its value isn't either switch's.
		if (key === 'ImageZoom' || key === 'ImagePan') return { title: 'Changed movement' };
		const setting = `${owner}${nounOf(key)}`;
		if ((from === 'on' || from === 'off') && (to === 'on' || to === 'off'))
			return { title: `Turned ${to} ${setting}`, setting, from, to, ...flags };
		return { title: `Changed ${setting}`, setting, from, to, ...flags };
	}

	const verb = /^(\w+) (changed|set|removed)$/.exec(rest);
	if (verb) {
		const [, key, did] = verb;
		if (key === 'WeatherApiKey')
			return {
				title:
					did === 'set'
						? 'Set up weather'
						: did === 'removed'
							? 'Turned off weather'
							: 'Changed weather key'
			};
		const flags = { access: ACCESS.has(key), secret: key === 'AuthenticationSecret' };
		const verbText = did === 'set' ? 'Added' : did === 'removed' ? 'Removed' : 'Changed';
		return { title: `${verbText} ${owner}${nounOf(key)}`, ...flags };
	}
	return { title: line };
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
			continue;
		}
		out.push(change);
	}
	return out;
}

/**
 * What restoring an earlier version does, in at most three lines of an alert: the one change it
 * undoes, with the value that comes back, or how many it undoes and the ones that matter most.
 */
export function restoreMessage(undone: HistoryChange[], unsaved = false): string {
	const lost = unsaved ? ' Unsaved changes will be lost.' : '';
	if (!undone.length) return `Nothing changed since then.${lost}`;
	if (undone.length === 1) {
		const [change] = undone;
		// A value worth reading: not an address, a key, or a secret.
		if (change.setting && change.from && !change.access && !change.secret)
			return change.from === 'on' || change.from === 'off'
				? `${upperFirst(change.setting)} turns back ${change.from}.${lost}`
				: `${upperFirst(change.setting)} goes back to ${change.from}.${lost}`;
		return `“${change.title}” will be undone.${lost}`;
	}
	const including = [
		undone.some((c) => c.secret) && 'the frame secret',
		undone.some((c) => c.access) && 'server addresses and API keys'
	].filter((x): x is string => !!x);
	const list =
		including.length === 2 ? `the frame secret, server addresses and API keys` : including[0];
	return `The ${undone.length} changes made since then will be undone${list ? `, including ${list}` : ''}.${lost}`;
}

/** The alert's title: "Restore settings from 6:32 PM?" ("from yesterday at 6:32 PM" for older). */
export function restoreTitle(when: string): string {
	const short = when
		.replace(/^Today, /, '')
		.replace(/^Yesterday, /, 'yesterday at ')
		.replace(/, /, ' at ');
	return `Restore settings from ${short}?`;
}
