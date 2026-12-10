import { cleanName, nameKey } from './admin-rules';

/**
 * Tells the server the name Add a Screen put in the link (?client=Kitchen), so the screen is
 * listed by it when it opens the link. Sent once typing pauses, and at once when the field is
 * left, so a code scanned straight after typing already carries a name the server knows. The
 * same name isn't sent twice.
 */
export function screenNameSender(send: (name: string) => unknown, delayMs = 600) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let sent = '';
	const now = (raw: string) => {
		clearTimeout(timer);
		const name = raw.trim();
		if (!name || name === sent) return;
		sent = name;
		send(name);
	};
	return {
		/** The name as typed: sent once typing pauses. */
		typed(raw: string) {
			clearTimeout(timer);
			timer = setTimeout(() => now(raw), delayMs);
		},
		/** The field was left (or Return pressed): sent now. */
		now,
		/** The page is going away: nothing more is sent. */
		stop() {
			clearTimeout(timer);
		}
	};
}

/** A listed screen, as far as Add a Screen needs it. */
export interface ListedScreen {
	clientIdentifier?: string | null;
	name?: string | null;
}

/**
 * Why the name typed in Add a Screen won't be the new screen's name, in Rename's words: "Unnamed
 * …" is how screens without a name are listed, and two screens can't share a name (compared as
 * the server does). Empty when it will. The screen this link already opens doesn't count.
 */
export function screenNameProblem(raw: string, screens: ListedScreen[]): string {
	const key = nameKey(raw);
	if (!key) return '';
	if (key === 'unnamed' || key.startsWith('unnamed '))
		return 'Names starting with “Unnamed” are reserved. Choose a different name.';
	const taken = screens.find((s) => s.clientIdentifier !== raw.trim() && nameKey(s.name) === key);
	return taken
		? `“${cleanName(taken.name)}” is already used by another screen. Choose a different name.`
		: '';
}

/**
 * What Add a Screen says while it waits: for the screen it named until that screen shows up in
 * the list, and for any screen while there's none. Null when it isn't waiting (or the list
 * hasn't loaded).
 */
export function screenWait(screens: ListedScreen[] | null, expected: string | null): string | null {
	if (screens === null) return null;
	if (expected && !screens.some((s) => s.clientIdentifier === expected))
		return `Waiting for ${expected} to open the frame…`;
	return screens.length === 0 ? 'Waiting for the screen to open the frame…' : null;
}

/**
 * What Rename says under the field when the server refuses the name: the server's own words
 * (another screen's name, or "Unnamed …"), or a general one if it gave none.
 */
export function renameRefusal(detail: string | null | undefined): string {
	return detail?.trim() || 'Another screen already uses that name. Choose a different name.';
}

/** The first step of Add a Screen for a device that opens the link (iPad or iPhone, a browser). */
export function linkStep(device: 'ios' | 'browser', isLocal: boolean, nameProblem: string): string {
	// Until the name is changed (or cleared) there's no link to open.
	if (nameProblem) return 'Choose a name above to get the link.';
	if (device === 'ios')
		return `Name it above, then ${
			isLocal
				? 'open the link below in Safari on the iPad or iPhone'
				: 'scan the code with the Camera app or open the link in Safari'
		}.`;
	return `Name it above, then open the link on that screen${isLocal ? '' : ' or scan the code'}.`;
}

/**
 * The note under Add a Screen. While the name has a problem there's no link or code to talk
 * about: only the warning that there's no frame secret stays.
 */
export function addScreenNote(o: {
	isLocal: boolean;
	secret: boolean;
	usesApp: boolean;
	nameProblem: string;
}): string {
	const noSecret =
		'There’s no frame secret, so anyone who can reach this address can see the photos.';
	if (o.nameProblem && !o.usesApp) return o.secret ? '' : noSecret;
	if (o.isLocal)
		return 'This address only works on this device. Open this page at the server’s network address to set up others.';
	if (!o.secret) return noSecret;
	return o.usesApp
		? 'The app lists itself in Screens once it shows its first photo.'
		: 'Scan the code with a phone or tablet to open the frame, already signed in.';
}
