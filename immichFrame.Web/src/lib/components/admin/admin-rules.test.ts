import { describe, expect, it } from 'vitest';
import {
	AdminEditor,
	changeOf,
	countChanges,
	datesBackwards,
	generalProblems,
	isLatLong,
	validDays
} from './admin-editor.svelte';
import { formatExample } from './format-presets';
import {
	cleanName,
	serverKey,
	initialsOf,
	isColour,
	isIsoDate,
	isLanguage,
	isTextSize,
	isWebLink,
	nameKey,
	savedKeyBack,
	textSizePx
} from './admin-rules';
import { languageName } from './language-names';
import { serverAddress, withScheme } from './admin-library.svelte';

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

// REGRESSION: the page took 0 to 365 days ahead, but the frame shows at most 31 and the server
// refuses the rest with this same message.
describe('Show events for', () => {
	const said = (calendarDaysAhead: number) =>
		generalProblems({ calendarDaysAhead }).map((p) => p.text);
	it('takes whole days from 1 to 31, in the server’s words', () => {
		expect([1, 7, 31].flatMap(said)).toEqual([]);
		for (const days of [0, 32, 200])
			expect(said(days)).toEqual([
				'“Show events for” must be a whole number of days from 1 to 31.'
			]);
	});
});

describe('unusual values that are already saved', () => {
	const odd = {
		interval: 0,
		calendarDaysAhead: 60,
		layout: 'Splitview',
		style: 'glass',
		baseFontSize: 'huge',
		language: 'xx',
		primaryColor: 'nope',
		clockFormat: 'Hello',
		weatherIconUrl: '/icons/{IconId}.png',
		webcalendars: ['not a link', 'https://a.example/x.ics', 'webcal://a.example/x.ics'],
		webhook: 'hook',
		weatherLatLong: 'home'
	};
	const accounts = [
		{ immichServerUrl: 'immich?', apiKey: 'k', rating: 9, imagesFromDays: 0, name: 'Family' },
		{ immichServerUrl: 'http://immich', apiKey: 'k2', name: 'family' }
	];

	// REGRESSION: one of them blocked every save, whatever was changed.
	it('don’t block saving something else', () => {
		const editor = new AdminEditor();
		editor.load({ General: odd, Accounts: accounts });
		editor.settings = {
			General: { ...odd, showClock: false },
			Accounts: [accounts[1], accounts[0]]
		};
		expect(editor.dirty).toBe(true);
		expect(editor.problems).toEqual([]);
		editor.settings = { General: { ...odd, baseFontSize: 'enormous' }, Accounts: accounts };
		expect(editor.problems).toHaveLength(1);
	});
	it('0 hours reads albums and people again for every request', () => {
		expect(generalProblems({ refreshAlbumPeopleInterval: 0 })).toEqual([]);
	});
});

describe('isLatLong and validDays', () => {
	it('reads coordinates', () => {
		expect(isLatLong('45.51, -73.57')).toBe(true);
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
		['Hello', false],
		['HH:mm \u00e9', true]
	])('%s → %s', (pattern, readable) => {
		expect(formatExample(pattern, 'en', false) !== null).toBe(readable);
	});
});

describe('web addresses', () => {
	// The same table as the server's IsWebLink tests: page and server must agree.
	// REGRESSION: the page's URL parser tidied up "http:/x" and "https:\\x" that the server refused.
	it.each([
		['http://immich:2283', true],
		['https://immich.example.com', true],
		['http://192.168.1.20:2283/', true],
		['http://[::1]:2283', true],
		['https://example.com/hook?x=1#y', true],
		['http://immich_server:2283', true],
		['https://user:pw@example.com/a', true],
		['http//192.168.1.10:2283', false],
		['http:/x', false],
		['http:x', false],
		['https:\\\\x\\y', false],
		['http://./', false],
		['http://imm%69ch/', false],
		['http://:80/hook', false],
		['ftp://x', false],
		['http://x:99999', false],
		['http://ex ample.com', false],
		['http://a..b', false],
		[' http://x', false],
		['http://x/a b', false],
		['http://[1]', false],
		['http://[::::]', false],
		['http://[1.2.3.4]', false],
		['http://x/\ufeff', false],
		['http://x/\u0085', false],
		['http://[::1]/', true],
		['http://\u212aodak/hook', false],
		['HTTP://immich:2283', true]
	])('%s → %s', (address, ok) => {
		expect(isWebLink(address)).toBe(ok);
	});
	it('leaves a mistyped scheme alone instead of adding http:// in front', () => {
		expect(withScheme('http//192.168.1.10:2283')).toBe('http//192.168.1.10:2283');
		expect(withScheme('http:/example.com/hook')).toBe('http:/example.com/hook');
		expect(withScheme('immich:2283')).toBe('http://immich:2283');
		expect(withScheme('httpbin.org')).toBe('http://httpbin.org');
	});
	// REGRESSION: saved with the slash a browser puts there, the official 1.0.40.0 showed no photos after going back.
	it('takes a server address without the slash at its end', () => {
		expect(serverAddress(' immich:2283/ ')).toBe('http://immich:2283');
		expect(serverAddress('https://example.com/immich//')).toBe('https://example.com/immich');
		expect(serverAddress('http://immich:2283')).toBe('http://immich:2283');
		expect(serverAddress('http://')).toBe('http://');
	});
});

describe('account names', () => {
	// The same table as the server's NameKey tests.
	// REGRESSION: the server saw "Fam\u200bily" and "Family" as one name, the page as two.
	it.each([
		['Family', 'family', true],
		['Fam\u200bily', 'Family', true],
		['\uff26\uff21\uff2d\uff29\uff2c\uff39', 'family', true],
		[' Family ', 'Family', true],
		['Family', 'Grandma', false],
		['Av\u00f3', 'Avo', false]
	])('%s vs %s → same: %s', (a, b, same) => {
		expect(nameKey(a) === nameKey(b)).toBe(same);
	});
});

describe('initials', () => {
	// REGRESSION: "👵🏼 Grandma's Photos" showed half an emoji (a lone surrogate) and "G".
	it.each([
		['Alex Smith', 'AS'],
		["👵🏼 Grandma's Photos", 'GP'],
		['2', '2'],
		['Émile', 'É'],
		['', '']
	])('%s → %s', (name, initials) => {
		expect(initialsOf(name)).toBe(initials);
	});
});

describe('language names', () => {
	// REGRESSION: older files' "ptBR" showed as the raw code.
	it.each([
		['pt-BR', 'Portuguese (Brazil)'],
		['ptBR', 'Portuguese (Brazil)'],
		['pt_br', 'Portuguese (Brazil)'],
		['cz', 'Czech'],
		['en', 'English'],
		['sr-Latn', 'Serbian (Latin)'],
		['beTarask', 'Belarusian (Taraškievica)']
	])('%s → %s', (code, name) => {
		expect(languageName(code)).toBe(name);
	});
});

describe('textSizePx', () => {
	it.each([
		['17px', 17],
		['110%', 17.6],
		['1.5vw', 28.8],
		['12PT', 16],
		['large', 18],
		['calc(1px + 1em)', 16],
		[null, 16]
	])('%s on a 1920 × 1080 screen → %s', (size, px) => {
		expect(textSizePx(size, 1920, 1080)).toBeCloseTo(px);
	});
});

describe('shared rules', () => {
	// The same tables as the server's *_MatchesThePage tests. REGRESSION: .NET's \\d, $ and a
	// case-insensitive [a-z] let "17px\\n", Arabic digits and a Kelvin sign through the server.
	it.each([
		['17px', true],
		['1.5rem', true],
		['110%', true],
		['17px\n', false],
		['\u0661\u0667px', false],
		['17 px', false],
		['large', true],
		['1.5vw', true],
		['.9em', true],
		['12PT', true],
		['clamp(14px, 1.2vw, 24px)', true],
		['huge', false],
		['17', false],
		['17px; color: red', false]
	])('isTextSize(%j) → %s', (v, ok) => {
		expect(isTextSize(v)).toBe(ok);
	});
	it.each([
		['pt', true],
		['ptBR', true],
		['pt-BR', true],
		['sr-Latn', true],
		['en', true],
		['-en-', false],
		['sr-La-tn', false],
		['pt-', false],
		['xx', false],
		['zh_cn', true],
		['pt_br', true],
		['zh-cn', true],
		['cz', true],
		['pt_xx', false]
	])('isLanguage(%j) → %s', (v, ok) => {
		expect(isLanguage(v)).toBe(ok);
	});
	it.each([
		['#fff', true],
		['#F5DEB3', true],
		['rgb(1,2,3)', true],
		['RGBA(1,2,3,0.5)', true],
		['black', true],
		['Black', true],
		['blac\u212a', false],
		[' #fff', false],
		['#fff\n', false],
		['oklch(70% 0.1 200)', true],
		['url(x)', false],
		['bogus', false]
	])('isColour(%j) → %s', (v, ok) => {
		expect(isColour(v)).toBe(ok);
	});
	it.each([
		['45.51,-73.57', true],
		['45.51, -73.57', true],
		['45.51,\t-73.57', true],
		['91,0', false],
		['\u0663\u0668,9', false],
		['45.51,-73.57\n', false],
		['1e1,2', false]
	])('isLatLong(%j) → %s', (v, ok) => {
		expect(isLatLong(v)).toBe(ok);
	});
});

describe('dates the server reads', () => {
	// What the server answered for each (probed against the dev API). REGRESSION: Chromium rolled
	// "2024-02-30" over to 1 March, so the page took a date the server refused.
	it.each([
		['2024-02-29', true],
		['2024-02-30', false],
		['2024-01-01T00:00', true],
		['2024-01-01T00:00:00', true],
		['2024-01-01T00:00:00.1234567Z', true],
		['2024-01-01T00:00:00+01:00', true],
		['2024-01-01T00:00:00+0100', false],
		['2024-01-01T24:00:00', false],
		['2024-01-01T00:00Z', true],
		['2024-1-01', false],
		['2024-01-01T00:00:60', false],
		['2024-01-01T00:00:00+14:00', true],
		['2024-01-01T00:00:00+14:30', false],
		['2024-01-01T00:00:00-14:00', true],
		['2024-01-01T00:00:00+13:59', true],
		['2024-01-01T00:00:00+99:00', false],
		['0050-01-01', true],
		['0001-01-01', true],
		['0000-01-01', false],
		['9999-12-31', true],
		['2024-01-01T00:00:00+05:60', false],
		['9999-12-31T23:59:59-14:00', false],
		['9999-12-31T09:59:59-14:00', true],
		['0001-01-01T00:00:00+01:00', false],
		['0001-01-01T01:00:00+01:00', true],
		['2024-01-01T00:00:00.1234567890123456Z', true],
		['2024-01-01T00:00:00.12345678901234567Z', false],
		['9999-12-31T23:59:59Z', true],
		['9999-12-31T23:59:59+01:00', true]
	])('%s → %s', (v, ok) => {
		expect(isIsoDate(v)).toBe(ok);
	});
});

describe('cleanName', () => {
	// The same table as the server's CleanName tests. REGRESSION: a name of only a zero-width space
	// showed blank; then the zero-width joiner was stripped too, breaking 👨‍👩‍👧 apart.
	it.each([
		['Family\udb40\udc01', 'Family'],
		['\u200b', ''],
		[' Fam\u200bily ', 'Family'],
		[
			'Family \ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67',
			'Family \ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67'
		],
		['\u0645\u200c\u06cc', '\u0645\u200c\u06cc'],
		[
			'\ud83c\udff4\udb40\udc67\udb40\udc62\udb40\udc65\udb40\udc6e\udb40\udc67\udb40\udc7f',
			'\ud83c\udff4\udb40\udc67\udb40\udc62\udb40\udc65\udb40\udc6e\udb40\udc67\udb40\udc7f'
		],
		['\u202eGrandma\u202c', 'Grandma'],
		['Av\u00ado', 'Avo']
	])('%j → %j', (v, out) => {
		expect(cleanName(v)).toBe(out);
	});
});

describe('serverKey', () => {
	// REGRESSION: "http://immich:2283/" or "http://Immich:2283" asked for the saved key again,
	// though the server treats them as the same server.
	it('ignores case, a default port and a trailing slash, as the server does', () => {
		expect(serverKey('http://Immich:2283/')).toBe(serverKey('http://immich:2283'));
		expect(serverKey('https://photos.example.com:443')).toBe(
			serverKey('https://photos.example.com')
		);
		expect(serverKey('http://immich:2283/base/')).toBe(serverKey('http://immich:2283/base'));
	});
	it('tells different servers apart', () => {
		expect(serverKey('http://immich:2283')).not.toBe(serverKey('http://immich:2284'));
		expect(serverKey('http://immich')).not.toBe(serverKey('https://immich'));
		expect(serverKey('http://a')).not.toBe(serverKey('http://b'));
	});
});

describe('a saved key asked for again', () => {
	// REGRESSION: the field said "Enter the API key again for the new server address." while the
	// bar said "add an API key or a key file to save": one situation, two wordings.
	it('the bar says it in the field’s words', () => {
		const editor = new AdminEditor();
		editor.load({
			Accounts: [{ name: 'Family', immichServerUrl: 'http://a:2283', apiKey: 'saved-key:1' }]
		});
		editor.settings.Accounts![0].immichServerUrl = 'http://b:2283';
		editor.settings.Accounts![0].apiKey = null;
		expect(editor.problems[0].text).toBe(
			'Family: enter the API key again for the new server address.'
		);
		editor.settings.Accounts![0].immichServerUrl = 'http://A:2283/';
		expect(editor.problems[0].text).toBe('Family: add an API key or a key file to save.');
	});
});

// REGRESSION: a key file the server refused stayed after "Use an API key instead": the row said
// the API key was Saved while the page still held (and kept trying to save) the refused file.
describe('savedKeyBack', () => {
	const saved = { immichServerUrl: 'http://immich:2283', apiKey: 'saved-key:0', apiKeyFile: null };
	it('puts the saved key back in place of an unsaved key file', () => {
		expect(
			savedKeyBack({ immichServerUrl: 'http://immich:2283', apiKey: null, apiKeyFile: '/k' }, saved)
		).toEqual({ apiKey: 'saved-key:0', apiKeyFile: null });
	});
	it('also when the key file was left empty, and for the same server written differently', () => {
		expect(savedKeyBack({ immichServerUrl: 'HTTP://Immich:2283/', apiKey: null }, saved)).toEqual({
			apiKey: 'saved-key:0',
			apiKeyFile: null
		});
	});
	it('nothing when the saved key is already there', () => {
		expect(
			savedKeyBack({ immichServerUrl: 'http://immich:2283', apiKey: 'saved-key:0' }, saved)
		).toBe(null);
	});
	it('nothing from a saved copy with another name (not plainly this account)', () => {
		expect(
			savedKeyBack(
				{ name: 'Grandma', immichServerUrl: 'http://immich:2283', apiKeyFile: '/k' },
				{ ...saved, name: 'Family' }
			)
		).toBeNull();
		expect(
			savedKeyBack(
				{ name: ' grandma ', immichServerUrl: 'http://immich:2283', apiKeyFile: '/k' },
				{ ...saved, name: 'Grandma' }
			)
		).toEqual({ apiKey: 'saved-key:0', apiKeyFile: null });
	});
	it('nothing for another address (its key is entered again) or without a saved key', () => {
		expect(savedKeyBack({ immichServerUrl: 'http://other:2283', apiKeyFile: '/k' }, saved)).toBe(
			null
		);
		expect(
			savedKeyBack(
				{ immichServerUrl: 'http://immich:2283', apiKeyFile: '/k' },
				{ immichServerUrl: 'http://immich:2283', apiKeyFile: '/old' }
			)
		).toBe(null);
		expect(savedKeyBack({ immichServerUrl: 'http://immich:2283', apiKeyFile: '/k' }, null)).toBe(
			null
		);
	});
});

// REGRESSION: removing an account (not saved yet, behind a refused save) was counted setting by
// setting for every account after it: the bar said "21 changes not saved" for two.
describe('countChanges', () => {
	const family = {
		name: 'Family',
		immichServerUrl: 'http://a',
		apiKey: 'saved-key:1',
		showFavorites: true
	};
	const grandma = {
		name: 'Grandma',
		immichServerUrl: 'http://a',
		apiKey: 'saved-key:2',
		showMemories: true
	};
	it('a removed account is one change, and the ones after it are matched by who they are', () => {
		const before = { General: { interval: 10 }, Accounts: [family, grandma] };
		const after = {
			General: { interval: 10 },
			Accounts: [{ ...grandma, apiKey: null, apiKeyFile: '/k' }]
		};
		expect(countChanges(before, after)).toBe(2);
	});
	it('an added account is one change; settings a control writes together count once', () => {
		const before = { General: { imageZoom: false, imagePan: false }, Accounts: [family] };
		const after = { General: { imageZoom: true, imagePan: true }, Accounts: [family, grandma] };
		expect(countChanges(before, after)).toBe(2);
	});
	it('the editor counts the same way', () => {
		const editor = new AdminEditor();
		editor.load({ General: {}, Accounts: [family, grandma] });
		editor.settings.Accounts = [editor.settings.Accounts![1]];
		editor.settings.General!.showClock = false;
		expect(editor.changeCount).toBe(2);
	});
	// REGRESSION: one address edit read "2 changes not saved" (and Lock "These changes can’t
	// be saved"): a new address also clears the saved key, and both were counted.
	it('a new server address and the key it clears are one change, as the toast says', () => {
		const before = { General: {}, Accounts: [family] };
		const after = {
			General: {},
			Accounts: [{ ...family, immichServerUrl: 'not an address', apiKey: null }]
		};
		expect(countChanges(before, after)).toBe(1);
		const editor = new AdminEditor();
		editor.load(before);
		editor.settings.Accounts![0].immichServerUrl = 'http://b';
		editor.settings.Accounts![0].apiKey = null;
		expect(editor.changeCount).toBe(1);
		// Anything else changed besides still counts.
		editor.settings.General!.showClock = false;
		expect(editor.changeCount).toBe(2);
	});
	it('groups an address with its own account’s key only', () => {
		expect(changeOf('Accounts.1.immichServerUrl')).toBe('Accounts.1.key');
		expect(changeOf('Accounts.1.apiKeyFile')).toBe('Accounts.1.key');
		expect(changeOf('General.imagePan')).toBe('General.movement');
		expect(changeOf('General.showClock')).toBe('General.showClock');
	});
});
