import { describe, expect, it } from 'vitest';
import { aboutKeyFile, keyRefused, worthRetrying } from './account-messages';

// The server's sentences, as it writes them (curly apostrophes included).
const refused =
	'Immich didn’t accept the API key. Check that it’s copied in full and still exists in Immich.';
const retry = [
	'Can’t connect to immich:2283. Check the address and that Immich is running.',
	'immich:2283 didn’t answer in time. Check the address and that Immich is running.',
	'Immich at immich:2283 had a problem (502). Try again in a moment.',
	'No answer within 5 seconds.',
	'Couldn’t talk to Immich at immich:2283: No answer within 2.5 seconds.',
	'Couldn’t reach the ImmichFrame server.'
];
const fixTheAddress = [
	'Can’t find immich. Check the server address.',
	'127.0.0.1:2299 answered, but it isn’t an Immich server. Check the address; Immich usually listens on port 2283.',
	'The server address must be a web address, like http://immich:2283.'
];
const keyFile = [
	'There’s no key file at /run/secrets/k on the ImmichFrame server.',
	'The ImmichFrame server isn’t allowed to read /run/secrets/k.',
	'ImmichFrame can’t read the key file. It must be a file ImmichFrame may read, holding just the API key on one line.',
	'ImmichFrame can’t read an account’s key file. Check the file and its permissions.',
	'Grandma: the key file at /etc/hosts must hold just the API key, on one line.'
];

describe('account messages (pinned to the server’s sentences)', () => {
	it('a refused key', () => {
		expect(keyRefused(refused)).toBe(true);
		expect(keyRefused("Immich didn't accept the API key.")).toBe(true);
		for (const m of [...retry, ...fixTheAddress, ...keyFile]) expect(keyRefused(m)).toBe(false);
	});
	it('worth trying again', () => {
		for (const m of retry) expect(worthRetrying(m), m).toBe(true);
		for (const m of [refused, ...fixTheAddress, ...keyFile])
			expect(worthRetrying(m), m).toBe(false);
	});
	it('about the key file', () => {
		for (const m of keyFile) expect(aboutKeyFile(m), m).toBe(true);
		expect(aboutKeyFile('Something about /odd/path', '/odd/path')).toBe(true);
		for (const m of [refused, ...retry, ...fixTheAddress]) expect(aboutKeyFile(m), m).toBe(false);
	});
});
