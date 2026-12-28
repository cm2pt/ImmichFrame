import { describe, expect, it } from 'vitest';
import { shortDuration, spelledDuration, valueLabel } from './admin-history';

describe('durations', () => {
	it('REGRESSION: the slider’s label abbreviates in one style, seconds included', () => {
		// It read "45 seconds" up to a minute, then "1 min", "1 min 30 s": two styles in one control.
		expect(shortDuration(5)).toBe('5 s');
		expect(shortDuration(45)).toBe('45 s');
		expect(shortDuration(60)).toBe('1 min');
		expect(shortDuration(90)).toBe('1 min 30 s');
		expect(shortDuration(300)).toBe('5 min');
		expect(shortDuration(7500)).toBe('2 h 5 min');
		expect(shortDuration(86400)).toBe('24 h');
	});

	it('REGRESSION: VoiceOver hears the units spelled out, not "1 min 30 s"', () => {
		// aria-valuetext used the abbreviated label.
		expect(spelledDuration(1)).toBe('1 second');
		expect(spelledDuration(45)).toBe('45 seconds');
		expect(spelledDuration(60)).toBe('1 minute');
		expect(spelledDuration(90)).toBe('1 minute 30 seconds');
		expect(spelledDuration(7500)).toBe('2 hours 5 minutes');
	});

	it('toasts and History keep the spelled form', () => {
		expect(valueLabel('Interval', '90')).toBe('1 minute 30 seconds');
	});

	it('REGRESSION: 0 hours reads as the Advanced row says it, not "Every 0 Hours"', () => {
		expect(valueLabel('RefreshAlbumPeopleInterval', '0')).toBe('Every Request');
	});
});
