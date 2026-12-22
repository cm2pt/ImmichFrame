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

// Only if the settings are still at the version this page loaded; the server answers 409 if not.
function ifUnchanged() {
	const headers: Record<string, string> = { ...authOpts().headers };
	if (settingsVersion) headers['If-Match'] = settingsVersion;
	return { headers };
}

export async function updateSettings(settings: ServerSettings) {
	const res = await api.updateAdminSettings(clean(settings), ifUnchanged());
	if (res.status === 200) settingsVersion = res.headers.get('ETag') ?? settingsVersion;
	return res;
}

export function testAccount(account: ServerAccountSettings) {
	return api.testAccount(account, authOpts());
}

export function getAccountLibrary(account: ServerAccountSettings) {
	return api.getAccountLibrary(account, authOpts());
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
	return api.countMatchingAssets(account, authOpts());
}

export function getScreens() {
	return api.getScreens(authOpts());
}

export function renameScreen(clientIdentifier: string, name: string | null) {
	return api.renameScreen({ name }, { clientIdentifier }, authOpts());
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

export async function restoreSettingsVersion(version: number) {
	const res = await api.restoreSettingsVersion(version, ifUnchanged());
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
export function getPreviewImageUrl(id: string): Promise<string | null> {
	return objectUrl(`/api/Admin/Preview/${encodeURIComponent(id)}/Image`);
}

async function objectUrl(path: string): Promise<string | null> {
	const res = await fetch(path, authOpts());
	return res.ok ? URL.createObjectURL(await res.blob()) : null;
}

// Thumbnails (faces, album covers) for the pickers. Each is fetched once per page load, at
// most six at a time so a long people list doesn't flood Immich, and kept as an object URL.
const thumbnails = new Map<string, Promise<string | null>>();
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

/** The address and key an account connects with: two accounts with the same one are the same
 * connection (library requests, connection checks and thumbnails are shared by it). */
export const connectionOf = (account: ServerAccountSettings) =>
	JSON.stringify([account.immichServerUrl ?? '', account.apiKey ?? '', account.apiKeyFile ?? '']);

// The server finds an account by its place in the SAVED settings, while the page numbers them
// as they are being edited (one removed or added shifts the rest). So the page's index is
// mapped to the saved one by the account's identity, and an unsaved account gets no image.
const identity = (account: ServerAccountSettings | undefined) =>
	account ? connectionOf(account) : null;
let savedAccounts: string[] = [];
let editedAccounts: () => ServerAccountSettings[] = () => [];

/** Whether the server holds an account with this address and key. */
export const isSavedConnection = (account: ServerAccountSettings) =>
	savedAccounts.includes(connectionOf(account));

/** After loading or saving: the accounts the server now holds. When they changed, forgets the
 * cached images, whose paths now point at other places (the ones on screen stay valid: they're
 * not revoked). A save that left the accounts as they were keeps them. */
export function setSavedAccounts(accounts: ServerAccountSettings[]) {
	const ids = accounts.map((a) => identity(a) ?? '');
	if (ids.length === savedAccounts.length && ids.every((id, i) => id === savedAccounts[i])) return;
	savedAccounts = ids;
	thumbnails.clear();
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

function cachedImage(path: string): Promise<string | null> {
	let url = thumbnails.get(path);
	if (!url) {
		url = inTurn(() => objectUrl(path)).catch(() => null);
		thumbnails.set(path, url);
	}
	return url;
}

/** An account's Immich profile picture as an object URL, or null when there's none (or it's
 * not saved yet). The index is the account's place on the page. */
export function getAvatarUrl(accountIndex: number): Promise<string | null> {
	const i = savedIndex(accountIndex);
	return i == null ? Promise.resolve(null) : cachedImage(`/api/Admin/Accounts/${i}/Avatar`);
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
				`/api/Admin/Accounts/${i}/${kind === 'person' ? 'People' : 'Assets'}/${encodeURIComponent(id)}/Thumbnail`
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

function dropEmpty<T extends Record<string, unknown>>(obj: T): T {
	const result: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(obj)) {
		if (value === null || value === undefined || value === '') continue;
		result[key] = value;
	}
	return result as T;
}
