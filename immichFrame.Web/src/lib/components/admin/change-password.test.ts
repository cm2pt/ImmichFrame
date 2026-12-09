import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import ChangePasswordSheet from './change-password-sheet.svelte';
import { PasswordChange } from './change-password.svelte';
import { changePasswordState } from './sign-in';

describe('the Change Password sheet', () => {
	// REGRESSION: the sheet turned Change on for any 8 characters that matched, so " pässwordé "
	// was saved and then could never sign in.
	it('keeps Change off until the password could sign in', () => {
		const saved: string[] = [];
		const change = new PasswordChange((p) => saved.push(p));
		const cases: [string, string][] = [
			['', ''],
			['short', 'short'],
			[' pässwordé ', ' pässwordé '],
			['correct horse', 'correct hors'],
			['correct horse', 'correct horse']
		];
		for (const [password, repeat] of cases) {
			change.password = password;
			change.repeat = repeat;
			const ready = changePasswordState(password, repeat, false).ready;
			expect(change.confirm.disabled).toBe(!ready);
		}
		expect(change.confirm.label).toBe('Change');
		expect(saved).toEqual([]);
	});

	it('saves nothing when Change (or Return) is pressed too early, and says why', () => {
		const saved: string[] = [];
		const change = new PasswordChange((p) => saved.push(p));
		change.password = ' pässwordé ';
		change.repeat = ' pässwordé ';
		expect(change.submit()).toBe(false);
		expect(saved).toEqual([]);
		expect(change.state.wrong).toBe('password');
		expect(change.state.note).toBe('A password can’t start or end with a space.');
	});

	it('saves a password that could sign in, then clears the fields', () => {
		const saved: string[] = [];
		const change = new PasswordChange((p) => saved.push(p));
		change.password = change.repeat = 'correct horse';
		change.confirm.onconfirm();
		expect(saved).toEqual(['correct horse']);
		expect([change.password, change.repeat, change.checked]).toEqual(['', '', false]);
	});
});

describe('the Change Password sheet as drawn', () => {
	const drawn = (password: string, repeat: string) => {
		const change = new PasswordChange(() => {});
		change.password = password;
		change.repeat = repeat;
		change.checked = true;
		const { body } = render(ChangePasswordSheet, { props: { change, onclose: () => {} } });
		const changeButtons = [...body.matchAll(/<button\b[^>]*>\s*Change\s*<\/button>/g)].map(
			(m) => m[0]
		);
		const inputs = [...body.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]);
		const note = /<p\b[^>]*id="password-note"[^>]*>([\s\S]*?)<\/p>/.exec(body)!;
		return { changeButtons, inputs, note: note[0], noteText: note[1].trim() };
	};

	it('keeps Change off, and says why in red at the field, for a password that can’t sign in', () => {
		const { changeButtons, inputs, note, noteText } = drawn(' pässwordé ', ' pässwordé ');
		expect(changeButtons.length).toBeGreaterThan(0);
		for (const b of changeButtons) expect(b).toMatch(/\sdisabled(="[^"]*")?[\s>]/);
		expect(noteText).toBe('A password can’t start or end with a space.');
		expect(note).toContain('text-[#d70015]');
		expect(inputs[0]).toContain('aria-invalid="true"');
		for (const input of inputs) expect(input).toContain('aria-describedby="password-note"');
	});

	it('turns Change on for a password that could sign in', () => {
		const { changeButtons, note } = drawn('correct horse', 'correct horse');
		for (const b of changeButtons) expect(b).not.toMatch(/\sdisabled(="[^"]*")?[\s>]/);
		expect(note).not.toContain('text-[#d70015]');
	});
});
