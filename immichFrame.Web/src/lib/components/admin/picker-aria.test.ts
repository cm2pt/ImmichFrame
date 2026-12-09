import { describe, expect, it } from 'vitest';
import { comboboxState } from './picker-aria';

const base = { uid: 'p', count: 5, active: 0, activePickable: true, phone: false, keyed: false };

describe('comboboxState', () => {
	it('names the highlighted result on a Mac at once', () => {
		expect(comboboxState(base)).toEqual({
			expanded: true,
			activeDescendant: 'p-option-0',
			highlighted: 0
		});
	});

	it('REGRESSION: aria-expanded follows the results (F8)', () => {
		// It was always "true", even with nothing listed ("No matches").
		expect(comboboxState({ ...base, count: 0 }).expanded).toBe(false);
		expect(comboboxState({ ...base, count: 0 }).activeDescendant).toBeUndefined();
	});

	it('REGRESSION: on iPhone nothing is active until an arrow key shows it (F8)', () => {
		// VoiceOver announced a highlight touch users never saw, and Return picked it.
		expect(comboboxState({ ...base, phone: true })).toMatchObject({
			activeDescendant: undefined,
			highlighted: -1
		});
		expect(comboboxState({ ...base, phone: true, keyed: true, active: 2 })).toMatchObject({
			activeDescendant: 'p-option-2',
			highlighted: 2
		});
	});

	it('never makes a result that cannot be picked the active one', () => {
		expect(comboboxState({ ...base, activePickable: false })).toMatchObject({
			activeDescendant: undefined,
			highlighted: -1
		});
	});
});
