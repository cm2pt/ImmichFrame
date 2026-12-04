import { describe, expect, it, vi } from 'vitest';
import { fieldCommitter, sizerText } from './field-commit';
import fieldRowSource from './field-row.svelte?raw';

const field = (value: string) => ({ value, dataset: {} as DOMStringMap });

describe('fieldCommitter', () => {
	it('REGRESSION: Return commits a typed value at once, without leaving the field (Q-F7)', () => {
		// Return in a text row did nothing: the change only counted once focus left the field,
		// and the autosave waited for that too.
		const onchange = vi.fn();
		const c = fieldCommitter(onchange);
		const f = field('Family');
		c.focus(f);
		f.value = 'Granny';
		c.input(f);
		expect('committed' in f.dataset).toBe(false);
		c.commit(f); // Return
		expect(onchange).toHaveBeenCalledWith('Granny');
		expect('committed' in f.dataset).toBe(true);
	});

	it('commits a change once, whether Return, leaving the field, or both', () => {
		const onchange = vi.fn();
		const c = fieldCommitter(onchange);
		const f = field('a');
		c.focus(f);
		f.value = 'b';
		c.commit(f); // Return
		c.commit(f); // then the field is left
		expect(onchange).toHaveBeenCalledTimes(1);
	});

	it('does not commit an unchanged value, but still marks the field as entered', () => {
		const onchange = vi.fn();
		const c = fieldCommitter(onchange);
		const f = field('same');
		c.focus(f);
		c.commit(f);
		expect(onchange).not.toHaveBeenCalled();
		expect('committed' in f.dataset).toBe(true);
	});

	it('typing again after Return makes the field "being typed in" again', () => {
		const c = fieldCommitter();
		const f = field('x');
		c.focus(f);
		f.value = 'xy';
		c.commit(f);
		f.value = 'xyz';
		c.input(f);
		expect('committed' in f.dataset).toBe(false);
	});
});

describe('sizerText', () => {
	it('holds the text as drawn: a password as dots, the placeholder when empty', () => {
		expect(sizerText('text', 'http://immich:2283', 'Required')).toBe('http://immich:2283');
		expect(sizerText('password', 'secret', '')).toBe('••••••');
		expect(sizerText('text', '', 'Required')).toBe('Required');
	});

	it('REGRESSION: a Mac field grows with what is typed, not with the saved value (N1)', () => {
		// Rows that keep typed text to themselves until it's committed (the server address, a
		// key entered again) passed the old value, so the field stayed its old width while typing.
		expect(fieldRowSource).toMatch(/oninput=\{\(e\) => \{\s*live = e\.currentTarget\.value;/);
		expect(fieldRowSource).toMatch(/sizerText\(type, live, placeholder\)/);
	});
});
