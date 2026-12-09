import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AdminSetup from './admin-setup.svelte';
import { newPasswordProblem, setupWrongField } from './sign-in';

// Rendered on the server (these tests have no DOM): the fields as they are built for a message.
const fields = (props: Record<string, unknown>) => {
	const { body } = render(AdminSetup, { props: { onsetup: () => {}, ...props } });
	const [password, repeat] = [...body.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]);
	const message = /<p\b([^>]*)id="([^"]+)"[^>]*role="alert"[^>]*>([\s\S]*?)<\/p>/.exec(body)!;
	return { password, repeat, messageId: message[2], messageTag: message[0], text: message[3] };
};

describe('the first-run password fields', () => {
	it('point both fields at the message under them', () => {
		const { password, repeat, messageId } = fields({});
		expect(password).toContain(`aria-describedby="${messageId}"`);
		expect(repeat).toContain(`aria-describedby="${messageId}"`);
		expect(password).not.toContain('aria-invalid');
	});

	// REGRESSION: the server's "Use at least 8 characters." showed under the fields, but only
	// Repeat was ever tied to a message (and only on a mismatch): Password had no aria-invalid.
	it('mark Password invalid while the server’s refusal of it is said', () => {
		const { password, repeat, text, messageTag } = fields({
			error: 'Use at least 8 characters.',
			refused: ''
		});
		expect(text).toContain('Use at least 8 characters.');
		expect(password).toContain('aria-invalid="true"');
		expect(repeat).not.toContain('aria-invalid');
		expect(messageTag).toContain('text-[#d70015]');
	});

	// REGRESSION: a setup that never reached the server marked Password invalid, as if the
	// password were the problem.
	it('say a failure to reach the server without blaming the password', () => {
		const { password, text, messageTag } = fields({
			failure: 'Couldn’t reach the ImmichFrame server. Try again.'
		});
		expect(text).toContain('Couldn’t reach the ImmichFrame server. Try again.');
		expect(password).not.toContain('aria-invalid');
		expect(messageTag).toContain('text-[#d70015]');
	});

	it('mark Password for its own problems, Repeat only for a mismatch', () => {
		const problem = newPasswordProblem('abc');
		expect(problem).toBeTruthy();
		const said = { problem, serverError: '', missing: false, mismatch: false };
		expect(setupWrongField(said)).toBe('password');
		expect(setupWrongField({ ...said, mismatch: true })).toBe('password');
		expect(setupWrongField({ ...said, problem: null, serverError: 'Refused.' })).toBe('password');
		expect(setupWrongField({ ...said, problem: null, missing: true })).toBe('password');
		expect(setupWrongField({ ...said, problem: null, mismatch: true })).toBe('repeat');
		expect(setupWrongField({ ...said, problem: null })).toBeNull();
	});
});
