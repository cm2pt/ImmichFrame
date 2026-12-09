import { describe, expect, it } from 'vitest';
import {
	newPasswordProblem,
	serverErrorFor,
	serverMessage,
	setupReturn,
	signInError
} from './sign-in';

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

	it('refuses accented letters and other characters a request header cannot carry', () => {
		const msg = 'A password can only use unaccented letters, numbers, spaces and symbols.';
		expect(newPasswordProblem('palavra-passe-ção')).toBe(msg);
		expect(newPasswordProblem('emoji-🙂-password')).toBe(msg);
		expect(newPasswordProblem('tab\tinside-it')).toBe(msg);
	});

	it("refuses a short password at once, with the server's words", () => {
		expect(newPasswordProblem('short')).toBe('Use at least 8 characters.');
		expect(newPasswordProblem('1234567')).toBe('Use at least 8 characters.');
		expect(newPasswordProblem('12345678')).toBeNull();
	});

	it("checks in the server's order: the space, then the characters, then the length", () => {
		expect(newPasswordProblem(' é')).toBe('A password can’t start or end with a space.');
		expect(newPasswordProblem('é')).toBe(
			'A password can only use unaccented letters, numbers, spaces and symbols.'
		);
	});

	it('accepts spaces and symbols inside, and leaves an empty field to the form', () => {
		expect(newPasswordProblem('correct horse battery')).toBeNull();
		expect(newPasswordProblem('P@ss w0rd!~{}')).toBeNull();
		expect(newPasswordProblem('')).toBeNull();
	});
});

describe('setupReturn', () => {
	it('REGRESSION: Return in Password with Repeat empty moves on to Repeat (N4)', () => {
		// It checked the form instead, and said "The passwords don't match." before Repeat was typed.
		expect(setupReturn('long-enough-1', '')).toBe('repeat');
	});

	it('checks the form otherwise: a problem to show, or both fields filled', () => {
		expect(setupReturn('', '')).toBe('check');
		expect(setupReturn('short', '')).toBe('check');
		expect(setupReturn(' spaced-out', '')).toBe('check');
		expect(setupReturn('long-enough-1', 'long-enough-1')).toBe('check');
	});
});

describe('serverErrorFor', () => {
	it("REGRESSION: the server's refusal goes once the password is edited (N4)", () => {
		// "Use at least 8 characters." stayed under the field while a new password was typed.
		expect(serverErrorFor('Use at least 8 characters.', 'abcdefgh', 'abcdefgh')).toBe(
			'Use at least 8 characters.'
		);
		expect(serverErrorFor('Use at least 8 characters.', 'abcdefghi', 'abcdefgh')).toBe('');
		expect(serverErrorFor('', 'abcdefgh', 'abcdefgh')).toBe('');
		expect(serverErrorFor('Refused.', 'abcdefgh', null)).toBe('');
	});
});
