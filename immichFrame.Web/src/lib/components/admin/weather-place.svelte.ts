/**
 * The place the weather location points at, as OpenWeatherMap named it (the Look page looks it
 * up), shared with the live preview so the sample weather is the frame's own place, not an
 * invented one, and goes away when the key was refused.
 */
export const weatherPlace = $state({ name: null as string | null, failed: false });
