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
	const drawn = (interval: number) =>
		render(LookSlideshow, {
			props: { general: { interval }, onopencaptions: () => {}, onopenweather: () => {} }
		}).body;
	const box = (body: string) => /<span\b[^>]*data-slider-value[^>]*>/.exec(body)![0];

	it('REGRESSION: ends on the row’s trailing edge, where the other controls end', () => {
		// Left-aligned in a fixed 85 px box, "45 s" ended ~59 px short of the switches and
		// pop-up buttons above and below it: a ragged right edge.
		const value = box(drawn(45));
		expect(value).toMatch(/\bjustify-items-end\b/);
		expect(value).not.toMatch(/\btext-start\b|(?<![\w-])(sm:)?w-\d+\b/);
	});

	it('keeps the track still as it changes: its column fits the longest step’s label', () => {
		// A box sized to its own text would move the track (and the thumb under a finger) as the
		// value went from "45 s" to "1 min 30 s".
		for (const interval of [5, 45, 300]) {
			const body = drawn(interval);
			const cell = body.slice(body.indexOf(box(body)));
			expect(cell).toContain(
				'<span class="invisible col-start-1 row-start-1" aria-hidden="true">1 min 30 s</span>'
			);
		}
		expect(drawn(45)).toMatch(/<span class="col-start-1 row-start-1">45 s<\/span>/);
	});
});
