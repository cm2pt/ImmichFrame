import { beforeEach, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import LookCalendars from './look-calendars.svelte';
import CalendarLinkField from './calendar-link-field.svelte';
import LivePreview from './live-preview.svelte';
import { AdminPreview } from './admin-preview.svelte';
import { calendarStates, rememberCalendar } from './calendar-checks.svelte';

const link = 'https://cal.example.test/family.ics';
const page = (days = 3) =>
	render(LookCalendars, { props: { general: { webcalendars: [link], calendarDaysAhead: days } } })
		.body;

const sources = import.meta.glob(['./look-calendars.svelte', './live-preview.svelte'], {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;
const source = sources['./look-calendars.svelte'];
const preview = sources['./live-preview.svelte'];

beforeEach(() => {
	for (const key of Object.keys(calendarStates)) delete calendarStates[key];
});

describe('a calendar row', () => {
	// REGRESSION: VoiceOver on the Remove button didn't hear why the calendar can't be loaded, and
	// a row turning red wasn't announced.
	it('describes its Remove button by its state, and has a polite place to announce it', () => {
		rememberCalendar(link, {
			ok: false,
			name: 'Family',
			message: 'The calendar’s server can’t be reached. Check the link.',
			days: 3
		});
		const body = page();
		const remove = /<button\b[^>]*id="remove-calendar-0"[^>]*>/.exec(body)![0];
		expect(remove).toContain('aria-describedby="calendar-state-0"');
		expect(body).toMatch(/id="calendar-state-0"[^>]*>The calendar’s server can’t be reached/);
		expect(body).toMatch(/<p class="sr-only" aria-live="polite">/);
	});
});

describe('no events', () => {
	// REGRESSION: "No events in the next 3 days" was painted on the preview's photo, where the
	// frame shows nothing. It's said under "Show events for" instead.
	it('says so under "Show events for"', () => {
		rememberCalendar(link, { ok: true, name: 'Family', events: [], days: 3 });
		expect(page()).toContain('No events in the next 3 days');
	});
});

const field = (
	props: Partial<{ value: string; problem: string; failed: string | null; checking: boolean }>
) =>
	render(CalendarLinkField, {
		props: {
			value: 'https://cal.example.test/a.ics',
			problem: '',
			failed: null,
			checking: false,
			onsubmit: () => {},
			oncancel: () => {},
			...props
		}
	}).body;
const tag = (html: string, pattern: RegExp) => pattern.exec(html)?.[0] ?? '';
const submit = (html: string) => tag(html, /<button[^>]*type="submit"[^>]*>[^<]*/);
const classes = (element: string) => (/class="([^"]*)"/.exec(element)?.[1] ?? '').split(/\s+/);

describe('Add Calendar…', () => {
	// REGRESSION: Add was disabled while it checked, so keyboard and VoiceOver focus fell to the
	// page through "Checking…" and after a failure; then a second press could hit Add Anyway.
	it('stays focusable while it checks', () => {
		const checking = submit(field({ checking: true }));
		expect(checking).toContain('aria-disabled="true"');
		expect(checking).not.toMatch(/\sdisabled(=|\s|>)/);
		expect(checking).toMatch(/>Checking…$/);
		expect(submit(field({ value: '' }))).toMatch(/\sdisabled(=""|\s|>)/);
		expect(submit(field({ failed: 'The calendar’s server can’t be reached.' }))).toMatch(
			/>Add Anyway$/
		);
	});

	// Focus is moved by the page's script after the check fails, which server rendering doesn't
	// run: only that line is checked here.
	it('sends focus to the link when the check fails', () => {
		expect(source).toMatch(
			/result\.failed\) document\.getElementById\('calendar-link'\)\?\.focus\(\)/
		);
		expect(field({})).toContain('id="calendar-link"');
	});
});

describe('the calendar link field on a phone', () => {
	// REGRESSION: on an iPhone, "Add Anyway" squeezed the link to about 40% of the row.
	it('takes the whole row on a compact width, with Cancel and Add under it', () => {
		const body = field({ failed: 'The calendar’s server can’t be reached.' });
		expect(classes(tag(body, /<form[^>]*>/))).toContain('flex-wrap');
		const input = classes(tag(body, /<input[^>]*id="calendar-link"[^>]*>/));
		expect(input).toContain('basis-full');
		expect(input).toContain('sm:basis-0');
	});

	// REGRESSION: after a failed check the red reason came under Cancel / Add Anyway, away from
	// the link it is about.
	it('puts the reason between the link and Cancel / Add Anyway, and under the row when wider', () => {
		const body = field({ failed: 'The calendar’s server can’t be reached.' });
		const link = body.indexOf('id="calendar-link"');
		const reason = body.indexOf('id="calendar-problem"');
		const cancel = body.indexOf('>Cancel</button');
		expect(link).toBeGreaterThan(-1);
		expect(reason).toBeGreaterThan(link);
		expect(cancel).toBeGreaterThan(reason);
		const p = classes(tag(body, /<p[^>]*id="calendar-problem"[^>]*>/));
		expect(p).toContain('basis-full');
		expect(p).toContain('sm:order-last');
		expect(body).toContain('aria-describedby="calendar-problem"');
	});

	it('says nothing under the link when there’s nothing wrong', () => {
		expect(field({})).not.toContain('calendar-problem');
	});
});

describe('the preview’s events', () => {
	// REGRESSION: the preview painted "No events…" on the photo, where the frame shows nothing,
	// and its events didn't look like the frame's cards.
	it('draws the frame’s cards, and nothing when there are no events', () => {
		const at = (h: number) => {
			const d = new Date();
			d.setHours(h, 0, 0, 0);
			return d.toISOString();
		};
		const drawn = () =>
			render(LivePreview, {
				props: {
					general: { webcalendars: [link], calendarDaysAhead: 3 },
					preview: new AdminPreview()
				}
			}).body;
		const cards = (html: string) =>
			[...html.matchAll(/style="background:rgb\(75 85 99\/\.9\)"[^>]*>([\s\S]*?)<\/div>/g)].map(
				(m) =>
					m[1]
						.replace(/<[^>]*>/g, ' ')
						.replace(/\s+/g, ' ')
						.trim()
			);
		const events = ['Gym', 'Lesson', 'Dinner', 'Film', 'Bath'].map((summary, i) => ({
			summary,
			startTime: at(18 + i),
			endTime: at(19 + i)
		}));
		rememberCalendar(link, { ok: true, name: 'Family', events, days: 3 });
		// Every event is drawn; the preview hides those that don't fit once it's on screen.
		expect(cards(drawn()).map((c) => c.split(' ').pop())).toEqual([
			'Gym',
			'Lesson',
			'Dinner',
			'Film',
			'Bath'
		]);
		rememberCalendar(link, { ok: true, name: 'Family', events: [], days: 3 });
		const empty = drawn();
		expect(cards(empty)).toEqual([]);
		expect(empty).not.toContain('No events');
	});

	// Server rendering doesn't run actions, so only the wiring is checked here; the fitting itself
	// is tested in preview-fit.test.ts.
	it('fits the cards above the photo’s date and caption', () => {
		expect(preview).toMatch(/<div\b[^>]*use:fitAboveInfo[^>]*>\s*\{#each agendaCards/);
		expect(preview).toMatch(/<div\s+data-preview-info[\s\S]*?\{#each captions/);
	});
});
