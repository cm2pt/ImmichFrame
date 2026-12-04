/** The largest n in [lo, hi] for which fits(n) holds (fits is true up to some n, then false). */
function largest(lo: number, hi: number, fits: (n: number) => boolean): number | null {
	if (hi < lo || !fits(lo)) return null;
	while (lo < hi) {
		const mid = Math.ceil((lo + hi) / 2);
		if (fits(mid)) lo = mid;
		else hi = mid - 1;
	}
	return lo;
}

/**
 * A long path cut in the middle to fit `room` (px), as Finder does: the whole file name and as
 * much of the folder as fits ("/private/tmp/c…/immich.key"); when even the file name is too
 * long, its start and its end in equal shares ("/run/secr…mily-frame"). `width` measures a
 * string in the field's font. Each cut is found by halving, so a long path costs a handful of
 * measurements, not one per character.
 */
export function middleTruncate(text: string, room: number, width: (s: string) => number): string {
	if (width(text) <= room) return text;
	const cut = text.lastIndexOf('/');
	if (cut > 0) {
		const file = text.slice(cut);
		const finder = (n: number) => `${text.slice(0, n)}…${file}`;
		// At least a few characters of the folder, so the path still says where it starts.
		const n = largest(4, cut - 1, (k) => width(finder(k)) <= room);
		if (n !== null) return finder(n);
	}
	const both = (keep: number) => {
		const head = Math.ceil(keep / 2);
		return `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`;
	};
	const keep = largest(2, text.length - 1, (k) => width(both(k)) <= room);
	return keep === null ? '…' : both(keep);
}

/** A canvas `font` from computed longhands (not every engine serialises the `font` shorthand). */
export function fontOf(style: {
	fontStyle: string;
	fontWeight: string;
	fontSize: string;
	fontFamily: string;
}): string {
	return `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
}

// One 2D context for every field on the page, made the first time a path is measured.
let context: CanvasRenderingContext2D | null | undefined;

/** Measures text in `font` with the shared canvas; null where there is no canvas. */
export function textWidth(font: string): ((s: string) => number) | null {
	context ??= document.createElement('canvas').getContext('2d');
	if (!context) return null;
	const ctx = context;
	return (s) => {
		ctx.font = font;
		return ctx.measureText(s).width;
	};
}
