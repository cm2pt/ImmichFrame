import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import { accountSecrets, generalSecrets } from './admin-defaults';
import { settingLabel } from './admin-history';
import { isIsoDate, nameKey, serverKey } from './admin-rules';
import { SAVED_KEY } from './admin-save-words';

type Kind = 'boolean' | 'number' | 'string' | 'array';

/**
 * Every setting the frame has, with the kind of value it takes. This, not the current or default
 * values (which leave out what's unset), decides what a settings file may contain.
 */
const generalKinds: Record<string, Kind> = {
	downloadImages: 'boolean',
	language: 'string',
	imageLocationFormat: 'string',
	photoDateFormat: 'string',
	interval: 'number',
	transitionDuration: 'number',
	showClock: 'boolean',
	clockFormat: 'string',
	clockDateFormat: 'string',
	showProgressBar: 'boolean',
	showPhotoDate: 'boolean',
	showImageDesc: 'boolean',
	showPeopleDesc: 'boolean',
	showPeopleAge: 'boolean',
	showTagsDesc: 'boolean',
	showAlbumName: 'boolean',
	showImageLocation: 'boolean',
	primaryColor: 'string',
	secondaryColor: 'string',
	style: 'string',
	baseFontSize: 'string',
	showWeatherDescription: 'boolean',
	weatherIconUrl: 'string',
	imageZoom: 'boolean',
	imagePan: 'boolean',
	imageFill: 'boolean',
	useFullResolution: 'boolean',
	playAudio: 'boolean',
	layout: 'string',
	renewImagesDuration: 'number',
	webcalendars: 'array',
	calendarDaysAhead: 'number',
	slideshowOrder: 'string',
	refreshAlbumPeopleInterval: 'number',
	weatherApiKey: 'string',
	unitSystem: 'string',
	weatherLatLong: 'string',
	webhook: 'string',
	authenticationSecret: 'string',
	adminPassword: 'string'
};

const accountKinds: Record<string, Kind> = {
	name: 'string',
	immichServerUrl: 'string',
	apiKey: 'string',
	apiKeyFile: 'string',
	showMemories: 'boolean',
	showOnThisDayMemories: 'boolean',
	showBirthdayMemories: 'boolean',
	showFavorites: 'boolean',
	showAssetsInAlbums: 'boolean',
	showArchived: 'boolean',
	showVideos: 'boolean',
	imagesFromDays: 'number',
	imagesFromDate: 'string',
	imagesUntilDate: 'string',
	albums: 'array',
	excludedAlbums: 'array',
	people: 'array',
	tags: 'array',
	excludedPeople: 'array',
	excludedTags: 'array',
	rating: 'number'
};

const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idLists = ['albums', 'excludedAlbums', 'people', 'excludedPeople'];

/** A file that can't be loaded, with what's wrong with it in the page's words. */
export class SettingsFileError extends Error {}

const kindOf = (v: unknown) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);
const isObject = (v: unknown): v is Record<string, unknown> => kindOf(v) === 'object';

/** Only known settings, each with the right kind of value; unknown names are dropped. */
function clean(
	section: Record<string, unknown>,
	kinds: Record<string, Kind>,
	what: string
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(section)) {
		const kind = kinds[key];
		if (!kind) continue;
		if (value !== null && value !== undefined) {
			const wrong = (detail = 'has the wrong kind of value') =>
				new SettingsFileError(`${what}: “${settingLabel(key)}” ${detail}.`);
			if (kindOf(value) !== kind) throw wrong();
			if (kind === 'array' && !(value as unknown[]).every((v) => typeof v === 'string'))
				throw wrong();
			if (idLists.includes(key) && !(value as string[]).every((id) => guid.test(id)))
				throw wrong('has an ID that isn’t an Immich ID');
			if ((key === 'imagesFromDate' || key === 'imagesUntilDate') && !isIsoDate(value as string))
				throw wrong('isn’t a date');
		}
		out[key] = value;
	}
	return out;
}

/** Every setting, unset ones as null, so loading the file back restores exactly this. */
function complete(
	section: Record<string, unknown> | undefined,
	kinds: Record<string, Kind>,
	secrets: readonly string[]
) {
	return Object.fromEntries(
		Object.keys(kinds)
			.filter((key) => !secrets.includes(key))
			.map((key) => [key, section?.[key] ?? null])
	);
}

/** Which key an account has, as the server names it ("saved-key:…"): never the key itself. */
const keyName = ({ apiKey }: ServerAccountSettings) =>
	apiKey?.startsWith(SAVED_KEY) ? apiKey : undefined;

/** What Export writes: every saved setting, unset ones as null, without secrets. Only which key
 * each account had stays in, so that it gets that one back. */
export function settingsForExport(saved: ServerSettings): ServerSettings {
	return {
		General: complete(saved.General as Record<string, unknown>, generalKinds, generalSecrets),
		Accounts: (saved.Accounts ?? []).map((a) => ({
			...complete(a as Record<string, unknown>, accountKinds, accountSecrets),
			apiKey: keyName(a)
		}))
	};
}

/**
 * A settings download has no secrets (API keys, the frame secret, the admin password). When a
 * file is loaded back, each account takes its key from the matching current account:
 *
 * 1. the one with the same key on the same server, if the file says which key it was,
 * 2. else the same name and server address (unique),
 * 3. else the account at the same position, if it's on the same server,
 * 4. else the only current account on that server.
 *
 * By 3 and 4 a file that says it was another key only gets a renewed one: that of the only
 * account on its server, and not of one with another name.
 *
 * Several accounts on one Immich server (one per family member) are the usual setup, so the
 * server address alone never decides between them: an ambiguous account gets no key, and the
 * page asks for one, rather than a key that shows someone else's photos.
 */
export function matchSavedAccounts(
	accounts: ServerAccountSettings[],
	saved: ServerAccountSettings[]
): (ServerAccountSettings | undefined)[] {
	// Each saved account is matched at most once, claimed in that order of confidence: a key
	// matched twice would let one account show another's photos.
	const claimed = new Set<number>();
	const matches: (number | undefined)[] = accounts.map(() => undefined);
	const onServer = (list: ServerAccountSettings[], i: number) =>
		list.flatMap((a, j) =>
			serverKey(a.immichServerUrl) === serverKey(accounts[i].immichServerUrl) ? [j] : []
		);
	const sameServer = (i: number, j: number) => onServer(saved, i).includes(j);
	const someoneElse = (i: number, j: number) => {
		const key = keyName(accounts[i]);
		if (!key || key === saved[j].apiKey) return false;
		return (
			onServer(saved, i).length > 1 ||
			onServer(accounts, i).length > 1 ||
			!!(nameKey(accounts[i].name) && nameKey(saved[j].name))
		);
	};
	const claim = (i: number, j: number | undefined) => {
		if (j === undefined || claimed.has(j) || matches[i] !== undefined) return;
		matches[i] = j;
		claimed.add(j);
	};
	accounts.forEach((account, i) => {
		const key = keyName(account);
		if (key)
			claim(
				i,
				onServer(saved, i).find((j) => saved[j].apiKey === key && !claimed.has(j))
			);
	});
	accounts.forEach((account, i) => {
		// Names compare as everywhere else (NFKC, invisible characters dropped, case ignored).
		const name = nameKey(account.name);
		if (!name) return;
		const named = onServer(saved, i).filter((j) => nameKey(saved[j].name) === name);
		if (named.length === 1) claim(i, named[0]);
	});
	accounts.forEach((_, i) => {
		if (sameServer(i, i) && !someoneElse(i, i)) claim(i, i);
	});
	// Only when that server has a single saved account at all: "the one left over" is a guess
	// (a new account could take a removed one's key).
	accounts.forEach((_, i) => {
		const [only, another] = onServer(saved, i);
		if (only !== undefined && another === undefined && !someoneElse(i, only)) claim(i, only);
	});
	return matches.map((j) => (j === undefined ? undefined : saved[j]));
}

/** The saved accounts a set of accounts leaves out (their photos leave the frame). */
export function removedAccounts(
	accounts: ServerAccountSettings[],
	saved: ServerAccountSettings[]
): ServerAccountSettings[] {
	const kept = new Set(matchSavedAccounts(accounts, saved));
	return saved.filter((a) => !kept.has(a));
}

/**
 * What loading a parsed settings file gives, with the current secrets put back. What the file
 * names replaces the current value; what it leaves out stays as it is (an export names every
 * setting, so it restores exactly; a hand-made file changes only what it lists). That holds for
 * the General section and for each account, which is laid over the account it matches.
 */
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

	const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
	const savedAccounts = saved.Accounts ?? [];
	const general = parsed.General ? clean(parsed.General, generalKinds, 'General') : {};
	// A file never sets the admin password or the frame secret (an export never holds them, and
	// restoring promises not to change them): who can sign in and which screens can show photos
	// stay as they are.
	delete general.adminPassword;
	delete general.authenticationSecret;
	const fileAccounts = parsed.Accounts
		? (parsed.Accounts as Record<string, unknown>[]).map(
				(raw, i) =>
					clean(
						raw,
						accountKinds,
						// Named as the file names it ("Family: …"), else by position.
						typeof raw.name === 'string' && nameKey(raw.name) ? raw.name.trim() : `Account ${i + 1}`
					) as ServerAccountSettings
			)
		: [];
	const fileMatches = matchSavedAccounts(fileAccounts, savedAccounts);
	const restored: ServerSettings = {
		General: { ...copy(saved.General ?? {}), ...general },
		Accounts: parsed.Accounts
			? fileAccounts.map((account, i) => {
					const match = fileMatches[i];
					const base = match ? (copy(match) as Record<string, unknown>) : {};
					// A key comes only through the matching rules below, never by laying over.
					for (const key of accountSecrets) delete base[key];
					const merged = { ...base, ...account } as ServerAccountSettings;
					if (keyName(merged)) delete merged.apiKey;
					// One or the other: a file naming a key file uses it, not a key it also carries.
					if (merged.apiKeyFile && merged.apiKey) delete merged.apiKey;
					return merged;
				})
			: copy(savedAccounts)
	};

	const g = restored.General as Record<string, unknown>;
	for (const key of generalSecrets) {
		if (!g[key]) g[key] = (saved.General as Record<string, unknown> | undefined)?.[key];
	}
	(restored.Accounts ?? []).forEach((account, i) => {
		if (account.apiKeyFile) return;
		const match = parsed.Accounts ? fileMatches[i] : savedAccounts[i];
		if (!match) return;
		const a = account as Record<string, unknown>;
		for (const key of accountSecrets) {
			if (!a[key]) a[key] = (match as Record<string, unknown>)[key];
		}
	});
	return restored;
}
