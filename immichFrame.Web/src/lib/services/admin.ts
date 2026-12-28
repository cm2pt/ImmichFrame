import { get } from 'svelte/store';
import * as api from '$lib/immichFrameApi';
import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import { adminPasswordStore } from '$lib/stores/admin.store';

// Every admin endpoint authenticates with the dedicated admin password rather
// than the client auth secret that $lib/index installs globally, so these calls
// carry their own header instead of going through the shared defaults.
function authOpts() {
	return { headers: { Authorization: 'Bearer ' + get(adminPasswordStore) } };
}

export function getStatus() {
	return api.getAdminStatus();
}

// Anonymous on purpose — this is the only way into a fresh install. The server
// refuses it once an admin password exists.
export function setup(adminPassword: string) {
	return api.setupAdmin({ adminPassword });
}

// The version of the settings this page loaded (the server's ETag). Each save sends it back, so
// a page left open can't quietly save over newer settings from another device: the server
// answers 409 instead.
let settingsVersion: string | null = null;

/** The version edits were made from, and putting it back (edits kept through a sign-in). */
export const settingsVersionNow = () => settingsVersion;
export function useSettingsVersion(version: string | null) {
	settingsVersion = version;
}

export async function getSettings() {
	const res = await api.getAdminSettings(authOpts());
	if (res.status === 200) settingsVersion = res.headers.get('ETag');
	return res;
}

/** What the server holds now and its version, without taking that version as the page's: after
 * "changed somewhere else", only a save of edits merged into it is based on it. */
export async function peekSettings(): Promise<{
	settings: ServerSettings;
	version: string | null;
} | null> {
	const res = await api.getAdminSettings(authOpts());
	return res.status === 200 ? { settings: res.data, version: res.headers.get('ETag') } : null;
}

// The most a request may carry and still outlive the page (fetch's keepalive limit is 64 KiB for
// everything in flight; a little is left for the rest).
const KEEPALIVE_BYTES = 60_000;

/** Whether a save of these settings can be sent as a request that outlives the page. */
export function fitsKeepalive(settings: ServerSettings): boolean {
	return new TextEncoder().encode(JSON.stringify(clean(settings))).length < KEEPALIVE_BYTES;
}

/**
 * `basedOn`: false checks the version this page loaded or last saved; a version (the server's,
 * which the edits were merged into) checks that one instead; true goes over whatever the server
 * has (after the person chose to, when its version couldn't be read).
 */
function basedOnHeaders(basedOn: boolean | string): Record<string, string> {
	const version = typeof basedOn === 'string' ? basedOn : basedOn ? null : settingsVersion;
	return { ...authOpts().headers, ...(version ? { 'If-Match': version } : {}) };
}

/**
 * `basedOn`: see basedOnHeaders. The request is kept alive, so a save sent as the page is
 * reloaded or closed still arrives (a document too big for that is sent as usual).
 */
export async function updateSettings(settings: ServerSettings, basedOn: boolean | string = false) {
	const headers = basedOnHeaders(basedOn);
	const body = clean(settings);
	const res = await api.updateAdminSettings(body, { headers, keepalive: fitsKeepalive(settings) });
	if (res.status === 200) settingsVersion = res.headers.get('ETag') ?? settingsVersion;
	return res;
}

// An account sent for a check carries only what it has: a missing key is absent, never null
// (with a key file the server reads the key from it).
export function testAccount(account: ServerAccountSettings) {
	return api.testAccount(dropEmpty(account), authOpts());
}

export function getAccountLibrary(account: ServerAccountSettings) {
	return api.getAccountLibrary(dropEmpty(account), authOpts());
}

/** Places matching a name, to choose the weather location by name. */
export function searchWeatherPlaces(request: {
	apiKey: string;
	query: string;
	language?: string | null;
}) {
	return api.searchWeatherPlaces(request, authOpts());
}

/** The place name the frame will show for a weather location. */
export function getWeatherPlace(request: {
	apiKey: string;
	latLong: string;
	language?: string | null;
}) {
	return api.getWeatherPlace(request, authOpts());
}

/** How many photos these (possibly unsaved) settings draw from, memories aside. */
export function countMatchingAssets(account: ServerAccountSettings) {
	return api.countMatchingAssets(dropEmpty(account), authOpts());
}

export function getScreens() {
	return api.getScreens(authOpts());
}

export function renameScreen(clientIdentifier: string, name: string | null) {
	return api.renameScreen({ name }, { clientIdentifier }, authOpts());
}

/** Loads a calendar link as the frame would: whether it works, its name, its upcoming events. */
export function checkCalendar(url: string, daysAhead: number) {
	return api.checkCalendar({ url, daysAhead }, authOpts());
}

export function forgetScreen(clientIdentifier: string) {
	return api.forgetScreen({ clientIdentifier }, authOpts());
}

export function getRejectedScreens() {
	return api.getRejectedScreens(authOpts());
}

export function dismissRejectedScreen(clientIdentifier: string) {
	return api.dismissRejectedScreen({ clientIdentifier }, authOpts());
}

export function getSettingsHistory() {
	return api.getSettingsHistory(authOpts());
}

/** Deletes every earlier version, with the keys and passwords in it. */
export async function clearSettingsHistory() {
	const res = await api.clearSettingsHistory(authOpts());
	if (res.status !== 204) throw new Error();
}

/** Makes an earlier version current again. `basedOn`: see basedOnHeaders. */
export async function restoreSettingsVersion(version: number, basedOn: boolean | string = false) {
	const res = await api.restoreSettingsVersion(version, { headers: basedOnHeaders(basedOn) });
	if (res.status === 200) settingsVersion = res.headers.get('ETag') ?? settingsVersion;
	return res;
}

export function getAdminInfo() {
	return api.getAdminInfo(authOpts());
}

export function getPreview(count: number) {
	return api.getAdminPreview({ count }, authOpts());
}

/** The preview image as an object URL; the caller revokes it. */
export async function getPreviewImageUrl(id: string): Promise<string | null> {
	const res = await fetch(`/api/Admin/Preview/${encodeURIComponent(id)}/Image`, authOpts());
	return res.ok ? URL.createObjectURL(await res.blob()) : null;
}

// Thumbnails (faces, album covers) for the pickers. Each is fetched once per page load, at
// most six at a time so a long people list doesn't flood Immich, and kept as an object URL.
// Keyed by the account it came from (not its place in the list), so a save that moves accounts
// keeps them; an account that's gone takes its images with it (revoked).
const thumbnails = new Map<string, { account: string; url: Promise<string | null> }>();
const waiting: (() => void)[] = [];
let inFlight = 0;

async function inTurn<T>(task: () => Promise<T>): Promise<T> {
	// A finishing task hands its slot straight to the next in line, so a newcomer can't slip in
	// between and make seven.
	if (inFlight >= 6) await new Promise<void>((resolve) => waiting.push(resolve));
	else inFlight++;
	try {
		return await task();
	} finally {
		const next = waiting.shift();
		if (next) next();
		else inFlight--;
	}
}

export type ThumbnailKind = 'person' | 'asset';

// The server finds an account by its place in the SAVED settings, while the page numbers them
// as they are being edited (one removed or added shifts the rest). So the page's index is
// mapped to the saved one by the account's identity, and an unsaved account gets no image.
const identity = (account: ServerAccountSettings | undefined) =>
	account
		? [account.immichServerUrl ?? '', account.apiKey ?? '', account.apiKeyFile ?? ''].join('\n')
		: null;
let savedAccounts: string[] = [];
let editedAccounts: () => ServerAccountSettings[] = () => [];
const savedListeners = new Set<() => void>();

/** After loading or saving: the accounts the server now holds. Images of accounts that are no
 * longer saved are dropped and their object URLs revoked; the others stay cached. */
export function setSavedAccounts(accounts: ServerAccountSettings[]) {
	savedAccounts = accounts.map((a) => identity(a) ?? '');
	for (const [key, entry] of thumbnails) {
		if (savedAccounts.includes(entry.account)) continue;
		thumbnails.delete(key);
		entry.url.then((url) => url && URL.revokeObjectURL(url));
	}
	for (const listener of savedListeners) listener();
}

/** Calls `listener` whenever the saved accounts change, so a picture asked for while its account
 * was still unsaved can be asked for again. Returns the function that stops it. */
export function onSavedAccounts(listener: () => void): () => void {
	savedListeners.add(listener);
	return () => savedListeners.delete(listener);
}

/** The accounts as the page is editing them, so an edited index can be mapped. */
export function trackEditedAccounts(accounts: () => ServerAccountSettings[]) {
	editedAccounts = accounts;
}

function savedIndex(editedIndex: number): number | null {
	const id = identity(editedAccounts()[editedIndex]);
	const i = id == null ? -1 : savedAccounts.indexOf(id);
	return i >= 0 ? i : null;
}

/** An image of the saved account at `index`, fetched once: `what` is its path under the account. */
function cachedImage(index: number, what: string): Promise<string | null> {
	const account = savedAccounts[index];
	const key = `${account}\n${what}`;
	let entry = thumbnails.get(key);
	if (!entry) {
		const url = inTurn(async () => {
			const res = await fetch(`/api/Admin/Accounts/${index}/${what}`, authOpts());
			// 204: there's no picture to show (the monogram stays).
			return res.status === 200 ? URL.createObjectURL(await res.blob()) : null;
		}).catch(() => null);
		entry = { account, url };
		thumbnails.set(key, entry);
	}
	return entry.url;
}

/** An account's Immich profile picture as an object URL, or null when there's none (or it's
 * not saved yet). The index is the account's place on the page. */
export function getAvatarUrl(accountIndex: number): Promise<string | null> {
	const i = savedIndex(accountIndex);
	return i == null ? Promise.resolve(null) : cachedImage(i, 'Avatar');
}

/** An account's face or asset thumbnail as an object URL, or null when Immich has none. */
export function getThumbnailUrl(
	accountIndex: number,
	kind: ThumbnailKind,
	id: string
): Promise<string | null> {
	const i = savedIndex(accountIndex);
	return i == null
		? Promise.resolve(null)
		: cachedImage(
				i,
				`${kind === 'person' ? 'People' : 'Assets'}/${encodeURIComponent(id)}/Thumbnail`
			);
}

// Drop empty values so the server falls back to its defaults instead of
// receiving empty strings / nulls for unset fields. The PUT replaces the whole
// document, so an omitted key deserialises to the C# default.
function clean(settings: ServerSettings): ServerSettings {
	return {
		General: dropEmpty(settings.General ?? {}),
		Accounts: (settings.Accounts ?? []).map((account) => dropEmpty(account))
	};
}

export function dropEmpty<T extends object>(obj: T): T {
	const result: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(obj)) {
		if (value === null || value === undefined || value === '') continue;
		result[key] = value;
	}
	return result as T;
}
