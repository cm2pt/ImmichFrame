import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import FrameStatus, { slideIfShown } from './frame-status.svelte';
import { AdminPreview } from './admin-preview.svelte';
import { SPLIT_MEDIA } from './idiom';

// Which layout the page is in (the split view or not), as the browser would say; a test sets it.
const layout = vi.hoisted(() => ({ wide: false }));
// slide itself reads the computed style, which a test has no browser for: it says it was asked.
vi.mock('svelte/transition', async (original) => ({
	...(await original<typeof import('svelte/transition')>()),
	slide: vi.fn(() => ({ duration: 200, css: () => '' }))
}));
vi.mock('svelte/reactivity', async (original) => ({
	...(await original<typeof import('svelte/reactivity')>()),
	MediaQuery: class {
		constructor(readonly query: string) {}
		get current() {
			return this.query === SPLIT_MEDIA ? layout.wide : false;
		}
	}
}));

const drawn = () =>
	render(FrameStatus, {
		props: {
			accounts: [],
			broken: [],
			liveScreens: null,
			preview: new AdminPreview(),
			onfix: () => {},
			onaddaccount: () => {},
			onaddscreen: () => {}
		}
	}).body;
// The action's own row below the status, on a phone (it has a separator line on top).
const actionRow = /<div class="border-sep border-t"/;

describe('the frame status’s action', () => {
	it('gets a row of its own on a phone, which slides in', () => {
		layout.wide = false;
		expect(drawn()).toMatch(actionRow);
	});

	// REGRESSION: the phone's row was only hidden from md up (display: none), so on a Mac its
	// slide measured nothing and logged ~30 "Invalid keyframe value … NaNpx" warnings at sign-in.
	it('has no such row, and so no slide, from the split view up: it sits at the end of the status row', () => {
		layout.wide = true;
		const body = drawn();
		expect(body).not.toMatch(actionRow);
		expect(body).toContain('hidden split:@min-[440px]:inline-flex');
	});

	// REGRESSION: in an iPad mini's narrow pane the action at the end of the row left "No screens
	// online" a column a word wide.
	it('moves under the status in a narrow card, beside the sidebar', () => {
		layout.wide = true;
		const body = drawn();
		expect(body).toMatch(/<div class="@container flex items-center/);
		const under = body.indexOf('split:@max-[440px]:inline-flex');
		const status = body.indexOf('role="status"');
		expect(status).toBeGreaterThan(-1);
		expect(under).toBeGreaterThan(status);
		expect(under).toBeLessThan(body.indexOf('hidden split:@min-[440px]:inline-flex'));
	});

	// REGRESSION: the narrow card's question stopped at 439.98 px and the wide card's started at
	// 440: in a card 439.99 px wide the action showed nowhere.
	it('shows in exactly one place at every card width', async () => {
		layout.wide = true;
		const body = drawn();
		const sizes = [...body.matchAll(/split:(@(?:min|max)-\[[\d.]+px\]):inline-flex/g)].map(
			(m) => m[1]
		);
		expect(sizes).toHaveLength(2);
		const { compile } = await import('tailwindcss');
		const out = (await compile('@tailwind utilities;')).build(sizes.map((s) => `${s}:flex`));
		const queries = [...out.matchAll(/@container \(width (>=|<) ([\d.]+)px\)/g)].map(
			([, op, px]) =>
				(w: number) =>
					op === '>=' ? w >= +px : w < +px
		);
		expect(queries).toHaveLength(2);
		for (const width of [300, 439, 439.98, 439.99, 439.999, 440, 600]) {
			expect(
				queries.filter((q) => q(width)),
				`${width} px`
			).toHaveLength(1);
		}
	});
});

describe('slideIfShown', () => {
	const node = (rects: number) =>
		({ getClientRects: () => Array.from({ length: rects }) }) as unknown as HTMLElement;

	it('slides where the row shows', () => {
		expect(slideIfShown(node(1), { duration: 200 }).duration).toBe(200);
	});

	// REGRESSION: on a phone the card also sits in the pane that isn't showing; sliding it there
	// measured no box and made "height: NaNpx" keyframes.
	it('appears at once, with no keyframes, where it has no box', () => {
		const shown = slideIfShown(node(0), { duration: 200 });
		expect(shown.duration).toBe(0);
		expect(shown.css).toBeUndefined();
	});
});
