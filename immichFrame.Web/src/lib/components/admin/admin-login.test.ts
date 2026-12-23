import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import AdminLogin from './admin-login.svelte';

const arrow = (props: Record<string, unknown>) => {
	const { body } = render(AdminLogin, { props: { onlogin: () => {}, ...props } });
	return /<button[^>]*aria-label="Sign in"[^>]*>/.exec(body)![0];
};

describe('the sign-in arrow', () => {
	// REGRESSION: during “Too many tries. Try again in 5 seconds.” the arrow could still be
	// pressed and, with a password typed, was filled with the accent as if ready.
	it('is off, and drawn off, during a lockout', () => {
		const button = arrow({ locked: true, error: 'Too many tries. Try again in 5 seconds.' });
		expect(button).toMatch(/\sdisabled(=""|\s|>)/);
		expect(button).toContain('bg-fill');
		expect(button).not.toContain('bg-accent');
	});

	it('can be pressed otherwise', () => {
		expect(arrow({})).not.toMatch(/\sdisabled(=""|\s|>)/);
	});
});
