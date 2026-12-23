<script lang="ts">
	import { tick } from 'svelte';
	import Glyph from './glyph.svelte';
	import FieldRow from './field-row.svelte';
	import type { GeneralSettings } from '$lib/immichFrameApi';
	import { effective, generalDefaults } from './admin-defaults';
	import { isFullWebAddress, isLatLong } from './admin-editor.svelte';
	import PageCard from './page-card.svelte';
	import Segmented from './segmented.svelte';
	import SettingRow from './setting-row.svelte';
	import Toggle from './toggle.svelte';
	import WeatherLocation from './weather-location.svelte';
	import AlertDialog from './alert-dialog.svelte';
	import type { PlaceLookup } from './weather-place.svelte';
	import { coordinatesText } from './look-summaries';

	interface Props {
		general: GeneralSettings;
		/** The weather location by name, or OpenWeatherMap's refusal of the key. */
		place: PlaceLookup;
		/**
		 * Turn Off Weather was confirmed, just before the key is cleared. The change can't be
		 * undone (the saved key is gone), so the shell's toast says "Weather turned off" without
		 * Undo and keeps it off the undo stack.
		 */
		onweatheroff?: () => void;
	}

	let { general = $bindable(), place, onweatheroff }: Props = $props();

	const get = <K extends keyof GeneralSettings>(key: K) => effective(general, generalDefaults, key);

	let badLatLong = $derived(!!general.weatherLatLong?.trim() && !isLatLong(general.weatherLatLong));
	// What's wrong with it: the format, or a number past the range a place can have.
	let latLongProblem = $derived.by(() => {
		const parts = (general.weatherLatLong ?? '').split(',').map((p) => Number(p.trim()));
		if (parts.length === 2 && parts.every((n) => Number.isFinite(n))) {
			if (Math.abs(parts[0]) > 90) return 'Latitude goes from −90 to 90.';
			if (Math.abs(parts[1]) > 180) return 'Longitude goes from −180 to 180.';
		}
		return 'Use latitude, longitude, like 38.72, −9.14, or Use Current Location.';
	});
	const defaultIconUrl = 'https://openweathermap.org/img/wn/{IconId}.png';
	// Notes about the weather go under its group, as everywhere else.
	let weatherFooter = $derived(
		// The frame draws the weather inside the clock: without the clock there's none.
		!effective(general, generalDefaults, 'showClock')
			? 'Shown under the clock, so it shows only while the Clock is on (Clock & Captions).'
			: !general.weatherApiKey
				? keyNote
				: 'Shown under the clock.'
	);
	// The weather location by name, the way the frame will show it. Coordinates are only shown
	// while editing them, or when there's no API key to look the name up with.
	let locationSheet = $state(false);
	let locationLabel = $derived(
		badLatLong
			? 'Not valid'
			: (place.name ??
					// ImmichFrame's own default: say what it is rather than show its numbers.
					(general.weatherLatLong?.trim() === '40.7128,-74.0060'
						? 'New York (default)'
						: coordinatesText(general.weatherLatLong?.trim() ?? '') || 'Not set'))
	);
	// Replacing a saved weather key: an empty field; the key changes once a new one is entered.
	let replacingWeatherKey = $state(false);
	let newWeatherKey = $state('');
	function commitWeatherKey() {
		if (!replacingWeatherKey) return;
		const key = newWeatherKey.trim();
		if (key) general.weatherApiKey = key;
		newWeatherKey = '';
		replacingWeatherKey = false;
	}
	// Turn Off Weather…: after the alert, the key is cleared (and saved, as any change is), and
	// the group is back to "Off · Set Up…". The alert gives focus to Set Up… when it has gone
	// (Turn Off Weather… went with the rows). It can't be undone: the key is gone from the server,
	// so the page tells the shell, which says so in its toast and offers no Undo.
	let confirmTurnOff = $state(false);
	function turnOffWeather() {
		confirmTurnOff = false;
		onweatheroff?.();
		general.weatherApiKey = null;
		replacingWeatherKey = false;
		settingUpWeather = false;
	}
	const afterTurnOffAlert = () =>
		document.getElementById('weather-turn-off') ?? document.getElementById('weather-set-up');
	// "Set Up…" opens the weather rows with the key field ready to paste into.
	let settingUpWeather = $state(false);
	async function setUpWeather() {
		settingUpWeather = true;
		// Units from where the browser is: °F only for the places that use it.
		if (general.unitSystem == null) {
			const region = new Intl.Locale(navigator.language).maximize().region ?? '';
			general.unitSystem = ['US', 'LR', 'MM'].includes(region) ? 'imperial' : 'metric';
		}
		await tick();
		document.querySelector<HTMLInputElement>('[data-weather-setup] input')?.focus();
	}
</script>

<!-- Where the key comes from, as a link: a parent shouldn't have to type the address. -->
{#snippet keyNote()}
	Shown under the clock, with a free API key from <a
		class="text-primary underline-offset-2 hover:underline"
		href="https://openweathermap.org/"
		target="_blank"
		rel="noreferrer">openweathermap.org</a
	>.
{/snippet}

<PageCard
	title={general.weatherApiKey || settingUpWeather ? 'Weather' : undefined}
	footer={weatherFooter}
>
	<!-- Until there's a key, one row: the rest only means something once the frame can ask
			     OpenWeatherMap. -->
	{#if !general.weatherApiKey && !settingUpWeather}
		<div class="flex min-h-11 items-center justify-between gap-3 py-2" data-setting="API key">
			<span class="text-[0.9375rem] mac:text-[13px] split:text-[17px]">Weather</span>
			<span class="flex items-center gap-3">
				<span class="text-label-2 text-[0.9375rem] mac:text-[13px] split:text-[17px]">Off</span>
				<button
					type="button"
					id="weather-set-up"
					class="if-hit text-[0.9375rem] mac:text-[13px] text-primary split:text-[17px]"
					onclick={setUpWeather}>Set Up…</button
				>
			</span>
		</div>
	{:else}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="contents"
			data-weather-setup
			onkeydown={(e) => {
				// Escape on an empty key closes the setup again, back to "Off · Set Up…".
				if (e.key === 'Escape' && !general.weatherApiKey && settingUpWeather) {
					settingUpWeather = false;
					tick().then(() => document.getElementById('weather-set-up')?.focus());
				}
			}}
		>
			{#if general.weatherApiKey?.startsWith('saved-key:') && !replacingWeatherKey}
				<!-- A saved key is never sent to the page: it shows as Saved, and Replace… takes a new one. -->
				<div class="flex min-h-11 items-center justify-between gap-4 py-1" data-setting="API key">
					<span class="text-[0.9375rem] mac:text-[13px] split:text-[17px]">API key</span>
					<span class="flex items-center gap-3">
						<span
							class="text-[0.9375rem] mac:text-[13px] split:text-[17px] {place.refused
								? 'text-[#d70015] dark:text-[#ff6961]'
								: 'text-label-2'}">{place.refused ? 'Not Accepted' : 'Saved'}</span
						>
						<button
							type="button"
							class="if-hit text-[0.9375rem] mac:text-[13px] text-primary split:text-[17px]"
							onclick={async () => {
								newWeatherKey = '';
								replacingWeatherKey = true;
								await tick();
								document.querySelector<HTMLInputElement>('#weather-new-key input')?.focus();
							}}>Replace…</button
						>
					</span>
				</div>
			{:else if replacingWeatherKey}
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<div
					role="group"
					aria-label="Replace the weather key"
					onkeydown={(e) => {
						if (e.key === 'Escape') {
							e.stopPropagation();
							replacingWeatherKey = false;
						} else if (e.key === 'Enter') commitWeatherKey();
					}}
					onfocusout={(e) => {
						if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commitWeatherKey();
					}}
				>
					<FieldRow
						title="New API key"
						id="weather-new-key"
						type="password"
						autocomplete="off"
						placeholder="Paste the new key"
						value={newWeatherKey}
						oninput={(v) => (newWeatherKey = v)}
					/>
				</div>
			{:else}
				<FieldRow
					title="API key"
					type="password"
					placeholder="Paste key"
					value={general.weatherApiKey}
					oninput={(v) => (general.weatherApiKey = v)}
					invalid={!!place.refused}
					describedby={place.failed ? 'weather-problem' : undefined}
				/>
			{/if}
			<!-- A refused key or an OpenWeatherMap that doesn't answer is about the key's row, not the
			     location's. Only a refused key (a 401) is a problem with the key, in red; too many
			     requests, an outage or no answer is said plainly, in grey. -->
			{#if place.refused}
				<p
					id="weather-problem"
					class="pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
					role="alert"
				>
					{place.message}
				</p>
			{:else if place.failed}
				<p
					id="weather-problem"
					class="text-label-2 pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[11px]"
					role="status"
				>
					{place.message}
				</p>
			{/if}
			<!-- The place by name, as the frame will show it; the coordinates live in its sheet. -->
			<button
				type="button"
				id="weather-location"
				data-setting="Location"
				class="border-sep flex min-h-11 w-full items-center gap-3 border-t py-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
				aria-describedby={badLatLong ? 'latlong-error' : undefined}
				onclick={() => (locationSheet = true)}
			>
				<span class="flex-1 text-[0.9375rem] mac:text-[13px] split:text-[17px]">Location</span>
				<span
					class="min-w-0 truncate text-[0.9375rem] mac:text-[13px] split:text-[17px] {badLatLong
						? 'text-[#d70015] dark:text-[#ff6961]'
						: 'text-label-2'}">{locationLabel}</span
				>
				<span class="text-label-3"><Glyph name="chevronRight" size={16} stroke={2} /></span>
			</button>
			{#if badLatLong}
				<p
					id="latlong-error"
					class="pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
					aria-live="polite"
				>
					{latLongProblem}
				</p>
			{/if}
			{#if locationSheet}
				<WeatherLocation
					{general}
					{badLatLong}
					{latLongProblem}
					onclose={() => (locationSheet = false)}
				/>
			{/if}
			<!-- The icon address only shows when it isn't the usual one (an old config, a file),
			     so a bad one can be put right here. -->
			{#if general.weatherIconUrl && general.weatherIconUrl !== defaultIconUrl}
				<FieldRow
					title="Icon address"
					value={general.weatherIconUrl}
					oninput={(v) => (general.weatherIconUrl = v)}
					invalid={!isFullWebAddress(general.weatherIconUrl.replaceAll('{IconId}', 'x'))}
				/>
				<button
					type="button"
					class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] mac:text-[13px] text-primary split:text-[17px]"
					onclick={() => (general.weatherIconUrl = null)}>Use the Standard Icons</button
				>
			{/if}
			{#if general.weatherApiKey}
				<SettingRow title="Units">
					{#snippet control()}
						<Segmented
							label="Units"
							value={get('unitSystem') ?? 'imperial'}
							options={[
								{ value: 'metric', label: '°C' },
								{ value: 'imperial', label: '°F' }
							]}
							onchange={(v) => (general.unitSystem = String(v))}
						/>
					{/snippet}
				</SettingRow>
				<SettingRow
					title="Weather description"
					description="Like “light rain” under the temperature"
				>
					{#snippet control()}
						<Toggle
							aria-label="Weather description"
							checked={get('showWeatherDescription')}
							onCheckedChange={(v) => (general.showWeatherDescription = v)}
						/>
					{/snippet}
				</SettingRow>
				<!-- The way back to no weather: the key goes, and the rows with it. -->
				<button
					type="button"
					id="weather-turn-off"
					class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] mac:text-[13px] text-[#d70015] focus-visible:outline-2 focus-visible:outline-primary split:text-[17px] dark:text-[#ff6961]"
					onclick={() => (confirmTurnOff = true)}>Turn Off Weather…</button
				>
			{/if}
		</div>
	{/if}
</PageCard>

{#if confirmTurnOff}
	<AlertDialog
		title="Turn off weather?"
		message="Screens will stop showing the weather. To turn it back on, you’ll need to enter the API key again."
		returnFocusTo={afterTurnOffAlert}
		buttons={[
			{ label: 'Cancel', role: 'cancel', preferred: true, onclick: () => (confirmTurnOff = false) },
			{ label: 'Turn Off', role: 'destructive', onclick: turnOffWeather }
		]}
	/>
{/if}
