import type { CalendarEventDto } from '$lib/immichFrameApi';

/** What the rows and the preview read of a calendar's state (see calendar-checks.svelte.ts). */
export interface CalendarSeen {
	checking?: boolean;
	ok?: boolean;
	name?: string | null;
	events?: CalendarEventDto[];
}

const asUrl = (link: string) => {
	try {
		return new URL(link.replace(/^webcals?:/i, 'https:'));
	} catch {
		return null;
	}
};

/**
 * Where a calendar comes from, never the link itself (it can carry a password):
 * "calendar.example.com · family.ics", or just the host for a file that says nothing
 * ("basic.ics", as Google's are all called).
 */
export function calendarSource(link: string): string {
	const u = asUrl(link);
	if (!u) return link;
	const file = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '');
	return file && !/^basic\.ics$/i.test(file) ? `${u.hostname} · ${file}` : u.hostname;
}

// At most `max` characters, cut in the middle: "a-very-lo…dress.com".
const shorten = (text: string, max = 24) =>
	text.length <= max
		? text
		: `${text.slice(0, Math.ceil((max - 1) / 2))}…${text.slice(-Math.floor((max - 1) / 2))}`;

const segments = (link: string) =>
	(asUrl(link)?.pathname.split('/').filter(Boolean) ?? []).map((s) => {
		try {
			return decodeURIComponent(s);
		} catch {
			return s;
		}
	});

/**
 * Each calendar's name in the list: its own (X-WR-CALNAME) once it has loaded, otherwise where
 * it comes from. Two that would read the same ("calendar.google.com" twice) also show the first
 * part of their address that tells them apart ("calendar.google.com · mum@example.com"), so the
 * rows and their Remove buttons differ.
 */
export function calendarNames(links: string[], seen: (CalendarSeen | undefined)[]): string[] {
	const base = links.map((link, i) => seen[i]?.name?.trim() || calendarSource(link));
	return base.map((label, i) => {
		const twins = base
			.map((other, j) => (other.toLowerCase() === label.toLowerCase() ? j : -1))
			.filter((j) => j >= 0);
		if (twins.length < 2) return label;
		const mine = segments(links[i]);
		const host = asUrl(links[i])?.hostname;
		// Another host says it, when the twins come from different services.
		if (host && twins.some((j) => asUrl(links[j])?.hostname !== host) && !label.includes(host))
			return `${label} · ${host}`;
		const at = mine.findIndex((part, k) =>
			twins.some((j) => j !== i && segments(links[j])[k] !== part)
		);
		return at >= 0 ? `${label} · ${shorten(mine[at])}` : `${label} (${twins.indexOf(i) + 1})`;
	});
}

/**
 * What the live preview shows of the calendars: their real events, first ones first (three at
 * most, as there's room for), or, once every calendar has loaded, that there are none. Nothing
 * while they load, or when none of them can be loaded (their rows say so).
 */
export function previewEvents(
	seen: (CalendarSeen | undefined)[],
	days: number
): { events: CalendarEventDto[]; empty: string | null } {
	const loaded = seen.filter((s): s is CalendarSeen => !!s && !s.checking);
	const ok = loaded.filter((s) => s.ok);
	const events = ok
		.flatMap((s) => s.events ?? [])
		.sort((a, b) => Date.parse(a.startTime ?? '') - Date.parse(b.startTime ?? ''))
		.slice(0, 3);
	if (events.length || !ok.length || loaded.length < seen.length) return { events, empty: null };
	return {
		events,
		empty: days <= 1 ? 'No events today' : `No events in the next ${days} days`
	};
}

/**
 * An event as the frame's card shows it: its times over its title. On one day, "14:00 - 15:00",
 * with the day first when it isn't today ("Fri, Dec 11 · 14:00 - 15:00"); across days, both
 * ends with their day. `time` and `day` format a date as the frame does (its clock and clock
 * date formats).
 */
export function eventCard(
	event: CalendarEventDto,
	now: Date,
	time: (d: Date) => string,
	day: (d: Date) => string
): { when: string; summary: string } {
	const start = new Date(event.startTime ?? '');
	const end = new Date(event.endTime ?? '');
	const summary = event.summary ?? '';
	if (start.toDateString() === end.toDateString()) {
		const times = `${time(start)} - ${time(end)}`;
		return {
			when: start.toDateString() === now.toDateString() ? times : `${day(start)} · ${times}`,
			summary
		};
	}
	return { when: `${day(start)} ${time(start)} - ${day(end)} ${time(end)}`, summary };
}

/**
 * How many of the preview's event cards are drawn: those that end, whole, above `limit` (the top
 * of the photo's date and caption), from the first. Each card's bottom is in the stage's pixels.
 */
export function cardsThatFit(bottoms: number[], limit: number): number {
	const over = bottoms.findIndex((b) => b > limit);
	return over < 0 ? bottoms.length : over;
}
