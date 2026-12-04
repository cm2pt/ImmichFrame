import { languageName } from './language-names';
import { formatExample } from './format-presets';
import { cleanName } from './admin-rules';
import { settingOf } from './admin-editor.svelte';
import { accountDefaults, generalDefaults } from './admin-defaults';

// Turns the server's change summaries ("Layout: single → splitview", "Account 1: ExcludedAlbums
// changed") into the words the admin pages use ("Layout: One photo → Two portraits",
// "Alex: Never-show albums changed").

const labels: Record<string, string> = {
	Interval: 'Time on each photo',
	TransitionDuration: 'Change between photos',
	Layout: 'Layout',
	Style: 'Behind the clock and captions',
	ImageZoom: 'Movement (zoom)',
	ImagePan: 'Movement (pan)',
	ImageFill: 'Photo size',
	PlayAudio: 'Video sound',
	ShowProgressBar: 'Progress bar',
	PrimaryColor: 'Text color',
	SecondaryColor: 'Box color',
	BaseFontSize: 'Text size',
	Language: 'Language',
	ShowClock: 'Clock',
	ClockFormat: 'Time format',
	ClockDateFormat: 'Date format',
	ShowPhotoDate: 'Date taken',
	PhotoDateFormat: 'Date taken format',
	ShowImageDesc: 'Description',
	ShowPeopleDesc: 'People',
	ShowTagsDesc: 'Tags',
	ShowAlbumName: 'Album name',
	ShowImageLocation: 'Place',
	ImageLocationFormat: 'Place format',
	WeatherApiKey: 'Weather key',
	WeatherLatLong: 'Weather location',
	UnitSystem: 'Units',
	ShowWeatherDescription: 'Weather description',
	WeatherIconUrl: 'Weather icons',
	Webcalendars: 'Calendars',
	DownloadImages: 'Keep images on disk',
	RenewImagesDuration: 'Download again after',
	RefreshAlbumPeopleInterval: 'Refresh albums and people',
	Webhook: 'Webhook',
	AuthenticationSecret: 'Frame secret',
	AdminPassword: 'Admin password',
	Name: 'Name',
	ImmichServerUrl: 'Server address',
	ApiKey: 'API key',
	ApiKeyFile: 'API key file',
	ShowMemories: 'Memories',
	ShowOnThisDayMemories: 'On this day',
	ShowBirthdayMemories: 'Birthdays',
	ShowFavorites: 'Favorites',
	ShowAssetsInAlbums: 'In any album',
	UseFullResolution: 'Full resolution',
	ShowArchived: 'Archived photos',
	ShowVideos: 'Videos',
	ImagesFromDays: 'Taken',
	ImagesFromDate: 'Taken from',
	ImagesUntilDate: 'Taken until',
	Albums: 'Albums',
	ExcludedAlbums: 'Never-show albums',
	ExcludedPeople: 'Never-show people',
	ExcludedTags: 'Never-show tags',
	SlideshowOrder: 'Order',
	CalendarDaysAhead: 'Show events for',
	ShowPeopleAge: 'Ages',
	People: 'People',
	Tags: 'Tags',
	Rating: 'Minimum rating'
};

const values: Record<string, Record<string, string>> = {
	Layout: { single: 'One Photo', splitview: 'Two Portraits' },
	Style: { blur: 'Frosted', solid: 'Solid', transition: 'Fade', none: 'None' },
	ImageFill: { true: 'Fill', false: 'Fit' },
	UnitSystem: { metric: 'Metric', imperial: 'Imperial' },
	TransitionDuration: { '0.5': 'Quick', '1': 'Gentle', '2': 'Slow' },
	PrimaryColor: {
		'#f5deb3': 'Wheat',
		'#ffffff': 'White',
		'#1f2937': 'Charcoal',
		'(empty)': 'Wheat'
	},
	SecondaryColor: {
		'#000000': 'Black',
		'#1f2937': 'Charcoal',
		'#ffffff': 'White',
		'(empty)': 'Black'
	},
	BaseFontSize: {
		'14px': 'Small',
		'17px': 'Default',
		'21px': 'Large',
		'26px': 'Largest',
		'(empty)': 'Default'
	},
	SlideshowOrder: {
		random: 'Random',
		shuffle: 'Shuffle',
		oldest: 'Oldest First',
		newest: 'Newest First'
	}
};

function value(key: string, raw: string): string {
	const named = values[key]?.[raw.toLowerCase()] ?? values[key]?.[raw];
	if (named) return named;
	// Seconds as the slider says them ("1 min", not "60 s").
	if (key === 'Interval' && /^\d+$/.test(raw)) {
		const s = Number(raw);
		if (s < 60) return `${s} s`;
		if (s < 3600) return s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`;
		const h = Math.floor(s / 3600);
		const m = Math.round((s % 3600) / 60);
		return m ? `${h} h ${m} min` : `${h} h`;
	}
	// The date window, in the words of its Taken choices ("Past Year", "last 90 days").
	if (key === 'ImagesFromDays') {
		if (raw === '(empty)') return 'Any Time';
		return { '365': 'Past Year', '1825': 'Past 5 Years' }[raw] ?? `last ${raw} days`;
	}
	// Rating 0 and "not set" are both "Any" (so a change between them isn't a change).
	if (key === 'Rating' && raw === '(empty)') return 'Any';
	if (raw === '(empty)') {
		// Not set means the default: say what that is, not "default".
		const camel = key[0].toLowerCase() + key.slice(1);
		const fallback =
			(generalDefaults as Record<string, unknown>)[camel] ??
			(accountDefaults as Record<string, unknown>)[camel];
		if (fallback === undefined || fallback === null || fallback === '') return 'not set';
		if (Array.isArray(fallback)) return fallback.length ? fallback.join(', ') : 'none';
		return value(key, String(fallback));
	}
	const mapped = values[key]?.[raw];
	if (mapped) return mapped;
	if (raw === 'true') return 'on';
	if (raw === 'false') return 'off';
	if (key === 'Interval' || key === 'TransitionDuration') return `${raw} s`;
	if (key === 'Rating') return raw === '0' ? 'Any' : `${raw} star${raw === '1' ? '' : 's'} and up`;
	if (key === 'Language') return languageName(raw);
	// Patterns as what they show ("Thu, Dec 25"), the way the pop-ups list them.
	if (key === 'ClockFormat' || key === 'ClockDateFormat' || key === 'PhotoDateFormat')
		return formatExample(raw, 'en', key !== 'ClockFormat') ?? raw;
	if (key === 'ImageLocationFormat')
		return (
			{ 'City,State,Country': 'city, region, country', 'City,Country': 'city, country' }[raw] ??
			raw
				.split(',')
				.map((p) => (p.trim() === 'State' ? 'region' : p.trim().toLowerCase()))
				.join(', ')
		);
	if (key === 'RefreshAlbumPeopleInterval') return raw === '1' ? '1 hour' : `${raw} hours`;
	// As the rows show them: the frame reads 0 days ahead as today, and 0 days kept as none.
	if (key === 'CalendarDaysAhead') return Number(raw) <= 1 ? 'Today' : `Next ${raw} days`;
	if (key === 'RenewImagesDuration')
		return raw === '0' ? 'every time' : raw === '1' ? '1 day' : `${raw} days`;
	// Non-breaking hyphens: a date never splits across lines ("2024-01-" / "01").
	if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) return raw.slice(0, 10).replaceAll('-', '\u2011');
	return raw;
}

/** A stored value in the page's words ("splitview" → "Two Portraits", empty → the default's). */
export const valueLabel = (key: string, raw: string) => value(key, raw);

export function humanizeChange(line: string, accountNames: string[]): string {
	const restored = /^Restored version (\d+)$/.exec(line);
	if (restored) return `Went back to an earlier version`;
	if (line === 'First settings') return 'First setup';
	if (line === 'Oldest kept version') return 'Oldest saved version';

	let prefix = '';
	let rest = line;
	// "Account 2 "Grandma": …" carries the name it had then; older lines without one are named
	// as the account is called now.
	const account = /^Account (\d+)(?: "([^"]*)")?(: | added| removed)(.*)$/.exec(line);
	if (account) {
		const name = account[2] || accountNames[Number(account[1]) - 1] || `Account ${account[1]}`;
		if (account[3] === ' added') return `Added ${name}`;
		if (account[3] === ' removed') return `Removed ${name}`;
		prefix = `${name}: `;
		rest = account[4];
	}

	const arrow = /^(\w+): (.*) → (.*)$/.exec(rest);
	if (arrow) {
		const [, key, from, to] = arrow;
		return `${prefix}${labels[key] ?? key}: ${value(key, from)} → ${value(key, to)}`;
	}
	const verb = /^(\w+) (changed|set|removed)$/.exec(rest);
	if (verb) {
		const [, key, what] = verb;
		return `${prefix}${labels[key] ?? key} ${what === 'set' ? 'added' : what}`;
	}
	return line;
}

/**
 * The save bar's words for one unsaved change, from an editor key ("General.showClock" →
 * "Clock changed"); null when it can't be named plainly (then the bar just counts).
 */
export function describeUnsavedChange(
	key: string,
	accountNames: string[],
	current?: unknown
): string | null {
	if (key === 'Accounts.length') return null;
	const m = /^(General|Accounts\.(\d+))\.(\w+)$/.exec(key);
	if (!m) return null;
	const field = m[3][0].toUpperCase() + m[3].slice(1);
	const label = labels[field];
	if (!label) return null;
	const account =
		m[2] !== undefined && accountNames.length > 1 ? `${accountNames[Number(m[2])]} › ` : '';
	// A switch, a number or a named choice reads as its new value ("Videos: on", "Change between
	// photos: 2 s"); text, colours, lists and secrets just say they changed.
	// A rename reads as one ("Renamed to Grandmother"), not under the new name it just got.
	if (field === 'Name' && typeof current === 'string' && cleanName(current))
		return `${account}Renamed to ${cleanName(current)}`;
	// A value cleared (a key, a webhook): "removed", as Recent changes says once it's saved.
	// (undefined means no value was given to describe, not a cleared one.)
	if (current === null || current === '') return `${account}${label} removed`;
	const plain =
		typeof current === 'boolean' ||
		typeof current === 'number' ||
		(typeof current === 'string' && !!values[field]?.[current]);
	return plain
		? `${account}${label}: ${value(field, String(current))}`
		: `${account}${label} changed`;
}

/**
 * The save bar's words for the whole set of unsaved changes, when one phrase covers it: one
 * setting ("Clock changed"), or an account added or removed with nothing else changed
 * ("Grandpa added"); null otherwise (then the bar counts them).
 */
export function describeUnsavedChanges(
	keys: string[],
	savedCount: number,
	accountNames: string[],
	currentValue?: (key: string) => unknown,
	savedNames: string[] = []
): string | null {
	const count = accountNames.length;
	if (keys.includes('Accounts.length') && Math.abs(count - savedCount) === 1) {
		// Everything else that differs belongs to the accounts after the change point.
		const others = keys.filter((k) => k !== 'Accounts.length');
		if (count > savedCount) {
			const added = count - 1;
			if (others.every((k) => k.startsWith(`Accounts.${added}.`)))
				return `Added ${accountNames[added] || `Account ${added + 1}`}`;
		} else if (others.every((k) => k.startsWith('Accounts.'))) {
			// The saved name no current account has is the one that went.
			const gone = savedNames.find((n) => n && !accountNames.includes(n));
			return gone ? `Removed ${gone}` : 'Removed an account';
		}
	}
	// Several accounts removed and nothing else touched: name them ("Family and Grandma removed").
	if (
		keys.includes('Accounts.length') &&
		count < savedCount - 1 &&
		keys.every((k) => k.startsWith('Accounts.'))
	) {
		const gone = savedNames.filter((n) => n && !accountNames.includes(n));
		if (gone.length === savedCount - count)
			return `Removed ${gone.length === 2 ? gone.join(' and ') : `${gone.length} accounts`}`;
		return `Removed ${savedCount - count} accounts`;
	}
	if (keys.length === 1)
		return describeUnsavedChange(keys[0], accountNames, currentValue?.(keys[0]));
	// One control that stores two keys (Movement: zoom and pan) is still one change.
	const settings = keys.map(settingOf).filter((k, i, all) => all.indexOf(k) === i);
	if (settings.length === 1) {
		const named = describeUnsavedChange(keys[0], accountNames);
		const group = settings[0].split('.').at(-1);
		const label = { movement: 'Movement', taken: 'Taken', key: 'API key' }[group ?? ''];
		if (label && named) return named.replace(/[^›]*changed$/, ` ${label} changed`).trimStart();
	}
	return null;
}

/** A setting's name as the page shows it ("interval" → "Time on each photo"). */
export function settingLabel(key: string): string {
	return labels[key[0].toUpperCase() + key.slice(1)] ?? key;
}
