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

const buttons = (busy: boolean, disabled = false) =>
	[
		...render(Sheet, {
			props: {
				title: 'Add Immich Account',
				onclose: () => {},
				confirm: { label: busy ? 'Verifying…' : 'Add', busy, disabled, onconfirm: () => {} },
				children
			}
		}).body.matchAll(/<button[^>]*>(?:Verifying…|Add)<\/button>/g)
	].map((m) => m[0]);

describe('a sheet’s confirm button', () => {
	// Two branches changed this button, one for how it's drawn and one for when it can be pressed:
	// Add Anyway is plain in the nav bar and at the bottom, and the photos page asks for it.
	it('Add Anyway is drawn as a plain button in both places', () => {
		const drawn = (plain: boolean) =>
			[
				...render(Sheet, {
					props: {
						title: 'Add Immich Account',
						onclose: () => {},
						confirm: { label: 'Add Anyway', plain, onconfirm: () => {} },
						children
					}
				}).body.matchAll(/<button[^>]*>Add Anyway<\/button>/g)
			].map((m) => /font-semibold|bg-accent/.test(m[0]));
		expect(drawn(true)).toEqual([false, false]);
		expect(drawn(false)).toEqual([true, true]);
	});

	// REGRESSION: Add was disabled while “Verifying…”, so pressing it (or Return) dropped keyboard
	// and VoiceOver focus to <body> until the check came back.
	it('stays focusable while it works: aria-disabled, not disabled', () => {
		const shown = buttons(true);
		expect(shown).toHaveLength(2); // the phone's nav bar and the Mac's bottom row
		for (const b of shown) {
			expect(b).toContain('aria-disabled="true"');
			expect(b).not.toMatch(/\sdisabled(=""|\s|>)/);
		}
	});

	it('is disabled while the sheet can’t be confirmed yet', () => {
		for (const b of buttons(false, true)) {
			expect(b).toMatch(/\sdisabled(=""|\s|>)/);
			expect(b).not.toContain('aria-disabled=');
		}
	});
});

const photos = (
	import.meta.glob('./page-photos.svelte', {
		query: '?raw',
		import: 'default',
		eager: true
	}) as Record<string, string>
)['./page-photos.svelte'];

describe('Add Immich Account while it checks', () => {
	// Verifying… is busy, not disabled: a disabled Add would drop focus, and a sheet takes a
	// disabled button to mean "something required is empty" and sends Return to the next field.
	it('marks Add busy, and leaves disabled to what is still missing', () => {
		expect(photos).toMatch(/disabled: !draftReady,\s*busy: verifying,/);
	});
});

describe('a new Add Immich Account sheet', () => {
	// REGRESSION: a key refused in an earlier sheet was remembered: typing it again showed Add
	// Anyway with no reason, and it added the account without a check.
	it('forgets the checks of earlier sheets', () => {
		expect(photos).toMatch(
			/function startNewAccount\(\) \{[^}]*draft = \{\};[^}]*failedFor = verifiedFor = null;\s*\}/
		);
	});
});
