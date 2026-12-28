/** Which idiom a window gets, asked the same way as app.css's `mac`, `ipad`, `split` and
 * `max-split` variants (keep them in step).
 *
 * A Mac: at least as wide as the sidebar layout, used with a mouse or trackpad. */
export const MAC_MEDIA = '(width >= 768px) and (pointer: fine)';
/** A touch iPad: iPadOS's split view from 700 px wide, so an iPad mini held upright (744 pt)
 * keeps the sidebar, and 600 px tall, so an iPhone on its side (430 pt at most) doesn't: iOS
 * Settings never splits on an iPhone. Written as "not a Mac" (coarse or no pointer). */
export const IPAD_MEDIA =
	'(width >= 700px) and (height >= 600px) and (pointer: coarse), (width >= 700px) and (height >= 600px) and (pointer: none)';
/** The split view, a sidebar beside the page: a Mac or an iPad. A short touch window, however
 * wide, is a phone. */
export const SPLIT_MEDIA = `${MAC_MEDIA}, ${IPAD_MEDIA}`;
/** Everything else: a phone, whose pages are pushed one at a time (app.css's `max-split`).
 * Range syntax (`width < 768px`), so a window of 767.99 px, as a zoomed one can be, is still a
 * phone: no width falls between the questions. */
export const PHONE_MEDIA =
	'(width < 768px) and (pointer: fine), (width < 700px), (height < 600px) and (pointer: coarse), (height < 600px) and (pointer: none)';
/** The narrowest phones, where a long line gives way to its short form. */
export const NARROW_PHONE_MEDIA = '(width < 375px)';
