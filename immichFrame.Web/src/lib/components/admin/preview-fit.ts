import { cardsThatFit } from './calendar-words';

/** The space kept between the last card and the photo's date and caption, in stage pixels. */
export const INFO_GAP = 12;

/**
 * Action for the preview's event cards (the element holding them, on the stage): as many cards
 * as fit whole above the photo's date and caption are drawn, the rest hidden, as on the frame.
 * Their text keeps a legible size however small the preview is, so a phone shows fewer than a
 * Mac or the Larger preview. Measured in the stage's own pixels, which its scale transform
 * doesn't change. It measures again when the cards, the stage or the date and caption change
 * size, and when the date and caption come or go (`[data-preview-info]`, on the stage).
 */
export function fitAboveInfo(node: HTMLElement) {
	const stage = node.parentElement!;
	let info: HTMLElement | null = null;
	const update = () => {
		const now = stage.querySelector<HTMLElement>('[data-preview-info]');
		if (now !== info) {
			if (info) resized.unobserve(info);
			info = now;
			if (info) resized.observe(info);
		}
		const limit = (info ? info.offsetTop : stage.offsetHeight) - INFO_GAP;
		const cards = [...node.children] as HTMLElement[];
		const shown = cardsThatFit(
			cards.map((c) => node.offsetTop + c.offsetTop + c.offsetHeight),
			limit
		);
		cards.forEach((c, i) => (c.style.visibility = i < shown ? '' : 'hidden'));
	};
	const resized = new ResizeObserver(update);
	const changed = new MutationObserver(update);
	resized.observe(node);
	resized.observe(stage);
	changed.observe(stage, { childList: true });
	update();
	return {
		destroy() {
			resized.disconnect();
			changed.disconnect();
		}
	};
}

/** The row under the larger preview: what it shows, and Done. */
export const LARGER_ROW = 60;

/**
 * The larger preview's frame, as big as the screen has room for with that row under it. On a phone
 * held upright the frame is turned sideways, so it uses the screen's height rather than its narrow
 * width; the row keeps its way up, where a thumb reaches it.
 */
export function largerFrame(viewW: number, viewH: number) {
	const turned = viewH > viewW && viewW < 700;
	const width = Math.floor(
		turned
			? Math.min(viewH - LARGER_ROW - 48, (viewW - 24) * (16 / 9), 1280)
			: Math.min(viewW - 32, (viewH - LARGER_ROW - 32) * (16 / 9), 1280)
	);
	return { turned, width, height: Math.round((width * 9) / 16) };
}
