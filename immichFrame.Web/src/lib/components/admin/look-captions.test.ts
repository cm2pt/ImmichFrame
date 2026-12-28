import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import LookCaptions from './look-captions.svelte';

describe('Text size', () => {
	// REGRESSION: a size from a config file ("large", "3rem") was in the row twice: in its menu,
	// and in grey beside it.
	it('says a size that isn’t in its menu once', () => {
		const { body } = render(LookCaptions, { props: { general: { baseFontSize: '3rem' } } });
		const row = body.split('data-setting="Text size"')[1].split('data-setting=')[0];
		expect(row.replace(/<option[\s\S]*?<\/option>/g, '').match(/3rem/g)).toHaveLength(1);
	});
});
