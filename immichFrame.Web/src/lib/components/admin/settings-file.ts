import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import { accountSecrets, generalSecrets } from './admin-defaults';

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
export function settingsFromFile(parsed: unknown, saved: ServerSettings): ServerSettings {
	if (typeof parsed !== 'object' || parsed === null) throw new Error('not a settings file');
	const file = parsed as Partial<ServerSettings>;
	if (!file.General && !file.Accounts) throw new Error('not a settings file');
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
