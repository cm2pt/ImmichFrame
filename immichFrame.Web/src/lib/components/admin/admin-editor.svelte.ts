import type { ServerSettings } from '$lib/immichFrameApi';
import { clearFormatDrafts, formatExample } from './format-presets';
import { isWebAddress } from './admin-library.svelte';
import {
	cleanName,
	isColour,
	isLanguage,
	isTextSize,
	isWebLink,
	nameKey,
	pairAccounts,
	serverKey
} from './admin-rules';
import type { GeneralSettings } from '$lib/immichFrameApi';

/**
 * The settings being edited, plus the last saved copy. Dirty is a structural comparison,
 * so undoing a change by hand also clears the unsaved-changes bar.
 */
export class AdminEditor {
	settings: ServerSettings = $state({ General: {}, Accounts: [] });
	saved = $state('{}');
	/** Bumped whenever the document is replaced, so editors with local state remount. */
	version = $state(0);

	dirty = $derived(normalize(this.settings) !== this.saved);

	/** The individual settings that differ from the saved copy, as flat keys
	 * ("General.showClock", "Accounts.0.albums", "Accounts.length"). */
	changedKeys = $derived.by(() => {
		if (!this.dirty) return [];
		const before = flatten(JSON.parse(this.saved));
		const after = flatten(JSON.parse(normalize(this.settings)));
		const keys = [...Object.keys(before), ...Object.keys(after)].filter(
			(k, i, all) => all.indexOf(k) === i
		);
		return keys.filter((key) => before[key] !== after[key]);
	});

	/** How many settings on screen differ from the saved copy (for "3 unsaved changes"): some
	 * controls store more than one key (Movement sets zoom and pan), and count once; an account
	 * added or removed is one change (accounts are matched by who they are, so removing one
	 * doesn't count every setting of the ones after it). */
	changeCount = $derived.by(() =>
		this.dirty ? countChanges(JSON.parse(this.saved), JSON.parse(normalize(this.settings))) : 0
	);

	/** What can't be saved as it is, in the save bar's words (the first one is shown). The
	 * server refuses the same things; checking here keeps Save off and says why. Only what was
	 * changed: an odd value from a config file doesn't stop anything else from being saved. */
	problems: Problem[] = $derived.by(() => {
		const out: Problem[] = [];
		const accounts = this.settings.Accounts ?? [];
		const saved = JSON.parse(this.saved) as ServerSettings;
		const savedAccounts = saved.Accounts ?? [];
		accounts.forEach((a, i) => {
			// By value, not by place: accounts can be added, removed or moved.
			const changed = (...keys: (keyof typeof a)[]) =>
				!savedAccounts.some((s) => keys.every((key) => sameValue(s[key], a[key])));
			const name = cleanName(a.name) || `Account ${i + 1}`;
			const photos = (title: string) => ({
				page: 'photos',
				title,
				account: accounts.length > 1 ? i : undefined
			});
			if (!isWebAddress(a.immichServerUrl) && changed('immichServerUrl'))
				out.push({
					text: `${name}: fix the server address to save.`,
					subject: `${name}’s server address`,
					at: photos('Server and key')
				});
			// A key or a key file: without either the server refuses the save, so it's said here,
			// in the page's words, before anything is sent.
			if (
				isWebAddress(a.immichServerUrl) &&
				!a.apiKey?.trim() &&
				!a.apiKeyFile?.trim() &&
				changed('immichServerUrl', 'apiKey', 'apiKeyFile')
			) {
				// Its saved key was for another address: said as the account page says it.
				const was = savedAccounts[i];
				const keyAgain =
					!!was?.apiKey?.startsWith('saved-key:') &&
					serverKey(was.immichServerUrl) !== serverKey(a.immichServerUrl);
				out.push({
					text: keyAgain
						? `${name}: enter the API key again for the new server address.`
						: `${name}: add an API key or a key file to save.`,
					// Said at the field only when it's asked for again.
					subject: keyAgain ? `${name}’s API key` : undefined,
					at: photos('Server and key')
				});
			}
			// The server takes one or the other (as it says when both come in a file).
			if (a.apiKey?.trim() && a.apiKeyFile?.trim() && changed('apiKey', 'apiKeyFile'))
				out.push({
					text: `${name}: use either an API key or a key file, not both.`,
					at: photos('Server and key')
				});
			if (a.imagesFromDays != null && !validDays(a.imagesFromDays) && changed('imagesFromDays'))
				out.push({
					text: `${name}: “Taken in the last” must be a whole number of days from 1 to 36,500.`,
					subject: `${name}’s dates`,
					at: photos('Taken')
				});
			if (
				a.rating != null &&
				(a.rating < 0 || a.rating > 5 || !Number.isInteger(a.rating)) &&
				changed('rating')
			)
				out.push({
					text: `${name}: the minimum rating must be 0 to 5 stars.`,
					at: photos('Minimum rating')
				});
			if (
				datesBackwards(a.imagesFromDate, a.imagesUntilDate) &&
				changed('imagesFromDate', 'imagesUntilDate')
			)
				out.push({
					text: `${name}: the start date is after the end date.`,
					subject: `${name}’s dates`,
					at: photos('Taken')
				});
		});
		const keys = accounts.map((a) => nameKey(a.name));
		const savedKeys = savedAccounts.map((a) => nameKey(a.name));
		const times = (list: string[], key: string) => list.filter((k) => k === key).length;
		// The later of the two is the one to rename (usually the account just added).
		const later = keys.findIndex(
			(k, i) => !!k && keys.indexOf(k) !== i && times(keys, k) > times(savedKeys, k)
		);
		if (later >= 0) {
			const shown = accounts[keys.indexOf(keys[later])];
			out.push({
				text: `Two accounts are called ${cleanName(shown?.name)}: give each its own name.`,
				subject: 'Account names',
				at: {
					page: 'photos',
					title: 'Server and key',
					account: accounts.length > 1 ? later : undefined
				}
			});
		}
		const g = this.settings.General ?? {};
		const before = saved.General ?? {};
		out.push(...generalProblems(g, before));
		if (
			g.weatherLatLong?.trim() &&
			!isLatLong(g.weatherLatLong) &&
			!sameValue(g.weatherLatLong, before.weatherLatLong)
		)
			out.push({
				text: 'Fix the weather location (latitude, longitude) to save.',
				subject: 'Weather location',
				at: { page: 'look', title: 'Location', sub: 'weather' }
			});
		if (g.webhook?.trim() && !isFullWebAddress(g.webhook) && !sameValue(g.webhook, before.webhook))
			out.push({
				text: 'Fix the webhook address to save.',
				subject: 'Webhook',
				at: { page: 'advanced', title: 'Webhook' }
			});
		return out;
	});

	load(settings: ServerSettings) {
		// Unfinished format drafts belong to the document being replaced (reload, discard, restore).
		clearFormatDrafts();
		const copy: ServerSettings = {
			General: settings.General ?? {},
			Accounts: settings.Accounts ?? []
		};
		this.settings = structuredClone(copy);
		this.saved = normalize(copy);
		this.version++;
	}

	discard() {
		this.load(JSON.parse(this.saved));
	}

	/** What the server now holds: the snapshot that was sent, not the live settings, so an
	 * edit made while the save was in flight stays unsaved. */
	markSaved(sent: ServerSettings = this.settings) {
		this.saved = normalize(sent);
	}

	snapshot(): ServerSettings {
		return JSON.parse(JSON.stringify(this.settings));
	}
}

/** Two values that save as the same thing: empty is the server's default. */
const sameValue = (a: unknown, b: unknown) =>
	JSON.stringify(a === '' ? null : (a ?? null)) === JSON.stringify(b === '' ? null : (b ?? null));

// Empty values mean "server default", the same as a missing key (see services/admin.ts clean).
export function normalize(settings: ServerSettings): string {
	return JSON.stringify(settings, (_key, value) => {
		if (value && typeof value === 'object' && !Array.isArray(value)) {
			const entries = Object.entries(value)
				.filter(([, v]) => v !== null && v !== undefined && v !== '')
				.sort(([a], [b]) => a.localeCompare(b));
			return Object.fromEntries(entries);
		}
		return value;
	});
}

// General.layout, Accounts.0.albums, …: one entry per setting, with arrays compared whole.
export function flatten(settings: ServerSettings): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(settings.General ?? {})) {
		out[`General.${key}`] = JSON.stringify(value);
	}
	const accounts = settings.Accounts ?? [];
	out['Accounts.length'] = String(accounts.length);
	accounts.forEach((account, i) => {
		for (const [key, value] of Object.entries(account)) {
			out[`Accounts.${i}.${key}`] = JSON.stringify(value);
		}
	});
	return out;
}

/** The changes between two documents, counted as the bar and the sidebar say them. */
export function countChanges(before: ServerSettings, after: ServerSettings): number {
	const settings = (a: Record<string, string>, b: Record<string, string>) =>
		Object.keys({ ...a, ...b })
			.filter((key) => key !== 'Accounts.length' && a[key] !== b[key])
			.map(changeOf)
			.filter((k, i, all) => all.indexOf(k) === i).length;
	let n = settings(flatten({ General: before.General }), flatten({ General: after.General }));
	const from = before.Accounts ?? [];
	const to = after.Accounts ?? [];
	const pair = pairAccounts(from, to);
	// Added, then removed, then each kept account's own changes.
	n += pair.filter((j) => j < 0).length;
	n += from.length - pair.filter((j) => j >= 0).length;
	pair.forEach((j, i) => {
		if (j >= 0) n += settings(flatten({ Accounts: [from[j]] }), flatten({ Accounts: [to[i]] }));
	});
	return n;
}

// Keys that one control writes together, by the setting they belong to.
const sameSetting: Record<string, string> = {
	imageZoom: 'movement',
	imagePan: 'movement',
	imagesFromDays: 'taken',
	imagesFromDate: 'taken',
	apiKey: 'key',
	apiKeyFile: 'key'
};

/** "General.imagePan" → "General.movement": the on-screen setting a stored key belongs to. */
export function settingOf(key: string): string {
	const dot = key.lastIndexOf('.');
	const field = key.slice(dot + 1);
	return sameSetting[field] ? key.slice(0, dot + 1) + sameSetting[field] : key;
}

/**
 * The change a stored key counts as, for "2 changes not saved" and a save's toast: its setting
 * (settingOf), with an account's server address and its key as one, since a new address clears
 * the saved key (it only works for its own server) and the toast says them together ("Server
 * address and API key changed").
 */
export function changeOf(key: string): string {
	return key.endsWith('.immichServerUrl')
		? `${key.slice(0, -'immichServerUrl'.length)}${sameSetting.apiKey}`
		: settingOf(key);
}

/** A whole number of days the frame can use (1 day to about 100 years). */
export const validDays = (n: number) => Number.isInteger(n) && n >= 1 && n <= 36500;

/** "45.51,-73.57" or "45.51, -73.57": two numbers within the ranges a place can have. */
export function isLatLong(value: string): boolean {
	// Spaces and tabs around each number are fine (the server trims the same, nothing more).
	const parts = value.split(',').map((p) => p.replace(/^[ \t]+|[ \t]+$/g, ''));
	// The same format the server accepts: an optional sign, digits, an optional decimal part.
	if (parts.length !== 2 || parts.some((p) => !/^[+-]?[0-9]+(\.[0-9]+)?$/.test(p))) return false;
	const [lat, lon] = parts.map(Number);
	return Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

/** What's wrong, and where on the page to fix it (the save bar's message jumps there). */
export interface Problem {
	text: string;
	/** What the save bar names, briefly ("Grandma’s server address"), for a problem the row
	 * itself says in red; without one the bar says the whole sentence. */
	subject?: string;
	/** Where to fix it. `then` lists the rows to land on instead while the row is hidden (the
	 * time format under a switched-off Clock): never a jump to nothing. */
	at?: {
		page: string;
		title: string;
		sub?: 'captions' | 'weather';
		account?: number;
		then?: string[];
	};
}

/** The settings that must be in a range or one of a set (the server checks the same). A value
 * the page can't show (from a settings file) would otherwise save unnoticed. Those already in
 * `saved` stay as they are. */
export function generalProblems(g: GeneralSettings, saved: GeneralSettings = {}): Problem[] {
	const out: Problem[] = [];
	const changed = (key: keyof GeneralSettings) => !sameValue(g[key], saved[key]);
	const look = (title: string) => ({ page: 'look', title });
	const captions = (title: string, ...then: string[]) => ({
		page: 'look',
		title,
		sub: 'captions' as const,
		then
	});
	const weather = (title: string, ...then: string[]) => ({
		page: 'look',
		title,
		sub: 'weather' as const,
		then
	});
	const advanced = (title: string) => ({ page: 'advanced', title });
	const n = (v: number) => v.toLocaleString('en');
	// Named as the page names the row: "“Show events for” must be a whole number of days…".
	const range = (
		key:
			| 'interval'
			| 'transitionDuration'
			| 'renewImagesDuration'
			| 'refreshAlbumPeopleInterval'
			| 'calendarDaysAhead',
		min: number,
		max: number,
		row: string,
		unit: string,
		at: Problem['at'],
		whole = true
	) => {
		const v = g[key];
		if (v == null || !changed(key)) return;
		if (Number.isNaN(v) || v < min || v > max || (whole && !Number.isInteger(v)))
			out.push({
				text: `“${row}” must be ${whole ? 'a whole' : 'a'} number of ${unit} from ${n(min)} to ${n(max)}.`,
				at
			});
	};
	const oneOf = (
		key: 'layout' | 'style' | 'slideshowOrder' | 'unitSystem',
		allowed: string[],
		what: string,
		at: Problem['at']
	) => {
		const v = g[key];
		if (v && !allowed.includes(v) && changed(key))
			out.push({ text: `${what} isn’t one of the choices.`, at });
	};
	range('interval', 1, 86400, 'Time on each photo', 'seconds', look('Time on each photo'));
	range(
		'transitionDuration',
		0,
		60,
		'Change between photos',
		'seconds',
		look('Change between photos'),
		false
	);
	range('renewImagesDuration', 0, 3650, 'Download again after', 'days', {
		...advanced('Download again after'),
		then: ['Keep images on disk']
	});
	// 0: albums and people are read again for every request.
	range(
		'refreshAlbumPeopleInterval',
		0,
		8760,
		'Refresh albums and people',
		'hours',
		advanced('Refresh albums and people')
	);
	// The frame shows events for at most a month ahead (the server checks the same range).
	range('calendarDaysAhead', 1, 31, 'Show events for', 'days', {
		...weather('Show events for'),
		then: ['Calendars']
	});
	oneOf('layout', ['single', 'splitview'], 'The layout', look('Layout'));
	oneOf(
		'style',
		['none', 'solid', 'transition', 'blur'],
		'Behind the clock and captions',
		captions('Behind the clock and captions')
	);
	oneOf('slideshowOrder', ['random', 'shuffle', 'oldest', 'newest'], 'The order', look('Order'));
	oneOf('unitSystem', ['metric', 'imperial'], 'The units', weather('Units', 'API key'));
	for (const [key, what, title] of [
		['primaryColor', 'The text color', 'Text color'],
		['secondaryColor', 'The box color', 'Box color']
	] as const) {
		const colour = g[key];
		if (colour && !isColour(colour) && changed(key))
			out.push({
				text: `${what} isn’t a color, like #ffffff.`,
				at: captions(title, 'Behind the clock and captions')
			});
	}
	for (const [key, what, title, parent] of [
		['clockFormat', 'The time format', 'Time format', 'Clock'],
		['clockDateFormat', 'The date format', 'Date format', 'Clock'],
		['photoDateFormat', 'The date taken format', 'Date taken', 'Date taken']
	] as const) {
		const pattern = g[key];
		if (pattern && changed(key) && formatExample(pattern, g.language, false) === null)
			out.push({
				text: `${what} can’t be read: letters must be date codes, other text in 'quotes'.`,
				at: captions(title, parent)
			});
	}
	if (g.baseFontSize && !isTextSize(g.baseFontSize) && changed('baseFontSize'))
		out.push({ text: 'The text size must be a size like 17px.', at: captions('Text size') });
	if (g.language && !isLanguage(g.language) && changed('language'))
		out.push({ text: 'The language isn’t one the frame can show.', at: captions('Language') });
	if (
		g.weatherIconUrl &&
		!isFullWebAddress(g.weatherIconUrl.replaceAll('{IconId}', 'x')) &&
		changed('weatherIconUrl')
	)
		out.push({
			text: 'The weather icon address must be a web address.',
			at: captions('Icon address')
		});
	const calendars = g.webcalendars ?? [];
	const savedCalendars = saved.webcalendars ?? [];
	// webcal:// and https:// to the same file are one calendar (the server checks the same).
	const times = (list: string[], url: string) =>
		list.filter((c) => calendarKey(c) === calendarKey(url)).length;
	for (const calendar of calendars) {
		if (!isCalendarLink(calendar) && !savedCalendars.includes(calendar)) {
			out.push({ text: `The calendar “${calendar}” isn’t a link.`, at: weather('Calendars') });
			break;
		}
		if (times(calendars, calendar) > Math.max(1, times(savedCalendars, calendar))) {
			out.push({ text: `The calendar “${calendar}” is listed twice.`, at: weather('Calendars') });
			break;
		}
	}
	return out;
}

/** The custom range runs backwards (start after end). Compared as dates: the page writes
 * "…T00:00:00.000Z" and the server returns "…T00:00:00Z", which sort differently as text. */
export function datesBackwards(
	from: string | null | undefined,
	until: string | null | undefined
): boolean {
	if (!from || !until) return false;
	const a = Date.parse(from);
	const b = Date.parse(until);
	return !Number.isNaN(a) && !Number.isNaN(b) && a > b;
}

/** A full web address as typed, scheme included (nothing is added before checking). */
export const isFullWebAddress = (v: string) => isWebLink(v);

/** One calendar however its link is written: webcal:// is https://, and host names ignore case
 * (SettingsService.CalendarKey does the same). */
export const calendarKey = (url: string) =>
	url
		.replace(/^[Ww][Ee][Bb][Cc][Aa][Ll][Ss]?:\/\//, 'https://')
		.replace(
			/^([A-Za-z]+:\/\/)([^/?#]*)/,
			(_, scheme: string, host: string) => scheme.toLowerCase() + host.toLowerCase()
		);

/** A calendar link: https, http, webcal or webcals, with a host. */
export const isCalendarLink = (v: string) =>
	isFullWebAddress(v.replace(/^[Ww][Ee][Bb][Cc][Aa][Ll][Ss]?:\/\//, 'https://'));
