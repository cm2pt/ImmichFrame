/**
 * What the Weather & Calendars row on Slideshow & Look says it holds: "Montréal · 2 calendars",
 * "Weather off", "Key not accepted" while OpenWeatherMap refuses the key (so the problem shows
 * before anyone opens the screen), or "Weather unavailable" while OpenWeatherMap can't be asked
 * (too many requests, an outage, no answer): the key is fine then, so nothing is said against it.
 * `problem` is true only for the refused key, which the row shows in red.
 */
export function weatherRowSummary(state: {
	hasKey: boolean;
	keyRefused: boolean;
	/** The lookup failed for a reason other than the key. */
	unavailable?: boolean;
	placeName?: string | null;
	calendars: number;
}): { text: string; problem: boolean } {
	const { hasKey, keyRefused, unavailable, placeName, calendars } = state;
	const weather = !hasKey
		? 'Weather off'
		: keyRefused
			? 'Key not accepted'
			: unavailable
				? 'Weather unavailable'
				: (placeName ?? 'Weather on');
	return {
		text: [weather, calendars ? `${calendars} calendar${calendars === 1 ? '' : 's'}` : '']
			.filter(Boolean)
			.join(' · '),
		problem: hasKey && keyRefused
	};
}

/**
 * Coordinates as the page shows them (never as stored): a space after the comma and a true
 * minus sign, "45.51, −73.57", as the help text and the placeholder write them.
 */
export function coordinatesText(latLong: string): string {
	return latLong
		.split(',')
		.map((part) => part.trim().replace(/^-/, '−'))
		.join(', ');
}

/** Coordinates typed or pasted with a true minus sign (copied from the help text, say), as the
 * server reads them: with a hyphen-minus. */
export function typedCoordinates(value: string): string {
	return value.replace(/−/g, '-');
}
