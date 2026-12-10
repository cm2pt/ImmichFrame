/** Which idiom a window gets, asked the same way as app.css's `mac`, `ipad`, `split` and
 * `max-split` variants (keep them in step).
 *
 * A Mac: at least as wide as the sidebar layout, used with a mouse or trackpad. */
export const MAC_MEDIA = '(min-width: 768px) and (pointer: fine)';
/** A touch iPad: iPadOS's split view from 700 px, so an iPad mini held upright (744 pt) keeps
 * the sidebar. Written as "not a Mac" (coarse or no pointer), so no window gets neither. */
export const IPAD_MEDIA =
	'(min-width: 700px) and (pointer: coarse), (min-width: 700px) and (pointer: none)';
/** The split view, a sidebar beside the page: a Mac or an iPad. */
export const SPLIT_MEDIA = `(min-width: 768px), ${IPAD_MEDIA}`;
