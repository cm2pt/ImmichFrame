import { expect, it } from 'vitest';
import { render } from 'svelte/server';
import AssetInfo from './asset-info.svelte';

it('REGRESSION: captions have the clock’s shadow, so they read on a bright photo', () => {
	// The clock and the admin page's preview had it, the captions on the screen didn't.
	const { body } = render(AssetInfo, {
		props: {
			asset: { exifInfo: { description: 'At the beach' } },
			albums: [],
			showLocation: false,
			showPhotoDate: false,
			showImageDesc: true,
			showPeopleDesc: false,
			showTagsDesc: false,
			showAlbumName: false,
			split: false
		} as never
	});
	expect(body).toContain('At the beach');
	expect(/id="imageinfo" class="([^"]*)"/.exec(body)![1].split(/\s+/)).toContain('text-shadow-sm');
});
