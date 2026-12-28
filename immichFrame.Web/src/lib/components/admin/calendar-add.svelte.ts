import { checkCalendar } from '$lib/services/admin';
import { loadCalendar, type CalendarState } from './calendar-checks.svelte';

/** What pressing Add (or Add Anyway) came to. */
export type CalendarAddResult =
	/** List it: `state` is what loading it gave (none for Add Anyway). */
	| { add: true; state?: CalendarState }
	/** It can't be loaded: the reason is in `failed`, and Add is now Add Anyway. */
	| { add: false; failed: true }
	/** Nothing to do: a check is running, or this one was cancelled or overtaken. */
	| { add: false; failed?: false };

/**
 * Add Calendar…'s field: Add loads the calendar first, as adding an account checks the
 * connection. When it loads, it's added; when it doesn't, the reason is kept for the link that
 * failed, and Add becomes Add Anyway (the calendar's server may just be down).
 */
export class CalendarAdd {
	checking = $state(false);
	failed = $state<{ url: string; message: string } | null>(null);
	#checks = 0;

	/** The failure to show while the field still holds the link that failed. */
	failedFor(url: string) {
		return this.failed && this.failed.url === url ? this.failed : null;
	}

	/**
	 * Add, or Add Anyway when `url` already failed. `still` says whether the field still wants
	 * this link when the answer comes (it may have been closed or edited). (`ask` is for tests.)
	 */
	async add(
		url: string,
		days: number,
		still: () => boolean,
		ask: typeof checkCalendar = checkCalendar
	): Promise<CalendarAddResult> {
		if (this.checking) return { add: false };
		if (this.failedFor(url)) {
			this.failed = null;
			return { add: true };
		}
		const n = ++this.#checks;
		this.checking = true;
		const state = await loadCalendar(url, days, ask);
		// A check cancelled or overtaken says nothing: the newest one owns "Checking…".
		if (n !== this.#checks) return { add: false };
		this.checking = false;
		if (!still()) return { add: false };
		if (!state.ok) {
			this.failed = { url, message: state.message || 'The calendar can’t be loaded.' };
			return { add: false, failed: true };
		}
		this.failed = null;
		return { add: true, state };
	}

	/** Cancel or Escape: the check running (if any) no longer counts. */
	cancel() {
		this.#checks++;
		this.checking = false;
		this.failed = null;
	}
}
