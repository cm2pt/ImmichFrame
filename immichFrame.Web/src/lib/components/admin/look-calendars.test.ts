import { beforeEach, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import LookCalendars from './look-calendars.svelte';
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

describe('Add Calendar…', () => {
	// REGRESSION: Add was disabled while it checked, so keyboard and VoiceOver focus fell to the
	// page through "Checking…" and after a failure; then a second press could hit Add Anyway.
	it('stays focusable while it checks, and sends focus to the link when the check fails', () => {
		const submit = /<button\s+type="submit"[\s\S]*?>/.exec(source)![0];
		expect(submit).toContain('aria-disabled={adder.checking || undefined}');
		expect(submit).not.toMatch(/(?<![-\w])disabled=\{[^}]*checking/);
		expect(source).toMatch(
			/result\.failed\) document\.getElementById\('calendar-link'\)\?\.focus\(\)/
		);
		expect(source).toContain('id="calendar-link"');
	});
});

describe('the calendar link field on a phone', () => {
	// REGRESSION: on an iPhone, "Add Anyway" squeezed the link to about 40% of the row.
	it('takes the whole row on a compact width, with Cancel and Add under it', () => {
		const input = /<input\b[^>]*id="calendar-link"[\s\S]*?\/>/.exec(source)![0];
		expect(input).toMatch(/\bbasis-full\b/);
		expect(input).toMatch(/\bsm:basis-0\b/);
		expect(source).toMatch(/<form\b[^>]*class="[^"]*\bflex-wrap\b/);
	});

	// REGRESSION: after a failed check the red reason came under Cancel / Add Anyway, away from
	// the link it is about.
	it('puts the reason between the link and Cancel / Add Anyway, and under the row when wider', () => {
		const form = /<form\b[\s\S]*?<\/form>/.exec(source)![0];
		const link = form.indexOf('id="calendar-link"');
		const reason = form.indexOf('id="calendar-problem"');
		const cancel = form.indexOf('>Cancel</button');
		expect(link).toBeGreaterThan(-1);
		expect(reason).toBeGreaterThan(link);
		expect(cancel).toBeGreaterThan(reason);
		const p = /<p\s+id="calendar-problem"[^>]*>/.exec(form)![0];
		expect(p).toMatch(/\bbasis-full\b/);
		expect(p).toMatch(/\bsm:order-last\b/);
	});
});

describe('the preview’s events', () => {
	// REGRESSION: the preview painted "No events…" on the photo, where the frame shows nothing,
	// and its events didn't look like the frame's cards.
	it('draws the frame’s cards, and nothing when there are no events', () => {
		expect(preview).not.toMatch(/agenda\.empty/);
		expect(preview).toContain('eventCard(');
		expect(preview).toContain('background:rgb(75 85 99/.9)');
	});

	// Server rendering doesn't run actions, so only the wiring is checked here; the fitting itself
	// is tested in preview-fit.test.ts.
	it('fits the cards above the photo’s date and caption', () => {
		expect(preview).toMatch(/<div\b[^>]*use:fitAboveInfo[^>]*>\s*\{#each agendaCards/);
		expect(preview).toMatch(/<div\s+data-preview-info[\s\S]*?\{#each captions/);
	});
});
