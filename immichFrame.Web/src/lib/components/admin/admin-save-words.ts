import type { GeneralSettings, ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import { accountDefaults, generalDefaults } from './admin-defaults';
import { flatten, normalize, settingOf } from './admin-editor.svelte';
import { describeUnsavedChanges, settingLabel, valueLabel } from './admin-history';
import { cleanName, nameKey } from './admin-rules';

// The words a save and an undo are announced with, worked out from the documents themselves
// (before and after), so they can be tested without a page.

/** "saved-key:…": a key the server holds, which the page only knows by its placeholder. */
export const SAVED_KEY = 'saved-key:';

/** The flat keys ("General.showClock", "Accounts.0.albums", "Accounts.length") that differ. */
export function changedKeys(from: ServerSettings, to: ServerSettings): string[] {
	// Compared as stored: an empty value is the same as none (null, '' and missing all mean the
	// server's default).
	const a = flatten(JSON.parse(normalize(from)));
	const b = flatten(JSON.parse(normalize(to)));
	return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
}

/**
 * Which account in `from` each account in `to` is (its index there, or -1 for a new one), so a
 * removal or a reorder isn't read as every later account changing: the same settings first, then
 * the same name, then (when nothing was added or removed) the place.
 */
export function pairAccounts(from: ServerAccountSettings[], to: ServerAccountSettings[]): number[] {
	const pair = to.map(() => -1);
	const used = new Set<number>();
	const take = (match: (a: ServerAccountSettings, b: ServerAccountSettings) => boolean) =>
		to.forEach((b, i) => {
			if (pair[i] >= 0) return;
			const j = from.findIndex((a, k) => !used.has(k) && match(a, b));
			if (j >= 0) {
				pair[i] = j;
				used.add(j);
			}
		});
	const id = (a: ServerAccountSettings) => JSON.stringify(a);
	take((a, b) => id(a) === id(b));
	take((a, b) => !!nameKey(a.name) && nameKey(a.name) === nameKey(b.name));
	if (from.length === to.length) take(() => true);
	return pair;
}

/**
 * Whether saving `to` over `from` lets go of a key: an account's API key or key file, or the
 * weather key, changed away from a value it had (replaced, cleared, switched, or its account
 * removed with an API key). The server keeps only the keys it was last given, so nothing can
 * bring the old one back from this page: such a save has no Undo, and neither has any before it.
 * (An account removed with a key file keeps its Undo: the file is still there.)
 */
export function letsGoOfKey(fromDoc: ServerSettings, toDoc: ServerSettings): boolean {
	const from: ServerSettings = JSON.parse(normalize(fromDoc));
	const to: ServerSettings = JSON.parse(normalize(toDoc));
	const weather = from.General?.weatherApiKey;
	if (weather && weather !== to.General?.weatherApiKey) return true;
	const before = from.Accounts ?? [];
	const after = to.Accounts ?? [];
	const pair = pairAccounts(before, after);
	const kept = new Set(pair);
	if (before.some((a, j) => !kept.has(j) && !!a.apiKey)) return true;
	return pair.some((j, i) => {
		if (j < 0) return false;
		const [a, b] = [before[j], after[i]];
		return (
			(!!a.apiKey && a.apiKey !== b.apiKey) || (!!a.apiKeyFile && a.apiKeyFile !== b.apiKeyFile)
		);
	});
}

type Names = (accounts: ServerAccountSettings[]) => string[];

/** What a save says in its toast: one phrase when one covers it, else a count. */
export function saveWords(
	from: ServerSettings,
	to: ServerSettings,
	names: Names
): { text: string; weighty: boolean } {
	const keys = changedKeys(from, to);
	const settings = new Set(keys.map(settingOf));
	const toNames = names(to.Accounts ?? []);
	const fromNames = names(from.Accounts ?? []);
	// A key replaced is said as such (and it has no Undo: see letsGoOfKey).
	if (settings.size === 1 && keys.every((k) => /(\.apiKey|\.apiKeyFile|weatherApiKey)$/.test(k))) {
		const m = /^Accounts\.(\d+)\./.exec(keys[0]);
		const whose = m && toNames.length > 1 ? `${toNames[Number(m[1])]}’s ` : '';
		const file = m ? to.Accounts?.[Number(m[1])]?.apiKeyFile : null;
		if (file && keys.some((k) => k.endsWith('.apiKeyFile')))
			return { text: whose ? `${whose}key file saved` : 'Key file saved', weighty: true };
		if (keys[0] === 'General.weatherApiKey')
			return {
				text: !to.General?.weatherApiKey
					? 'Weather turned off'
					: from.General?.weatherApiKey
						? 'Weather key replaced'
						: 'Weather turned on',
				weighty: true
			};
		return { text: `${whose}API key replaced`, weighty: true };
	}
	// A new server address with its key (a saved key only works for its own server): one change.
	const connection = /^Accounts\.(\d+)\.(immichServerUrl|apiKey|apiKeyFile)$/;
	const owners = new Set(keys.map((k) => connection.exec(k)?.[1] ?? 'other'));
	if (
		owners.size === 1 &&
		!owners.has('other') &&
		keys.some((k) => k.endsWith('.immichServerUrl')) &&
		keys.some((k) => /\.apiKey(File)?$/.test(k))
	) {
		const i = Number([...owners][0]);
		const what = 'server address and API key changed';
		return {
			text: toNames.length > 1 ? `${toNames[i]}’s ${what}` : `S${what.slice(1)}`,
			weighty: true
		};
	}
	const valueAt = (key: string): unknown => {
		const [scope, a, b] = key.split('.');
		if (scope === 'General') return (to.General as Record<string, unknown>)?.[a];
		return (to.Accounts?.[Number(a)] as Record<string, unknown> | undefined)?.[b];
	};
	const phrase = describeUnsavedChanges(
		keys,
		(from.Accounts ?? []).length,
		toNames,
		valueAt,
		fromNames
	);
	const weighty =
		settings.size > 1 ||
		keys.some((k) => /^Accounts\.length$|authenticationSecret|adminPassword/.test(k));
	return {
		text: phrase ?? `${settings.size} ${settings.size === 1 ? 'change' : 'changes'}`,
		weighty
	};
}

// The values an undo names ("Time format back to 14:30"); anything else is "changed back" (text,
// lists, addresses and secrets are never spelled out in a toast).
const named = new Set([
	'Interval',
	'TransitionDuration',
	'Layout',
	'Style',
	'ImageFill',
	'UnitSystem',
	'PrimaryColor',
	'SecondaryColor',
	'BaseFontSize',
	'SlideshowOrder',
	'ClockFormat',
	'ClockDateFormat',
	'PhotoDateFormat',
	'Language',
	'ImageLocationFormat',
	'RefreshAlbumPeopleInterval',
	'CalendarDaysAhead',
	'RenewImagesDuration',
	'ImagesFromDays',
	'Rating'
]);
const secret = /^(apiKey|apiKeyFile|weatherApiKey|authenticationSecret|adminPassword)$/;

function movementName(g: GeneralSettings | undefined): string {
	const zoom = g?.imageZoom ?? generalDefaults.imageZoom;
	const pan = g?.imagePan ?? generalDefaults.imagePan;
	return zoom && pan ? 'Zoom and Pan' : zoom ? 'Zoom' : pan ? 'Pan' : 'Still';
}

/** The account in `more` that `fewer` doesn't have (the one an undo brought back or took away). */
function oddOneOut(more: ServerAccountSettings[], fewer: ServerAccountSettings[]): number {
	const id = (a: ServerAccountSettings) => JSON.stringify(a);
	const left = fewer.map(id);
	const i = more.findIndex((a) => {
		const at = left.indexOf(id(a));
		if (at < 0) return true;
		left.splice(at, 1);
		return false;
	});
	return i < 0 ? more.length - 1 : i;
}

/**
 * What an undo says, from the settings it leaves (`from` → `to`): "Time format back to 14:30",
 * "Grandma is back", "Movement back to Zoom", "Progress bar turned back on", and "Settings back
 * to how they were" when more than one setting went back.
 */
export function undoWords(fromDoc: ServerSettings, toDoc: ServerSettings, names: Names): string {
	const from: ServerSettings = JSON.parse(normalize(fromDoc));
	const to: ServerSettings = JSON.parse(normalize(toDoc));
	const keys = changedKeys(from, to);
	const before = from.Accounts ?? [];
	const after = to.Accounts ?? [];
	const generic = 'Settings back to how they were';
	if (after.length === before.length + 1 && keys.every((k) => k.startsWith('Accounts.'))) {
		const i = oddOneOut(after, before);
		return `${names(after)[i]} is back`;
	}
	if (after.length === before.length - 1 && keys.every((k) => k.startsWith('Accounts.'))) {
		const i = oddOneOut(before, after);
		return `${names(before)[i]} removed`;
	}
	const settings = [...new Set(keys.map(settingOf))];
	if (settings.length !== 1) return generic;
	const m = /^(General|Accounts\.(\d+))\.(\w+)$/.exec(settings[0]);
	if (!m) return generic;
	const [, scope, index, field] = m;
	const account = index === undefined ? undefined : after[Number(index)];
	const target = (scope === 'General' ? to.General : account) as
		| Record<string, unknown>
		| undefined;
	const prefix = account && after.length > 1 ? `${names(after)[Number(index)]} › ` : '';
	if (field === 'movement') return `Movement back to ${movementName(to.General)}`;
	if (field === 'key' || secret.test(field))
		return `${prefix}${settingLabel(field === 'key' ? 'apiKey' : field)} changed back`;
	if (field === 'name') {
		const name = cleanName(account?.name);
		return name ? `Renamed back to ${name}` : `${prefix}Name changed back`;
	}
	if (field === 'taken') {
		if (account?.imagesFromDate || account?.imagesUntilDate) return `${prefix}Taken changed back`;
		return `${prefix}Taken back to ${valueLabel('ImagesFromDays', account?.imagesFromDays == null ? '(empty)' : String(account.imagesFromDays))}`;
	}
	const defaults = (scope === 'General' ? generalDefaults : accountDefaults) as Record<
		string,
		unknown
	>;
	const raw = target?.[field];
	const value = raw === null || raw === undefined || raw === '' ? defaults[field] : raw;
	const label = settingLabel(field);
	if (typeof value === 'boolean') return `${prefix}${label} turned back ${value ? 'on' : 'off'}`;
	const pascal = field[0].toUpperCase() + field.slice(1);
	if (named.has(pascal) && value !== undefined && value !== null && !Array.isArray(value)) {
		const shown = valueLabel(
			pascal,
			raw === null || raw === undefined || raw === '' ? '(empty)' : String(raw)
		);
		return `${prefix}${label} back to ${shown}`;
	}
	return `${prefix}${label} changed back`;
}
