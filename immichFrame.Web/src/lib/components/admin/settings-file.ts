import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import { accountDefaults, accountSecrets, generalDefaults, generalSecrets } from './admin-defaults';

/**
 * A settings download has no secrets (API keys, the frame secret, the admin password). When a
 * file is loaded back, each account takes its key from the matching current account:
 *
 * 1. the same name and server address (unique),
 * 2. else the account at the same position, if it's on the same server,
 * 3. else the only current account on that server.
 *
 * Several accounts on one Immich server (one per family member) are the usual setup, so the
 * server address alone never decides between them: an ambiguous account gets no key, and the
 * page asks for one, rather than a key that shows someone else's photos.
 */
export function matchSavedAccount(
	account: ServerAccountSettings,
	index: number,
	saved: ServerAccountSettings[]
): ServerAccountSettings | undefined {
	const sameServer = saved.filter((a) => a.immichServerUrl === account.immichServerUrl);
	const name = account.name?.trim();
	if (name) {
		const named = sameServer.filter((a) => a.name?.trim() === name);
		if (named.length === 1) return named[0];
	}
	if (saved[index] && saved[index].immichServerUrl === account.immichServerUrl) return saved[index];
	return sameServer.length === 1 ? sameServer[0] : undefined;
}

/**
 * What loading a parsed settings file gives, with the current secrets put back. A section the
 * file leaves out stays as it is now, instead of being emptied, and a General section with only
 * some settings changes only those.
 */
/** A file that can't be loaded, with what's wrong with it in the page's words. */
export class SettingsFileError extends Error {}

const kind = (v: unknown) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);
const isObject = (v: unknown): v is Record<string, unknown> => kind(v) === 'object';

/**
 * Only settings the frame knows, each with the kind of value it takes (a number, a switch, a
 * list…), judged against the current settings and the defaults. Unknown names are dropped; a
 * known one with the wrong kind of value makes the file unloadable, rather than a Save that the
 * server refuses with no way to fix it.
 */
function clean(
	section: Record<string, unknown>,
	references: Record<string, unknown>[],
	extra: string[],
	what: string
): Record<string, unknown> {
	const known = new Set([...references.flatMap((r) => Object.keys(r)), ...extra]);
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(section)) {
		if (!known.has(key)) continue;
		const reference = references.map((r) => r[key]).find((v) => v !== null && v !== undefined);
		if (value !== null && reference !== undefined && kind(value) !== kind(reference))
			throw new SettingsFileError(`${what}: “${key}” has the wrong kind of value.`);
		out[key] = value;
	}
	return out;
}

export function settingsFromFile(parsed: unknown, saved: ServerSettings): ServerSettings {
	if (!isObject(parsed))
		throw new SettingsFileError('That file isn’t an ImmichFrame settings download.');
	if (parsed.General === undefined && parsed.Accounts === undefined)
		throw new SettingsFileError('That file isn’t an ImmichFrame settings download.');
	if (parsed.General !== undefined && !isObject(parsed.General))
		throw new SettingsFileError('That file’s General section isn’t a list of settings.');
	if (
		parsed.Accounts !== undefined &&
		(!Array.isArray(parsed.Accounts) || !parsed.Accounts.every(isObject))
	)
		throw new SettingsFileError('That file’s Accounts section isn’t a list of accounts.');
	const savedAccounts = (saved.Accounts ?? []) as Record<string, unknown>[];
	const file: Partial<ServerSettings> = {
		General: parsed.General
			? clean(
					parsed.General as Record<string, unknown>,
					[saved.General ?? {}, generalDefaults],
					[],
					'General'
				)
			: undefined,
		Accounts: parsed.Accounts
			? (parsed.Accounts as Record<string, unknown>[]).map((a, i) =>
					clean(
						a,
						[...savedAccounts, accountDefaults as Record<string, unknown>],
						[
							'name',
							'immichServerUrl',
							'apiKey',
							'apiKeyFile',
							'imagesFromDays',
							'imagesFromDate',
							'imagesUntilDate',
							'rating'
						],
						`Account ${i + 1}`
					)
				)
			: undefined
	};
	const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
	const restored: ServerSettings = {
		// Settings the file names replace the current ones; the rest stay (an export names them
		// all, so it restores everything; a hand-made file changes only what it lists).
		General: { ...copy(saved.General ?? {}), ...(file.General ?? {}) },
		Accounts: file.Accounts ? copy(file.Accounts) : copy(saved.Accounts ?? [])
	};
	const general = restored.General as Record<string, unknown>;
	for (const key of generalSecrets) {
		if (!general[key]) general[key] = (saved.General as Record<string, unknown> | undefined)?.[key];
	}
	(restored.Accounts ?? []).forEach((account, i) => {
		if (account.apiKeyFile) return;
		const match = matchSavedAccount(account, i, saved.Accounts ?? []);
		if (!match) return;
		const a = account as Record<string, unknown>;
		for (const key of accountSecrets) {
			if (!a[key]) a[key] = (match as Record<string, unknown>)[key];
		}
	});
	return restored;
}
