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

describe('the interval’s track on its own line', () => {
	// REGRESSION: in a narrow iPad pane the slider dropped under its title but kept its 221 px
	// track, so "45 s" ended well short of the switches' trailing edge. On its own line the
	// controls take the line and the track grows into it; beside the title it keeps its width.
	const body = render(LookSlideshow, {
		props: { general: { interval: 45 }, onopencaptions: () => {}, onopenweather: () => {} }
	}).body;
	const row = body.slice(body.indexOf('data-setting="Time on each photo"'));
	const classes = (re: RegExp) => re.exec(row)![1].split(/\s+/);

	it('lets the controls take a line of their own, and nothing more beside the title', () => {
		const title = classes(/<div class="(flex min-w-0 [^"]*)"/);
		const controls = classes(/<div class="(flex max-w-full [^"]*)"/);
		expect(controls).toContain('sm:grow');
		// Beside the title, the title takes the room: it grows a thousand times as fast.
		const grow = title.map((c) => /^flex-\[(\d+)_1_8rem\]$/.exec(c)?.[1]).find(Boolean);
		expect(Number(grow)).toBeGreaterThanOrEqual(1000);
	});

	it('grows the track into the room, from its own width', () => {
		const input = /<input\b[^>]*aria-label="Time on each photo"[^>]*>/.exec(row)![0];
		const track = /class="([^"]*)"/.exec(input)![1].split(/\s+/);
		expect(track).toEqual(expect.arrayContaining(['sm:w-52', 'sm:flex-[1_0_auto]']));
		expect(track).not.toContain('sm:flex-none');
	});
});

describe('the order', () => {
	const drawn = (slideshowOrder?: string) =>
		render(LookSlideshow, {
			props: { general: { slideshowOrder }, onopencaptions: () => {}, onopenweather: () => {} }
		}).body;

	// Two screens on Oldest First each skipped the photos the other one showed, and nothing said why.
	it('says that screens share one list, unless each photo is picked at random', () => {
		const note = 'Several screens share one list, so each shows only some of the photos.';
		for (const order of ['shuffle', 'oldest', 'newest']) expect(drawn(order)).toContain(note);
		for (const order of ['random', undefined]) expect(drawn(order)).not.toContain(note);
	});
});

describe('Video sound', () => {
	it('says why a screen can stay silent, once there are videos to play', () => {
		const drawn = (videos: boolean) =>
			render(LookSlideshow, {
				props: { general: {}, videos, onopencaptions: () => {}, onopenweather: () => {} }
			}).body;
		const hint = 'Some browsers stay silent until someone taps the screen';
		expect(drawn(true)).toContain(hint);
		expect(drawn(false)).not.toContain(hint);
	});
});
