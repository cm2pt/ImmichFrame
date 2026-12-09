import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import LookSlideshow from './look-slideshow.svelte';

describe('the interval slider', () => {
	// REGRESSION: the label abbreviates ("1 min 30 s"), but VoiceOver must hear it spelled out.
	it('shows the short form and speaks the long one', () => {
		const { body } = render(LookSlideshow, {
			props: { general: { interval: 90 }, onopencaptions: () => {}, onopenweather: () => {} }
		});
		const slider = /<input\b[^>]*aria-label="Time on each photo"[^>]*>/.exec(body)![0];
		expect(slider).toContain('aria-valuetext="1 minute 30 seconds"');
		expect(body).toContain('1 min 30 s');
	});
});

describe('the interval’s value', () => {
	it('REGRESSION: sits right after the track, not at the far end of its box', () => {
		// Right-aligned in its fixed-width box, "45 s" sat about 95 px from the end of the track.
		const { body } = render(LookSlideshow, {
			props: { general: { interval: 45 }, onopencaptions: () => {}, onopenweather: () => {} }
		});
		const value = /<span\b[^>]*data-slider-value[^>]*>/.exec(body)![0];
		expect(value).toContain('text-start');
		expect(value).not.toContain('text-right');
	});
});
