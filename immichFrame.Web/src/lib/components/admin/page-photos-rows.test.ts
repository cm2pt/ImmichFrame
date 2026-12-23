import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import PagePhotos from './page-photos.svelte';
import type { ServerAccountSettings } from '$lib/immichFrameApi';

const family: ServerAccountSettings = {
	name: 'Family',
	immichServerUrl: 'http://family.example',
	apiKey: 'saved-key:0000000000000001'
};
const grandma: ServerAccountSettings = {
	name: 'Grandma',
	immichServerUrl: 'http://grandma.example',
	apiKey: 'saved-key:0000000000000002'
};

const rows = (changeRefused: boolean) =>
	render(PagePhotos, {
		props: {
			settings: { Accounts: [family, { ...grandma, apiKey: null, apiKeyFile: '/keys/grandma' }] },
			version: 1,
			savedAccounts: [family, grandma],
			changeRefused,
			onaddaccount: () => {},
			onremoveaccount: () => {},
			oneditaccount: () => {}
		}
	}).body;

describe('the accounts list', () => {
	// REGRESSION: a refused change to an account's key was described as if the frame used it
	// ("Not connected"), while the frame still used the saved key and the status card said Ready.
	it('says an account’s refused change isn’t saved, and only that account’s', () => {
		const body = rows(true);
		expect(body.match(/Change not saved/g)).toHaveLength(1);
		expect(body.indexOf('Change not saved')).toBeGreaterThan(body.indexOf('Grandma'));
	});

	it('says nothing of the kind while the change may still be saved', () => {
		expect(rows(false)).not.toContain('Change not saved');
	});
});
