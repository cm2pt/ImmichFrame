import type { ServerSettings } from '$lib/immichFrameApi';
import { clearFormatDrafts } from './format-presets';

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
	 * controls store more than one key (Movement sets zoom and pan), and count once. */
	changeCount = $derived(
		this.changedKeys.map(settingOf).filter((k, i, all) => all.indexOf(k) === i).length
	);

	/** Accounts whose custom dates run backwards (start after end): the frame would show
	 * nothing, so they block saving until fixed. */
	badRanges = $derived(
		(this.settings.Accounts ?? []).flatMap((a, i) =>
			a.imagesFromDate && a.imagesUntilDate && a.imagesFromDate > a.imagesUntilDate ? [i] : []
		)
	);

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

// Empty values mean "server default", the same as a missing key (see services/admin.ts clean).
function normalize(settings: ServerSettings): string {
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
function flatten(settings: ServerSettings): Record<string, string> {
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
