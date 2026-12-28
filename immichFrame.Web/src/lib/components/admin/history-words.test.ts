import { describe, expect, it } from 'vitest';
import {
	datedRestores,
	describeHistoryChange,
	describeHistoryEntry,
	restoreMessage,
	restoreOutcome,
	restoredRowTitle,
	restoredToast,
	restoreTitle,
	whenInSentence,
	keepMeridiem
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
		expect(title('WeatherLatLong: 40.7128,-74.0060 → 45.51,-73.57')).toBe(
			'Changed weather location'
		);
		expect(title('Restored version 12')).toBe('Restored earlier settings');
		expect(describeHistoryChange('Restored version 12', names)?.restored).toBe(12);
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

describe('the frame secret in History', () => {
	it('REGRESSION: rows say Created, Replaced and Turned off, as the buttons do', () => {
		// History said "Added frame secret" and "Removed frame secret" for Create Secret… and
		// Turn Off Secret….
		expect(title('AuthenticationSecret set')).toBe('Created frame secret');
		expect(title('AuthenticationSecret changed')).toBe('Replaced frame secret');
		expect(title('AuthenticationSecret removed')).toBe('Turned off frame secret');
	});

	it('REGRESSION: a restore that undoes a new secret says it is turned off, not removed', () => {
		expect(restoreMessage([describeHistoryChange('AuthenticationSecret set', names)!])).toBe(
			'The frame secret is turned off.'
		);
		// (Screens need a secret that comes back, not one that's turned off.)
		expect(restoreMessage([describeHistoryChange('AuthenticationSecret removed', names)!])).toBe(
			'The frame secret comes back. Screens added since then will need it.'
		);
		const many = [
			'AuthenticationSecret set',
			'Account 1 "Family": ApiKey set',
			'ShowClock: true → false'
		].map((l) => describeHistoryChange(l, names)!);
		expect(restoreMessage(many)).toBe(
			'Family’s API key is removed, and the frame secret is turned off. It also undoes another change.'
		);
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
	// History's rows, newest first, each a save's lines.
	const rows = (...saves: string[][]) =>
		saves.flatMap((lines) => describeHistoryEntry(lines, names));

	// REGRESSION: messages began with a verb ("Sets…", "Turns…", "Undoes…"); whole sentences
	// with a subject now, agreeing with plural settings.
	it('says one change as a whole sentence that agrees with its setting', () => {
		expect(restoreMessage([change('Interval: 45 → 30')])).toBe(
			'Time on each photo goes back to 45 seconds.'
		);
		expect(restoreMessage([change('Account 1 "Family": ShowVideos: true → false')])).toBe(
			'Family’s videos turn back on.'
		);
		expect(restoreMessage([change('ShowTagsDesc: false → true')])).toBe('Tags turn back off.');
		expect(restoreMessage([change('ShowClock: true → false')])).toBe('Clock turns back on.');
		expect(restoreMessage([change('UnitSystem: metric → imperial')])).toBe('Units go back to °C.');
		expect(restoreMessage([change('RenewImagesDuration: 7 → 30')])).toBe(
			'Image downloads go back to 1 Week.'
		);
		expect(restoreMessage([change('RefreshAlbumPeopleInterval: 6 → 12')])).toBe(
			'Album and people refresh goes back to Every 6 Hours.'
		);
		expect(restoreMessage([change('Account 1 "Family": ImagesFromDays: 365 → 30')])).toBe(
			'Family’s photo dates go back to Past Year.'
		);
		// "not set" isn't a value to give back; an address is never read out.
		expect(restoreMessage([change('Webhook: (empty) → https://hooks.example.com/x')])).toBe(
			'Webhook goes back to how it was.'
		);
		expect(
			restoreMessage([change('Account 1 "Family": ImmichServerUrl: http://a → http://b')])
		).toBe('Family’s server address goes back to how it was.');
		for (const m of [
			restoreMessage([change('ShowClock: true → false')]),
			restoreMessage(
				rows(['ShowClock: true → false'], ['Interval: 45 → 30'], ['Layout: single → splitview'])
			)
		])
			expect(m).not.toMatch(/^(Sets|Undoes|Turns|Changes)/);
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
		).toBe('Clock turns back on, and Grandma is removed.');
	});

	// REGRESSION: a count ("Undoes 7 changes, including …") came before what mattered, and the
	// alert ran to four lines. Outcomes, in one sentence.
	it('says what matters as outcomes, without a count', () => {
		const row16 = rows(
			['Interval: 45 → 30'],
			['ImageLocationFormat: City,State,Country → City,Country'],
			['Account 2 "Grandma" removed'],
			['Account 3 "Ann" added'],
			['Account 2 "Grandma": ApiKey changed'],
			['Account 1 "Family": ImmichServerUrl: http://a → http://b'],
			['AuthenticationSecret changed']
		);
		expect(restoreMessage(row16, { accountsNow: 2 })).toBe(
			'Ann is removed, and Grandma, the frame secret and Family’s server address come back. It also undoes 2 other changes.'
		);
		expect(restoreMessage(row16, { accountsNow: 2, unsaved: true })).toBe(
			'Ann is removed, and Grandma, the frame secret and Family’s server address come back. It also undoes 2 other changes.\nUnsaved changes will be lost.'
		);
		expect(
			restoreMessage(
				rows(
					['ShowClock: true → false'],
					['Interval: 45 → 30'],
					['Account 1 "Family": ApiKey changed']
				)
			)
		).toBe('Family’s API key comes back. It also undoes 2 other changes.');
	});

	it('only counts when nothing that matters is involved', () => {
		expect(
			restoreMessage(
				rows(['ShowClock: true → false'], ['Interval: 45 → 30'], ['ShowTagsDesc: false → true'])
			)
		).toBe('3 changes will be undone.');
	});

	it('says "server addresses" and "API keys" only for two or more', () => {
		const many = [
			change('Account 1 "Family": ImmichServerUrl: http://a → http://b'),
			change('Account 2 "Grandma": ImmichServerUrl: http://c → http://d'),
			change('Account 3 "Ann": ApiKey changed')
		];
		expect(restoreMessage(many)).toBe('Server addresses and an API key come back.');
		expect(restoreMessage(many.slice(0, 2).concat(change('ShowClock: true → false')))).toBe(
			'Family’s server address and Grandma’s server address come back. It also undoes another change.'
		);
	});

	// REGRESSION: changes that cancel out were still counted ("The 2 changes…" for an account
	// added and removed again).
	it('drops pairs that cancel out, and says when nothing is left', () => {
		expect(
			restoreMessage(rows(['Account 2 "Grandma" removed'], ['Account 2 "Grandma" added']))
		).toBe('Nothing changed since then.');
		expect(restoreMessage(rows(['WeatherApiKey removed'], ['WeatherApiKey set']))).toBe(
			'Nothing changed since then.'
		);
		expect(restoreMessage(rows(['ShowClock: false → true'], ['ShowClock: true → false']))).toBe(
			'Nothing changed since then.'
		);
		expect(restoreMessage(rows(['Interval: 30 → 60'], ['Interval: 45 → 30']))).toBe(
			'Time on each photo goes back to 45 seconds.'
		);
		expect(
			restoreMessage(
				rows(['WeatherApiKey removed'], ['WeatherApiKey set'], ['ShowClock: true → false'])
			)
		).toBe('Clock turns back on.');
	});

	// REGRESSION: an account renamed after it was added was taken for another account, so the
	// alert said "Granny comes back" when no Granny returns.
	it('follows an account through a rename', () => {
		expect(
			restoreMessage(
				rows(['Account 2 "Granny": Name: Grandma → Granny'], ['Account 2 "Grandma" added'])
			)
		).toBe('Granny is removed.');
		expect(
			restoreMessage(
				rows(
					['Account 2 "Granny" removed'],
					['Account 2 "Granny": Name: Grandma → Granny'],
					['Account 2 "Grandma" added']
				)
			)
		).toBe('Nothing changed since then.');
		expect(
			restoreMessage(
				rows(['Account 2 "Granny" removed'], ['Account 2 "Granny": Name: Grandma → Granny'])
			)
		).toBe('Grandma comes back.');
		expect(
			restoreMessage(
				rows(['Account 2 "Granny": Name: Grandma → Granny'], ['ShowClock: true → false'])
			)
		).toBe('Granny is renamed back to Grandma, and clock turns back on.');
		// Removed and added again under one name: can't tell they're the same account.
		expect(
			restoreMessage(rows(['Account 2 "Grandma" added'], ['Account 2 "Grandma" removed']))
		).toBe('Changes to accounts are undone.');
	});

	// REGRESSION: lines of one save were read in reverse, so an address change in the save that
	// renamed "Family" to "Fam" was taken for another account, and its removal came back as "Fam".
	it('reads one save’s lines in their own order, renames first', () => {
		expect(
			restoreMessage(
				rows(
					['Account 1 "Fam" removed'],
					[
						'Account 1 "Fam": Name: Family → Fam',
						'Account 1 "Fam": ImmichServerUrl: http://a → http://b'
					]
				)
			)
		).toBe('Family comes back.');
		expect(
			restoreMessage(
				rows(
					['Account 1 "Fam" removed'],
					[
						'Account 1 "Fam": ImmichServerUrl: http://a → http://b',
						'Account 1 "Fam": Name: Family → Fam'
					]
				)
			)
		).toBe('Family comes back.');
	});

	// REGRESSION: two accounts swapping names in one save read as one account renamed and
	// renamed back: "Nothing changed since then."
	it('can’t follow a swap of names, and says so without guessing at addresses', () => {
		const swap = [
			'Account 1 "Grandma": Name: Family → Grandma',
			'Account 2 "Family": Name: Grandma → Family'
		];
		expect(restoreMessage(rows(swap))).toBe('Changes to accounts are undone.');
		expect(
			restoreMessage(
				rows(
					swap,
					['Account 1 "Grandma": ImmichServerUrl: http://a → http://b'],
					['AuthenticationSecret changed']
				)
			)
		).toBe('Changes to accounts are undone, and the frame secret comes back.');
	});

	it('flags a restore that changes nothing', () => {
		expect(restoreOutcome(rows(['WeatherApiKey removed'], ['WeatherApiKey set'])).nothing).toBe(
			true
		);
		expect(restoreOutcome(rows(['ShowClock: true → false'])).nothing).toBeFalsy();
	});

	// REGRESSION: a restore that leaves no accounts was an ordinary Restore.
	it('says when no account is left, and makes Restore destructive then', () => {
		const all = rows(
			['Account 1 "Family" added', 'Account 2 "Grandma" added'],
			['ShowClock: true → false'],
			['Interval: 45 → 30']
		);
		expect(restoreOutcome(all, { accountsNow: 2 })).toEqual({
			message:
				'Family and Grandma are removed, leaving no accounts. It also undoes 2 other changes.',
			destructive: true
		});
		expect(restoreOutcome(all, { accountsNow: 3 }).destructive).toBe(false);
		// An account that goes takes its own address with it: not named twice.
		expect(
			restoreMessage(
				rows(
					['Account 2 "Grandma": ImmichServerUrl: http://a → http://b'],
					['Account 2 "Grandma" added'],
					['ShowClock: true → false']
				)
			)
		).toBe('Clock turns back on, and Grandma is removed.');
	});

	// REGRESSION: the frame secret going back didn't say screens set up since then stop working.
	// (Only alone: next to another change the note would push the alert past three lines.)
	it('says what a restored frame secret does', () => {
		expect(restoreMessage([change('AuthenticationSecret changed')])).toBe(
			'The frame secret goes back to how it was. Screens added since then will need it.'
		);
		expect(
			restoreMessage([change('AuthenticationSecret changed'), change('ShowClock: true → false')])
		).toBe('The frame secret goes back to how it was, and clock turns back on.');
	});

	// REGRESSION: "Went back to an earlier version" counted as a change of its own.
	it('counts a restore by what it changed, and says when nothing did', () => {
		expect(restoreMessage(rows(['Restored version 3', 'Interval: 30 → 45']))).toBe(
			'Time on each photo goes back to 30 seconds.'
		);
		expect(restoreMessage(rows(['Restored version 3']))).toBe('Nothing changed since then.');
	});

	// REGRESSION: the unsaved-changes note ran on from the message and pushed it to four lines;
	// it's a line of its own.
	it('warns about unsaved changes on a line of its own', () => {
		expect(restoreMessage([change('ShowClock: true → false')], true)).toBe(
			'Clock turns back on.\nUnsaved changes will be lost.'
		);
		expect(restoreMessage([change('ShowClock: true → false')], { unsaved: true })).toBe(
			'Clock turns back on.\nUnsaved changes will be lost.'
		);
	});
});

describe('restoreTitle', () => {
	it('REGRESSION: says the day, as the toast after it does', () => {
		// The alert said "Restore settings from 5:37 PM?", the toast "Restored the settings from
		// today at 5:37 PM" and the row "Went back to an earlier version": three wordings.
		expect(restoreTitle('Today, 6:32 PM')).toBe('Restore settings from today at 6:32\u00a0PM?');
		expect(restoreTitle('Yesterday, 6:32 PM')).toBe(
			'Restore settings from yesterday at 6:32\u00a0PM?'
		);
		expect(restoreTitle('Monday, 18:40')).toBe('Restore settings from Monday at 18:40?');
		expect(restoreTitle('12 Nov, 10:00')).toBe('Restore settings from 12 Nov at 10:00?');
	});

	// REGRESSION: "Changed and set back today at 7:01 PM" broke between the time and "PM".
	it('keeps a time and its AM or PM together anywhere', () => {
		expect(keepMeridiem('today at 7:01 PM')).toBe('today at 7:01\u00a0PM');
		expect(keepMeridiem('12 Nov at 10:00')).toBe('12 Nov at 10:00');
	});

	// REGRESSION: on an iPhone the title broke between the time and "PM".
	it('keeps the time and AM or PM together', () => {
		expect(restoreTitle('Yesterday, 9:05 am')).toBe(
			'Restore settings from yesterday at 9:05\u00a0am?'
		);
	});
});

describe('restore wording', () => {
	it('the toast puts the subject first, with the same day and time as the alert', () => {
		expect(restoredToast('Today, 5:37 PM')).toBe('Settings restored from today at 5:37\u00a0PM');
		expect(restoredToast('12 Nov 2025, 10:00')).toBe('Settings restored from 12 Nov 2025 at 10:00');
	});

	it('the History row says when the version brought back was saved, verb first', () => {
		// Under its day's heading, a version from the same day needs only its time.
		expect(restoredRowTitle('Today, 5:37 PM', 'Today, 6:02 PM')).toBe(
			'Restored settings from 5:37\u00a0PM'
		);
		// An older one keeps its day.
		expect(restoredRowTitle('Yesterday, 9:05 AM', 'Today, 6:02 PM')).toBe(
			'Restored settings from yesterday at 9:05\u00a0AM'
		);
		expect(restoredRowTitle('12 Nov, 10:00', 'Monday, 18:40')).toBe(
			'Restored settings from 12 Nov at 10:00'
		);
		// A version no longer kept can't be dated.
		expect(restoredRowTitle(undefined, 'Today, 6:02 PM')).toBe('Restored earlier settings');
	});

	it('whenInSentence turns a savedAt text into words for a sentence', () => {
		expect(whenInSentence('Today, 5:20 AM')).toBe('today at 5:20\u00a0AM');
		expect(whenInSentence('Monday, 18:40')).toBe('Monday at 18:40');
	});
});

describe('a History row’s restore', () => {
	const when = (iso: string) =>
		iso.startsWith('2026-12-09') ? `Today, ${iso.slice(11, 16)}` : iso;

	// REGRESSION: the row said "Restored earlier settings" though its alert and toast had said when
	// the settings were from.
	it('says when the settings it brought back were from', () => {
		const changes = [{ title: 'Restored earlier settings', marker: true, restored: 7 }];
		const entries = [{ version: 7, savedAtUtc: '2026-12-09T18:32:00Z' }];
		const [row] = datedRestores(changes, entries, '2026-12-09T19:00:00Z', when);
		expect(row.title).toBe('Restored settings from 18:32');
	});

	it('says "earlier settings" when that version is no longer listed, and leaves other rows', () => {
		const other = { title: 'Clock turned off' };
		const changes = [{ title: 'Restored earlier settings', marker: true, restored: 3 }, other];
		const out = datedRestores(changes, [], '2026-12-09T19:00:00Z', when);
		expect(out[0].title).toBe('Restored earlier settings');
		expect(out[1]).toBe(other);
	});

	// REGRESSION: the row read "Changed time on each photo · Turned on clock and 2 more", hiding
	// the frame secret coming back, which its alert had said first.
	it('lists what it brought back in the alert’s order: accounts, the secret, access, the rest', () => {
		const changes = describeHistoryEntry(
			[
				'Restored version 7',
				'Interval: 60 → 45',
				'ShowClock: false → true',
				'Account 1 "Family": ApiKey changed back [2 → 1]',
				'AuthenticationSecret set back [0 → 1]',
				'Account 2 "Grandma" added'
			],
			['Family']
		);
		const entries = [{ version: 7, savedAtUtc: '2026-12-09T18:32:00Z' }];
		const out = datedRestores(changes, entries, '2026-12-09T19:00:00Z', when);
		expect(out.map((c) => c.title)).toEqual([
			'Restored settings from 18:32',
			'Added Grandma',
			'Turned frame secret back on',
			'Changed Family’s API key back',
			'Changed time on each photo',
			'Turned on clock'
		]);
	});
});

// The server numbers a secret's or list's values ("[1 → 2]", 0 for none) and says "back" when a
// value is one it had before, so History can tell an undo from a new value without seeing either.
describe('values that come back', () => {
	const rows = (...saves: string[][]) =>
		saves.flatMap((lines) => describeHistoryEntry(lines, names));

	// REGRESSION: an Undo of Turn Off Secret… read "Created frame secret".
	it('words an undo as what it reversed', () => {
		expect(title('AuthenticationSecret set back [0 → 1]')).toBe('Turned frame secret back on');
		expect(title('AuthenticationSecret changed back [2 → 1]')).toBe('Changed frame secret back');
		expect(title('AuthenticationSecret set [0 → 2]')).toBe('Created frame secret');
		expect(title('WeatherApiKey set back [0 → 1]')).toBe('Turned weather back on');
		expect(title('Webcalendars changed back [0 → 1]')).toBe('Changed calendars back');
		expect(describeHistoryChange('AuthenticationSecret changed [1 → 2]', names)).toMatchObject({
			fromId: 1,
			toId: 2,
			kind: 'changed'
		});
	});

	// REGRESSION: after Create New Secret… and Undo, restoring an older version said "The frame
	// secret goes back to how it was. Screens added since then will need it.", which was false.
	it('says nothing about a secret replaced and put back', () => {
		expect(
			restoreMessage(
				rows(
					['AuthenticationSecret changed back [2 → 1]'],
					['AuthenticationSecret changed [1 → 2]']
				)
			)
		).toBe('Nothing changed since then.');
		expect(
			restoreMessage(
				rows(['AuthenticationSecret changed [2 → 3]'], ['AuthenticationSecret changed [1 → 2]'])
			)
		).toBe('The frame secret goes back to how it was. Screens added since then will need it.');
	});

	// REGRESSION: after Turn Off Secret… and Undo, the alert said "The frame secret comes back."
	// and left out the calendars and the weather location, which do change.
	it('nets out a turn-off and its undo, and names the changes that happen', () => {
		expect(
			restoreMessage(
				rows(
					['AuthenticationSecret set back [0 → 1]'],
					['AuthenticationSecret removed [1 → 0]'],
					['Webcalendars changed [1 → 0]'],
					['WeatherLatLong: 40.7128,-74.0060 → 45.51,-73.57']
				)
			)
		).toBe('Calendars and weather location go back to how they were.');
	});
});
