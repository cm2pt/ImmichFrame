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
			from: '45 seconds',
			to: '30 seconds'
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
		expect(describeHistoryChange('Account 1: ApiKey changed', names)?.access).toBe('key');
		expect(
			describeHistoryChange('Account 1: ImmichServerUrl: http://a → http://b', names)?.access
		).toBe('address');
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
	const entry = (...lines: string[]) => describeHistoryEntry(lines, names);

	// REGRESSION: the restore alert quoted every change ("“Turned off clock” and “Time on each
	// photo: 45 s → 30 s” are undone") and ran to five lines; then it said "server addresses and
	// API keys" for any one address or key, and "made since then".
	it('counts three or more and names only what is in the undo', () => {
		const undone = [
			change('ShowClock: true → false'),
			change('Interval: 45 → 30'),
			change('Account 1 "Family": ImmichServerUrl: http://a → http://b')
		];
		expect(restoreMessage(undone)).toBe('Undoes 3 changes, including Family’s server address.');
		expect(restoreMessage([...undone, change('Account 1 "Family": ApiKey changed')])).toBe(
			'Undoes 4 changes, including Family’s server address and API key.'
		);
		expect(restoreMessage([...undone, change('AuthenticationSecret changed')])).toBe(
			'Undoes 4 changes, including the frame secret and Family’s server address.'
		);
		expect(restoreMessage(undone.slice(0, 2).concat(change('ShowTagsDesc: false → true')))).toBe(
			'Undoes 3 changes.'
		);
	});

	it('says "server addresses" and "API keys" only for two or more', () => {
		const many = [
			change('Account 1 "Family": ImmichServerUrl: http://a → http://b'),
			change('Account 2 "Grandma": ImmichServerUrl: http://c → http://d'),
			change('Account 3 "Ann": ApiKey changed')
		];
		expect(restoreMessage(many)).toBe(
			'Undoes 3 changes, including server addresses and an API key.'
		);
		expect(restoreMessage(many.slice(0, 2).concat(change('ShowClock: true → false')))).toBe(
			'Undoes 3 changes, including Family’s server address and Grandma’s server address.'
		);
	});

	// REGRESSION: an account added or removed since then wasn't mentioned at all.
	it('names the accounts that go or come back, and says when none is left', () => {
		expect(restoreMessage([change('Account 2 "Grandma" added')])).toBe('Grandma is removed.');
		expect(restoreMessage([change('Account 2 "Grandma" removed')])).toBe('Grandma comes back.');
		expect(
			restoreMessage(
				[
					change('ShowClock: true → false'),
					change('Account 2 "Grandma" added'),
					change('Account 1 "Family" added')
				],
				{ accountsNow: 2 }
			)
		).toBe('Undoes 3 changes. Grandma and Family are removed, leaving no accounts.');
		// Added and then removed again since then: nothing to say about it.
		expect(
			restoreMessage([
				change('Account 2 "Grandma" removed'),
				change('Account 2 "Grandma" added'),
				change('ShowClock: true → false')
			])
		).toBe('Undoes 3 changes.');
		// An account that goes takes its own address with it: not named twice.
		expect(
			restoreMessage([
				change('Account 2 "Grandma": ImmichServerUrl: http://a → http://b'),
				change('Account 2 "Grandma" added'),
				change('ShowClock: true → false')
			])
		).toBe('Undoes 3 changes. Grandma is removed.');
	});

	// The worst case measured in the real alert (3 lines on a Mac at 226 px and an iPhone 14): six
	// changes with the frame secret, one address and two accounts that go. An account that goes
	// takes its own address and key with it, so a restore that leaves none names only the secret.
	it('keeps the worst cases short', () => {
		const six = [
			change('AuthenticationSecret changed'),
			change('Account 1 "Family": ImmichServerUrl: http://a → http://b'),
			change('UnitSystem: metric → imperial'),
			change('Interval: 45 → 30'),
			change('ShowClock: true → false'),
			change('Account 3 "Ann" added'),
			change('Account 4 "Ben" added')
		];
		expect(restoreMessage(six, { accountsNow: 4 })).toBe(
			'Undoes 7 changes, including the frame secret and Family’s server address. Ann and Ben are removed.'
		);
		expect(
			restoreMessage(
				[
					...six.slice(0, 5),
					change('Account 2 "Grandma" added'),
					change('Account 1 "Family" added')
				],
				{ accountsNow: 2 }
			)
		).toBe(
			'Undoes 7 changes, including the frame secret. Grandma and Family are removed, leaving no accounts.'
		);
	});

	it('gives back the one value it restores, in the control’s words, without a subject', () => {
		expect(restoreMessage([change('Interval: 45 → 30')])).toBe(
			'Sets time on each photo back to 45 seconds.'
		);
		expect(restoreMessage([change('Account 1 "Family": ShowVideos: true → false')])).toBe(
			'Turns Family’s videos back on.'
		);
		expect(restoreMessage([change('UnitSystem: metric → imperial')])).toBe(
			'Sets units back to °C.'
		);
		expect(restoreMessage([change('RenewImagesDuration: 7 → 30')])).toBe(
			'Sets image downloads back to 1 Week.'
		);
		expect(restoreMessage([change('RefreshAlbumPeopleInterval: 6 → 12')])).toBe(
			'Sets album and people refresh back to Every 6 Hours.'
		);
		expect(restoreMessage([change('Account 1 "Family": ImagesFromDays: 365 → 30')])).toBe(
			'Sets Family’s photo dates back to Past Year.'
		);
		// "not set" isn't a value to give back; an address is never read out.
		expect(restoreMessage([change('Webhook: (empty) → https://hooks.example.com/x')])).toBe(
			'Changes webhook back.'
		);
		expect(
			restoreMessage([change('Account 1 "Family": ImmichServerUrl: http://a → http://b')])
		).toBe('Changes Family’s server address back.');
	});

	it('names both of two changes', () => {
		expect(
			restoreMessage([
				change('ImageLocationFormat: City,State,Country → City,Country'),
				change('PhotoDateFormat: dd/MM/yyyy → MM/dd/yyyy')
			])
		).toBe('Place format and date taken format go back to how they were.');
		expect(
			restoreMessage([change('ShowClock: true → false'), change('Account 2 "Grandma" added')])
		).toBe('Turns clock back on, and Grandma is removed.');
	});

	// REGRESSION: the frame secret going back didn't say screens set up since then stop working.
	// (Only alone: next to another change the note would push the alert past three lines.)
	it('says what a restored frame secret does', () => {
		expect(restoreMessage([change('AuthenticationSecret changed')])).toBe(
			'Sets the frame secret back. Screens added since then will need it.'
		);
		expect(
			restoreMessage([
				change('AuthenticationSecret changed'),
				change('Account 1 "Family": ImmichServerUrl: http://a → http://b')
			])
		).toBe('The frame secret and Family’s server address go back to how they were.');
	});

	// REGRESSION: "Went back to an earlier version" counted as a change of its own.
	it('counts a restore by what it changed, and says when nothing did', () => {
		expect(restoreMessage(entry('Restored version 3', 'Interval: 30 → 45'))).toBe(
			'Sets time on each photo back to 30 seconds.'
		);
		expect(restoreMessage(entry('Restored version 3'))).toBe('Nothing changed since then.');
	});

	it('warns about unsaved changes', () => {
		expect(restoreMessage([change('ShowClock: true → false')], true)).toBe(
			'Turns clock back on. Unsaved changes will be lost.'
		);
		expect(restoreMessage([change('ShowClock: true → false')], { unsaved: true })).toBe(
			'Turns clock back on. Unsaved changes will be lost.'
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
