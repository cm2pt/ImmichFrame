import type { AssetResponseDto } from '$lib/immichFrameApi';
import { isVideoAsset } from '$lib/constants/asset-type';

/** A still taller than wide, as shown: its EXIF rotation counts. A video never is. */
export function isPortrait(asset: AssetResponseDto): boolean {
	if (isVideoAsset(asset)) return false;
	const width = asset.exifInfo?.exifImageWidth ?? 0;
	const height = asset.exifInfo?.exifImageHeight ?? 0;
	const turned = [5, 6, 7, 8].includes(Number(asset.exifInfo?.orientation ?? 0));
	return turned ? width > height : height > width;
}

/** Whether Photo size's Fill may crop a photo to its place on the screen. Not a portrait alone on
 * a wide screen: that cuts off a large part of it, often the heads. */
export function mayCrop(portrait: boolean, split: boolean, width: number, height: number): boolean {
	return !portrait || split || width <= height;
}
