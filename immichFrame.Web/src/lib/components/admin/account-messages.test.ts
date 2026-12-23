import { describe, expect, it } from 'vitest';
import {
	aboutKeyFile,
	keyPermissions,
	keyRefused,
	troubleOf,
	troubleWords,
	worthRetrying
} from './account-messages';

// (Node's types aren't installed, so the module name isn't a literal.)
const fs = 'node:fs';
const { readdirSync, readFileSync } = await import(/* @vite-ignore */ fs);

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
const missing =
	'The API key is missing the permission asset.view. Add it in Immich, under Account Settings → API Keys.';
const missingSome =
	'The API key is missing the permissions asset.statistics and asset.view. Add them in Immich, under Account Settings → API Keys.';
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

describe('a key without the permissions photos need', () => {
	// REGRESSION: such a key was called "not accepted", or not mentioned at all.
	it('is its own trouble, and worth trying again once Immich allows more', () => {
		for (const m of [missing, missingSome, `Couldn’t read tags: ${missing}`]) {
			expect(troubleOf(m), m).toBe('permission');
			expect(keyRefused(m), m).toBe(false);
			expect(worthRetrying(m), m).toBe(true);
		}
		expect(troubleWords.permission).toBe('API key is missing permissions');
	});

	// REGRESSION: the page called five read permissions enough. What's needed comes from Immich's
	// own API description, for every call ImmichFrame makes with the key.
	it('the page asks for every permission ImmichFrame’s calls need', () => {
		const repo = (path: string) => new URL(`../../../../../${path}`, import.meta.url);
		const code: string = ['ImmichFrame.Core/', 'ImmichFrame.WebApi/']
			.flatMap((project) =>
				readdirSync(repo(project), { recursive: true })
					.filter((file: string) => file.endsWith('.cs') && !/^(obj|bin)\b/.test(file))
					.map((file: string) => readFileSync(repo(project + file), 'utf8'))
			)
			.join('\n');
		const spec: { paths: Record<string, Record<string, Record<string, string>>> } = JSON.parse(
			readFileSync(repo('ImmichFrame.Core/OpenAPIs/immich-openapi-specs.json'), 'utf8')
		);
		const needed = new Set(
			Object.values(spec.paths)
				.flatMap((verbs) => Object.values(verbs))
				.filter((op) => new RegExp(`\\.${op.operationId}\\w*Async\\(`, 'i').test(code))
				.map((op) => op['x-immich-permission'])
				.filter(Boolean)
		);
		// Only the account's picture: without it the page shows initials.
		needed.delete('userProfileImage.read');
		expect([...needed].sort()).toEqual(keyPermissions);
	});
});

describe('troubleOf', () => {
	// REGRESSION: Photos called every account that couldn't be read "Not connected", and the
	// status card said it "can’t connect", even when Immich had refused its key or the key file
	// couldn't be read, which its own page says plainly.
	it('names what’s wrong in the words the account page uses', () => {
		expect(troubleOf(refused)).toBe('key');
		expect(troubleWords[troubleOf(refused)]).toBe('API key not accepted');
		for (const m of keyFile) expect(troubleOf(m), m).toBe('keyFile');
		expect(troubleWords.keyFile).toBe('Key file can’t be read');
		for (const m of [...retry, ...fixTheAddress]) expect(troubleOf(m), m).toBe('connect');
		expect(troubleWords.connect).toBe('Can’t connect');
		expect(troubleOf(undefined)).toBe('connect');
	});

	it('a sentence naming the account’s key file is about the file', () => {
		expect(troubleOf('Grandma: /secrets/grandma is empty.', '/secrets/grandma')).toBe('keyFile');
	});

	it('the library’s summary names the part that failed first', () => {
		expect(troubleOf(`albums: ${refused}`)).toBe('key');
	});
});
