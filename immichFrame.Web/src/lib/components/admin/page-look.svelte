<script lang="ts">
	import { weatherPlace, type PlaceLookup } from './weather-place.svelte';
	import type { GeneralSettings, ServerAccountSettings } from '$lib/immichFrameApi';
	import { accountDefaults, effective, generalDefaults } from './admin-defaults';
	import * as adminApi from '$lib/services/admin';
	import LookSlideshow from './look-slideshow.svelte';
	import LookCaptions from './look-captions.svelte';
	import LookWeather from './look-weather.svelte';
	import LookCalendars from './look-calendars.svelte';

	interface Props {
		general: GeneralSettings;
		/** The accounts: Video sound only means something while one of them shows videos. */
		accounts?: ServerAccountSettings[];
		/** Clock & Captions is its own screen; the shell titles it and gives it a back button. */
		captions?: boolean;
		/** Showing the Weather & Calendars screen. */
		weather?: boolean;
	}

	let {
		general,
		accounts = [],
		captions = $bindable(false),
		weather = $bindable(false)
	}: Props = $props();

	let videos = $derived(accounts.some((a) => effective(a, accountDefaults, 'showVideos')));

	function openCaptions() {
		captions = true;
		window.scrollTo({ top: 0 });
	}
	function openWeather() {
		weather = true;
		window.scrollTo({ top: 0 });
	}

	const get = <K extends keyof GeneralSettings>(key: K) => effective(general, generalDefaults, key);

	// The weather location by name, the way the frame will show it, looked up on every screen of
	// Slideshow & Look: its row names it, and the preview shows it.
	let place: PlaceLookup = $state({});
	$effect(() => {
		const apiKey = general.weatherApiKey;
		const latLong = general.weatherLatLong;
		const language = get('language');
		place = {};
		if (!apiKey || !latLong) return;
		const timer = setTimeout(async () => {
			try {
				const res = await adminApi.getWeatherPlace({ apiKey, latLong, language });
				place =
					res.status === 200
						? { name: res.data.name, message: res.data.message, failed: res.data.failed }
						: {};
			} catch {
				place = {};
			}
		}, 600);
		return () => clearTimeout(timer);
	});

	// The preview shows the same place (or no weather when the key was refused).
	$effect(() => {
		weatherPlace.name = place.name ?? null;
		weatherPlace.failed = !!place.failed;
	});
</script>

<div class="flex flex-col gap-6">
	{#if captions}
		<LookCaptions {general} />
	{:else if weather}
		<LookWeather {general} {place} />
		<LookCalendars {general} />
	{:else}
		<LookSlideshow
			{general}
			placeName={place.name}
			keyRefused={!!place.failed}
			{videos}
			onopencaptions={openCaptions}
			onopenweather={openWeather}
		/>
	{/if}
</div>
