<script lang="ts">
	import Toggle from './toggle.svelte';
	import Glyph from './glyph.svelte';
	import PopupSelect from './popup-select.svelte';
	import type { GeneralSettings } from '$lib/immichFrameApi';
	import { effective, generalDefaults } from './admin-defaults';
	import { radioGroup } from './radio-group';
	import PageCard from './page-card.svelte';
	import Segmented from './segmented.svelte';
	import SettingRow from './setting-row.svelte';
	import { weatherRowSummary } from './look-summaries';
	import { shortDuration, spelledDuration } from './admin-history';

	interface Props {
		general: GeneralSettings;
		/** The weather location by name, once OpenWeatherMap has named it. */
		placeName?: string | null;
		/** OpenWeatherMap refuses the weather key (a 401). */
		keyRefused?: boolean;
		/** OpenWeatherMap can't be asked right now (too many requests, an outage, no answer). */
		weatherUnavailable?: boolean;
		/** Some account shows videos (otherwise Video sound has nothing to play). */
		videos?: boolean;
		/** Opens Clock & Captions. */
		onopencaptions: () => void;
		/** Opens Weather & Calendars. */
		onopenweather: () => void;
	}

	let {
		general = $bindable(),
		placeName,
		keyRefused = false,
		weatherUnavailable = false,
		videos = true,
		onopencaptions,
		onopenweather
	}: Props = $props();

	const get = <K extends keyof GeneralSettings>(key: K) => effective(general, generalDefaults, key);

	let weatherSummary = $derived(
		weatherRowSummary({
			hasKey: !!general.weatherApiKey,
			keyRefused,
			unavailable: weatherUnavailable,
			placeName,
			calendars: (general.webcalendars ?? []).length
		})
	);
	// The row that opens it says what's on, like "Clock, date taken and place".
	let captionSummary = $derived.by(() => {
		const on = [
			get('showClock') && 'clock',
			get('showPhotoDate') && 'date taken',
			get('showImageLocation') && 'place',
			get('showPeopleDesc') && 'people',
			get('showAlbumName') && 'album',
			get('showTagsDesc') && 'tags',
			get('showImageDesc') && 'description'
		].filter((x): x is string => !!x);
		if (!on.length) return 'Nothing on the photos';
		const list = on.length === 1 ? on[0] : `${on.slice(0, -1).join(', ')} and ${on.at(-1)}`;
		return list[0].toUpperCase() + list.slice(1);
	});

	// Timing: the slider snaps to useful steps rather than a linear 5–300 s.
	const steps = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300];
	let interval = $derived(get('interval') ?? 45);
	let stepIndex = $derived.by(() => {
		let best = 0;
		steps.forEach((s, i) => {
			if (Math.abs(s - interval) < Math.abs(steps[best] - interval)) best = i;
		});
		return best;
	});
	let perHour = $derived((3600 / Math.max(interval, 1)) * (get('layout') === 'splitview' ? 2 : 1));
	let perHourText = $derived(
		perHour < 1
			? 'Fewer than one photo an hour'
			: `${get('layout') === 'splitview' ? 'Up to' : 'About'} ${(perHour >= 100 ? Math.round(perHour / 10) * 10 : Math.round(perHour)).toLocaleString('en')} photos an hour`
	);
	const transitions = [
		{ value: 0.5, label: 'Quick' },
		{ value: 1, label: 'Gentle' },
		{ value: 2, label: 'Slow' }
	];
	let transitionValue = $derived(get('transitionDuration') ?? 1);
	let transitionIsPreset = $derived(transitions.some((t) => t.value === transitionValue));

	// Order: how the next photo is picked (the server's SlideshowOrder).
	const orders = [
		{
			value: 'random',
			label: 'Random',
			description: 'Picks at random, so a photo can come back before others show'
		},
		{ value: 'shuffle', label: 'Shuffle', description: 'Every photo once, then a new order' },
		{ value: 'oldest', label: 'Oldest First', description: 'By date taken, from the first photo' },
		{ value: 'newest', label: 'Newest First', description: 'By date taken, from the latest photo' }
	];
	let order = $derived(orders.find((o) => o.value === get('slideshowOrder')) ?? orders[0]);

	// Movement maps onto two switches.
	type Movement = 'zoom' | 'pan' | 'both' | 'still';
	let movement: Movement = $derived.by(() => {
		const zoom = get('imageZoom');
		const pan = get('imagePan');
		return zoom && pan ? 'both' : zoom ? 'zoom' : pan ? 'pan' : 'still';
	});
	function setMovement(value: Movement) {
		general.imageZoom = value === 'zoom' || value === 'both';
		general.imagePan = value === 'pan' || value === 'both';
	}
</script>

<PageCard
	title="Slideshow"
	footer={order.value === 'random'
		? undefined
		: 'Several screens share one list, so each shows only some of the photos.'}
>
	<SettingRow title="Order" description={order.description}>
		{#snippet control()}
			<PopupSelect
				label="Order"
				options={orders.map(({ value, label }) => ({ value, label }))}
				value={order.value}
				onchange={(v) => (general.slideshowOrder = v)}
			/>
		{/snippet}
	</SettingRow>
	<SettingRow
		wide
		title="Time on each photo"
		description="{perHourText}{get('layout') === 'splitview' ? ', two at a time' : ''}"
	>
		{#snippet control()}
			<input
				type="range"
				min="0"
				max={steps.length - 1}
				step="1"
				value={stepIndex}
				aria-label="Time on each photo"
				aria-valuetext={spelledDuration(interval)}
				class="if-slider min-w-0 flex-1 sm:w-52 sm:flex-[1_0_auto]"
				style="--fill:{(stepIndex / (steps.length - 1)) * 100}%"
				oninput={(e) => (general.interval = steps[Number(e.currentTarget.value)])}
			/>
			<!-- Its column is as wide as the longest step's label (hidden copies of every label in one
			     grid cell), so the track stays still as the value changes ("45 s", "1 min 30 s"), and
			     the value ends on the row's trailing edge, where every other control ends. -->
			<span
				data-slider-value
				class="text-label-2 grid shrink-0 justify-items-end text-[0.875rem] split:text-[15px] mac:text-[13px] tabular-nums"
			>
				{#each steps as step (step)}
					<span class="invisible col-start-1 row-start-1" aria-hidden="true"
						>{shortDuration(step)}</span
					>
				{/each}
				<span class="col-start-1 row-start-1">{shortDuration(interval)}</span>
			</span>
		{/snippet}
	</SettingRow>
	<SettingRow title="Change between photos">
		{#snippet control()}
			<Segmented
				label="Change between photos"
				value={transitionIsPreset ? transitionValue : undefined}
				options={transitions}
				onchange={(v) => (general.transitionDuration = v)}
			/>
			{#if !transitionIsPreset}<span class="text-sm split:text-[15px] tabular-nums"
					>{transitionValue} s</span
				>{/if}
		{/snippet}
	</SettingRow>
	<SettingRow title="Progress bar">
		{#snippet control()}
			<Toggle
				aria-label="Progress bar"
				checked={get('showProgressBar')}
				onCheckedChange={(v) => (general.showProgressBar = v)}
			/>
		{/snippet}
	</SettingRow>
</PageCard>

<PageCard
	title="Layout"
	footer={get('layout') === 'splitview'
		? 'Best when most photos come from phones. Landscape photos still show alone.'
		: 'Portrait photos get dark bars at the sides of a wide screen.'}
>
	<!-- Like Appearance in System Settings: only the selected thumbnail gets a ring. -->
	<!-- The keyboard ring goes round the picture, following its corners, outside the selection
	     ring, and not round the caption: the tile itself drops the admin's ring (a selector as
	     specific as `.if-admin :focus-visible`, which a plain focus-visible: utility loses to). -->
	<div
		class="flex justify-center gap-4 px-1 py-5 sm:gap-10 sm:px-0"
		use:radioGroup
		role="radiogroup"
		aria-label="Layout"
	>
		{#each [{ value: 'single', title: 'One Photo' }, { value: 'splitview', title: 'Two Portraits' }] as option (option.value)}
			{@const selected = get('layout') === option.value}
			<button
				type="button"
				role="radio"
				aria-checked={selected}
				class="group flex max-w-[10.5rem] min-w-0 flex-1 flex-col items-center gap-2 [.if-admin_&:focus-visible]:outline-none"
				onclick={() => (general.layout = option.value)}
			>
				<span
					class="flex aspect-[16/9] w-full items-stretch justify-center gap-1 rounded-[8px] bg-neutral-900 p-1.5 transition-shadow group-focus-visible:outline-3 group-focus-visible:outline-offset-6 group-focus-visible:outline-[var(--if-accent-fill)] {selected
						? 'ring-[3px] ring-[var(--if-accent-fill)] ring-offset-2 ring-offset-white dark:ring-offset-[#1c1c1e]'
						: 'shadow-[0_0_0_1px_rgb(0_0_0/0.16)] dark:shadow-[0_0_0_1px_rgb(255_255_255/0.24)]'}"
				>
					{#if option.value === 'single'}
						<span class="w-[36%] rounded-[3px] bg-gradient-to-b from-sky-300/85 to-amber-200/75"
						></span>
					{:else}
						<span class="w-[36%] rounded-[3px] bg-gradient-to-b from-sky-300/85 to-amber-200/75"
						></span>
						<span class="w-[36%] rounded-[3px] bg-gradient-to-b from-emerald-300/75 to-sky-200/75"
						></span>
					{/if}
				</span>
				<span
					class="text-[0.8125rem] split:text-[13px] mac:text-[13px] {selected
						? 'font-semibold'
						: ''}">{option.title}</span
				>
			</button>
		{/each}
	</div>
</PageCard>

<PageCard title="Photos">
	<SettingRow
		title="Photo size"
		description={get('imageFill')
			? 'Crops photos to fill the screen; a portrait alone stays whole on a wide one'
			: undefined}
	>
		{#snippet control()}
			<Segmented
				label="Photo size"
				value={get('imageFill') ? 'fill' : 'fit'}
				options={[
					{ value: 'fit', label: 'Fit' },
					{ value: 'fill', label: 'Fill' }
				]}
				onchange={(v) => (general.imageFill = v === 'fill')}
			/>
		{/snippet}
	</SettingRow>
	<SettingRow
		title="Full resolution"
		description="Sharper on big screens, for HEIC and RAW photos; needs Full-size images in Immich"
	>
		{#snippet control()}
			<Toggle
				aria-label="Full resolution"
				checked={get('useFullResolution')}
				onCheckedChange={(v) => (general.useFullResolution = v)}
			/>
		{/snippet}
	</SettingRow>
	<SettingRow title="Movement">
		{#snippet control()}
			<Segmented
				label="Movement"
				value={movement}
				options={[
					{ value: 'zoom', label: 'Zoom' },
					{ value: 'pan', label: 'Pan' },
					{ value: 'both', label: 'Zoom and Pan' },
					{ value: 'still', label: 'Still' }
				]}
				onchange={setMovement}
			/>
		{/snippet}
	</SettingRow>
	<!-- Dimmed, with the reason, while no account shows videos: there's nothing to play. -->
	<SettingRow
		title="Video sound"
		description={videos
			? 'Some browsers stay silent until someone taps the screen'
			: 'Turn on Videos for an account first'}
		disabled={!videos}
	>
		{#snippet control()}
			<Toggle
				aria-label="Video sound"
				checked={get('playAudio')}
				disabled={!videos}
				onCheckedChange={(v) => (general.playAudio = v)}
			/>
		{/snippet}
	</SettingRow>
</PageCard>

<PageCard title="On the photo" footer="What shows in the corners of every slide.">
	<button
		type="button"
		class="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
		data-setting="Clock & Captions"
		id="open-captions"
		onclick={onopencaptions}
	>
		<span class="min-w-0">
			<span class="block text-[0.9375rem] mac:text-[13px] split:text-[17px]">Clock & Captions</span>
			<!-- Wraps on a phone, as iOS subtitles do; one line on a Mac. -->
			<span
				class="text-label-2 block text-[0.8125rem] mac:text-[11px] split:truncate split:text-[15px]"
				>{captionSummary}</span
			>
		</span>
		<span class="text-label-3"><Glyph name="chevronRight" size={16} stroke={2} /></span>
	</button>
	<button
		type="button"
		class="border-sep flex min-h-11 w-full items-center justify-between gap-3 border-t py-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
		data-setting="Weather & Calendars"
		id="open-weather"
		onclick={onopenweather}
	>
		<span class="min-w-0">
			<span class="block text-[0.9375rem] mac:text-[13px] split:text-[17px]"
				>Weather & Calendars</span
			>
			<!-- A refused key is a problem to fix, in red; off or unavailable is just how it is. -->
			<span
				class="block text-[0.8125rem] mac:text-[11px] split:truncate split:text-[15px] {weatherSummary.problem
					? 'text-[#d70015] dark:text-[#ff6961]'
					: 'text-label-2'}">{weatherSummary.text}</span
			>
		</span>
		<span class="text-label-3"><Glyph name="chevronRight" size={16} stroke={2} /></span>
	</button>
</PageCard>
