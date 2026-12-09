import { getWeatherPlace } from '$lib/services/admin';
import type { GeneralSettings } from '$lib/immichFrameApi';
import { effective, generalDefaults } from './admin-defaults';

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

type PlaceRequest = { apiKey: string; latLong: string; language?: string | null };

// Lookups by what was asked, kept a little while: the Look page and the save's toast (which
// says nothing for a key OpenWeatherMap refuses) ask the same question within a second, and
// OpenWeatherMap is asked once. Not kept longer: a new key can start working hours later.
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a cache, never read reactively
const recent = new Map<string, { at: number; answer: Promise<PlaceLookup> }>();
const KEEP_MS = 30_000;

/**
 * The weather location by name, or why OpenWeatherMap said no (see PlaceLookup). An error or
 * another status is an empty answer. (`ask` and `now` are for tests.)
 */
export function lookUpPlace(
	request: PlaceRequest,
	ask: typeof getWeatherPlace = getWeatherPlace,
	now = Date.now()
): Promise<PlaceLookup> {
	const id = JSON.stringify([request.apiKey, request.latLong, request.language ?? null]);
	const kept = recent.get(id);
	if (kept && now - kept.at < KEEP_MS) return kept.answer;
	const answer = ask(request).then(
		(res): PlaceLookup =>
			res.status === 200
				? {
						name: res.data.name,
						message: res.data.message,
						failed: res.data.failed,
						refused: res.data.refused
					}
				: {},
		(): PlaceLookup => ({})
	);
	recent.set(id, { at: now, answer });
	for (const [key, { at }] of recent) if (now - at >= KEEP_MS) recent.delete(key);
	return answer;
}

/**
 * Whether OpenWeatherMap refuses the weather key in these settings: the Look page's own lookup
 * (asked once for both, see lookUpPlace), which only runs with a location set. The save engine
 * asks it after a save that set the key, to say nothing for a key the Weather row calls Not
 * Accepted. (`ask` is for tests.)
 */
export async function weatherKeyRefused(
	general: GeneralSettings,
	ask: typeof getWeatherPlace = getWeatherPlace
): Promise<boolean> {
	const latLong = general.weatherLatLong;
	if (!general.weatherApiKey || !latLong) return false;
	const language = effective(general, generalDefaults, 'language');
	const place = await lookUpPlace({ apiKey: general.weatherApiKey, latLong, language }, ask);
	return !!place.refused;
}
