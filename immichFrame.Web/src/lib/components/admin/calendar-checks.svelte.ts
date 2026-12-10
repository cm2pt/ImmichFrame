import { checkCalendar } from '$lib/services/admin';
import type { CalendarEventDto } from '$lib/immichFrameApi';
import { calendarKey } from './admin-editor.svelte';

/** What loading a calendar link gave, as the frame would load it. */
export interface CalendarState {
	/** Still loading. */
	checking?: boolean;
	/** It's a calendar the frame can read. */
	ok?: boolean;
	/** Its own name (X-WR-CALNAME), when it has one. */
	name?: string | null;
	/** Why the frame can't use it, in the page's words. */
	message?: string;
	/** Its events from today, for `days` days. */
	events?: CalendarEventDto[];
	days?: number;
	at?: number;
	/** Which check this is: only the newest check of a calendar lands. */
	ticket?: number;
}

/**
 * Each listed calendar's state, by calendarKey, shared by the calendar rows (which say when one
 * can't be loaded, and show its name) and the live preview (which shows its real events).
 */
export const calendarStates: Record<string, CalendarState> = $state({});

// A calendar is loaded again after this long, or when "Show events for" changes.
const KEEP_MS = 5 * 60_000;
let tickets = 0;

const unchecked = 'The calendar couldn’t be checked. Try again later.';

/**
 * Loads a calendar link as the frame would (see CalendarState). A failed request reads as a
 * calendar that can't be loaded. Nothing is kept: Add Calendar… checks a link before it's
 * listed. (`ask` is for tests.)
 */
export async function loadCalendar(
	url: string,
	days: number,
	ask: typeof checkCalendar = checkCalendar
): Promise<CalendarState> {
	try {
		const res = await ask(url, days);
		if (res.status !== 200) return { ok: false, message: unchecked, days };
		return {
			ok: !!res.data.ok,
			name: res.data.name ?? null,
			message: res.data.message ?? '',
			events: res.data.events ?? [],
			days
		};
	} catch {
		return { ok: false, message: unchecked, days };
	}
}

/** Keeps a calendar's state, as just loaded (a calendar Add Calendar… checked, now listed). */
export function rememberCalendar(url: string, state: CalendarState, now = Date.now()) {
	calendarStates[calendarKey(url)] = { ...state, at: now, ticket: ++tickets };
}

/** Loads a listed calendar and keeps the answer for the rows and the preview. */
export async function checkCalendarLink(
	url: string,
	days: number,
	ask: typeof checkCalendar = checkCalendar,
	now = Date.now()
): Promise<CalendarState> {
	const key = calendarKey(url);
	const ticket = ++tickets;
	calendarStates[key] = { ...calendarStates[key], checking: true, days, at: now, ticket };
	const done = { ...(await loadCalendar(url, days, ask)), at: now, ticket };
	// Only the newest check of a calendar lands (an older one may answer last), and none for a
	// calendar removed meanwhile.
	if (calendarStates[key]?.ticket === ticket) calendarStates[key] = done;
	return done;
}

/**
 * Keeps calendarStates in step with the listed calendars: each is loaded when it has no
 * answer yet, when its answer is old, or when "Show events for" changed; calendars no longer
 * listed are forgotten.
 */
export function refreshCalendars(
	urls: string[],
	days: number,
	ask: typeof checkCalendar = checkCalendar,
	now = Date.now()
) {
	const keys = urls.map(calendarKey);
	for (const key of Object.keys(calendarStates))
		if (!keys.includes(key)) delete calendarStates[key];
	for (const url of urls) {
		const known = calendarStates[calendarKey(url)];
		if (known && known.days === days && (known.checking || now - (known.at ?? 0) < KEEP_MS))
			continue;
		void checkCalendarLink(url, days, ask, now);
	}
}

/**
 * The listed calendars (by index) whose check just ended in "can't be loaded", for the page to
 * announce once. `wasChecking` remembers, by calendarKey, which were loading last time.
 */
export function justFailed(urls: string[], wasChecking: Record<string, boolean>): number[] {
	const out: number[] = [];
	for (const [i, url] of urls.entries()) {
		const key = calendarKey(url);
		const state = calendarStates[key];
		if (wasChecking[key] && state && !state.checking && !state.ok) out.push(i);
		wasChecking[key] = !!state?.checking;
	}
	return out;
}
