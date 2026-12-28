import { describe, expect, it } from 'vitest';
import { measureButton, mustStack, resizeGuard } from './alert-fit';

describe('mustStack', () => {
	it('REGRESSION: a label wider than its half stacks the buttons instead of cutting it (G-F5)', () => {
		// "Turn Off Weather" in a 135 px half on iPhone was cut off mid-word.
		expect(
			mustStack([
				{ label: 50, room: 111 },
				{ label: 127, room: 111 }
			])
		).toBe(true);
	});

	it('REGRESSION: a label that fits its button stays side by side (D-F6)', () => {
		// "Create Secret" (about 84 px) stacked "Create a new secret?" for no reason: the check
		// compared the button's overflow, which counted its 12 px padding against the label.
		expect(
			mustStack([
				{ label: 45, room: 93 },
				{ label: 84, room: 93 }
			])
		).toBe(false);
	});

	it('allows half a pixel of rounding', () => {
		expect(mustStack([{ label: 93.4, room: 93 }])).toBe(false);
		expect(mustStack([{ label: 94, room: 93 }])).toBe(true);
	});

	it('still stacks a 30-character label on a Mac, with the narrower padding', () => {
		// "Remove Every Album From Screen" at 13 px is about 200 px; a Mac alert's half has about
		// 112 px inside its 8 px padding.
		expect(
			mustStack([
				{ label: 45, room: 112 },
				{ label: 200, room: 112 }
			])
		).toBe(true);
	});
});

describe('resizeGuard', () => {
	// A fake frame clock: callbacks run when the test advances a frame.
	function clock() {
		let queue: (() => void)[] = [];
		return {
			frame: (cb: () => void) => queue.push(cb),
			tick() {
				const now = queue;
				queue = [];
				now.forEach((cb) => cb());
			}
		};
	}

	it('REGRESSION: a resize reported during the hold is measured once it ends (N2)', () => {
		// The guard used to drop it: a real change landing in those two frames was never measured.
		const c = clock();
		let measures = 0;
		const guard = resizeGuard(() => measures++, c.frame);
		guard.run();
		expect(measures).toBe(1);
		guard.resized(); // during the hold
		c.tick();
		c.tick(); // hold ends: the missed report is measured
		expect(measures).toBe(2);
	});

	it('does not loop: a measure that resizes nothing settles', () => {
		const c = clock();
		let measures = 0;
		const guard = resizeGuard(() => measures++, c.frame);
		guard.run();
		guard.resized();
		for (let i = 0; i < 20; i++) c.tick();
		expect(measures).toBe(2);
	});

	it('measures a resize outside the hold in the next frame, not inside the callback', () => {
		const c = clock();
		let measures = 0;
		const guard = resizeGuard(() => measures++, c.frame);
		guard.run();
		c.tick();
		c.tick();
		guard.resized();
		expect(measures).toBe(1);
		c.tick();
		expect(measures).toBe(2);
	});
});

describe('measureButton', () => {
	const style = {
		width: '135px',
		paddingLeft: '12.75px',
		paddingRight: '12.75px',
		borderLeftWidth: '0px',
		borderRightWidth: '0px'
	};
	// A button laid out 135 px wide holding a 110.8 px label, drawn at `scale`.
	const button = (scale: number) => ({
		getBoundingClientRect: () => ({ width: 135 * scale }) as DOMRect,
		querySelector: () => ({ getBoundingClientRect: () => ({ width: 110.8 * scale }) })
	});

	it('REGRESSION: reads layout pixels, so the opening scale transition does not fake a fit', () => {
		// Measured at the transition's 1.08 scale, "Create Secret" (110.8 px in a 109.5 px room)
		// seemed to fit, and the guard dropped the later, true reading.
		const still = measureButton(button(1) as never, style as never);
		const scaled = measureButton(button(1.08) as never, style as never);
		expect(scaled.label).toBeCloseTo(still.label);
		expect(scaled.room).toBeCloseTo(still.room);
		expect(mustStack([scaled])).toBe(true);
	});

	it('REGRESSION: room is the fractional layout width, not offsetWidth rounded up', () => {
		// A 117.25 px button (offsetWidth 118, 91.75 px of room) holding a 92.3 px label: cut by
		// half a pixel. Read from
		// offsetWidth the room was 92, and with mustStack's 0.5 px allowance the label "fit".
		const half = {
			offsetWidth: 92 + 25.5,
			getBoundingClientRect: () => ({ width: 117.25 }) as DOMRect,
			querySelector: () => ({ getBoundingClientRect: () => ({ width: 92.3 }) })
		};
		const m = measureButton(half as never, { ...style, width: '117.25px' } as never);
		expect(m.room).toBeCloseTo(91.75);
		expect(mustStack([m])).toBe(true);
	});
});
