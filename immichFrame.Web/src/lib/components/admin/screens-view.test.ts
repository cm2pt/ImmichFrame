import { describe, expect, it } from 'vitest';
import { enterAddressStep, screensGroupShown } from './screens-view';

describe('the screens group', () => {
	// REGRESSION: a screen listed under “Turned away” sat right above “No Screens Yet…”.
	it('is left out when the only screen was turned away', () => {
		expect(screensGroupShown([], 1, false)).toBe(false);
	});

	it('shows the empty state when there is no screen at all, and a message whatever else', () => {
		expect(screensGroupShown([], 0, false)).toBe(true);
		expect(screensGroupShown([], 1, true)).toBe(true);
		expect(screensGroupShown(null, 1, false)).toBe(true); // still loading
		expect(screensGroupShown([{}], 1, false)).toBe(true);
	});
});

describe('the app step', () => {
	// REGRESSION: on the Apple TV and Android tabs the step sent you to Privacy & Security for
	// the secret, leaving the page mid-setup.
	it('points at the secret shown below, with the address', () => {
		expect(enterAddressStep(true)).toBe('Open it and enter the server address and secret below.');
		expect(enterAddressStep(false)).toBe('Open it and enter the server address below.');
	});
});

const page = (
	import.meta.glob('./page-screens.svelte', {
		query: '?raw',
		import: 'default',
		eager: true
	}) as Record<string, string>
)['./page-screens.svelte'];

describe('the Screens page', () => {
	// The group's state lives in the page (loaded once it's on screen), so its source is read.
	it('leaves the screens group out by screensGroupShown', () => {
		expect(page).toMatch(
			/<PageCard\s+footer=[^>]*hidden=\{!screensGroupShown\(screens, rejected\.length, !!\(error \|\| actionError\)\)\}/
		);
	});
});
