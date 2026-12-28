import { describe, expect, it } from 'vitest';
import type { getWeatherPlace } from '$lib/services/admin';
import { lookUpPlace, weatherKeyRefused } from './weather-place.svelte';

const fake = (answer: object, status = 200) => {
	const asked: unknown[] = [];
	const ask = (async (request: unknown) => {
		asked.push(request);
		return { status, data: answer, headers: new Headers() };
	}) as unknown as typeof getWeatherPlace;
	return { ask, asked };
};

describe('lookUpPlace', () => {
	it('asks OpenWeatherMap once for the Look page and the save’s toast', async () => {
		const { ask, asked } = fake({ failed: true, refused: true, message: 'No.' });
		const request = { apiKey: 'k-once', latLong: '45.51,-73.57', language: 'en' };
		const a = await lookUpPlace(request, ask, 1_000);
		const b = await lookUpPlace({ ...request }, ask, 2_000);
		expect(asked).toHaveLength(1);
		expect(a).toEqual({ name: undefined, message: 'No.', failed: true, refused: true });
		expect(b).toBe(a);
	});

	it('asks again after a while: a new key can start working hours later', async () => {
		const { ask, asked } = fake({ name: 'Montreal' });
		const request = { apiKey: 'k-later', latLong: '45.51,-73.57' };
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

describe('weatherKeyRefused', () => {
	const general = { weatherApiKey: 'k', weatherLatLong: '45.51,-73.57' };

	it('is true when OpenWeatherMap refuses the key', async () => {
		const { ask } = fake({ failed: true, refused: true });
		expect(await weatherKeyRefused({ ...general, weatherApiKey: 'k-refused' }, ask)).toBe(true);
	});

	it('is false when it names the place', async () => {
		const { ask } = fake({ name: 'Montreal' });
		expect(await weatherKeyRefused({ ...general, weatherApiKey: 'k-accepted' }, ask)).toBe(false);
	});

	it('is false, without asking, when there is no location (or no key)', async () => {
		const { ask, asked } = fake({ failed: true, refused: true });
		expect(await weatherKeyRefused({ weatherApiKey: 'k-nowhere' }, ask)).toBe(false);
		expect(await weatherKeyRefused({ weatherLatLong: '1,2' }, ask)).toBe(false);
		expect(asked).toEqual([]);
	});

	it('asks in the frame’s language, English when none is set', async () => {
		const { ask, asked } = fake({ name: 'Montréal' });
		await weatherKeyRefused({ ...general, weatherApiKey: 'k-lang', language: '' }, ask);
		await weatherKeyRefused({ ...general, weatherApiKey: 'k-lang', language: 'pt' }, ask);
		expect(asked).toEqual([
			{ apiKey: 'k-lang', latLong: '45.51,-73.57', language: 'en' },
			{ apiKey: 'k-lang', latLong: '45.51,-73.57', language: 'pt' }
		]);
	});
});
