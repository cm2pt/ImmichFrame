/** What floats over the bottom of the page: the save bar, or the toast, and their heights. */
export interface FloatingAtBottom {
	/** The save bar is up (it takes the toast's place). */
	bar: boolean;
	barHeight: number;
	/** A toast is up. */
	toast: boolean;
	toastHeight: number;
	/** The height of a bar or toast still on its way out (0 once it's gone). */
	leaving: number;
}

/**
 * How much of the bottom of the page the save bar or the toast covers, in px: the page keeps
 * that much clear below its last row, so nothing is left under them. Held at a leaving one's
 * height until it has gone, so the page doesn't shrink under it as it slides away.
 */
export function bottomInset(f: FloatingAtBottom): number {
	const now = f.bar ? f.barHeight : f.toast ? f.toastHeight : 0;
	return Math.max(now, f.leaving);
}
