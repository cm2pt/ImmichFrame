import { describe, expect, it } from 'vitest';
import { newPasswordProblem, serverMessage, signInError } from './sign-in';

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

describe('serverMessage', () => {
	it("REGRESSION: setup shows the server's reason for refusing a password (D-F4)", () => {
		// A too-short password came back as "Setup failed. Check the server logs and try again."
		expect(serverMessage({ status: 400, detail: 'Use at least 8 characters.' })).toBe(
			'Use at least 8 characters.'
		);
	});

	it('reads the first validation error, or a short plain-text body', () => {
		expect(serverMessage({ title: 'x', errors: { AdminPassword: ['Too short.'] } })).toBe(
			'Too short.'
		);
		expect(serverMessage('Use at least 8 characters.')).toBe('Use at least 8 characters.');
	});

	it('ignores error pages and empty bodies', () => {
		expect(serverMessage('<html><body>502 Bad Gateway</body></html>')).toBeNull();
		expect(serverMessage('')).toBeNull();
		expect(serverMessage(null)).toBeNull();
		expect(serverMessage({ title: 'Bad Request' })).toBeNull();
	});
});

describe('newPasswordProblem', () => {
	it('refuses a leading or trailing space at once, as the server would', () => {
		expect(newPasswordProblem(' leading-space')).toBe(
			'A password can’t start or end with a space.'
		);
		expect(newPasswordProblem('trailing-space ')).toBe(
			'A password can’t start or end with a space.'
		);
	});

	it('accepts spaces inside, and leaves an empty field and the length to the other checks', () => {
		expect(newPasswordProblem('correct horse battery')).toBeNull();
		expect(newPasswordProblem('')).toBeNull();
		expect(newPasswordProblem('short')).toBeNull();
	});
});
