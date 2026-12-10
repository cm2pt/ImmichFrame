import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import UpNext from './up-next.svelte';
import { AdminPreview } from './admin-preview.svelte';

describe('Up next', () => {
	// REGRESSION: with no saved account able to connect (the edited ones not saved yet), it showed
	// four blank photos and a Shuffle that did nothing.
	it('says why there’s no sample when none can be asked for, with Shuffle off', () => {
		const { body } = render(UpNext, {
			props: {
				preview: new AdminPreview(),
				unavailable: 'No sample until a saved account connects.'
			}
		});
		expect(body).toContain('No sample until a saved account connects.');
		expect(body).not.toContain('aspect-[3/4]');
		expect(body).toMatch(/<button[^>]*disabled[^>]*>Shuffle<\/button>/);
	});

	it('shows the sample’s places while one is on its way', () => {
		const { body } = render(UpNext, { props: { preview: new AdminPreview() } });
		expect(body.match(/aspect-\[3\/4\]/g)).toHaveLength(4);
	});
});
