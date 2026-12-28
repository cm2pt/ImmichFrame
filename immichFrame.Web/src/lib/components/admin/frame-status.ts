import type { AccountTrouble } from './account-messages';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * How many screens asked for photos lately, in the words the status card and the sidebar both
 * use: "No screens online", "1 screen online", "2 screens online". "Online", not "showing
 * photos": a screen that's asking may be showing an error. Short enough for one line on an iPhone.
 */
export function screensOnline(n: number): string {
	return n ? `${plural(n, 'screen')} online` : 'No screens online';
}

/** A gateway's answer when the server behind it didn't answer (a restart behind a proxy). */
export const noAnswer = (status: number) => status === 502 || status === 503 || status === 504;

/** The sidebar's small print: how many screens are online, or that the server isn't answering. */
export function sidebarStatus(liveScreens: number | null, unreachable = false): string {
	if (unreachable) return 'Can’t connect to ImmichFrame';
	return liveScreens === null ? '' : screensOnline(liveScreens);
}

export interface FrameStatusWords {
	tone: 'bad' | 'warn' | 'good' | 'idle';
	title: string;
	text: string;
	action?: string;
	/** The text for the narrowest phones (under 375 points wide), when `text` would run past
	 * three lines there. */
	short?: string;
}

/**
 * What's wrong with the accounts that can't show photos, in a sentence: what the trouble is when
 * they share it (a refused key isn't a connection problem), else how many need attention.
 * `only`: the frame has just this one account.
 */
export function troubleSentence(troubles: AccountTrouble[], only: boolean): string {
	const n = troubles.length;
	const kinds = new Set(troubles);
	if (kinds.size > 1) return `${plural(n, 'account')} need attention.`;
	const of = (one: string, many: string) =>
		only ? one : n === 1 ? `${many} for 1 account` : `${many}s for ${n} accounts`;
	switch (troubles[0]) {
		case 'key':
			return `Immich didn’t accept ${of('the account’s API key', 'the API key')}.`;
		case 'permission':
			return `${of('The account’s API key', 'The API key')} ${n === 1 ? 'is' : 'are'} missing permissions.`;
		case 'keyFile':
			return `ImmichFrame can’t read ${of('the account’s key file', 'the key file')}.`;
		case 'version':
		case 'setup': {
			const who = only ? 'The account needs' : n === 1 ? '1 account needs' : `${n} accounts need`;
			return `${who} ${troubles[0] === 'version' ? 'a newer Immich' : 'a server address and an API key'}.`;
		}
		case 'album':
			if (only) return 'An album chosen here is gone from Immich.';
			return n === 1
				? 'An album for 1 account is gone from Immich.'
				: `Albums for ${n} accounts are gone from Immich.`;
		default:
			return `${only ? 'The account' : plural(n, 'account')} can’t connect to Immich.`;
	}
}

/**
 * The same trouble counted in the fewest words ("Immich didn’t accept 2 API keys."), for when the
 * longer count leaves no room for what still works.
 */
export function troubleCount(troubles: AccountTrouble[]): string {
	const n = troubles.length;
	if (new Set(troubles).size > 1) return `${plural(n, 'account')} need attention.`;
	switch (troubles[0]) {
		case 'key':
			return `Immich didn’t accept ${plural(n, 'API key')}.`;
		case 'permission':
			return `${plural(n, 'API key')} ${n === 1 ? 'is' : 'are'} missing permissions.`;
		case 'keyFile':
			return `ImmichFrame can’t read ${plural(n, 'key file')}.`;
		case 'version':
			return `${plural(n, 'account')} ${n === 1 ? 'needs' : 'need'} a newer Immich.`;
		case 'setup':
			return `${plural(n, 'account')} ${n === 1 ? 'isn’t' : 'aren’t'} set up.`;
		case 'album':
			return `${plural(n, 'account')} ${n === 1 ? 'has' : 'have'} an album that’s gone.`;
		default:
			return `${plural(n, 'account')} can’t connect to Immich.`;
	}
}

/** "Grandma", "Family and Grandma". */
const both = (names: string[]) => names.join(' and ');

/**
 * The same trouble said of one or two accounts by name ("Immich didn’t accept Grandma’s API
 * key."), as the row below names them.
 */
export function namedTrouble(trouble: AccountTrouble, names: string[]): string {
	const one = names.length === 1;
	const who = both(names);
	switch (trouble) {
		case 'key':
			return one
				? `Immich didn’t accept ${who}’s API key.`
				: `Immich didn’t accept the API keys for ${who}.`;
		case 'permission':
			return one
				? `${who}’s API key is missing permissions.`
				: `The API keys for ${who} are missing permissions.`;
		case 'keyFile':
			return one
				? `ImmichFrame can’t read ${who}’s key file.`
				: `ImmichFrame can’t read the key files for ${who}.`;
		case 'version':
			return `${who} ${one ? 'needs' : 'need'} a newer Immich.`;
		case 'setup':
			return `${who} ${one ? 'needs' : 'need'} a server address and an API key.`;
		case 'album':
			return `${one ? 'An album' : 'Albums'} for ${who} ${one ? 'is' : 'are'} gone from Immich.`;
		default:
			return `${who} can’t connect to Immich.`;
	}
}

/**
 * The longest status text, in characters, that keeps the card to three lines: `text` on a phone
 * 375 points wide (and so anywhere wider), `short` on one 320 points wide. Measured with the
 * card's own type; past them the card counts the accounts instead of naming them, and past
 * that counts them in fewer words (which still keeps to three lines on a phone 375 points wide).
 */
export const TEXT_MAX = 70;
export const SHORT_MAX = 42;

/**
 * One line that answers "is the frame working?", and the one thing to do about it. Nothing is
 * said before it's known: "Checking…" while the accounts or the screens haven't answered yet.
 */
export function frameStatus({
	accounts,
	broken,
	troubles,
	names,
	working,
	liveScreens,
	screensUnknown = false,
	unreachable = false,
	pending = false,
	accountsBelow = false
}: {
	/** How many accounts there are. */
	accounts: number;
	/** How many of them can't show photos. */
	broken: number;
	/** What's wrong with each of those (by default, none can connect). */
	troubles?: AccountTrouble[];
	/** What each of those is called, as its row says it: one or two are named, not counted. */
	names?: string[];
	/** What the accounts that still work are called. */
	working?: string[];
	/** Screens that asked for photos in the last few minutes; null while unknown. */
	liveScreens: number | null;
	/** The screens couldn't be asked. */
	screensUnknown?: boolean;
	/** The ImmichFrame server itself didn't answer the last check (it's down or restarting). */
	unreachable?: boolean;
	/** An account's library hasn't answered yet. */
	pending?: boolean;
	/** On Photos the accounts are right below: no button pointing at them. */
	accountsBelow?: boolean;
}): FrameStatusWords {
	const check = accountsBelow ? undefined : broken === 1 ? 'Check Account' : 'Check Accounts';
	// Nothing else can be known (or saved) until it's back; the page keeps asking.
	if (unreachable)
		return { tone: 'bad', title: 'Can’t Connect to ImmichFrame', text: 'This page keeps trying.' };
	if (accounts === 0)
		return {
			tone: 'warn',
			title: 'Not Set Up',
			text: 'Add an Immich account to show photos.',
			action: 'Add Immich Account…'
		};
	if ((liveScreens === null && !screensUnknown) || pending)
		return { tone: 'idle', title: 'Checking…', text: '' };
	const what =
		troubles?.length === broken ? troubles : Array<AccountTrouble>(broken).fill('connect');
	// One or two accounts with the same trouble are named, and so are one or two that still
	// work, when it fits; otherwise they're counted.
	const named =
		broken <= 2 && names?.length === broken && new Set(what).size === 1
			? namedTrouble(what[0], names)
			: null;
	const within = (max: number) => (text: string | null | undefined) => !!text && text.length <= max;
	const attention =
		accounts === 1
			? 'The account needs attention.'
			: `${plural(broken, 'account')} ${broken === 1 ? 'needs' : 'need'} attention.`;
	const short = (text: string) =>
		within(SHORT_MAX)(text) ? undefined : ([named].find(within(SHORT_MAX)) ?? attention);
	if (broken === accounts) {
		const text = [named].find(within(TEXT_MAX)) ?? troubleSentence(what, accounts === 1);
		return { tone: 'bad', title: 'Not Showing Photos', text, short: short(text), action: check };
	}
	if (broken) {
		const left = accounts - broken;
		const others =
			left === 1 ? 'The other account still shows photos.' : 'The others still show photos.';
		const namedOthers =
			working?.length === left && left <= 2
				? `${both(working)} still ${left === 1 ? 'shows' : 'show'} photos.`
				: null;
		const count = troubleCount(what);
		const text =
			[
				named && namedOthers && `${named} ${namedOthers}`,
				named && `${named} ${others}`,
				`${troubleSentence(what, false)} ${others}`,
				namedOthers && `${count} ${namedOthers}`
			].find(within(TEXT_MAX)) ?? `${count} ${others}`;
		return { tone: 'warn', title: 'Showing Some Photos', text, short: short(text), action: check };
	}
	if (liveScreens === null)
		return { tone: 'idle', title: 'Ready', text: 'Couldn’t check the screens just now.' };
	if (liveScreens === 0)
		return { tone: 'idle', title: 'Ready', text: screensOnline(0), action: 'Add a Screen' };
	return { tone: 'good', title: 'Showing Photos', text: screensOnline(liveScreens) };
}
