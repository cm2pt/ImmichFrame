// What the Screens page shows, worked out without a page so it can be tested.

/**
 * Whether the screens group is drawn. With no screen showing photos but one turned away (listed
 * in its own group above), "No Screens Yet" would contradict that list, so the group is left out
 * unless it has a message to show.
 */
export function screensGroupShown(
	screens: readonly unknown[] | null,
	turnedAway: number,
	hasMessage: boolean
): boolean {
	return hasMessage || screens === null || screens.length > 0 || turnedAway === 0;
}

/**
 * The step for the Apple TV and Android apps: the server address, and the secret when there is
 * one, both shown right under the steps (never on another page mid-setup).
 */
export function enterAddressStep(secret: boolean): string {
	return `Open it and enter the server address${secret ? ' and secret' : ''} below.`;
}
