import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screenNameSender } from './screen-expect';

// REGRESSION: the name typed in Add a Screen only went into the link, so the screen that opened
// it was listed as "Unnamed Mac 2".
describe('screenNameSender', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('sends the name once typing pauses, not each keystroke', () => {
		const send = vi.fn();
		const sender = screenNameSender(send, 600);
		for (const typed of ['K', 'Ki', 'Kitc', 'Kitchen ']) sender.typed(typed);
		vi.advanceTimersByTime(599);
		expect(send).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(send.mock.calls).toEqual([['Kitchen']]);
	});

	it('sends at once when the field is left, and never the same name twice or a blank one', () => {
		const send = vi.fn();
		const sender = screenNameSender(send, 600);
		sender.typed('Hallway');
		sender.now('Hallway');
		vi.advanceTimersByTime(1000);
		sender.now('  ');
		sender.typed('Hallway');
		vi.advanceTimersByTime(1000);
		expect(send.mock.calls).toEqual([['Hallway']]);
	});

	it('sends nothing after it stops', () => {
		const send = vi.fn();
		const sender = screenNameSender(send, 600);
		sender.typed('Den');
		sender.stop();
		vi.advanceTimersByTime(1000);
		expect(send).not.toHaveBeenCalled();
	});
});
