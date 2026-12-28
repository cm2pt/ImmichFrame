/** What the fit check reads of one button: its label's own width and the room inside it. */
export interface MeasuredButton {
	/** The label's width on one line. */
	label: number;
	/** The button's inner width: its width less its side padding. */
	room: number;
}

/**
 * Whether two alert buttons must stack: true when either label is wider than the room inside
 * its half of the row (labels never wrap or cut off, G-F5). Half a pixel of slack absorbs
 * sub-pixel rounding.
 */
export function mustStack(buttons: MeasuredButton[]): boolean {
	return buttons.some((b) => b.label > b.room + 0.5);
}

/** The parts of a button (and its computed style) the fit check reads. */
type ButtonLike = Pick<HTMLElement, 'getBoundingClientRect' | 'querySelector'>;
type PaddingStyle = Pick<
	CSSStyleDeclaration,
	'width' | 'paddingLeft' | 'paddingRight' | 'borderLeftWidth' | 'borderRightWidth'
>;

/**
 * Reads a button in the page: its label is the [data-label] span inside it. Measured in layout
 * pixels: the alert opens with a scale transition, and a reading taken mid-scale (rects scaled,
 * padding not) made a label that doesn't fit look as if it did. The layout width is the computed
 * `width` (border box, fractional), not offsetWidth, which is rounded to a whole pixel and could
 * add half a pixel of room on top of mustStack's own half-pixel allowance.
 */
export function measureButton(
	button: ButtonLike,
	style: PaddingStyle = getComputedStyle(button as HTMLElement)
): MeasuredButton {
	const rect = button.getBoundingClientRect().width;
	const layout = parseFloat(style.width);
	const scale = layout > 0 && rect > 0 ? rect / layout : 1;
	const label = button.querySelector<HTMLElement>('[data-label]');
	return {
		label: (label?.getBoundingClientRect().width ?? 0) / scale,
		room:
			rect / scale -
			parseFloat(style.paddingLeft) -
			parseFloat(style.paddingRight) -
			parseFloat(style.borderLeftWidth) -
			parseFloat(style.borderRightWidth)
	};
}

/**
 * Runs `measure` when the alert's rows resize, without the loop measuring would start: a
 * measure stacks or unstacks the row, which resizes it, so reports are held for two frames
 * after each measure. A report that lands then (a real change can too) is not lost: it is
 * measured once the hold ends. `frame` is requestAnimationFrame in the page.
 */
export function resizeGuard(measure: () => void, frame: (callback: () => void) => void) {
	let measuring = false;
	let missed = false;
	function run() {
		measuring = true;
		frame(() =>
			frame(() => {
				measuring = false;
				if (missed) {
					missed = false;
					run();
				}
			})
		);
		measure();
	}
	return {
		run,
		/** For the ResizeObserver: measures in the next frame, never inside its own callback. */
		resized() {
			if (measuring) missed = true;
			else frame(run);
		}
	};
}
