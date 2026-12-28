import { describe, expect, it } from 'vitest';
import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
import { keepMineWords, mergeSettings } from './settings-merge';

const family: ServerAccountSettings = {
	name: 'Family',
	immichServerUrl: 'http://family.test',
	apiKey: 'saved-key:aa'
};
const grandma: ServerAccountSettings = {
	name: 'Grandma',
	immichServerUrl: 'http://grandma.test',
	apiKey: 'saved-key:bb'
};
const doc = (
	general: object,
	accounts: ServerAccountSettings[] = [family, grandma]
): ServerSettings => ({
	General: general,
	Accounts: accounts
});

describe('mergeSettings', () => {
	// REGRESSION: Keep Mine force-saved this page's whole document, so the other device's change
	// to a setting this page never touched (Progress bar) was silently undone.
	it('keeps their changes to settings this page didn’t touch', () => {
		const base = doc({ showProgressBar: true, imageFill: false });
		const mine = doc({ showProgressBar: true, imageFill: true });
		const theirs = doc({ showProgressBar: false, imageFill: false });
		const merge = mergeSettings(base, mine, theirs);
		expect(merge.settings.General).toEqual({ showProgressBar: false, imageFill: true });
		expect(merge.both).toEqual([]);
		expect(merge.keptTheirs).toBe(true);
	});

	it('mine wins where both changed the same setting, and says which', () => {
		const base = doc({ interval: 10, showClock: true });
		const mine = doc({ interval: 20, showClock: true });
		const theirs = doc({ interval: 30, showClock: false });
		const merge = mergeSettings(base, mine, theirs);
		expect(merge.settings.General).toEqual({ interval: 20, showClock: false });
		expect(merge.both).toEqual(['Time on each photo']);
	});

	it('the same change made on both sides isn’t a clash', () => {
		const merge = mergeSettings(
			doc({ interval: 10 }),
			doc({ interval: 20 }),
			doc({ interval: 20 })
		);
		expect(merge.both).toEqual([]);
		expect(merge.keptTheirs).toBe(false);
	});

	it('a setting cleared on one side (back to its default) is a change like any other', () => {
		const merge = mergeSettings(
			doc({ webhook: 'http://hook.test', interval: 10 }),
			doc({ webhook: 'http://hook.test', interval: 12 }),
			doc({ webhook: '', interval: 10 })
		);
		expect(merge.settings.General).toEqual({ interval: 12 });
	});

	it('Movement’s zoom and pan go together', () => {
		const base = doc({ imageZoom: true, imagePan: false });
		const mine = doc({ imageZoom: false, imagePan: false });
		const theirs = doc({ imageZoom: true, imagePan: true });
		const merge = mergeSettings(base, mine, theirs);
		expect(merge.settings.General).toEqual({ imageZoom: false, imagePan: false });
		expect(merge.both).toEqual(['Movement']);
	});

	it('merges an account’s settings field by field, naming the account when there are several', () => {
		const base = doc({}, [{ ...family, albums: ['a1'] }, grandma]);
		const mine = doc({}, [
			{ ...family, albums: ['a1', 'a2'] },
			{ ...grandma, rating: 3 }
		]);
		const theirs = doc({}, [
			{ ...family, albums: ['a1'], showFavorites: true },
			{ ...grandma, rating: 4 }
		]);
		const merge = mergeSettings(base, mine, theirs);
		expect(merge.settings.Accounts).toEqual([
			{ ...family, albums: ['a1', 'a2'], showFavorites: true },
			{ ...grandma, rating: 3 }
		]);
		expect(merge.both).toEqual(['Grandma › Minimum rating']);
	});

	it('never pairs one side’s server address with the other side’s key', () => {
		const base = doc({}, [family]);
		const mine = doc({}, [{ ...family, immichServerUrl: 'http://new.test', apiKey: 'new-key' }]);
		const theirs = doc({}, [{ ...family, apiKey: 'their-key' }]);
		const merge = mergeSettings(base, mine, theirs);
		expect(merge.settings.Accounts).toEqual([
			{ ...family, immichServerUrl: 'http://new.test', apiKey: 'new-key' }
		]);
		expect(merge.both).toEqual(['API key']);
	});

	it('keeps an account they added, and one this page added', () => {
		const aunt = { name: 'Aunt', immichServerUrl: 'http://aunt.test', apiKey: 'k1' };
		const uncle = { name: 'Uncle', immichServerUrl: 'http://uncle.test', apiKey: 'k2' };
		const merge = mergeSettings(
			doc({}),
			doc({}, [family, grandma, aunt]),
			doc({}, [family, grandma, uncle])
		);
		expect(merge.settings.Accounts?.map((a) => a.name)).toEqual([
			'Family',
			'Grandma',
			'Aunt',
			'Uncle'
		]);
	});

	it('an account added on both sides under the same name is this page’s', () => {
		const mineAunt = { name: 'Aunt', immichServerUrl: 'http://aunt.test', apiKey: 'k1' };
		const theirAunt = { name: 'Aunt', immichServerUrl: 'http://aunt2.test', apiKey: 'k2' };
		const merge = mergeSettings(
			doc({}),
			doc({}, [family, grandma, mineAunt]),
			doc({}, [family, grandma, theirAunt])
		);
		expect(merge.settings.Accounts).toEqual([family, grandma, mineAunt]);
		expect(merge.both).toEqual(['Aunt']);
	});

	it('an account they removed stays removed, unless this page changed it', () => {
		const removed = mergeSettings(doc({}), doc({}), doc({}, [family]));
		expect(removed.settings.Accounts).toEqual([family]);
		expect(removed.keptTheirs).toBe(true);

		const changed = mergeSettings(
			doc({}),
			doc({}, [family, { ...grandma, rating: 2 }]),
			doc({}, [family])
		);
		expect(changed.settings.Accounts).toEqual([family, { ...grandma, rating: 2 }]);
		expect(changed.both).toEqual(['Grandma']);
	});

	it('an account this page removed stays removed, and their change to it is named', () => {
		const merge = mergeSettings(
			doc({}),
			doc({}, [family]),
			doc({}, [family, { ...grandma, rating: 5 }])
		);
		expect(merge.settings.Accounts).toEqual([family]);
		expect(merge.both).toEqual(['Grandma']);
	});
});

describe('keepMineWords', () => {
	const merge = (both: string[], keptTheirs: boolean) => ({
		settings: { General: {}, Accounts: [] },
		both,
		keptTheirs
	});

	it('says Keep Mine replaces theirs when their version couldn’t be read', () => {
		expect(keepMineWords(null)).toBe('Keep Mine replaces the other device’s changes with yours.');
	});

	it('says both are kept when nothing clashes', () => {
		expect(keepMineWords(merge([], true))).toBe(
			'Keep Mine saves your changes along with the other device’s.'
		);
	});

	it('names what both changed, and that yours replaces theirs', () => {
		expect(keepMineWords(merge(['Progress bar'], true))).toBe(
			'Keep Mine saves your changes along with the other device’s. Your Progress bar replaces theirs.'
		);
		expect(keepMineWords(merge(['Progress bar', 'Layout'], true))).toBe(
			'Keep Mine saves your changes along with the other device’s. Your Progress bar and Layout replace theirs.'
		);
		expect(keepMineWords(merge(['Progress bar'], false))).toBe(
			'Keep Mine replaces the other device’s Progress bar with yours.'
		);
		expect(keepMineWords(merge(['A', 'B', 'C'], false))).toBe(
			'Keep Mine replaces the other device’s changes to 3 settings with yours.'
		);
	});
});

describe('which account is which', () => {
	const alpha: ServerAccountSettings = {
		name: 'Alpha',
		immichServerUrl: 'http://same.test',
		apiKey: 'saved-key:aa',
		albums: []
	};
	const beta: ServerAccountSettings = {
		name: 'Beta',
		immichServerUrl: 'http://same.test',
		apiKey: 'saved-key:bb'
	};

	// REGRESSION: accounts were paired by place when nothing else matched, so an account added
	// here in the place of one removed here took over the other device's changes to it.
	it('a new account never takes over a removed one’s settings', () => {
		const gamma: ServerAccountSettings = {
			name: 'Gamma',
			immichServerUrl: 'http://same.test',
			apiKey: 'typed-key',
			albums: []
		};
		const merge = mergeSettings(
			{ General: {}, Accounts: [alpha, beta] },
			{ General: {}, Accounts: [beta, gamma] },
			{ General: {}, Accounts: [{ ...alpha, albums: ['alpha-album'], showFavorites: true }, beta] }
		);
		expect(merge.settings.Accounts).toEqual([beta, gamma]);
		expect(merge.both).toEqual(['Alpha']);
	});

	// REGRESSION: an account renamed on the other device and edited here became two accounts.
	it('an account renamed there and edited here is still one account', () => {
		const added: ServerAccountSettings = {
			name: 'New',
			immichServerUrl: 'http://n.test',
			apiKey: 'k'
		};
		const merge = mergeSettings(
			{ General: {}, Accounts: [alpha, beta] },
			{ General: {}, Accounts: [alpha, { ...beta, rating: 3 }] },
			{ General: {}, Accounts: [alpha, { ...beta, name: 'Bee' }, added] }
		);
		expect(merge.settings.Accounts).toEqual([alpha, { ...beta, name: 'Bee', rating: 3 }, added]);
		expect(merge.both).toEqual([]);
	});

	it('accounts reordered there are matched by who they are', () => {
		const merge = mergeSettings(
			{ General: {}, Accounts: [alpha, beta] },
			{ General: {}, Accounts: [{ ...alpha, rating: 2 }, beta] },
			{ General: {}, Accounts: [beta, alpha] }
		);
		expect(merge.settings.Accounts).toEqual([{ ...alpha, rating: 2 }, beta]);
	});

	it('an account given a new key here is still matched by its name', () => {
		const merge = mergeSettings(
			{ General: {}, Accounts: [alpha] },
			{ General: {}, Accounts: [{ ...alpha, apiKey: 'new-key' }] },
			{ General: {}, Accounts: [{ ...alpha, showFavorites: true }] }
		);
		expect(merge.settings.Accounts).toEqual([{ ...alpha, apiKey: 'new-key', showFavorites: true }]);
	});
});
