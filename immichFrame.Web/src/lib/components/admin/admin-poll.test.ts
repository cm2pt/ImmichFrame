import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { poll, type PollResult } from './admin-poll';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const settle = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};

// REGRESSION: the status card's screens retry (setTimeout every 30 s) outlived the page: after
// Lock it kept asking without a password, and signing in again started a second chain.
describe('poll', () => {
	it('tries again after a failure, and stops after a success', async () => {
		const answers: PollResult[] = ['retry', 'retry', 'done'];
		const task = vi.fn(async () => answers.shift() ?? 'done');
		poll(task, 30_000);
		await settle();
		expect(task).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(task).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(task).toHaveBeenCalledTimes(3);
		await vi.advanceTimersByTimeAsync(120_000);
		expect(task).toHaveBeenCalledTimes(3);
	});

	it('a throw counts as worth another try', async () => {
		let n = 0;
		const task = vi.fn(async (): Promise<PollResult> => {
			if (n++ === 0) throw new Error('offline');
			return 'done';
		});
		poll(task, 1000);
		await settle();
		await vi.advanceTimersByTimeAsync(1000);
		expect(task).toHaveBeenCalledTimes(2);
	});

	it('stop() clears the waiting try', async () => {
		const task = vi.fn(async (): Promise<PollResult> => 'retry');
		const p = poll(task, 30_000);
		await settle();
		p.stop();
		await vi.advanceTimersByTimeAsync(120_000);
		expect(task).toHaveBeenCalledTimes(1);
		expect(p.stopped).toBe(true);
	});

	it('a try in flight when stopped schedules nothing', async () => {
		let answer!: (r: PollResult) => void;
		const task = vi.fn(() => new Promise<PollResult>((resolve) => (answer = resolve)));
		const p = poll(task, 30_000);
		p.stop();
		answer('retry');
		await settle();
		await vi.advanceTimersByTimeAsync(120_000);
		expect(task).toHaveBeenCalledTimes(1);
	});

	it("'stop' (signed out) ends it", async () => {
		const task = vi.fn(async (): Promise<PollResult> => 'stop');
		const p = poll(task, 30_000);
		await settle();
		await vi.advanceTimersByTimeAsync(120_000);
		expect(task).toHaveBeenCalledTimes(1);
		expect(p.stopped).toBe(true);
	});
});
