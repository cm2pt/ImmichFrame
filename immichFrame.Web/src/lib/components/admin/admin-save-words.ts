import type { GeneralSettings, ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import { accountDefaults, generalDefaults } from './admin-defaults';
import { countChanges, flatten, normalize, settingOf } from './admin-editor.svelte';
import { describeUnsavedChanges, settingLabel, valueLabel } from './admin-history';
import { cleanName, serverKey } from './admin-rules';
import { UNREACHABLE } from './admin-library.svelte';
import type { PutResult } from './admin-save.svelte';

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

/** A save the server answered but didn't take, and didn't say why. */
export const SERVER_COULD_NOT_SAVE = 'The ImmichFrame server couldn’t save this change.';

/**
 * What the save bar says when the server answers a save with an error: its own explanation
 * (a JSON `detail`) when it sent one; the setting it couldn't read (model binding); for a
 * gateway's 502, 503 or 504 (the server itself never answered) the same sentence as no answer at
 * all; anything else, that the server couldn't save it. (The bar already says "Not saved".)
 */
export function failedSaveMessage(status: number, data: unknown): string {
	const body =
		typeof data === 'object' && data
			? (data as { detail?: unknown; errors?: Record<string, unknown> })
			: {};
	if (typeof body.detail === 'string' && body.detail.trim()) return body.detail;
	const errors = body.errors ? Object.keys(body.errors) : [];
	const unreadable = (errors.find((k) => k.startsWith('$')) ?? errors[0])
		?.replace(/^\$\.?/, '')
		.replace(/\[\d+\]/g, '')
		.split('.')
		.at(-1);
	if (unreadable) return `“${settingLabel(unreadable)}” has a value the server can’t read.`;
	return status === 502 || status === 503 || status === 504 ? UNREACHABLE : SERVER_COULD_NOT_SAVE;
}

/**
 * A save the server answered with an error, for the save engine: said as failedSaveMessage
 * says, and final for a 400 (the server refused these settings; trying again won't help until
 * they change).
 */
export function failedPut(status: number, data: unknown): PutResult {
	return { kind: 'failed', final: status === 400, message: failedSaveMessage(status, data) };
}

// Moved to admin-rules (the editor counts changes with it too); kept importable from here.
export { pairAccounts } from './admin-rules';

/**
 * Whether saving `to` over `from` lets go of a key the server holds: an account's API key (for
 * the server it belongs to) that no account in `to` still has, or the weather key changed away
 * from a value it had. The server keeps only the keys it was last given, so nothing can bring the
 * old one back from this page: such a save has no Undo, and neither has any before it.
 * Compared as sets, not account by account, so a reorder, a rename or a removed duplicate never
 * counts as letting go. A key file is a path: changing it can be undone.
 */
export function letsGoOfKey(fromDoc: ServerSettings, toDoc: ServerSettings): boolean {
	const from: ServerSettings = JSON.parse(normalize(fromDoc));
	const to: ServerSettings = JSON.parse(normalize(toDoc));
	const weather = from.General?.weatherApiKey;
	if (weather && weather !== to.General?.weatherApiKey) return true;
	const keys = (s: ServerSettings) =>
		(s.Accounts ?? [])
			.filter((a) => !!a.apiKey)
			.map((a) => `${serverKey(a.immichServerUrl)} ${a.apiKey}`);
	const kept = new Set(keys(to));
	return keys(from).some((k) => !kept.has(k));
}

/**
 * What the alert before removing account `i` promises, by the same rule the save goes by
 * (letsGoOfKey): its key goes with it when no other account holds it, typed in this session
 * or saved before, and then there's no Undo; an account with a key file (or a key another
 * account shares) can be brought back.
 */
export function removeAccountMessage(
	saved: ServerAccountSettings[],
	accounts: ServerAccountSettings[],
	i: number,
	label: string
): string {
	const after = accounts.filter((_, j) => j !== i);
	// The account is named, not "it": an account is usually a person ("Grandma’s photos").
	return letsGoOfKey({ Accounts: saved }, { Accounts: after })
		? `${label}’s photos leave the frame. To add the account again, you’ll need its API key.`
		: `${label}’s photos leave the frame. You can undo this right after.`;
}

type Names = (accounts: ServerAccountSettings[]) => string[];

/** What a save says in its toast: one phrase when one covers it, else a count. */
export function saveWords(
	from: ServerSettings,
	to: ServerSettings,
	names: Names
): { text: string; weighty: boolean } {
	const keys = changedKeys(from, to);
	// Counted as the bar counts them ("2 changes not saved"): an address with its key is one
	// change, and so is an account added or removed.
	const count = countChanges(JSON.parse(normalize(from)), JSON.parse(normalize(to)));
	const toNames = names(to.Accounts ?? []);
	const fromNames = names(from.Accounts ?? []);
	// A key replaced is said as such (and it has no Undo: see letsGoOfKey).
	if (count === 1 && keys.every((k) => /(\.apiKey|\.apiKeyFile|weatherApiKey)$/.test(k))) {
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
	// The frame secret, in the words of the buttons that do it (Create Secret…, Create New
	// Secret…, Turn Off Secret…).
	if (keys.length === 1 && keys[0] === 'General.authenticationSecret')
		return {
			text: !to.General?.authenticationSecret
				? 'Frame secret turned off'
				: from.General?.authenticationSecret
					? 'Frame secret replaced'
					: 'Frame secret created',
			weighty: true
		};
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
		count > 1 || keys.some((k) => /^Accounts\.length$|authenticationSecret|adminPassword/.test(k));
	return {
		text: phrase ?? `${count} ${count === 1 ? 'change' : 'changes'}`,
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
	// Undoing "Weather turned on" turns it off again (a key replaced or removed has no Undo).
	if (field === 'weatherApiKey' && !to.General?.weatherApiKey) return 'Weather turned off';
	// Undoing Turn Off Secret… brings the secret back on, as History says it.
	if (field === 'authenticationSecret' && !from.General?.authenticationSecret)
		return 'Frame secret turned back on';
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

/**
 * What a redo says, from the settings it leaves (`from` → `to`): the undo's words without the
 * "back" ("Progress bar turned off", "Time format set to 14:30", "Grandma removed"), and
 * "Settings changed again" when more than one setting changed.
 */
export function redoWords(fromDoc: ServerSettings, toDoc: ServerSettings, names: Names): string {
	return undoWords(fromDoc, toDoc, names)
		.replace(/^Settings back to how they were$/, 'Settings changed again')
		.replace(/ is back$/, ' added again')
		.replace(/ turned back (on|off)$/, ' turned $1')
		.replace(/^Renamed back to /, 'Renamed to ')
		.replace(/ back to /, ' set to ')
		.replace(/ changed back$/, ' changed again');
}
