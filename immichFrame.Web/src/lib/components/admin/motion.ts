import {
	fly as svelteFly,
	scale as svelteScale,
	slide as svelteSlide,
	type TransitionConfig
} from 'svelte/transition';
import { cubicOut, linear } from 'svelte/easing';

/** The Mac idiom: a window at least as wide as the sidebar layout, used with a mouse or trackpad.
 * The same media as app.css's `mac` variant. */
export const MAC_MEDIA = '(min-width: 768px) and (pointer: fine)';
export const REDUCED_MOTION_MEDIA = '(prefers-reduced-motion: reduce)';

const matches = (media: string) =>
	typeof window !== 'undefined' &&
	typeof window.matchMedia === 'function' &&
	window.matchMedia(media).matches;

/** Whether Reduce Motion is on (macOS, iOS and iPadOS accessibility settings), asked as a
 * transition starts, so turning it on applies to the next one. */
export const prefersReducedMotion = () => matches(REDUCED_MOTION_MEDIA);

/** How long the cross-fade that stands in for a movement lasts under Reduce Motion. */
export const REDUCED_FADE_MS = 150;

type Transition<N extends Element, P> = (node: N, params?: P) => TransitionConfig;

/**
 * A transition that respects Reduce Motion. Svelte runs transitions through the Web Animations
 * API, which app.css's reduced-motion rule (it zeroes CSS transitions and animations) can't
 * reach. With the setting on, the movement becomes a short cross-fade, as iOS does: nothing
 * slides, grows or scales, but a sheet or alert still doesn't pop in from nowhere.
 */
export function calm<N extends Element, P>(
	transition: Transition<N, P>,
	reduce: () => boolean = prefersReducedMotion
): Transition<N, P> {
	return (node, params) =>
		reduce()
			? { duration: REDUCED_FADE_MS, easing: linear, css: (t) => `opacity: ${t}` }
			: transition(node, params);
}

/** Svelte's own transitions, with Reduce Motion respected. */
export const fly = calm(svelteFly);
export const scale = calm(svelteScale);
export const slide = calm(svelteSlide);

/** An easing function for a CSS cubic-bezier(x1, y1, x2, y2) timing curve. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
	// Each coordinate is a cubic in the curve's own parameter s: B(s) = ((a·s + b)·s + c)·s.
	const cx = 3 * x1;
	const bx = 3 * (x2 - x1) - cx;
	const ax = 1 - cx - bx;
	const cy = 3 * y1;
	const by = 3 * (y2 - y1) - cy;
	const ay = 1 - cy - by;
	const x = (s: number) => ((ax * s + bx) * s + cx) * s;
	const dx = (s: number) => (3 * ax * s + 2 * bx) * s + cx;
	const y = (s: number) => ((ay * s + by) * s + cy) * s;
	return (t) => {
		if (t <= 0) return 0;
		if (t >= 1) return 1;
		// Newton's method finds the s whose x is t; bisection takes over where the slope is flat.
		let s = t;
		for (let i = 0; i < 8; i++) {
			const err = x(s) - t;
			if (Math.abs(err) < 1e-6) return y(s);
			const slope = dx(s);
			if (Math.abs(slope) < 1e-6) break;
			s -= err / slope;
		}
		let lo = 0;
		let hi = 1;
		s = t;
		for (let i = 0; i < 30 && hi - lo > 1e-7; i++) {
			if (x(s) < t) lo = s;
			else hi = s;
			s = (lo + hi) / 2;
		}
		return y(s);
	};
}

/** The curve iOS moves sheets and pushed pages with (the page behind uses it too, in app.css). */
export const iosSheetCurve = cubicBezier(0.32, 0.72, 0, 1);

/**
 * How a sheet comes and goes. A Mac sheet slides down out of the toolbar it hangs from, clipped
 * at its top edge so it never shows above it, as macOS sheets come out from under the title bar.
 * On a phone or an iPad the sheet rises from the bottom edge of the screen.
 */
export const sheetMotion = calm(
	(node: Element, { mac = matches(MAC_MEDIA) }: { mac?: boolean } = {}): TransitionConfig => {
		if (mac) {
			return {
				duration: 250,
				easing: cubicOut,
				// The clip reaches out past the sides and bottom so the sheet's shadow isn't cut.
				css: (_t, u) =>
					`transform: translateY(${-100 * u}%); clip-path: inset(${100 * u}% -96px -96px -96px)`
			};
		}
		// From just below the screen: the phone's sheet starts near the top, an iPad's mid-screen.
		const from = Math.max(window.innerHeight - node.getBoundingClientRect().top, 0);
		return {
			duration: 350,
			easing: iosSheetCurve,
			css: (_t, u) => `transform: translateY(${from * u}px)`
		};
	}
);
