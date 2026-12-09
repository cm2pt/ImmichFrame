<script lang="ts">
	import Glyph from './glyph.svelte';
	import FieldRow from './field-row.svelte';
	import PageCard from './page-card.svelte';
	import Sheet from './sheet.svelte';
	import type { GeneralSettings } from '$lib/immichFrameApi';
	import { effective, generalDefaults } from './admin-defaults';
	import * as adminApi from '$lib/services/admin';
	import { coordinatesText, typedCoordinates } from './look-summaries';

	interface Props {
		general: GeneralSettings;
		/** The coordinates typed aren't a place. */
		badLatLong: boolean;
		/** What's wrong with them, said under the field. */
		latLongProblem: string;
		onclose: () => void;
	}

	let { general, badLatLong, latLongProblem, onclose }: Props = $props();

	const get = <K extends keyof GeneralSettings>(key: K) => effective(general, generalDefaults, key);

	// The Location sheet: search by name, Use Current Location, or the coordinates themselves.
	let placeQuery = $state('');
	let placeResults: {
		name: string;
		region?: string | null;
		country?: string | null;
		latLong: string;
	}[] = $state([]);
	let placeSearch = $state({ busy: false, message: '', failed: false });
	$effect(() => {
		const query = placeQuery.trim();
		const apiKey = general.weatherApiKey;
		const language = get('language');
		placeResults = [];
		// Assigned whole: reading placeSearch here would make this effect depend on what it writes.
		if (!apiKey || query.length < 2) {
			placeSearch = { busy: false, message: '', failed: false };
			return;
		}
		placeSearch = { busy: true, message: '', failed: false };
		const timer = setTimeout(async () => {
			try {
				const res = await adminApi.searchWeatherPlaces({ apiKey, query, language });
				if (res.status !== 200) throw new Error();
				placeResults = (res.data.places ?? []).map((p) => ({
					name: p.name ?? '',
					region: p.region,
					country: p.country,
					latLong: p.latLong ?? ''
				}));
				placeSearch = { busy: false, message: res.data.message ?? '', failed: !!res.data.failed };
			} catch {
				placeSearch = { busy: false, message: 'Couldn’t search. Try again.', failed: true };
			}
		}, 350);
		return () => clearTimeout(timer);
	});
	let searchNote = $derived(
		placeSearch.busy ? 'Searching…' : placeSearch.message || 'Type a city or town, then choose it.'
	);
	function choosePlace(latLong: string) {
		general.weatherLatLong = latLong;
		onclose();
		placeQuery = '';
	}
	const countryNames = new Intl.DisplayNames(undefined, { type: 'region' });
	const regionName = (code: string | null | undefined) => {
		if (!code) return '';
		try {
			return countryNames.of(code) ?? code;
		} catch {
			return code;
		}
	};

	// Browsers only share location with HTTPS pages.
	const canLocate =
		typeof window !== 'undefined' && window.isSecureContext && !!navigator.geolocation;
	let locating = $state(false);
	let locateError = $state('');
	// Said by VoiceOver once the coordinates are in (the field itself may be out of view).
	let locateStatus = $state('');
	function useMyLocation() {
		if (locating) return;
		locateError = '';
		locateStatus = '';
		if (!navigator.geolocation) {
			locateError = 'This browser can’t share its location.';
			return;
		}
		locating = true;
		navigator.geolocation.getCurrentPosition(
			(pos) => {
				locating = false;
				general.weatherLatLong = `${pos.coords.latitude.toFixed(3)},${pos.coords.longitude.toFixed(3)}`;
				onclose();
				locateStatus = `Location set to ${coordinatesText(general.weatherLatLong)}`;
			},
			() => {
				locating = false;
				locateError = 'Location wasn’t shared. Type the coordinates instead.';
			},
			{ timeout: 10_000 }
		);
	}
</script>

<Sheet title="Location" returnFocusTo="weather-location" initialFocus="place-search" {onclose}>
	<PageCard footer={searchNote} footerId="place-search-note">
		<FieldRow
			title="Search"
			id="place-search"
			placeholder="City or town"
			describedby="place-search-note"
			value={placeQuery}
			oninput={(v) => (placeQuery = v)}
		/>
		{#each placeResults as option (option.latLong)}
			<button
				type="button"
				class="border-sep flex min-h-11 w-full items-center gap-3 border-t py-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
				onclick={() => choosePlace(option.latLong)}
			>
				<span class="min-w-0 flex-1">
					<span class="block truncate text-[0.9375rem] mac:text-[13px] md:text-[0.875rem]"
						>{option.name}</span
					>
					<span
						class="text-label-2 block truncate text-[0.8125rem] mac:text-[11px] md:text-[0.75rem]"
						>{[option.region, regionName(option.country)].filter(Boolean).join(', ')}</span
					>
				</span>
				{#if option.latLong === general.weatherLatLong}
					<span class="text-primary"><Glyph name="check" size={16} stroke={2.4} /></span>
				{/if}
			</button>
		{/each}
	</PageCard>
	{#if canLocate}
		<PageCard>
			<button
				type="button"
				class="flex min-h-11 w-full items-center gap-2 py-2 text-left text-[0.9375rem] mac:text-[13px] text-primary aria-disabled:opacity-50 md:text-[0.875rem]"
				aria-disabled={locating}
				aria-busy={locating}
				onclick={useMyLocation}
			>
				<Glyph name="locateFixed" size={16} stroke={2} />
				<!-- Not disabled while it works: a disabled button drops keyboard focus. -->
				{locating ? 'Finding Your Location…' : 'Use Current Location'}
			</button>
			<span class="sr-only" aria-live="polite">{locateStatus}</span>
			{#if locateError}<p
					role="alert"
					class="border-sep flex min-h-11 items-center border-t py-2 text-[0.9375rem] mac:text-[13px] text-[#d70015] md:text-[0.875rem] dark:text-[#ff6961]"
				>
					{locateError}
				</p>{/if}
		</PageCard>
	{/if}
	<PageCard
		footer={badLatLong ? latLongProblem : 'Latitude, longitude: for a place the search can’t find.'}
		footerId="coordinates-note"
	>
		<FieldRow
			title="Coordinates"
			placeholder="38.72, −9.14"
			value={general.weatherLatLong}
			oninput={(v) => (general.weatherLatLong = typedCoordinates(v))}
			invalid={badLatLong}
			describedby="coordinates-note"
		/>
	</PageCard>
</Sheet>
