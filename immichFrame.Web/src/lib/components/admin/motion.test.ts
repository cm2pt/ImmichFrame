import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TransitionConfig } from 'svelte/transition';
import {
	calm,
	cubicBezier,
	fly,
	MAC_MEDIA,
	REDUCED_FADE_MS,
	REDUCED_MOTION_MEDIA,
	scale,
	sheetMotion,
	slide
} from './motion';

/** A browser window whose media queries answer as given. */
function stubWindow(on: string[], innerHeight = 800) {
	vi.stubGlobal('window', {
		innerHeight,
		matchMedia: (media: string) => ({ matches: on.includes(media) })
	});
}
afterEach(() => vi.unstubAllGlobals());

const node = (top = 0) => ({ getBoundingClientRect: () => ({ top }) }) as unknown as Element;
const frames = (config: TransitionConfig) => [0, 0.5, 1].map((t) => config.css!(t, 1 - t));

describe('Reduce Motion', () => {
	const moving = vi.fn(
		(): TransitionConfig => ({ duration: 220, css: (t, u) => `transform: translateY(${u * 24}px)` })
	);

	it('leaves a transition as it is while the setting is off', () => {
		const config = calm(moving, () => false)(node(), {});
		expect(config.duration).toBe(220);
		expect(frames(config)[0]).toContain('transform');
	});

	it('REGRESSION: turns any movement into a short cross-fade while it is on', () => {
		// Svelte's transitions run as Web Animations, which the stylesheet's reduced-motion rule
		// doesn't reach: sheets, alerts, the toast and page changes kept sliding and scaling.
		moving.mockClear();
		const config = calm(moving, () => true)(node(), {});
		expect(moving).not.toHaveBeenCalled();
		expect(config.duration).toBe(REDUCED_FADE_MS);
		expect(frames(config)).toEqual(['opacity: 0', 'opacity: 0.5', 'opacity: 1']);
	});

	it('is asked of the browser each time a transition starts', () => {
		stubWindow([REDUCED_MOTION_MEDIA]);
		for (const transition of [fly, scale, slide]) {
			const config = transition(node(), { duration: 200 });
			expect(config.duration).toBe(REDUCED_FADE_MS);
			expect(frames(config).join()).not.toContain('transform');
		}
	});
});

describe('cubicBezier', () => {
	it('starts at 0 and ends at 1', () => {
		const ease = cubicBezier(0.32, 0.72, 0, 1);
		expect(ease(0)).toBe(0);
		expect(ease(1)).toBe(1);
	});

	it('matches CSS’s own curves', () => {
		// The values browsers give for `ease` and `ease-in-out` halfway through.
		expect(cubicBezier(0.25, 0.1, 0.25, 1)(0.5)).toBeCloseTo(0.8024, 3);
		expect(cubicBezier(0.42, 0, 0.58, 1)(0.5)).toBeCloseTo(0.5, 5);
		expect(cubicBezier(0, 0, 1, 1)(0.3)).toBeCloseTo(0.3, 5);
	});

	it('never goes backwards', () => {
		const ease = cubicBezier(0.32, 0.72, 0, 1);
		let last = 0;
		for (let t = 0; t <= 1; t += 0.01) {
			expect(ease(t)).toBeGreaterThanOrEqual(last - 1e-9);
			last = ease(t);
		}
	});
});

describe('sheet motion', () => {
	it('REGRESSION: on a Mac the sheet slides down out of the toolbar, clipped at its top edge', () => {
		// It rose 24 px from below, though a Mac sheet hangs from the toolbar.
		stubWindow([MAC_MEDIA]);
		const [start, , end] = frames(sheetMotion(node(52), undefined));
		expect(start).toContain('translateY(-100%)');
		expect(start).toContain('clip-path: inset(100% ');
		expect(end).toContain('translateY(0%)');
		expect(end).toContain('clip-path: inset(0% ');
	});

	it('REGRESSION: on a phone or iPad the sheet rises from the bottom edge of the screen', () => {
		// It rose only 24 px, fading in, instead of coming up from the bottom as iOS's do.
		stubWindow([], 844);
		const config = sheetMotion(node(71), undefined);
		const [start, , end] = frames(config);
		expect(start).toBe('transform: translateY(773px)');
		expect(end).toBe('transform: translateY(0px)');
		expect(config.duration).toBe(350);
		// iOS's sheet curve: most of the way there early, then settling.
		expect(config.easing!(0.5)).toBeGreaterThan(0.85);
	});

	it('only fades under Reduce Motion, on either platform', () => {
		for (const on of [[MAC_MEDIA], []]) {
			stubWindow([...on, REDUCED_MOTION_MEDIA]);
			expect(frames(sheetMotion(node(52), undefined)).join()).not.toMatch(/transform|clip/);
		}
	});
});

describe('where the admin’s moving transitions come from', () => {
	// Read as files, every component in the folder, so a new one is checked too.
	const fs = 'node:fs';
	const files = async (): Promise<[string, string][]> => {
		const { readdirSync, readFileSync } = await import(/* @vite-ignore */ fs);
		return readdirSync(new URL('.', import.meta.url))
			.filter((f: string) => f.endsWith('.svelte'))
			.map((f: string) => [f, readFileSync(new URL(f, import.meta.url), 'utf8')]);
	};

	// REGRESSION: Svelte's fly, scale and slide ran as Web Animations, which app.css's Reduce
	// Motion rule can't reach: sheets, alerts and pages still slid and zoomed with it on. They
	// come from motion.ts, which cross-fades instead; svelte/transition gives only fade (no
	// movement) and types.
	it('takes fly, scale and slide from motion.ts, never from svelte/transition', async () => {
		const moving: string[] = [];
		for (const [file, text] of await files()) {
			for (const [, typeOnly, names] of text.matchAll(
				/import\s+(type\s+)?\{([^}]*)\}\s*from\s*'svelte\/transition'/g
			)) {
				for (const name of names.split(',').map((n) => n.trim())) {
					if (!name || typeOnly || name.startsWith('type ') || name === 'fade') continue;
					moving.push(`${file}: ${name}`);
				}
			}
			expect(text, file).not.toMatch(/import\s+\*\s+as\s+\w+\s+from\s*'svelte\/transition'/);
		}
		expect(moving).toEqual([]);
	});

	it('moves a sheet with sheetMotion', async () => {
		const sheet = (await files()).find(([f]) => f === 'sheet.svelte')![1];
		expect(sheet).toMatch(/import \{[^}]*\bsheetMotion\b[^}]*\} from '\.\/motion'/);
		expect(sheet).toMatch(/\stransition:sheetMotion(\s|>|=)/);
	});
});
