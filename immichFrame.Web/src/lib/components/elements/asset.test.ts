import { expect, it } from 'vitest';
import { render } from 'svelte/server';
import Asset from './asset.svelte';
import { AssetTypeEnum } from '$lib/immichFrameApi';

const shown = (
	width: number,
	height: number,
	split: boolean,
	imageFill: boolean,
	thumbhash?: string
) => {
	const { body } = render(Asset, {
		props: {
			asset: [
				'photo.jpg',
				{
					id: 'a',
					type: AssetTypeEnum.Image,
					thumbhash,
					exifInfo: { exifImageWidth: width, exifImageHeight: height }
				},
				[],
				[]
			],
			split,
			imageFill,
			imageZoom: true,
			imagePan: true,
			interval: 30
		} as never
	});
	return {
		photo: /<img class="([^"]*)" src="photo\.jpg"/.exec(body)![1],
		images: body.match(/<img /g)!.length,
		moves: /class="relative w-full h-full\s+zoom pan/.test(body)
	};
};

it('REGRESSION: with Fill, a portrait alone on a wide screen is shown whole', () => {
	// It filled the width, which cut off a large part of it, often the heads.
	expect(shown(3000, 4000, false, true).photo).toContain('object-contain');
	// As high as the screen: Fit's classes would leave a small photo small.
	expect(shown(3000, 4000, false, true).photo).toContain('w-screen max-h-dvh-safe');
	expect(shown(3000, 4000, true, true).photo).toContain('object-cover');
	expect(shown(4000, 3000, false, true).photo).toContain('object-cover');
	expect(shown(4000, 3000, false, false).photo).toContain('object-contain');
});

it('keeps that portrait still: zoom and pan would push its edges off the screen', () => {
	expect(shown(3000, 4000, false, true).moves).toBe(false);
	expect(shown(3000, 4000, true, true).moves).toBe(true);
	expect(shown(4000, 3000, false, true).moves).toBe(true);
	expect(shown(3000, 4000, false, false).moves).toBe(true);
});

it('draws the blurred background, and no empty image box for a photo without one', () => {
	expect(shown(3000, 4000, false, true, '1QcSHQRnh493V4dIh4eXh1h4kJUI').images).toBe(2);
	expect(shown(3000, 4000, false, true).images).toBe(1);
});
