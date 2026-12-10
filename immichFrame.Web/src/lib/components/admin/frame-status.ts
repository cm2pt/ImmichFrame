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
}

/**
 * One line that answers "is the frame working?", and the one thing to do about it. Nothing is
 * said before it's known: "Checking…" while the accounts or the screens haven't answered yet.
 */
export function frameStatus({
	accounts,
	broken,
	liveScreens,
	screensUnknown = false,
	unreachable = false,
	pending = false,
	accountsBelow = false
}: {
	/** How many accounts there are. */
	accounts: number;
	/** How many of them can't connect. */
	broken: number;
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
	if (broken === accounts)
		return {
			tone: 'bad',
			title: 'Not Showing Photos',
			text:
				accounts === 1
					? 'The account can’t connect to Immich.'
					: `${plural(broken, 'account')} can’t connect to Immich.`,
			action: check
		};
	if (broken)
		return {
			tone: 'warn',
			title: 'Showing Some Photos',
			text: `${plural(broken, 'account')} can’t connect. The others still show photos.`,
			action: check
		};
	if (liveScreens === null)
		return { tone: 'idle', title: 'Ready', text: 'Couldn’t check the screens just now.' };
	if (liveScreens === 0)
		return { tone: 'idle', title: 'Ready', text: screensOnline(0), action: 'Add a Screen' };
	return { tone: 'good', title: 'Showing Photos', text: screensOnline(liveScreens) };
}
