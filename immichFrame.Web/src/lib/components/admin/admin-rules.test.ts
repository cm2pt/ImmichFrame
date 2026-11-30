import { describe, expect, it } from 'vitest';
import { datesBackwards, generalProblems, isLatLong, validDays } from './admin-editor.svelte';
import { formatExample } from './format-presets';

describe('generalProblems', () => {
	it('accepts the usual settings', () => {
		expect(
			generalProblems({
				interval: 45,
				transitionDuration: 1.5,
				layout: 'splitview',
				style: 'blur',
				slideshowOrder: 'shuffle',
				unitSystem: 'metric',
				baseFontSize: '17px',
				language: 'pt',
				webcalendars: ['webcal://example.com/a.ics', 'https://example.com/b.ics'],
				weatherIconUrl: 'https://openweathermap.org/img/wn/{IconId}.png'
			})
		).toEqual([]);
	});

	// REGRESSION: a settings file (or an old config) could save values the frame can't use.
	it.each([
		[{ interval: 0 }, 'Time on each photo'],
		[{ transitionDuration: -3 }, 'Change between photos'],
		[{ calendarDaysAhead: -2 }, 'Show events for'],
		[{ layout: 'bogus' }, 'layout'],
		[{ slideshowOrder: 'nope' }, 'order'],
		[{ baseFontSize: 'huge' }, 'text size'],
		[{ webcalendars: ['not a url'] }, 'isn’t a link'],
		[{ weatherIconUrl: 'javascript:alert(1)' }, 'weather icon']
	])('flags %o', (general, mentions) => {
		expect(
			generalProblems(general)
				.map((p) => p.text)
				.join(' ')
		).toContain(mentions);
	});
});

describe('isLatLong and validDays', () => {
	it('reads coordinates', () => {
		expect(isLatLong('38.72, -9.14')).toBe(true);
		expect(isLatLong('91,0')).toBe(false);
		expect(isLatLong('somewhere nice')).toBe(false);
	});
	it('takes whole days from 1 to 36500', () => {
		expect([1, 90, 36500].every(validDays)).toBe(true);
		expect([0, -5, 1.5, 99999].some(validDays)).toBe(false);
	});
});

describe('datesBackwards', () => {
	// REGRESSION: the server's "…T00:00:00Z" sorted after the page's "…T00:00:00.000Z" as text,
	// so a same-day range was refused after a reload.
	it('compares as dates, not text', () => {
		expect(datesBackwards('2024-05-01T00:00:00Z', '2024-05-01T00:00:00.000Z')).toBe(false);
		expect(datesBackwards('2024-05-02T00:00:00Z', '2024-05-01T00:00:00.000Z')).toBe(true);
	});
});

describe('date patterns', () => {
	// The same table as the server's IsDateFnsPattern tests: page and server must agree.
	it.each([
		['HH:mm', true],
		['HH:mm z', true],
		['Do', true],
		['yo', true],
		['Y', true],
		['DDD', true],
		['PPpp', true],
		["HH 'o''clock'", true],
		["yyyy-MM-dd'T", true],
		['HH:mm o', false],
		['D', false],
		['DD.MM', false],
		['YYYY', false],
		['U', false],
		['Hello', false]
	])('%s → %s', (pattern, readable) => {
		expect(formatExample(pattern, 'en', false) !== null).toBe(readable);
	});
});
