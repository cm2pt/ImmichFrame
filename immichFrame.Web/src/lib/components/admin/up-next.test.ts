import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import UpNext from './up-next.svelte';
import { AdminPreview } from './admin-preview.svelte';

/** Whether the Shuffle button is drawn disabled (the attribute, not the disabled: style). */
function shuffleOff(body: string) {
	const button = /<button([^>]*)>Shuffle<\/button>/.exec(body)![1];
	return /\sdisabled(=""|\s|$)/.test(button.replace(/class="[^"]*"/, ''));
}
function ready() {
	const preview = new AdminPreview();
	preview.items = [{ id: 'a1', fileName: 'beach.jpg', url: '/made-up/beach.jpg' }];
	preview.state = 'ready';
	return preview;
}

describe('Up next', () => {
	// REGRESSION: with no saved account able to connect (the edited ones not saved yet), it showed
	// four blank photos and a Shuffle that did nothing.
	it('says why there’s no sample when none can be asked for, with Shuffle off', () => {
		// A sample from before (the accounts worked then) isn't shown or shuffled.
		const { body } = render(UpNext, {
			props: { preview: ready(), unavailable: 'No sample until an account connects.' }
		});
		expect(body).toContain('No sample until an account connects.');
		expect(body).not.toContain('aspect-[3/4]');
		expect(shuffleOff(body)).toBe(true);
	});

	it('shows a sample, with Shuffle on, when one can be asked for', () => {
		const { body } = render(UpNext, { props: { preview: ready() } });
		expect(body).toContain('beach.jpg');
		expect(shuffleOff(body)).toBe(false);
	});

	it('shows the sample’s places while one is on its way', () => {
		const { body } = render(UpNext, { props: { preview: new AdminPreview() } });
		expect(body.match(/aspect-\[3\/4\]/g)).toHaveLength(4);
	});
});
