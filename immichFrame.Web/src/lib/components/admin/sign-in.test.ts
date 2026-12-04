import { describe, expect, it } from 'vitest';
import { signInError } from './sign-in';

describe('signInError', () => {
	it('says a 401 is a wrong password', () => {
		expect(signInError(401)).toBe('Incorrect password.');
	});

	it('REGRESSION: says a 429 is too many tries, not a wrong password (Q-F10)', () => {
		// The server now holds off after repeated wrong passwords; the page called that
		// "Incorrect password." even when the password was right.
		expect(signInError(429)).toBe('Too many tries. Try again in a minute.');
	});

	it('leaves other failures to the caller', () => {
		expect(signInError(500)).toBeNull();
		expect(signInError(503)).toBeNull();
	});
});
