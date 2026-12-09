import { describe, expect, it } from 'vitest';
import type { getWeatherPlace } from '$lib/services/admin';
import { lookUpPlace } from './weather-place.svelte';

const fake = (answer: object, status = 200) => {
	const asked: unknown[] = [];
	const ask = (async (request: unknown) => {
		asked.push(request);
		return { status, data: answer, headers: new Headers() };
	}) as unknown as typeof getWeatherPlace;
	return { ask, asked };
};

describe('lookUpPlace', () => {
	it('asks OpenWeatherMap once for the Look page and the save’s toast (C1 F6)', async () => {
		const { ask, asked } = fake({ failed: true, refused: true, message: 'No.' });
		const request = { apiKey: 'k-once', latLong: '38.72,-9.14', language: 'en' };
		const a = await lookUpPlace(request, ask, 1_000);
		const b = await lookUpPlace({ ...request }, ask, 2_000);
		expect(asked).toHaveLength(1);
		expect(a).toEqual({ name: undefined, message: 'No.', failed: true, refused: true });
		expect(b).toBe(a);
	});

	it('asks again after a while: a new key can start working hours later', async () => {
		const { ask, asked } = fake({ name: 'Lisbon' });
		const request = { apiKey: 'k-later', latLong: '38.72,-9.14' };
		await lookUpPlace(request, ask, 1_000);
		await lookUpPlace(request, ask, 1_000 + 30_000);
		expect(asked).toHaveLength(2);
	});

	it('reads anything but an answer as nothing known', async () => {
		const { ask } = fake({}, 401);
		expect(await lookUpPlace({ apiKey: 'k-401', latLong: '1,2' }, ask, 0)).toEqual({});
		const failing = (async () => {
			throw new Error('offline');
		}) as unknown as typeof getWeatherPlace;
		expect(await lookUpPlace({ apiKey: 'k-err', latLong: '1,2' }, failing, 0)).toEqual({});
	});
});
