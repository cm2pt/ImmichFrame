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

/** Reads a button in the page: its label is the [data-label] span inside it. */
export function measureButton(button: HTMLElement): MeasuredButton {
	const style = getComputedStyle(button);
	const label = button.querySelector<HTMLElement>('[data-label]');
	return {
		label: label?.getBoundingClientRect().width ?? 0,
		room:
			button.getBoundingClientRect().width -
			parseFloat(style.paddingLeft) -
			parseFloat(style.paddingRight) -
			parseFloat(style.borderLeftWidth) -
			parseFloat(style.borderRightWidth)
	};
}
