/**
 * What the sign-in screen says when the server turns the password down, by HTTP status: 401 is
 * a wrong password, 429 means the server is holding off after too many wrong ones, for as long
 * as its Retry-After says (seconds): a short wait is said in seconds, a longer or unknown one as
 * a minute. Anything else isn't about the password (null): the caller treats it as a connection
 * problem.
 */
export function signInError(status: number, retryAfter?: string | null): string | null {
	if (status === 401) return 'Incorrect password.';
	if (status !== 429) return null;
	const seconds = /^\s*\d+\s*$/.test(retryAfter ?? '') ? Number(retryAfter) : NaN;
	if (Number.isFinite(seconds) && seconds < 45) {
		const n = Math.max(1, seconds);
		return `Too many tries. Try again in ${n} ${n === 1 ? 'second' : 'seconds'}.`;
	}
	return 'Too many tries. Try again in a minute.';
}

/**
 * The server's own sentence from an error response, when it sent one: a ProblemDetails
 * `detail`, the first validation error, or a short plain-text body. Null for anything else
 * (an HTML error page from a proxy, an empty body).
 */
export function serverMessage(data: unknown): string | null {
	if (typeof data === 'string') {
		const text = data.trim();
		return text && text.length <= 200 && !text.startsWith('<') ? text : null;
	}
	if (!data || typeof data !== 'object') return null;
	const { detail, errors } = data as { detail?: unknown; errors?: Record<string, unknown> };
	if (typeof detail === 'string' && detail.trim()) return detail.trim();
	for (const list of Object.values(errors ?? {})) {
		if (Array.isArray(list) && typeof list[0] === 'string') return list[0];
	}
	return null;
}

/**
 * What's wrong with a password being chosen, said before it's sent, in the server's order and
 * words (SettingsService.AdminPasswordProblem): a space at either end (sign-in trims it, so it
 * could never sign in), then characters outside printable ASCII (the page sends the password
 * in the Authorization header, which can't carry accented letters), then the length. An empty
 * field is left to the form ("Choose a password.").
 */
export function newPasswordProblem(password: string): string | null {
	if (!password) return null;
	if (/^\s|\s$/.test(password)) return 'A password can’t start or end with a space.';
	if (/[^\x20-\x7e]/.test(password))
		return 'A password can only use unaccented letters, numbers, spaces and symbols.';
	return password.length < 8 ? 'Use at least 8 characters.' : null;
}

/**
 * What Return does on the setup screen: with a usable password and Repeat still empty it moves
 * on to Repeat, as iOS does; otherwise the form is checked (and sent if it's right).
 */
export function setupReturn(password: string, confirmation: string): 'repeat' | 'check' {
	return password && !newPasswordProblem(password) && !confirmation ? 'repeat' : 'check';
}

/** The note under the Change Password fields while nothing is wrong (setup's rule, in its words). */
export const PASSWORD_NOTE = 'At least 8 characters. Screens never need it.';

/**
 * The Change Password sheet, with setup's rules and words: the note under its fields, and
 * whether Change can be pressed. Until the password is checked (its field left, or Repeat
 * typed in) the note says what's asked; then what's wrong with it, or that the two don't match.
 */
export function changePasswordState(
	password: string,
	repeat: string,
	checked: boolean
): { note: string; wrong: 'password' | 'repeat' | null; ready: boolean } {
	const problem = newPasswordProblem(password);
	const mismatch = !!repeat && repeat !== password;
	const wrong = !checked ? null : problem ? 'password' : mismatch ? 'repeat' : null;
	return {
		note: wrong === 'password' ? problem! : wrong ? 'The passwords don’t match.' : PASSWORD_NOTE,
		wrong,
		ready: !!password && !problem && repeat === password
	};
}

/**
 * Which first-run field the message under them is about, so that field (and only it) is marked
 * invalid: the Password field for its own problems (too short, empty, the server's refusal), the
 * Repeat field for a mismatch. The message shows the first of these, in the same order.
 */
export function setupWrongField(said: {
	problem: string | null;
	serverError: string;
	missing: boolean;
	mismatch: boolean;
}): 'password' | 'repeat' | null {
	if (said.problem || said.serverError || said.missing) return 'password';
	return said.mismatch ? 'repeat' : null;
}

/**
 * The server's refusal, while it still applies: it is about the password that was sent, so it
 * goes as soon as that password is edited.
 */
export function serverErrorFor(error: string, password: string, sent: string | null): string {
	return error && password === sent ? error : '';
}
