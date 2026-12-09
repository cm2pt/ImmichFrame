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

export interface FrameStatusWords {
	tone: 'bad' | 'warn' | 'good' | 'idle';
	title: string;
	text: string;
	action?: string;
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
		case 'keyFile':
			return `ImmichFrame can’t read ${of('the account’s key file', 'the key file')}.`;
		case 'setup': {
			const who = only ? 'The account needs' : n === 1 ? '1 account needs' : `${n} accounts need`;
			return `${who} a server address and an API key.`;
		}
		default:
			return `${only ? 'The account' : plural(n, 'account')} can’t connect to Immich.`;
	}
}

/**
 * One line that answers "is the frame working?", and the one thing to do about it. Nothing is
 * said before it's known: "Checking…" while the accounts or the screens haven't answered yet.
 */
export function frameStatus({
	accounts,
	broken,
	troubles,
	liveScreens,
	screensUnknown = false,
	pending = false,
	accountsBelow = false
}: {
	/** How many accounts there are. */
	accounts: number;
	/** How many of them can't show photos. */
	broken: number;
	/** What's wrong with each of those (by default, none can connect). */
	troubles?: AccountTrouble[];
	/** Screens that asked for photos in the last few minutes; null while unknown. */
	liveScreens: number | null;
	/** The screens couldn't be asked. */
	screensUnknown?: boolean;
	/** An account's library hasn't answered yet. */
	pending?: boolean;
	/** On Photos the accounts are right below: no button pointing at them. */
	accountsBelow?: boolean;
}): FrameStatusWords {
	const check = accountsBelow ? undefined : broken === 1 ? 'Check Account' : 'Check Accounts';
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
	if (broken === accounts)
		return {
			tone: 'bad',
			title: 'Not Showing Photos',
			text: troubleSentence(what, accounts === 1),
			action: check
		};
	if (broken)
		return {
			tone: 'warn',
			title: 'Showing Some Photos',
			text: `${troubleSentence(what, false)} ${
				accounts - broken === 1
					? 'The other account still shows photos.'
					: 'The others still show photos.'
			}`,
			action: check
		};
	if (liveScreens === null)
		return { tone: 'idle', title: 'Ready', text: 'Couldn’t check the screens just now.' };
	if (liveScreens === 0)
		return { tone: 'idle', title: 'Ready', text: screensOnline(0), action: 'Add a Screen' };
	return { tone: 'good', title: 'Showing Photos', text: screensOnline(liveScreens) };
}
