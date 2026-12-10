import { describe, expect, it } from 'vitest';
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import Sheet from './sheet.svelte';
import AlertDialog from './alert-dialog.svelte';

const children = createRawSnippet(() => ({ render: () => '<p>Made-up content</p>' }));
const sheet = () =>
	render(Sheet, { props: { title: 'Change Password', onclose: () => {}, children } }).body;
/** The opening tag of the first element whose class list contains `marker`. */
const tag = (body: string, marker: string) =>
	new RegExp(`<[a-z0-9]+\\b[^>]*class="[^"]*${marker}[^"]*"[^>]*>`).exec(body)![0];

describe('a sheet on each platform', () => {
	it('REGRESSION: an iPad gets the nav bar with Cancel and Done, not the Mac’s bottom buttons', () => {
		// From 768 px every device got the macOS sheet: no nav bar, and 13.8 px push buttons at
		// the bottom, under a finger on an iPad.
		const body = sheet();
		expect(tag(body, 'grid-cols-\\[1fr_auto_1fr\\]')).toMatch(/(\s|")mac:hidden(\s|")/);
		expect(tag(body, 'justify-end gap-2 px-5')).toMatch(/hidden[^"]*(\s)mac:flex(\s|")/);
	});

	it('hangs from the toolbar only on a Mac; an iPad’s is centred', () => {
		const body = sheet();
		const backdrop = tag(body, 'fixed inset-0 z-50');
		expect(backdrop).toContain('split:items-center');
		expect(backdrop).toContain('mac:items-start mac:pt-[52px]');
	});

	it('REGRESSION: an iPad’s is a form sheet 540 pt wide and at least 540 pt tall, short of the screen', () => {
		// It fitted its content, 231 px for Change Password: a strip, not iPadOS's form sheet.
		const panel = tag(sheet(), 'rounded-t-\\[10px\\]');
		expect(panel).toMatch(/(\s|")ipad:min-h-\[min\(540px,calc\(100dvh-76px\)\)\](\s|")/);
		expect(panel).toContain('split:max-h-[calc(100dvh-76px)]');
		// iPadOS's form sheet is 540 pt wide too; it was the Mac's 30 rem (510 px).
		expect(panel).toMatch(/(\s|")ipad:w-\[540px\](\s|")/);
	});
});

describe('an alert on each platform', () => {
	it('REGRESSION: an iPad gets iOS’s alert; the app icon and push buttons are a Mac’s', () => {
		const { body } = render(AlertDialog, {
			props: {
				title: 'Remove Grandma?',
				buttons: [
					{ label: 'Cancel', role: 'cancel', onclick: () => {} },
					{ label: 'Remove', role: 'destructive', onclick: () => {} }
				]
			}
		});
		expect(body).not.toMatch(/(?<![\w-])(md|split):/);
		expect(tag(body, 'mb-2\\.5 hidden h-12')).toContain('mac:block');
	});
});
