import { describe, expect, it } from 'vitest';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import Sheet from './sheet.svelte';

// The phone's nav bar: Cancel, the title, and the sheet's button, in one row.
const navBar = (label: string) => {
	const { body } = render(Sheet, {
		props: {
			title: 'Add Immich Account',
			onclose: () => {},
			confirm: { label, plain: true, onconfirm: () => {} },
			children: createRawSnippet(() => ({ render: () => '<p>Fields</p>' }))
		}
	});
	const bar = body.slice(body.indexOf('grid-cols-[1fr_auto_1fr]'), body.indexOf('overflow-y-auto'));
	const classes = (tag: RegExpMatchArray) => tag[1].split(/\s+/);
	return {
		buttons: [...bar.matchAll(/<button[^>]*class="([^"]*)"[^>]*>([^<]*)</g)].map((m) => ({
			label: m[2].trim(),
			classes: classes(m)
		})),
		title: classes(bar.match(/<h2[^>]*class="([^"]*)"/)!)
	};
};

describe('the sheet’s nav bar on a phone', () => {
	// REGRESSION: on an iPhone "Add Anyway" broke onto two lines while the title still had room
	// to give; the buttons keep to one line and the title is cut short first.
	it('its buttons never wrap, and the title is what gets cut short', () => {
		const { buttons, title } = navBar('Add Anyway');
		expect(buttons.map((b) => b.label)).toEqual(['Cancel', 'Add Anyway']);
		for (const button of buttons) expect(button.classes).toContain('whitespace-nowrap');
		expect(title).toContain('truncate');
	});
});
