import { describe, expect, it } from 'vitest';
import { weatherRowSummary } from './look-summaries';

describe('weatherRowSummary', () => {
	// REGRESSION: with a key OpenWeatherMap refused, the row said "Weather on".
	it('says the key isn’t accepted while OpenWeatherMap refuses it', () => {
		expect(weatherRowSummary({ hasKey: true, keyRefused: true, calendars: 0 })).toBe(
			'Key not accepted'
		);
		expect(
			weatherRowSummary({ hasKey: true, keyRefused: true, placeName: 'Lisboa', calendars: 2 })
		).toBe('Key not accepted · 2 calendars');
	});

	it('names the place, or says weather is off', () => {
		expect(
			weatherRowSummary({ hasKey: true, keyRefused: false, placeName: 'Lisboa', calendars: 1 })
		).toBe('Lisboa · 1 calendar');
		expect(weatherRowSummary({ hasKey: true, keyRefused: false, calendars: 0 })).toBe('Weather on');
		expect(weatherRowSummary({ hasKey: false, keyRefused: false, calendars: 0 })).toBe(
			'Weather off'
		);
	});
});
