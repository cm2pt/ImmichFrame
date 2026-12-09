import { describe, expect, it } from 'vitest';
import {
	changePasswordState,
	newPasswordProblem,
	PASSWORD_NOTE,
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

	it('says how long the server holds off, from its Retry-After', () => {
		expect(signInError(429, '5')).toBe('Too many tries. Try again in 5 seconds.');
		expect(signInError(429, '1')).toBe('Too many tries. Try again in 1 second.');
		expect(signInError(429, '0')).toBe('Too many tries. Try again in 1 second.');
		expect(signInError(429, '44')).toBe('Too many tries. Try again in 44 seconds.');
		expect(signInError(429, '45')).toBe('Too many tries. Try again in a minute.');
		expect(signInError(429, '600')).toBe('Too many tries. Try again in a minute.');
		expect(signInError(429, null)).toBe('Too many tries. Try again in a minute.');
		expect(signInError(429, 'Wed, 21 Oct 2026 07:28:00 GMT')).toBe(
			'Too many tries. Try again in a minute.'
		);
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

describe('changePasswordState', () => {
	it('REGRESSION: Change stays off for a password that could never sign in', () => {
		// The sheet checked only the length and the match, so " pässwordé " turned Change on, and
		// the saved password then locked the admin out (sign-in trims it; accents can't travel
		// in the header).
		expect(changePasswordState(' pässwordé ', ' pässwordé ', true).ready).toBe(false);
		expect(changePasswordState(' abcdefgh', ' abcdefgh', true)).toEqual({
			note: 'A password can’t start or end with a space.',
			wrong: 'password',
			ready: false
		});
		expect(changePasswordState('pässworde', 'pässworde', true).note).toBe(
			'A password can only use unaccented letters, numbers, spaces and symbols.'
		);
		expect(changePasswordState('short', 'short', true).note).toBe('Use at least 8 characters.');
	});

	it('says what is asked, in setup’s words, until the password is checked', () => {
		expect(PASSWORD_NOTE).toBe('At least 8 characters. Screens never need it.');
		expect(changePasswordState(' abc', '', false)).toEqual({
			note: PASSWORD_NOTE,
			wrong: null,
			ready: false
		});
	});

	it('says the two fields don’t match, at Repeat, once the password itself is fine', () => {
		expect(changePasswordState('correct horse', 'correct hors', true)).toEqual({
			note: 'The passwords don’t match.',
			wrong: 'repeat',
			ready: false
		});
		// A problem with the password comes first: fixing it is the next step.
		expect(changePasswordState(' abcdefgh', 'x', true).wrong).toBe('password');
	});

	it('turns Change on for a password setup would accept, typed twice', () => {
		expect(changePasswordState('correct horse', 'correct horse', true)).toEqual({
			note: PASSWORD_NOTE,
			wrong: null,
			ready: true
		});
		// Ready before it's checked too: Change works straight from Repeat.
		expect(changePasswordState('correct horse', 'correct horse', false).ready).toBe(true);
	});
});
