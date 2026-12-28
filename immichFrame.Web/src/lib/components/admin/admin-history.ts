import { languageName } from './language-names';
import { formatExample } from './format-presets';
import { cleanName } from './admin-rules';
import { settingOf } from './admin-editor.svelte';
import { accountDefaults, generalDefaults } from './admin-defaults';

// Turns the server's change summaries ("Layout: single → splitview", "Account 1: ExcludedAlbums
// changed") into the words the admin pages use ("Layout: One photo → Two portraits",
// "Alex: Never show albums changed").

export const labels: Record<string, string> = {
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
	ExcludedAlbums: 'Never show albums',
	ExcludedPeople: 'Never show people',
	ExcludedTags: 'Never show tags',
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
	UnitSystem: { metric: '°C', imperial: '°F' },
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

// "1 second", "30 seconds", "1 minute 30 seconds", "2 hours": units spelled out, as a sentence
// says them (toasts, History, VoiceOver's aria-valuetext).
const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export function spelledDuration(s: number): string {
	if (s < 60) return unit(s, 'second');
	if (s < 3600) {
		const m = Math.floor(s / 60);
		return s % 60 ? `${unit(m, 'minute')} ${unit(s % 60, 'second')}` : unit(m, 'minute');
	}
	const h = Math.floor(s / 3600);
	const m = Math.round((s % 3600) / 60);
	return m ? `${unit(h, 'hour')} ${unit(m, 'minute')}` : unit(h, 'hour');
}

/**
 * A duration as a control's value label shows it, abbreviated in one style: "45 s", "1 min",
 * "1 min 30 s", "2 h 5 min" (a saved 86400 is "24 h", not "1440 min"). Sentences spell the units
 * out (spelledDuration).
 */
export function shortDuration(s: number): string {
	if (s < 60) return `${s} s`;
	if (s < 3600) return s % 60 === 0 ? `${s / 60} min` : `${Math.floor(s / 60)} min ${s % 60} s`;
	const h = Math.floor(s / 3600);
	const m = Math.round((s % 3600) / 60);
	return m ? `${h} h ${m} min` : `${h} h`;
}

/**
 * A saved value in the words of the control that sets it, with units spelled out ("45" →
 * "45 seconds", "splitview" → "Two Portraits", "metric" → "°C", "7" days → "1 Week").
 */
export function valueLabel(key: string, raw: string): string {
	const named = values[key]?.[raw.toLowerCase()] ?? values[key]?.[raw];
	if (named) return named;
	if (key === 'Interval' && /^\d+$/.test(raw)) return spelledDuration(Number(raw));
	// The date window, in the words of its Taken choices ("Past Year", "Last 90 Days").
	if (key === 'ImagesFromDays') {
		if (raw === '(empty)') return 'Any Time';
		return { '365': 'Past Year', '1825': 'Past 5 Years' }[raw] ?? `Last ${raw} Days`;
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
		return valueLabel(key, String(fallback));
	}
	const mapped = values[key]?.[raw];
	if (mapped) return mapped;
	if (raw === 'true') return 'on';
	if (raw === 'false') return 'off';
	if ((key === 'Interval' || key === 'TransitionDuration') && Number.isFinite(Number(raw)))
		return Number(raw) === 1 ? '1 second' : `${raw} seconds`;
	// As the pop-ups name them (title case, as macOS menus do).
	if (key === 'Rating')
		return raw === '0'
			? 'Any'
			: raw === '5'
				? '5 Stars'
				: `${raw} Star${raw === '1' ? '' : 's'} and Up`;
	if (key === 'Language') return languageName(raw);
	// Patterns as what they show ("Thu, Dec 25"), the way the pop-ups list them.
	if (key === 'ClockFormat' || key === 'ClockDateFormat' || key === 'PhotoDateFormat')
		return formatExample(raw, 'en', key !== 'ClockFormat') ?? raw;
	if (key === 'ImageLocationFormat')
		return raw
			.split(',')
			.map((p) => (p.trim() === 'State' ? 'Region' : p.trim()))
			.join(', ');
	// As the pop-ups on Advanced name them; a value set by hand as those would.
	if (key === 'RefreshAlbumPeopleInterval')
		return (
			{ '0': 'Every Request', '1': 'Every Hour', '24': 'Once a Day' }[raw] ?? `Every ${raw} Hours`
		);
	// As the rows show them: the frame reads 0 days ahead as today, and 0 days kept as none.
	if (key === 'CalendarDaysAhead')
		return Number(raw) <= 1 ? 'Today' : raw === '2' ? 'Today and Tomorrow' : `Next ${raw} Days`;
	if (key === 'RenewImagesDuration')
		return raw === '0'
			? 'Every Time'
			: raw === '1'
				? '1 Day'
				: raw === '7'
					? '1 Week'
					: `${raw} Days`;
	// Non-breaking hyphens: a date never splits across lines ("2024-01-" / "01").
	if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) return raw.slice(0, 10).replaceAll('-', '\u2011');
	return raw;
}

/**
 * A save's toast for one change, from an editor key ("General.showClock" → "Clock: off"), with
 * the subject first; null when it can't be named plainly (then the toast just counts).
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
		? `${account}${label}: ${valueLabel(field, String(current))}`
		: `${account}${label} changed`;
}

/**
 * A save's toast for the whole set of changes, when one phrase covers it, with the subject
 * first as toasts say it (History, a log, puts the verb first): one setting ("Clock: off"), or
 * an account added or removed with nothing else changed ("Grandpa added"); null otherwise (then
 * the toast counts them).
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
				return `${accountNames[added] || `Account ${added + 1}`} added`;
		} else if (others.every((k) => k.startsWith('Accounts.'))) {
			// The saved name no current account has is the one that went.
			const gone = savedNames.find((n) => n && !accountNames.includes(n));
			return gone ? `${gone} removed` : 'Account removed';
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
			return `${gone.length === 2 ? gone.join(' and ') : `${gone.length} accounts`} removed`;
		return `${savedCount - count} accounts removed`;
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
