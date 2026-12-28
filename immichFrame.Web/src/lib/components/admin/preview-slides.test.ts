import { describe, expect, it } from 'vitest';
import { isPortrait, previewSlides } from './preview-slides';

const portrait = (id: string) => ({ id, type: 'IMAGE', width: 3000, height: 4000 });
const landscape = (id: string) => ({ id, type: 'IMAGE', width: 4000, height: 3000 });
const ids = (slides: { id: string }[][]) => slides.map((s) => s.map((p) => p.id).join('+'));

describe('previewSlides', () => {
	// REGRESSION: with Two Portraits the preview put any two photos side by side (a landscape
	// next to a portrait), which the frame never does.
	it('pairs only two portraits in a row; a landscape shows alone', () => {
		const photos = [landscape('a'), portrait('b'), portrait('c'), portrait('d'), landscape('e')];
		expect(ids(previewSlides(photos, true))).toEqual(['a', 'b+c', 'd', 'e']);
	});

	it('shows one photo at a time with One Photo', () => {
		expect(ids(previewSlides([portrait('a'), portrait('b')], false))).toEqual(['a', 'b']);
	});

	it('never pairs a video, nor a photo of unknown size', () => {
		const video = { id: 'v', type: 'VIDEO', width: 1080, height: 1920 };
		const unknown = { id: 'u', type: 'IMAGE' };
		expect(ids(previewSlides([video, portrait('a'), unknown, portrait('b')], true))).toEqual([
			'v',
			'a',
			'u',
			'b'
		]);
	});

	it('has no slides without photos', () => {
		expect(previewSlides([], true)).toEqual([]);
	});
});

describe('isPortrait', () => {
	it('is taller than wide', () => {
		expect(isPortrait(portrait('a'))).toBe(true);
		expect(isPortrait(landscape('a'))).toBe(false);
		expect(isPortrait({ type: 'IMAGE', width: 100, height: 100 })).toBe(false);
	});
});
