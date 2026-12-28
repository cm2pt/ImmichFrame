import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	changePasswordState,
	countDownLockout,
	lockoutWords,
	newPasswordProblem,
	PASSWORD_NOTE,
	serverErrorFor,
	serverMessage,
	setupAnswer,
	setupReturn,
	signInAnswer,
	signInError,
	passwordSet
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
		expect(signInError(429, '59')).toBe('Too many tries. Try again in 59 seconds.');
		expect(signInError(429, '60')).toBe('Too many tries. Try again in a minute.');
		expect(signInError(429, '600')).toBe('Too many tries. Try again in 10 minutes.');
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

describe('lockoutWords', () => {
	// The server's AdminSignInThrottledException.Words has the same cases
	// (AdminSignInThrottleTests.TheRefusal_SaysTheActualWait).
	it.each([
		[0.2, 'Too many tries. Try again in 1 second.'],
		[1, 'Too many tries. Try again in 1 second.'],
		[5, 'Too many tries. Try again in 5 seconds.'],
		[39.1, 'Too many tries. Try again in 40 seconds.'],
		[59, 'Too many tries. Try again in 59 seconds.'],
		[60, 'Too many tries. Try again in a minute.'],
		[61, 'Too many tries. Try again in 2 minutes.'],
		[120, 'Too many tries. Try again in 2 minutes.']
	])('%s s: %s', (seconds, words) => {
		expect(lockoutWords(seconds)).toBe(words);
	});
});

describe('countDownLockout', () => {
	afterEach(() => vi.useRealTimers());

	it('REGRESSION: counts down once a second and clears the message when the wait is over', () => {
		// The lockout sentence stayed at "in 3 seconds" long after the wait had ended.
		vi.useFakeTimers();
		const said: string[] = [];
		countDownLockout(new Headers({ 'Retry-After': '3' }), (words) => said.push(words));
		vi.advanceTimersByTime(5000);
		expect(said).toEqual([
			'Too many tries. Try again in 3 seconds.',
			'Too many tries. Try again in 2 seconds.',
			'Too many tries. Try again in 1 second.',
			''
		]);
	});

	it('stops when told to (a new answer came in)', () => {
		vi.useFakeTimers();
		const said: string[] = [];
		const stop = countDownLockout(new Headers({ 'Retry-After': '5' }), (words) => said.push(words));
		vi.advanceTimersByTime(1000);
		stop();
		vi.advanceTimersByTime(10_000);
		expect(said).toHaveLength(2);
	});

	// REGRESSION: the sign-in arrow stayed filled with the accent, looking ready, during the wait.
	it('says when the sign-in button is off: from the start until the wait is over', () => {
		vi.useFakeTimers();
		const locked: boolean[] = [];
		countDownLockout(
			new Headers({ 'Retry-After': '2' }),
			() => {},
			(on) => locked.push(on)
		);
		expect(locked).toEqual([true]);
		vi.advanceTimersByTime(2000);
		expect(locked).toEqual([true, false]);
	});

	it('turns the button back on after a minute when the server gave no Retry-After', () => {
		vi.useFakeTimers();
		const locked: boolean[] = [];
		const stop = countDownLockout(
			new Headers(),
			() => {},
			(on) => locked.push(on)
		);
		vi.advanceTimersByTime(59_000);
		expect(locked).toEqual([true]);
		vi.advanceTimersByTime(1000);
		expect(locked).toEqual([true, false]);
		stop();
	});

	it('says a minute, and leaves it, when the server gave no Retry-After', () => {
		vi.useFakeTimers();
		const said: string[] = [];
		countDownLockout(new Headers(), (words) => said.push(words));
		vi.advanceTimersByTime(120_000);
		expect(said).toEqual(['Too many tries. Try again in a minute.']);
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
		expect(newPasswordProblem('crème-brûlée')).toBe(msg);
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

describe('setupAnswer', () => {
	// REGRESSION: a setup that never reached the server marked the Password field wrong.
	it('says no answer as the server out of reach, without blaming the password', () => {
		expect(setupAnswer(null)).toEqual({
			error: '',
			failure: 'Couldn’t reach the ImmichFrame server. Try again.'
		});
		for (const status of [502, 503, 504])
			expect(setupAnswer({ status, data: null })?.error).toBe('');
	});

	it('puts the server’s refusal on the password', () => {
		expect(setupAnswer({ status: 400, data: { detail: 'Use at least 8 characters.' } })).toEqual({
			error: 'Use at least 8 characters.',
			failure: ''
		});
	});

	it('says other trouble in the server’s words, or that setup failed', () => {
		expect(setupAnswer({ status: 500, data: null })).toEqual({
			error: '',
			failure: 'Setup failed. Check the server logs and try again.'
		});
		expect(setupAnswer({ status: 500, data: { detail: 'Disk full.' } })?.failure).toBe(
			'Disk full.'
		);
	});

	it('is nothing to say when the server took it', () => {
		expect(setupAnswer({ status: 200, data: null })).toBeNull();
	});
});

describe('signInAnswer', () => {
	const answer = (status: number, headers: Record<string, string> = {}) =>
		signInAnswer({ status, headers: new Headers(headers) });

	it('opens the editor on a 200', () => {
		expect(answer(200)).toEqual({ page: 'editor' });
	});

	it('says a 401 is a wrong password, with no countdown', () => {
		expect(answer(401)).toEqual({ page: 'login', error: 'Incorrect password.' });
	});

	// REGRESSION: the page dropped the 429's Retry-After and said "in a minute" for a 5 s wait.
	it('counts a 429 down from its Retry-After', () => {
		const locked = answer(429, { 'Retry-After': '5' });
		expect(locked).toMatchObject({
			page: 'login',
			error: 'Too many tries. Try again in 5 seconds.'
		});
		expect(locked.page === 'login' && locked.lockout?.get('Retry-After')).toBe('5');
	});

	it('leaves the password alone when the server is in trouble', () => {
		for (const status of [500, 502, 503]) expect(answer(status)).toEqual({ page: 'error' });
	});
});

describe('passwordSet', () => {
	const settings = (adminPassword?: string | null) => ({ General: { adminPassword } });

	it('is the new password a save set', () => {
		expect(passwordSet(settings('old-password'), settings('new-password'))).toBe('new-password');
		expect(passwordSet({}, settings('first-password'))).toBe('first-password');
	});

	// REGRESSION: with IMMICHFRAME_ADMIN_PASSWORD on the server and another password stored, every
	// save switched the browser to the stored one, which signed the page out.
	it('is nothing when the save left it as it was', () => {
		expect(passwordSet(settings('stored'), settings('stored'))).toBeNull();
		expect(passwordSet(settings('stored'), settings(null))).toBeNull();
	});
});
