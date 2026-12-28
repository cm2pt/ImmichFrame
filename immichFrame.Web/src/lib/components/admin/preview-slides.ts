/** What the preview needs of a photo to lay out slides: its kind and its shape as shown. */
export interface SlidePhoto {
	type?: string | null;
	width?: number | null;
	height?: number | null;
}

/** A still taller than wide, as the frame's isPortrait reads it (a video never is). */
export function isPortrait(photo: SlidePhoto): boolean {
	return (photo.type ?? '').toUpperCase() === 'IMAGE' && (photo.height ?? 0) > (photo.width ?? 0);
}

/**
 * The preview's slides, made the way the frame makes them: with Two Portraits, the next two
 * photos share the screen only when both are portrait stills; anything else shows alone.
 */
export function previewSlides<T extends SlidePhoto>(photos: T[], split: boolean): T[][] {
	const slides: T[][] = [];
	for (let i = 0; i < photos.length; ) {
		const pair =
			split && i + 1 < photos.length && isPortrait(photos[i]) && isPortrait(photos[i + 1]);
		slides.push(photos.slice(i, i + (pair ? 2 : 1)));
		i += pair ? 2 : 1;
	}
	return slides;
}
