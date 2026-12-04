/**
 * What the Weather & Calendars row on Slideshow & Look says it holds: "Lisboa · 2 calendars",
 * "Weather off", or "Key not accepted" while OpenWeatherMap refuses the key (so the problem shows
 * before anyone opens the screen).
 */
export function weatherRowSummary(state: {
	hasKey: boolean;
	keyRefused: boolean;
	placeName?: string | null;
	calendars: number;
}): string {
	const { hasKey, keyRefused, placeName, calendars } = state;
	return [
		!hasKey ? 'Weather off' : keyRefused ? 'Key not accepted' : (placeName ?? 'Weather on'),
		calendars ? `${calendars} calendar${calendars === 1 ? '' : 's'}` : ''
	]
		.filter(Boolean)
		.join(' · ');
}
