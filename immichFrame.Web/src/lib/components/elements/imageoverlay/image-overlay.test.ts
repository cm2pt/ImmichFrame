import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type { AssetResponseDto, ExifResponseDto } from '$lib/immichFrameApi';
import ImageOverlay from './image-overlay.svelte';

const shown = (exifInfo: ExifResponseDto) => {
	const asset = { id: 'a', originalFileName: 'lake.jpg', exifInfo } as AssetResponseDto;
	return render(ImageOverlay, { props: { asset, albums: [] } }).body;
};

describe('the info panel', () => {
	it('shows the size and dimensions', () => {
		const body = shown({ fileSizeInByte: 2_621_440, exifImageWidth: 4000, exifImageHeight: 3000 });
		expect(body).toContain('Size: 2.5 MB');
		expect(body).toContain('Dimensions: 4000 x 3000');
	});

	// REGRESSION: a photo Immich has no details of said "Size: 0.0 MB" and "Dimensions: null x null".
	it('leaves out what Immich doesn’t know', () => {
		const body = shown({ fileSizeInByte: null, exifImageWidth: null, exifImageHeight: null });
		expect(body).toContain('lake.jpg');
		expect(body).not.toMatch(/Size:|Dimensions:/);
	});
});
