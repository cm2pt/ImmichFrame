import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import FieldRow from './field-row.svelte';

const field = () => {
	const { body } = render(FieldRow, {
		props: {
			title: 'Server address',
			value: 'http://photos.example.invalid:2283/a/long/made-up/path',
			oninput: () => {}
		}
	});
	return /<input\b[^>]*>/.exec(body)![0];
};

describe('a text row’s field', () => {
	it('REGRESSION: a value too long for the row ends in an ellipsis while it isn’t edited', () => {
		// At 320 px the server address was cut mid-character, with nothing to say it went on.
		expect(field()).toMatch(/(^|\s)not-focus:text-ellipsis(\s|")/);
	});

	it('is sized to its text only on a Mac; on a phone or iPad the whole column is the field', () => {
		expect(field()).toContain('mac:px-2');
		expect(field()).not.toMatch(/(?<![\w-])(md|split):(px|py|-my)-/);
	});
});
