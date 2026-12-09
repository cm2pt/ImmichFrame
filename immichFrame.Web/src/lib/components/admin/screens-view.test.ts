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
