import type { GlyphName } from './glyphs';

// The admin's pages, and where you are among them: the URL hash, one level per segment
// ("#look/captions", "#photos/account-2"). An empty hash is the phone's list of pages.

export type PageId = 'photos' | 'look' | 'screens' | 'security' | 'history' | 'advanced';
export const pages: { id: PageId; title: string; glyph: GlyphName; intro: string; tile: string }[] =
	[
		{
			id: 'photos',
			title: 'Photos',
			glyph: 'images',
			tile: '#0a84ff',
			intro: 'Choose which photos the frame shows.'
		},
		{
			id: 'look',
			title: 'Slideshow & Look',
			glyph: 'play',
			tile: '#bf5af2',
			intro: 'How photos appear on every screen.'
		},
		{
			id: 'screens',
			title: 'Screens',
			glyph: 'tv',
			tile: '#ff9f0a',
			intro: 'The devices showing the frame, and how to add another.'
		},
		{
			id: 'security',
			title: 'Privacy & Security',
			glyph: 'shieldCheck',
			tile: '#636366',
			intro: 'Who can see the photos, and who can change these settings.'
		},
		{
			id: 'history',
			title: 'History & Backup',
			glyph: 'refreshCw',
			tile: '#30d158',
			intro: 'Every saved change, ready to undo, and a copy of the settings to keep.'
		},
		{
			id: 'advanced',
			title: 'Advanced',
			glyph: 'gear',
			tile: '#8e8e93',
			intro: 'Caching, refreshing and home automation.'
		}
	];

export interface Place {
	page: PageId | null;
	account: number | null;
	captions: boolean;
	weather: boolean;
}

/** The place a hash names; anything it can't show reads as the nearest place it can. */
export function parsePlace(hash: string): Place {
	const [raw = '', sub = ''] = hash.replace(/^#/, '').split('/');
	// Links from before History & Backup, Privacy & Security and Advanced had their own pages.
	const id =
		raw === 'access' ? 'security' : raw === 'security' && sub === 'advanced' ? 'advanced' : raw;
	const page = pages.find((p) => p.id === id)?.id ?? null;
	return {
		page,
		account: page === 'photos' && /^account-\d+$/.test(sub) ? Number(sub.slice(8)) - 1 : null,
		captions: page === 'look' && sub === 'captions',
		weather: page === 'look' && sub === 'weather'
	};
}

/** The hash for a place ('' for the phone's list of pages). */
export function hashOf(p: Place): string {
	if (p.page === null) return '';
	const account = p.page === 'photos' && p.account !== null ? `/account-${p.account + 1}` : '';
	const sub = p.page === 'look' ? (p.captions ? '/captions' : p.weather ? '/weather' : '') : '';
	return `#${p.page}${account}${sub}`;
}
