import { describe, expect, it } from 'vitest';
import {
	calendarNames,
	calendarSource,
	cardsThatFit,
	eventCard,
	previewEvents
} from './calendar-words';

const mum = 'https://calendar.google.com/calendar/ical/mum%40example.com/private-a1/basic.ics';
const dad = 'https://calendar.google.com/calendar/ical/dad%40example.com/private-b2/basic.ics';

describe('calendarSource', () => {
	it('says where a calendar comes from, never its password', () => {
		expect(calendarSource('webcal://cal.example.test/family.ics')).toBe(
			'cal.example.test · family.ics'
		);
		expect(calendarSource('https://ann:s3cret@cal.example.test/basic.ics')).toBe(
			'cal.example.test'
		);
	});
});

describe('calendarNames', () => {
	// REGRESSION: two Google calendars both read "calendar.google.com", and so did both Remove
	// buttons.
	it('tells two calendars from one service apart', () => {
		expect(calendarNames([mum, dad], [])).toEqual([
			'calendar.google.com · mum@example.com',
			'calendar.google.com · dad@example.com'
		]);
	});

	it('uses a calendar’s own name once it has loaded', () => {
		expect(
			calendarNames(
				[mum, dad],
				[
					{ ok: true, name: 'Mum' },
					{ ok: true, name: 'Dad' }
				]
			)
		).toEqual(['Mum', 'Dad']);
		expect(
			calendarNames(
				[mum, 'https://cal.example.test/club.ics'],
				[
					{ ok: true, name: 'Family' },
					{ ok: true, name: 'Family' }
				]
			)
		).toEqual(['Family · calendar.google.com', 'Family · cal.example.test']);
	});
});

describe('previewEvents', () => {
	const at = (h: number, summary: string, day = 0) => ({
		startTime: new Date(2026, 11, 9 + day, h).toISOString(),
		endTime: new Date(2026, 11, 9 + day, h + 1).toISOString(),
		summary
	});

	// REGRESSION: any listed calendar made the preview show "Swimming" and "Dinner at Grandma’s",
	// invented events that looked real, even for a link that doesn't work.
	it('shows the calendars’ real events, first ones first', () => {
		const shown = previewEvents(
			[
				{ ok: true, events: [at(18, 'Dinner'), at(9, 'Gym', 1)] },
				{ ok: true, events: [at(14, 'Lesson')] }
			],
			7
		);
		expect(shown.events.map((e) => e.summary)).toEqual(['Lesson', 'Dinner', 'Gym']);
		expect(shown.empty).toBeNull();
	});

	// REGRESSION: the preview stopped at three events, where the frame (and a Mac or the Larger
	// preview) has room for more.
	it('gives every event, for the preview to draw as many as fit', () => {
		const five = ['A', 'B', 'C', 'D', 'E'].map((s, i) => at(9 + i, s));
		expect(previewEvents([{ ok: true, events: five }], 1).events).toHaveLength(5);
	});

	// An event without an offset (a floating time or a date in the calendar) reads as written, in
	// the browser's own time, as the frame reads it.
	it('reads a time without an offset as the browser’s own time', () => {
		const card = eventCard(
			{ startTime: '2026-12-10T15:00:00', endTime: '2026-12-10T16:00:00', summary: 'Lesson' },
			new Date(2026, 11, 10, 9),
			(d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`,
			() => 'day'
		);
		expect(card.when).toBe('15:00 - 16:00');
		const allDay = eventCard(
			{ startTime: '2026-12-11T00:00:00', endTime: '2026-12-12T00:00:00', summary: 'Trip' },
			new Date(2026, 11, 10, 9),
			(d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`,
			(d) => `${d.getDate()}`
		);
		expect(allDay.when).toBe('11 0:00 - 12 0:00');
	});

	it('says when there are no events, and nothing for a calendar that can’t be loaded', () => {
		expect(previewEvents([{ ok: true, events: [] }], 1).empty).toBe('No events today');
		expect(previewEvents([{ ok: true, events: [] }], 7).empty).toBe('No events in the next 7 days');
		expect(previewEvents([{ ok: false }], 7)).toEqual({ events: [], empty: null });
		expect(previewEvents([{ ok: true, events: [] }, { checking: true }], 7).empty).toBeNull();
		expect(previewEvents([{ ok: true, events: [] }, undefined], 7).empty).toBeNull();
	});
});

describe('eventCard', () => {
	const now = new Date(2026, 11, 9, 8);
	const time = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:00`;
	const day = (d: Date) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
	const card = (start: Date, end: Date, summary = 'Swimming') =>
		eventCard(
			{ startTime: start.toISOString(), endTime: end.toISOString(), summary },
			now,
			time,
			day
		);

	// As the frame's appointments: times over the title, the day only when it isn't today.
	it('gives the times as the frame does, with the day when it isn’t today', () => {
		expect(card(new Date(2026, 11, 9, 14), new Date(2026, 11, 9, 15))).toEqual({
			when: '14:00 - 15:00',
			summary: 'Swimming'
		});
		expect(card(new Date(2026, 11, 11, 14), new Date(2026, 11, 11, 15)).when).toBe(
			'Fri · 14:00 - 15:00'
		);
		expect(card(new Date(2026, 11, 12), new Date(2026, 11, 13), 'Trip').when).toBe(
			'Sat 00:00 - Sun 00:00'
		);
	});
});

describe('cardsThatFit', () => {
	// REGRESSION: on an iPhone the third card covered the photo's date and caption.
	it('keeps the cards that end above the photo’s date and caption, whole, from the first', () => {
		expect(cardsThatFit([200, 420, 640], 700)).toBe(3);
		expect(cardsThatFit([200, 420, 640], 600)).toBe(2);
		expect(cardsThatFit([200, 420, 640], 100)).toBe(0);
		expect(cardsThatFit([], 100)).toBe(0);
		// A card that ends right at the limit still fits.
		expect(cardsThatFit([200, 420, 600], 600)).toBe(3);
		expect(cardsThatFit([200, 420, 601], 600)).toBe(2);
	});
});
