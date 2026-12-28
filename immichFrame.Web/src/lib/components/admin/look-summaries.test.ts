import { describe, expect, it } from 'vitest';
import { weatherRowSummary } from './look-summaries';

describe('weatherRowSummary', () => {
	// REGRESSION: with a key OpenWeatherMap refused, the row said "Weather on".
	it('says the key isn’t accepted while OpenWeatherMap refuses it, as a problem', () => {
		expect(weatherRowSummary({ hasKey: true, keyRefused: true, calendars: 0 })).toEqual({
			text: 'Key not accepted',
			problem: true
		});
		expect(
			weatherRowSummary({ hasKey: true, keyRefused: true, placeName: 'Montréal', calendars: 2 })
		).toEqual({ text: 'Key not accepted · 2 calendars', problem: true });
	});

	// REGRESSION: a rate limit, an outage or no answer also said "Key not accepted", blaming a
	// key that was fine.
	it('says weather is unavailable when OpenWeatherMap can’t be asked, not as a key problem', () => {
		expect(
			weatherRowSummary({ hasKey: true, keyRefused: false, unavailable: true, calendars: 1 })
		).toEqual({ text: 'Weather unavailable · 1 calendar', problem: false });
	});

	it('names the place, or says weather is off', () => {
		expect(
			weatherRowSummary({ hasKey: true, keyRefused: false, placeName: 'Montréal', calendars: 1 })
		).toEqual({ text: 'Montréal · 1 calendar', problem: false });
		expect(weatherRowSummary({ hasKey: true, keyRefused: false, calendars: 0 }).text).toBe(
			'Weather on'
		);
		expect(weatherRowSummary({ hasKey: false, keyRefused: false, calendars: 0 })).toEqual({
			text: 'Weather off',
			problem: false
		});
	});
});
