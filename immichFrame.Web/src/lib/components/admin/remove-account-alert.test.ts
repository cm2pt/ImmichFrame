import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import RemoveAccountAlert from './remove-account-alert.svelte';

describe('the alert before removing an account', () => {
	// REGRESSION: it said the account's key would be needed again, or called a person "it".
	it('names the account and says it can be undone', () => {
		const { body } = render(RemoveAccountAlert, {
			props: { label: 'Grandma', onremove: () => {}, oncancel: () => {} }
		});
		expect(body).toContain('Remove Grandma?');
		expect(body).toContain('Grandma’s photos leave the frame. You can undo this right after.');
	});
});
