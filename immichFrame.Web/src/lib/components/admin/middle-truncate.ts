/**
 * A long path cut in the middle to fit `room` (px), as Finder does: the whole file name and as
 * much of the folder as fits ("/private/tmp/c…/immich.key"); when even the file name is too
 * long, its start and its end in equal shares ("/run/secr…mily-frame"). `width` measures a
 * string in the field's font.
 */
export function middleTruncate(text: string, room: number, width: (s: string) => number): string {
	if (width(text) <= room) return text;
	const cut = text.lastIndexOf('/');
	if (cut > 0) {
		const file = text.slice(cut);
		// At least a few characters of the folder, so the path still says where it starts.
		for (let n = cut - 1; n >= 4; n--) {
			const s = `${text.slice(0, n)}…${file}`;
			if (width(s) <= room) return s;
		}
	}
	for (let keep = text.length - 1; keep >= 2; keep--) {
		const head = Math.ceil(keep / 2);
		const s = `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`;
		if (width(s) <= room) return s;
	}
	return '…';
}
