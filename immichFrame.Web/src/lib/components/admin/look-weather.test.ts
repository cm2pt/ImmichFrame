import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import LookWeather from './look-weather.svelte';

describe('the Weather group before it is set up', () => {
	// REGRESSION: the note named openweathermap.org without linking to it, so a parent had to
	// type the address to get the key the page asks for.
	it('links to openweathermap.org, in a new tab', () => {
		const { body } = render(LookWeather, { props: { general: {}, place: {} } });
		expect(body).toMatch(
			/<a[^>]*href="https:\/\/openweathermap\.org\/"[^>]*target="_blank"[^>]*>openweathermap\.org<\/a>/
		);
	});
});
