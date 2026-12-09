/**
 * The place the weather location points at, as OpenWeatherMap named it (the Look page looks it
 * up), shared with the live preview so the sample weather is the frame's own place, not an
 * invented one, and goes away when the key was refused.
 */
export const weatherPlace = $state({ name: null as string | null, failed: false });

/** What the Look page's lookup found: the place's name, or why OpenWeatherMap said no. */
export interface PlaceLookup {
	name?: string | null;
	message?: string | null;
	/** The lookup failed: the key was refused, or OpenWeatherMap couldn't be asked. */
	failed?: boolean;
	/** OpenWeatherMap refused the key (a 401); only then is the key itself the problem. */
	refused?: boolean;
}
