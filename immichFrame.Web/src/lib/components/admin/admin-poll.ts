/** What one try says about the next: done, try again later, or never again (signed out). */
export type PollResult = 'done' | 'retry' | 'stop';

export interface Poller {
	/** No more tries: a timer waiting is cleared, and a try in flight schedules nothing. */
	stop(): void;
	readonly stopped: boolean;
}

/**
 * Runs `task` now, and again `every` ms after each try that asks for it ('retry', or a throw),
 * until one is 'done' or 'stop', or `stop()` is called. One chain only: a try never overlaps
 * the next, and nothing is scheduled once stopped (a page that went away, or signed out).
 * `every` can be a function, asked after each try (sooner while something is wrong).
 */
export function poll(task: () => Promise<PollResult>, every: number | (() => number)): Poller {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	const run = async () => {
		timer = undefined;
		if (stopped) return;
		let result: PollResult;
		try {
			result = await task();
		} catch {
			result = 'retry';
		}
		if (stopped) return;
		if (result === 'retry') timer = setTimeout(run, typeof every === 'number' ? every : every());
		else if (result === 'stop') stopped = true;
	};
	void run();
	return {
		stop() {
			stopped = true;
			clearTimeout(timer);
			timer = undefined;
		},
		get stopped() {
			return stopped;
		}
	};
}

/**
 * Asks `answers` every `every` ms (the first time after `every`) until the server answers, then
 * calls `then` once. Stopped like poll (the page went away, or what was waiting no longer is).
 */
export function whenBack(answers: () => Promise<boolean>, then: () => void, every: number): Poller {
	let started = false;
	return poll(async () => {
		if (!started) {
			started = true;
			return 'retry';
		}
		if (!(await answers())) return 'retry';
		then();
		return 'done';
	}, every);
}
