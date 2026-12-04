/**
 * What the sign-in screen says when the server turns the password down, by HTTP status: 401 is
 * a wrong password, 429 means the server is holding off after too many wrong ones. Anything
 * else isn't about the password (null): the caller treats it as a connection problem.
 */
export function signInError(status: number): string | null {
	if (status === 401) return 'Incorrect password.';
	if (status === 429) return 'Too many tries. Try again in a minute.';
	return null;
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
 * What's wrong with a password being chosen, said before it's sent: the server refuses one that
 * starts or ends with a space (it would be invisible when typed), in the same words. The length
 * is left to the server, whose message shows the same way.
 */
export function newPasswordProblem(password: string): string | null {
	return password && password !== password.trim()
		? 'A password can’t start or end with a space.'
		: null;
}
