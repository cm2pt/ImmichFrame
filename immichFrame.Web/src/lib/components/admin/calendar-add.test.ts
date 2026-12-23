import { describe, expect, it } from 'vitest';
import type { checkCalendar } from '$lib/services/admin';
import { CalendarAdd } from './calendar-add.svelte';

const link = 'https://cal.example.test/family.ics';

// A calendar check that answers when the test says.
function pending() {
	const answers: ((data: object) => void)[] = [];
	const ask = (() =>
		new Promise((resolve) =>
			answers.push((data) => resolve({ status: 200, data, headers: new Headers() }))
		)) as unknown as typeof checkCalendar;
	return { ask, answers };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('CalendarAdd', () => {
	it('adds a calendar that loads, with what loading it gave', async () => {
		const { ask, answers } = pending();
		const adder = new CalendarAdd();
		const result = adder.add(link, 1, () => true, ask);
		expect(adder.checking).toBe(true);
		answers[0]({ ok: true, name: 'Family', events: [] });
		expect(await result).toMatchObject({ add: true, state: { ok: true, name: 'Family' } });
		expect(adder.checking).toBe(false);
	});

	it('keeps why a calendar failed, then adds it anyway on the next press', async () => {
		const { ask, answers } = pending();
		const adder = new CalendarAdd();
		const first = adder.add(link, 1, () => true, ask);
		answers[0]({ ok: false, message: 'The calendar’s server can’t be reached.' });
		expect(await first).toEqual({ add: false, failed: true });
		expect(adder.failedFor(link)?.message).toBe('The calendar’s server can’t be reached.');
		expect(adder.failedFor('https://cal.example.test/other.ics')).toBeNull();

		expect(await adder.add(link, 1, () => true, ask)).toEqual({ add: true });
		expect(answers).toHaveLength(1);
	});

	// REGRESSION: a cancelled check that answered late turned "Checking…" off while the next
	// check was still running, so Add could be pressed again.
	it('leaves "Checking…" to the newest check when an older one answers late', async () => {
		const { ask, answers } = pending();
		const adder = new CalendarAdd();
		const old = adder.add(link, 1, () => true, ask);
		adder.cancel();
		const now = adder.add(link, 1, () => true, ask);

		answers[0]({ ok: true, events: [] });
		expect(await old).toEqual({ add: false });
		await settle();
		expect(adder.checking).toBe(true);

		answers[1]({ ok: true, events: [] });
		expect(await now).toMatchObject({ add: true });
		expect(adder.checking).toBe(false);
	});

	it('ignores Add while a check runs, and an answer the field no longer wants', async () => {
		const { ask, answers } = pending();
		const adder = new CalendarAdd();
		let wanted = true;
		const result = adder.add(link, 1, () => wanted, ask);
		expect(await adder.add(link, 1, () => true, ask)).toEqual({ add: false });
		wanted = false;
		answers[0]({ ok: false, message: 'Nope' });
		expect(await result).toEqual({ add: false });
		expect(adder.failed).toBeNull();
	});
});
