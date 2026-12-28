import { describe, expect, it } from 'vitest';
import { alertOrder } from './alert-order';

const remove = { label: 'Remove', role: 'destructive' as const };
const cancel = { label: 'Cancel', role: 'cancel' as const };
const cancelPreferred = { ...cancel, preferred: true };
const keep = { label: 'Keep Mine', role: 'default' as const };
const reload = { label: 'Reload', role: 'destructive' as const };
const restore = { label: 'Restore', role: 'default' as const, preferred: true };
const labels = (bs: { label: string }[]) => bs.map((b) => b.label);

describe('alertOrder', () => {
	it('puts Cancel on the left of an iPhone row, and at the bottom when stacked', () => {
		expect(labels(alertOrder([remove, cancel], 'phone-row'))).toEqual(['Cancel', 'Remove']);
		expect(labels(alertOrder([cancel, remove], 'phone-stacked'))).toEqual(['Remove', 'Cancel']);
	});

	it('puts the preferred button on the right of a Mac row', () => {
		expect(labels(alertOrder([remove, cancelPreferred], 'mac-row'))).toEqual(['Remove', 'Cancel']);
		expect(labels(alertOrder([restore, cancel], 'mac-row'))).toEqual(['Cancel', 'Restore']);
	});

	it('puts the preferred button on top of a Mac stack and Cancel at the bottom', () => {
		expect(labels(alertOrder([restore, cancel], 'mac-stacked'))).toEqual(['Restore', 'Cancel']);
		expect(labels(alertOrder([reload, keep, cancelPreferred], 'mac-stacked'))).toEqual([
			'Cancel',
			'Reload',
			'Keep Mine'
		]);
		expect(labels(alertOrder([cancel, reload, keep], 'mac-stacked'))).toEqual([
			'Reload',
			'Keep Mine',
			'Cancel'
		]);
	});

	it('keeps every button exactly once', () => {
		for (const layout of ['phone-row', 'phone-stacked', 'mac-row', 'mac-stacked'] as const) {
			expect(alertOrder([reload, keep, cancelPreferred], layout)).toHaveLength(3);
		}
	});
});
