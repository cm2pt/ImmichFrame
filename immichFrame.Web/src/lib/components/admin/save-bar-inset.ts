/** What floats over the bottom of the page: the save bar, or the toast, and their heights. */
export interface FloatingAtBottom {
	/** The save bar is up (it takes the toast's place). */
	bar: boolean;
	barHeight: number;
	/** A toast is up. */
	toast: boolean;
	toastHeight: number;
}

/**
 * How much of the bottom of the page the save bar or the toast covers, in px: the page keeps
 * that much clear below its last row, so nothing is left under them. When one goes, the page
 * eases down into the room (easeDownMs) while it slides away.
 */
export function bottomInset(f: FloatingAtBottom): number {
	return f.bar ? f.barHeight : f.toast ? f.toastHeight : 0;
}

/**
 * How long the page takes to ease down when the room below it shrinks from `before` to `after`
 * px (the bar or toast is sliding away; the ease starts with it): about 3.5 ms a pixel, from
 * 0.25 to 0.45 s, so the content comes to rest soon after and the last row moves only a few
 * pixels a frame. 0 when it doesn't shrink: room for a bar or toast arriving is made at once.
 * Below `floor` (main's own 2.5rem) nothing moves.
 */
export function easeDownMs(before: number, after: number, floor = 40): number {
	const drop = before - Math.max(after, floor);
	return drop > 0 ? Math.min(450, Math.max(250, Math.round(drop * 3.5))) : 0;
}
