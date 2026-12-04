import { describe, expect, it } from 'vitest';
import {
	describeHistoryChange,
	describeHistoryEntry,
	restoreMessage,
	restoreTitle
} from './history-words';

const names = ['Family', 'Grandma'];
const title = (line: string) => describeHistoryChange(line, names)?.title;

describe('describeHistoryChange', () => {
	// REGRESSION: titles carried addresses and a second colon ("Family: Server address:
	// http://127.0.0.1:9 → http://127.0.0.1:2299"), and each setting read differently.
	it('names an account setting in one plain pattern, without its values', () => {
		expect(
			title('Account 1 "Family": ImmichServerUrl: http://127.0.0.1:9 → http://127.0.0.1:2299')
		).toBe('Changed Family’s server address');
		expect(title('Account 1 "Family": ApiKey changed')).toBe('Changed Family’s API key');
		expect(title('Account 1 "Family": Albums changed')).toBe('Changed Family’s albums');
		expect(title('Account 2: ShowVideos: false → true')).toBe('Turned on Grandma’s videos');
	});

	it('keeps the values apart, as the page shows them', () => {
		expect(describeHistoryChange('Interval: 45 → 30', names)).toMatchObject({
			title: 'Changed time on each photo',
			setting: 'time on each photo',
			from: '45 s',
			to: '30 s'
		});
		expect(describeHistoryChange('Layout: single → splitview', names)).toMatchObject({
			title: 'Changed layout',
			from: 'One Photo',
			to: 'Two Portraits'
		});
	});

	it('says switches, renames, accounts and the weather in words', () => {
		expect(title('ShowClock: true → false')).toBe('Turned off clock');
		expect(title('Account 1 "Family": Name: Family → Granny')).toBe('Renamed Family to Granny');
		expect(title('Account 2 "Grandma" added')).toBe('Added Grandma');
		expect(title('Account 2 removed')).toBe('Removed Grandma');
		expect(title('WeatherApiKey set')).toBe('Set up weather');
		expect(title('WeatherApiKey removed')).toBe('Turned off weather');
		expect(title('WeatherLatLong: 40.7128,-74.0060 → 38.72,-9.14')).toBe(
			'Changed weather location'
		);
		expect(title('Restored version 12')).toBe('Went back to an earlier version');
	});

	it('never puts a second colon or an address in a title', () => {
		for (const line of [
			'Account 1 "Family": ImmichServerUrl: https://photos.example.com → http://10.0.0.2:2283',
			'Account 1 "Family": ImagesFromDate: (empty) → 2024-01-01T00:00:00',
			'Webhook: (empty) → https://hooks.example.com/x',
			'TransitionDuration: 1 → 2',
			'CalendarDaysAhead: 1 → 7'
		]) {
			const t = title(line)!;
			expect(t).not.toMatch(/:|https?|→/);
		}
	});

	it('drops a change to the value the setting already had', () => {
		expect(describeHistoryChange('ShowClock: (empty) → true', names)).toBeNull();
	});

	it('marks addresses, keys and the frame secret', () => {
		expect(describeHistoryChange('Account 1: ApiKey changed', names)?.access).toBe(true);
		expect(describeHistoryChange('AuthenticationSecret changed', names)?.secret).toBe(true);
	});
});

describe('describeHistoryEntry', () => {
	it('says a control that stores two values once', () => {
		const said = describeHistoryEntry(['ImageZoom: true → false', 'ImagePan: false → true'], names);
		expect(said.map((c) => c.title)).toEqual(['Changed movement']);
		expect(said[0].from).toBeUndefined();
	});
});

describe('restoreMessage', () => {
	const change = (line: string) => describeHistoryChange(line, names)!;

	// REGRESSION: the restore alert quoted every change ("“Turned off clock” and “Time on each
	// photo: 45 s → 30 s” are undone") and ran to five lines.
	it('counts several changes and names only what matters', () => {
		const undone = [
			change('ShowClock: true → false'),
			change('Interval: 45 → 30'),
			change('Account 1 "Family": ImmichServerUrl: http://a → http://b'),
			change('Account 1 "Family": ApiKey changed')
		];
		expect(restoreMessage(undone)).toBe(
			'The 4 changes made since then will be undone, including server addresses and API keys.'
		);
		expect(restoreMessage([...undone, change('AuthenticationSecret changed')])).toBe(
			'The 5 changes made since then will be undone, including the frame secret, server addresses and API keys.'
		);
		expect(restoreMessage(undone.slice(0, 2))).toBe(
			'The 2 changes made since then will be undone.'
		);
	});

	it('gives back the one value it restores', () => {
		expect(restoreMessage([change('Interval: 45 → 30')])).toBe(
			'Time on each photo goes back to 45 s.'
		);
		expect(restoreMessage([change('Account 2 "Grandma" added')])).toBe(
			'“Added Grandma” will be undone.'
		);
		// An address is never read out.
		expect(
			restoreMessage([change('Account 1 "Family": ImmichServerUrl: http://a → http://b')])
		).toBe('“Changed Family’s server address” will be undone.');
	});

	it('warns about unsaved changes', () => {
		expect(restoreMessage([change('ShowClock: true → false')], true)).toBe(
			'Clock turns back on. Unsaved changes will be lost.'
		);
	});
});

describe('restoreTitle', () => {
	it('is a sentence, with the day only when it is not today', () => {
		expect(restoreTitle('Today, 6:32 PM')).toBe('Restore settings from 6:32 PM?');
		expect(restoreTitle('Yesterday, 6:32 PM')).toBe('Restore settings from yesterday at 6:32 PM?');
		expect(restoreTitle('12 Nov, 10:00')).toBe('Restore settings from 12 Nov at 10:00?');
	});
});
