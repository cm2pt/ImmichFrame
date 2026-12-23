/** Where the Mac popover goes, in window coordinates. */
export interface PopoverPlace {
	left: number;
	/** The popover's top edge, or its bottom edge when it opens upward (`up`). */
	top: number;
	up: boolean;
	/** Height of the results list, in px. */
	maxList: number;
}

const GAP = 6; // between the row and the popover
const EDGE = 8; // the popover never comes closer than this to the window's edges
const CHROME = 70; // the popover's search field and padding around the list
const MIN_LIST = 200; // at least five results
const MAX_LIST = 288;

/**
 * Places the picker's popover by the row that opened it: below it when there's room for the
 * full list there or at least as much room as above, otherwise above, and always inside the
 * window (measured against the window, not a sheet the row may sit in, as a macOS popover is).
 */
export function placePopover(
	row: { top: number; bottom: number; left: number },
	win: { width: number; height: number },
	width = 352
): PopoverPlace {
	const below = win.height - EDGE - row.bottom - GAP;
	const above = row.top - GAP - EDGE;
	const up = below < MAX_LIST + CHROME && above > below;
	const maxList = Math.max(MIN_LIST, Math.min(MAX_LIST, (up ? above : below) - CHROME));
	const height = maxList + CHROME;
	const top = up
		? // The bottom edge: by the row, but low enough that the top stays inside the window.
			Math.min(win.height - EDGE, Math.max(row.top - GAP, EDGE + height))
		: Math.max(EDGE, Math.min(row.bottom + GAP, win.height - EDGE - height));
	return {
		left: Math.max(12, Math.min(row.left, win.width - width - 12)),
		top,
		up,
		maxList
	};
}

/**
 * The back button of the picker pushed inside a sheet on a phone, as iOS labels it: the sheet's
 * name ("Albums") while it fits beside the title, else "Back", else the chevron alone. Widths in
 * px: the words as drawn, and the room for them.
 */
export function pushedBackText(
	parent: string,
	widths: { parent: number; back: number; room: number }
): string {
	if (parent && widths.parent <= widths.room) return parent;
	return widths.back <= widths.room ? 'Back' : '';
}
