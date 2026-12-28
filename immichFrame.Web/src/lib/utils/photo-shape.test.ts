import { describe, expect, it } from 'vitest';
import { AssetTypeEnum, type AssetResponseDto } from '$lib/immichFrameApi';
import { isPortrait, mayCrop } from './photo-shape';

const photo = (
	width?: number,
	height?: number,
	orientation?: string,
	type: AssetTypeEnum = AssetTypeEnum.Image
) =>
	({
		type,
		exifInfo: { exifImageWidth: width, exifImageHeight: height, orientation }
	}) as unknown as AssetResponseDto;

describe('isPortrait', () => {
	it('is taller than wide', () => {
		expect(isPortrait(photo(3000, 4000))).toBe(true);
		expect(isPortrait(photo(4000, 3000))).toBe(false);
		expect(isPortrait(photo(3000, 3000))).toBe(false);
	});

	it('counts the camera’s rotation', () => {
		expect(isPortrait(photo(4000, 3000, '6'))).toBe(true);
		expect(isPortrait(photo(3000, 4000, '8'))).toBe(false);
		expect(isPortrait(photo(4000, 3000, '3'))).toBe(false);
	});

	it('is never a video, nor a photo of unknown size', () => {
		expect(isPortrait(photo(3000, 4000, undefined, AssetTypeEnum.Video))).toBe(false);
		expect(isPortrait(photo())).toBe(false);
	});
});

describe('mayCrop (Photo size: Fill)', () => {
	it('keeps a portrait alone whole on a wide screen, where Fill would cut off a large part of it', () => {
		expect(mayCrop(true, false, 1920, 1080)).toBe(false);
	});

	it('fills everything else: two portraits, a landscape photo, an upright screen', () => {
		expect(mayCrop(true, true, 1920, 1080)).toBe(true);
		expect(mayCrop(false, false, 1920, 1080)).toBe(true);
		expect(mayCrop(true, false, 1080, 1920)).toBe(true);
	});
});
