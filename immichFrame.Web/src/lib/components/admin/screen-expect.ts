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
 * Why the name typed in Add a Screen won't be the new screen's name, as Rename says it: "Unnamed
 * …" is how screens without a name are listed, and two screens can't share a name (compared as
 * the server does). Empty when it will. The screen this link already opens doesn't count.
 */
export function screenNameProblem(raw: string, screens: ListedScreen[]): string {
	const key = nameKey(raw);
	if (!key) return '';
	if (key === 'unnamed' || key.startsWith('unnamed '))
		return '“Unnamed …” is how screens without a name are listed. Choose another name.';
	const taken = screens.find((s) => s.clientIdentifier !== raw.trim() && nameKey(s.name) === key);
	return taken
		? `Another screen is already called ${cleanName(taken.name)}, so this one would be listed without a name.`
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
