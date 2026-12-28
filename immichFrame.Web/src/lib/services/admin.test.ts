import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settingsForExport } from '$lib/components/admin/settings-file';
import * as adminApi from './admin';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;
let created = 0;
let revoked: string[] = [];
beforeEach(() => {
	fetchMock = vi.fn(async () => new Response(new Blob(['img']), { status: 200 }));
	vi.stubGlobal('fetch', fetchMock);
	created = 0;
	revoked = [];
	vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++created}`);
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u: string) => void revoked.push(u));
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const family = { name: 'Family', immichServerUrl: 'http://a', apiKey: 'saved-key:1' };
const grandma = { name: 'Grandma', immichServerUrl: 'http://b', apiKey: 'saved-key:2' };

describe('account checks', () => {
	// REGRESSION: a key-file account was sent with "apiKey": null and the server refused the
	// request before reading the file (Q-F5).
	it('never sends an empty key', async () => {
		fetchMock.mockResolvedValue(json({ success: true }));
		await adminApi.testAccount({ immichServerUrl: 'http://a', apiKey: null, apiKeyFile: '/k' });
		await adminApi.getAccountLibrary({ immichServerUrl: 'http://a', apiKey: '', apiKeyFile: '/k' });
		await adminApi.countMatchingAssets({
			immichServerUrl: 'http://a',
			apiKey: null,
			apiKeyFile: '/k'
		});
		for (const [, init] of fetchMock.mock.calls) {
			const body = JSON.parse(String((init as RequestInit).body));
			expect(body).not.toHaveProperty('apiKey');
			expect(body.apiKeyFile).toBe('/k');
		}
	});

	// REGRESSION: a restored backup holds every unset setting as null, which the server refuses
	// for an on/off setting: Photos said the connection had failed until the page was reloaded.
	it('never sends a setting that isn’t set, as after restoring a backup', async () => {
		fetchMock.mockResolvedValue(json({ success: true }));
		const restored = {
			...settingsForExport({ General: {}, Accounts: [family] }).Accounts![0],
			apiKey: family.apiKey
		};
		expect(restored.showFavorites).toBe(null);
		await adminApi.testAccount(restored);
		await adminApi.getAccountLibrary(restored);
		await adminApi.countMatchingAssets(restored);
		expect(fetchMock).toHaveBeenCalledTimes(3);
		for (const [, init] of fetchMock.mock.calls)
			expect(JSON.parse(String((init as RequestInit).body))).toEqual(family);
	});
});

describe('thumbnails', () => {
	// REGRESSION: every save cleared the image cache without revoking its object URLs (a leak),
	// and fetched every face and cover again (D-F15).
	it('a save that keeps the accounts keeps their images', async () => {
		let edited = [family, grandma];
		adminApi.trackEditedAccounts(() => edited);
		adminApi.setSavedAccounts([family, grandma]);
		const first = await adminApi.getAvatarUrl(1);
		adminApi.setSavedAccounts([family, grandma]);
		expect(await adminApi.getAvatarUrl(1)).toBe(first);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(revoked).toEqual([]);

		// Family removed: Grandma moves to index 0 and keeps her picture, fetched from index 0
		// only if it wasn't cached; Family's pictures are revoked.
		const familyUrl = await adminApi.getAvatarUrl(0);
		edited = [grandma];
		adminApi.setSavedAccounts([grandma]);
		await Promise.resolve();
		expect(await adminApi.getAvatarUrl(0)).toBe(first);
		expect(revoked).toEqual([familyUrl]);
	});

	// REGRESSION: the server answers 204 when an account has no picture to show (none set, a
	// refused key, Immich unreachable); taking that empty answer as an image gave a broken <img>
	// in place of the monogram.
	it('no picture (204) is no image, and the monogram stays', async () => {
		const other = { name: 'Other', immichServerUrl: 'http://d', apiKey: 'saved-key:4' };
		fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
		adminApi.trackEditedAccounts(() => [other]);
		adminApi.setSavedAccounts([other]);
		expect(await adminApi.getAvatarUrl(0)).toBeNull();
		expect(created).toBe(0);
	});

	// REGRESSION: a just-added account showed its monogram until the page was reloaded: its
	// picture was asked for before the add was saved, and nothing asked again after.
	it('a save tells whoever asked that the account now has a picture to fetch', async () => {
		const added = { name: 'Rosa', immichServerUrl: 'http://e', apiKey: 'demo-key' };
		adminApi.trackEditedAccounts(() => [family, added]);
		adminApi.setSavedAccounts([family]);
		expect(await adminApi.getAvatarUrl(1)).toBeNull();

		const saved = vi.fn();
		const stop = adminApi.onSavedAccounts(saved);
		adminApi.setSavedAccounts([family, added]);
		expect(saved).toHaveBeenCalledTimes(1);
		expect(await adminApi.getAvatarUrl(1)).toMatch(/^blob:/);

		stop();
		adminApi.setSavedAccounts([family, added]);
		expect(saved).toHaveBeenCalledTimes(1);
	});

	it('an unsaved account gets no image', async () => {
		adminApi.trackEditedAccounts(() => [{ name: 'New', immichServerUrl: 'http://c', apiKey: 'k' }]);
		adminApi.setSavedAccounts([family]);
		expect(await adminApi.getAvatarUrl(0)).toBeNull();
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('saving the settings', () => {
	const ok = () => json({ warnings: [] });

	// REGRESSION: a change saved as the page was reloaded or closed never arrived: the request
	// died with the page.
	it('outlives the page, and still says which version it was made from', async () => {
		fetchMock.mockResolvedValue(
			new Response('{}', {
				status: 200,
				headers: { ETag: '"7"', 'Content-Type': 'application/json' }
			})
		);
		await adminApi.getSettings();
		fetchMock.mockResolvedValue(ok());
		await adminApi.updateSettings({ General: { showClock: false }, Accounts: [] });
		const [, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
		expect(init.keepalive).toBe(true);
		expect(new Headers(init.headers).get('If-Match')).toBe('"7"');
	});

	// REGRESSION: a restore from History carried no version, so it replaced what another device had
	// saved since; and the page's own version stayed the old one until it was loaded again.
	it('a restore says which version it was made from, and takes the one it made', async () => {
		const answer = (etag: string) => () =>
			new Response('{}', {
				status: 200,
				headers: { ETag: etag, 'Content-Type': 'application/json' }
			});
		const ifMatch = () =>
			new Headers((fetchMock.mock.calls.at(-1)![1] as RequestInit).headers).get('If-Match');
		fetchMock.mockImplementation(async () => answer('"7"')());
		await adminApi.getSettings();
		fetchMock.mockImplementation(async () => answer('"8"')());
		await adminApi.restoreSettingsVersion(3);
		expect(ifMatch()).toBe('"7"');
		expect(adminApi.settingsVersionNow()).toBe('"8"');
		await adminApi.restoreSettingsVersion(3, '"9"');
		expect(ifMatch()).toBe('"9"');
		await adminApi.restoreSettingsVersion(3, true);
		expect(ifMatch()).toBeNull();
	});

	it('a document too big to outlive the page is sent as usual', async () => {
		fetchMock.mockResolvedValue(ok());
		const albums = Array.from(
			{ length: 2000 },
			(_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`
		);
		await adminApi.updateSettings({
			General: {},
			Accounts: [{ name: 'Family', immichServerUrl: 'http://a', apiKey: 'k', albums }]
		});
		const [, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
		expect(init.keepalive).toBe(false);
	});
});
