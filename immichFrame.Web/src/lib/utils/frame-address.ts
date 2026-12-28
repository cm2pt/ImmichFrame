/**
 * The secret a screen sends: the one in its address, unless that one was typed over on the
 * screen. A home-screen icon's address can't be changed, so an old secret in it would otherwise
 * be back each time the icon is opened.
 */
export function secretToUse(
	inAddress: string | null,
	saved: string | null,
	typedOver: string | null
): string | null {
	return inAddress && inAddress !== typedOver ? inAddress : saved;
}

// Long enough to look the secret up on another device; after that the screen is on its own again.
const TYPING_MS = 2 * 60_000;

/** Whether a screen that can't show photos reloads to try again: not while someone is typing the
 * secret, which a reload would wipe. */
export function reloadDue(error: boolean, lastTyped: number, now: number): boolean {
	return error && now - lastTyped > TYPING_MS;
}
