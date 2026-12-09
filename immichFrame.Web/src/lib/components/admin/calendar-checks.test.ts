import { beforeEach, describe, expect, it } from 'vitest';
import type { checkCalendar } from '$lib/services/admin';
import {
	calendarStates,
	checkCalendarLink,
	loadCalendar,
	refreshCalendars,
	rememberCalendar
} from './calendar-checks.svelte';

const fake = (answer: object, status = 200) => {
	const asked: [string, number][] = [];
	const ask = (async (url: string, days: number) => {
		asked.push([url, days]);
		return { status, data: answer, headers: new Headers() };
	}) as unknown as typeof checkCalendar;
	return { ask, asked };
};

beforeEach(() => {
	for (const key of Object.keys(calendarStates)) delete calendarStates[key];
});

describe('loadCalendar', () => {
	it('gives the check’s answer, and a failed request as a calendar that can’t be loaded', async () => {
		expect(
			await loadCalendar(
				'https://cal.example.test/a.ics',
				3,
				fake({ ok: true, name: 'Club', events: [] }).ask
			)
		).toEqual({
			ok: true,
			name: 'Club',
			message: '',
			events: [],
			days: 3
		});
		expect((await loadCalendar('https://cal.example.test/a.ics', 3, fake({}, 500).ask)).ok).toBe(
			false
		);
		expect(Object.keys(calendarStates)).toEqual([]);
	});
});

describe('refreshCalendars', () => {
	it('loads each listed calendar once, again when the days change, and forgets removed ones', async () => {
		const { ask, asked } = fake({ ok: true, events: [] });
		rememberCalendar('https://old.example.test/a.ics', { ok: true }, 0);
		refreshCalendars(['webcal://cal.example.test/a.ics'], 1, ask, 0);
		refreshCalendars(['webcal://cal.example.test/a.ics'], 1, ask, 1_000);
		await Promise.resolve();
		expect(asked).toEqual([['webcal://cal.example.test/a.ics', 1]]);
		expect(Object.keys(calendarStates)).toEqual(['https://cal.example.test/a.ics']);
		refreshCalendars(['webcal://cal.example.test/a.ics'], 7, ask, 2_000);
		expect(asked.at(-1)).toEqual(['webcal://cal.example.test/a.ics', 7]);
	});

	it('keeps only the newest answer for a calendar', async () => {
		let release: (v: unknown) => void = () => {};
		const slow = (() => new Promise((r) => (release = r))) as unknown as typeof checkCalendar;
		const first = checkCalendarLink('https://cal.example.test/a.ics', 1, slow, 0);
		await checkCalendarLink(
			'https://cal.example.test/a.ics',
			1,
			fake({ ok: true, name: 'New' }).ask,
			1
		);
		release({ status: 200, data: { ok: true, name: 'Old' } });
		await first;
		expect(calendarStates['https://cal.example.test/a.ics'].name).toBe('New');
	});
});
