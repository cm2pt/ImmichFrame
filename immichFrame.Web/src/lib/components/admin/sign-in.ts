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
