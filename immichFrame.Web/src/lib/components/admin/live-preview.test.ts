import { expect, it } from 'vitest';
import { render } from 'svelte/server';
import LivePreview from './live-preview.svelte';
import { AdminPreview } from './admin-preview.svelte';

it('REGRESSION: the small preview’s date is heavy enough to see', () => {
	// Thin, as on the frame, but a sixth of the size: its strokes all but vanished.
	const { body } = render(LivePreview, {
		props: { general: { clockDateFormat: "'today'" }, preview: new AdminPreview() }
	});
	const date = /<p\b([^>]*)>\s*today\s*<\/p>/.exec(body)![1];
	expect(date).not.toContain('font-thin');
	expect(date).toContain('font-weight:500');
});

it('REGRESSION: Ages changes what the preview shows, as it does on a screen', () => {
	const preview = new AdminPreview();
	preview.items = [
		{
			id: 'photo',
			url: 'photo.jpg',
			takenAt: '2024-04-11T18:00:00',
			people: [
				{ id: 'mia', name: 'Mia', birthDate: '2017-09-08' },
				{ id: 'leo', name: 'Leo', birthDate: null }
			]
		}
	];
	const shown = (general: object) => render(LivePreview, { props: { general, preview } }).body;

	expect(shown({ showPeopleAge: false })).toContain('Mia, Leo');
	expect(shown({ showPeopleAge: true })).toContain('Mia, 6 · Leo');
});

it('REGRESSION: writes the place as a screen does, with its region', () => {
	const preview = new AdminPreview();
	preview.items = [
		{ id: 'photo', url: 'photo.jpg', city: 'Bergen', state: 'Vestland', country: 'Norway' }
	];
	const shown = (imageLocationFormat: string) =>
		render(LivePreview, { props: { general: { imageLocationFormat }, preview } }).body;

	expect(shown('City,State,Country')).toContain('Bergen, Vestland, Norway');
	expect(shown('City,Country')).toContain('Bergen, Norway');
});

it('REGRESSION: keeps the progress bar at the bottom, as a screen does', () => {
	const { body } = render(LivePreview, {
		props: { general: { showProgressBar: true }, preview: new AdminPreview() }
	});
	const bar = /<div class="([^"]*)" style="background:/.exec(body)![1];
	expect(bar).toContain('bottom-0');
	expect(bar).not.toContain('top-0');
});

it('shows Ages on the stand-in names too, while there is no photo yet', () => {
	const { body } = render(LivePreview, {
		props: { general: { showPeopleAge: true }, preview: new AdminPreview() }
	});
	expect(body).toContain('Grandma, 68 · Leo, 5');
});

it('with Fill, shows a portrait alone whole, as a screen does', () => {
	const portrait = (id: string) => ({
		id,
		url: `${id}.jpg`,
		type: 'IMAGE',
		width: 3000,
		height: 4000
	});
	const landscape = { id: 'wide', url: 'wide.jpg', type: 'IMAGE', width: 4000, height: 3000 };
	const preview = new AdminPreview();
	preview.items = [portrait('one'), portrait('two'), landscape, portrait('alone')];
	const shown = (preview: AdminPreview) =>
		render(LivePreview, {
			props: { general: { layout: 'splitview', imageFill: true, imageZoom: true }, preview }
		}).body;
	const body = shown(preview);
	const fit = (id: string) =>
		new RegExp(`<img src="${id}\\.jpg"[^>]*class="([^"]*)"`).exec(body)![1];
	expect(fit('one')).toContain('object-cover');
	expect(fit('wide')).toContain('object-cover');
	expect(fit('alone')).toContain('object-contain');

	// Only the photo on show moves, so each one goes first: a whole one stays still.
	expect(fit('one')).toContain('kb-zoom');
	preview.items = [portrait('alone'), landscape];
	expect(shown(preview)).not.toMatch(/<img src="alone\.jpg"[^>]*kb-zoom/);
});
