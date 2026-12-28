import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { index } from './settings-search.svelte';
import PageLook from './page-look.svelte';
import type { GeneralSettings } from '$lib/immichFrameApi';

/** The rows and groups a search result can land on (the shell's jumpTo looks for these two). */
function places(general: GeneralSettings, sub?: 'captions' | 'weather') {
	const { body } = render(PageLook, {
		props: {
			general,
			accounts: [{ showVideos: true }] as never,
			captions: sub === 'captions',
			weather: sub === 'weather'
		}
	});
	return [...body.matchAll(/(?:data-setting|<section[^>]* aria-label)="([^"]*)"/g)].map((m) =>
		m[1].replaceAll('&amp;', '&')
	);
}

const look = index.filter((e) => e.page === 'look' && e.title !== 'Preview');
const everything: GeneralSettings = {
	showClock: true,
	showPeopleDesc: true,
	style: 'solid',
	weatherApiKey: 'saved-key:weather',
	webcalendars: ['https://example.com/family.ics']
};

// REGRESSION: Weather and Location opened Clock & Captions, and Show events for stayed on
// Slideshow & Look: none of those pages has the row.
describe('a search result opens the page that has its row', () => {
	it.each(look.map((e) => [e.title, e] as const))('%s', (title, entry) => {
		expect(places(everything, entry.sub)).toContain(title);
	});

	it.each(look.filter((e) => e.gate).map((e) => [e.title, e.gate!] as const))(
		'%s, while it’s hidden: the setting that shows it',
		(_, gate) => {
			const without: GeneralSettings = { showClock: false, showPeopleDesc: false, style: 'none' };
			expect(gate.ok(without)).toBe(false);
			expect(places(without, gate.sub)).toContain(gate.unlock);
		}
	);

	it.each(look.filter((e) => !e.gate).map((e) => [e.title, e] as const))(
		'%s, with nothing set up yet',
		(title, entry) => {
			expect(places({ showClock: false, showPeopleDesc: false }, entry.sub)).toContain(title);
		}
	);
});
