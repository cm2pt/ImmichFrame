<script lang="ts">
	import { tick } from 'svelte';
	import { weatherPlace } from './weather-place.svelte';
	import PopupSelect from './popup-select.svelte';
	import Toggle from './toggle.svelte';
	import Glyph from './glyph.svelte';
	import FieldRow from './field-row.svelte';
	import { languageCodes, languageName, sameLanguage } from './language-names';
	import type { GeneralSettings } from '$lib/immichFrameApi';
	import { effective, generalDefaults } from './admin-defaults';
	import { calendarKey, isCalendarLink, isFullWebAddress, isLatLong } from './admin-editor.svelte';
	import { isColour, isLanguage, isTextSize } from './admin-rules';
	import { radioGroup } from './radio-group';
	import { generalField } from './admin-fields';
	import PageCard from './page-card.svelte';
	import Sheet from './sheet.svelte';
	import Segmented from './segmented.svelte';
	import SettingField from './setting-field.svelte';
	import SettingRow from './setting-row.svelte';
	import * as adminApi from '$lib/services/admin';

	interface Props {
		general: GeneralSettings;
		/** Clock & Captions is its own screen; the shell titles it and gives it a back button. */
		captions?: boolean;
		/** Showing the Weather & Calendars screen. */
		weather?: boolean;
	}

	let { general, captions = $bindable(false), weather = $bindable(false) }: Props = $props();

	function openCaptions() {
		captions = true;
		window.scrollTo({ top: 0 });
	}
	function openWeather() {
		weather = true;
		window.scrollTo({ top: 0 });
	}
	// "Lisboa · 2 calendars", "Off": what Weather & Calendars holds, on its row.
	let weatherSummary = $derived.by(() => {
		const cals = (general.webcalendars ?? []).length;
		const parts = [
			general.weatherApiKey ? (place.name ?? 'Weather on') : 'Weather off',
			cals ? `${cals} calendar${cals === 1 ? '' : 's'}` : ''
		].filter(Boolean);
		return parts.join(' · ');
	});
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

	let badLatLong = $derived(!!general.weatherLatLong?.trim() && !isLatLong(general.weatherLatLong));
	// What's wrong with it: the format, or a number past the range a place can have.
	let latLongProblem = $derived.by(() => {
		const parts = (general.weatherLatLong ?? '').split(',').map((p) => Number(p.trim()));
		if (parts.length === 2 && parts.every((n) => Number.isFinite(n))) {
			if (Math.abs(parts[0]) > 90) return 'Latitude goes from −90 to 90.';
			if (Math.abs(parts[1]) > 180) return 'Longitude goes from −180 to 180.';
		}
		return 'Use latitude, longitude, like 38.72, -9.14, or Use Current Location.';
	});
	const defaultIconUrl = 'https://openweathermap.org/img/wn/{IconId}.png';
	// Notes about the weather go under its group, as everywhere else.
	let weatherFooter = $derived(
		// The frame draws the weather inside the clock: without the clock there's none.
		!effective(general, generalDefaults, 'showClock')
			? 'Shown under the clock, so it shows only while the Clock is on (Clock & Captions).'
			: !general.weatherApiKey
				? 'Shown under the clock, with a free API key from openweathermap.org.'
				: 'Shown under the clock.'
	);
	// The weather location by name, the way the frame will show it. Coordinates are only shown
	// while editing them, or when there's no API key to look the name up with.
	let place: { name?: string | null; message?: string | null; failed?: boolean } = $state({});
	// The Location sheet: search by name, Use Current Location, or the coordinates themselves.
	let locationSheet = $state(false);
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
		locationSheet = false;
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
	let locationLabel = $derived(
		badLatLong
			? 'Not valid'
			: (place.name ??
					// ImmichFrame's own default: say what it is rather than show its numbers.
					(general.weatherLatLong?.trim() === '40.7128,-74.0060'
						? 'New York (default)'
						: general.weatherLatLong?.trim() || 'Not set'))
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

	const get = <K extends keyof GeneralSettings>(key: K) => effective(general, generalDefaults, key);
	const target = $derived(general as Record<string, unknown>);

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
	// Seconds, minutes or hours, as a person would say it (a saved 86400 is "24 h", not "1440 min").
	const duration = (s: number) => {
		if (s < 60) return s === 1 ? '1 second' : `${s} seconds`;
		if (s < 3600) return s % 60 === 0 ? `${s / 60} min` : `${Math.floor(s / 60)} min ${s % 60} s`;
		const h = Math.floor(s / 3600);
		const m = Math.round((s % 3600) / 60);
		return m ? `${h} h ${m} min` : `${h} h`;
	};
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

	// Calendars: how far ahead the events go (CalendarDaysAhead).
	// A saved value that isn't one of the choices joins the list, so the pop-up never shows blank.
	const withSaved = (
		options: { value: string; label: string }[],
		saved: number | null | undefined,
		label: (n: number) => string
	) =>
		saved == null || options.some((o) => o.value === String(saved))
			? options
			: // In its place by value, not at the end.
				[...options, { value: String(saved), label: label(saved) }].sort(
					(a, b) => Number(a.value) - Number(b.value)
				);
	const calendarRanges = [
		{ value: '1', label: 'Today' },
		{ value: '2', label: 'Today and Tomorrow' },
		{ value: '3', label: 'Next 3 Days' },
		{ value: '7', label: 'Next 7 Days' },
		{ value: '14', label: 'Next 14 Days' },
		{ value: '31', label: 'Next 31 Days' }
	];

	// A calendar row shows where it comes from, never the link itself (it can carry a password).
	function calendarLabel(url: string) {
		try {
			const u = new URL(url.replace(/^webcal:/i, 'https:'));
			const file = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '');
			return file && !/^basic\.ics$/i.test(file) ? `${u.hostname} · ${file}` : u.hostname;
		} catch {
			return url;
		}
	}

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

	const placeFormats = [
		{ value: 'City,State,Country', label: 'City, region, country' },
		{ value: 'City,Country', label: 'City, country' },
		{ value: 'City', label: 'City' },
		{ value: 'Country', label: 'Country' }
	];

	// Named swatches: screen readers say the name, not a hex code.
	const textColors = [
		{ value: '#f5deb3', name: 'Wheat' },
		{ value: '#ffffff', name: 'White' },
		{ value: '#1f2937', name: 'Charcoal' }
	];
	const boxColors = [
		{ value: '#000000', name: 'Black' },
		{ value: '#1f2937', name: 'Charcoal' },
		{ value: '#ffffff', name: 'White' }
	];
	// The chosen swatch by name, shown in the row's subtitle (the swatches only show colour).
	const colorName = (colors: { value: string; name: string }[], current: string) =>
		colors.find((c) => c.value === current.toLowerCase())?.name ?? `Custom (${current})`;
	const usesBox = $derived(get('style') === 'solid' || get('style') === 'transition');

	// Languages: the saved value keeps its spelling ("ptBR" from an older file stays "ptBR").
	const languageOptions = $derived.by(() => {
		const codes = languageCodes();
		const current = get('language') ?? 'en';
		const same = codes.findIndex((code) => sameLanguage(code, current));
		if (same < 0) codes.push(current);
		else codes[same] = current;
		return codes
			.map((code) => ({ value: code, label: languageName(code) }))
			.sort((a, b) => a.label.localeCompare(b.label));
	});

	// The default swatch is stored as "not set", as Text size does: picking it after another
	// colour leaves nothing to save, and the frame follows its own default.
	const defaultTextColor = '#f5deb3';
	const defaultBoxColor = '#000000';
	const isDefault = (v: string, d: string) => v.toLowerCase() === d;
	// The colour picker only takes #rrggbb: open it at the current colour, whatever its form
	// ("rgb(255 0 0 / 50%)", "teal"), by letting the browser resolve it.
	function hexOf(css: string): string {
		if (/^#[0-9a-f]{6}$/i.test(css)) return css;
		const ctx = document.createElement('canvas').getContext('2d');
		if (!ctx) return '#000000';
		ctx.fillStyle = '#000000';
		ctx.fillStyle = css;
		const resolved = String(ctx.fillStyle);
		if (resolved.startsWith('#')) return resolved;
		const rgb = /(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(resolved);
		return rgb
			? '#' +
					rgb
						.slice(1, 4)
						.map((n) => Number(n).toString(16).padStart(2, '0'))
						.join('')
			: '#000000';
	}

	// The frame reads 0 days ahead as 1 (today): show what it does.
	const daysAhead = $derived(Math.max(1, get('calendarDaysAhead') ?? 1));

	const fontSizes = [
		{ value: '14px', label: 'Small' },
		{ value: '17px', label: 'Default' },
		{ value: '21px', label: 'Large' },
		{ value: '26px', label: 'Largest' }
	];

	let newCalendar = $state('');
	let addingCalendar = $state(false);
	function focusOnMount(node: HTMLInputElement) {
		node.focus();
	}
	// A calendar is a web link (http, https or webcal); anything else can't be fetched.
	const calendarLink = (raw: string) => isCalendarLink(raw.trim());
	const asHttp = calendarKey;
	let calendarProblem = $derived.by(() => {
		const url = newCalendar.trim();
		if (!url) return '';
		// The scheme is right but the rest isn't a link ("https://exa mple.com", "https://").
		if (!calendarLink(url))
			return /^(https?|webcals?):\/\//i.test(url)
				? 'That isn’t a valid link.'
				: 'A calendar link starts with https:// or webcal://.';
		if ((general.webcalendars ?? []).some((c) => asHttp(c) === asHttp(url)))
			return 'That calendar is already in the list.';
		return '';
	});
	function addCalendar() {
		const url = newCalendar.trim();
		if (!url || calendarProblem) return false;
		general.webcalendars = [...(general.webcalendars ?? []), url];
		newCalendar = '';
		return true;
	}
	// Focus never drops to the page: closing the field (Add, Cancel, Escape) lands on "Add
	// Calendar…", and removing a calendar on the next one's remove button (or the one before, or
	// "Add Calendar…" when none is left).
	async function closeCalendarField() {
		addingCalendar = false;
		await tick();
		document.getElementById('add-calendar')?.focus();
	}
	async function removeCalendar(i: number) {
		general.webcalendars = (general.webcalendars ?? []).filter((_, j) => j !== i);
		await tick();
		const left = general.webcalendars.length;
		const next =
			left === 0 ? null : document.getElementById(`remove-calendar-${Math.min(i, left - 1)}`);
		(next ?? document.getElementById('add-calendar'))?.focus();
	}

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
				locationSheet = false;
				locateStatus = `Location set to ${pos.coords.latitude.toFixed(3)}, ${pos.coords.longitude.toFixed(3)}`;
			},
			() => {
				locating = false;
				locateError = 'Location wasn’t shared. Type the coordinates instead.';
			},
			{ timeout: 10_000 }
		);
	}
</script>

{#snippet swatches(
	label: string,
	colors: { value: string; name: string }[],
	current: string,
	set: (v: string) => void,
	disabled = false
)}
	{@const custom = !colors.some((c) => c.value === current.toLowerCase())}
	<div
		class="flex items-center gap-3.5 md:gap-2"
		role="radiogroup"
		aria-label={label}
		use:radioGroup
	>
		{#each colors as color (color.value)}
			{@const selected = current.toLowerCase() === color.value}
			<button
				type="button"
				role="radio"
				aria-checked={selected}
				aria-label={color.name}
				title={color.name}
				{disabled}
				class="if-hit h-[30px] w-[30px] rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.18)] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-40 md:h-6 md:w-6 dark:shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.5)] {selected
					? 'outline-2 outline-offset-2 outline-primary'
					: ''}"
				style="background:{color.value}"
				onclick={() => set(color.value)}
			></button>
		{/each}
		<label
			class="if-hit relative h-[30px] w-[30px] cursor-pointer rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.18)] md:h-6 md:w-6 dark:shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.5)] {custom
				? 'outline-2 outline-offset-2 outline-primary'
				: ''} {disabled ? 'pointer-events-none opacity-40' : ''}"
			style="background:{custom
				? current
				: 'conic-gradient(#f87171,#fbbf24,#34d399,#60a5fa,#a78bfa,#f87171)'}"
			title="Custom color"
		>
			<input
				type="color"
				role="radio"
				aria-checked={custom}
				aria-label="Custom {label.toLowerCase()}"
				class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
				value={hexOf(current)}
				{disabled}
				oninput={(e) => set(e.currentTarget.value)}
			/>
		</label>
	</div>
{/snippet}

<div class="flex flex-col gap-6">
	{#if captions}
		<PageCard title="Show" footer="Shown in the corners of every slide.">
			<SettingRow title="Clock" description="With today’s date, and the weather when it’s set up">
				{#snippet control()}
					<Toggle
						aria-label="Clock"
						checked={get('showClock')}
						onCheckedChange={(v) => (general.showClock = v)}
					/>
				{/snippet}
			</SettingRow>
			{#if get('showClock')}
				<SettingRow title="Time format" nested>
					{#snippet control()}<SettingField
							field={generalField('clockFormat', '')}
							name="Time format"
							{target}
						/>{/snippet}
				</SettingRow>
				<SettingRow title="Date format" nested>
					{#snippet control()}<SettingField
							field={generalField('clockDateFormat', '')}
							name="Date format"
							{target}
						/>{/snippet}
				</SettingRow>
			{/if}
			<SettingRow title="Date taken">
				{#snippet control()}
					<Toggle
						aria-label="Date taken"
						checked={get('showPhotoDate')}
						onCheckedChange={(v) => (general.showPhotoDate = v)}
					/>
				{/snippet}
			</SettingRow>
			{#if get('showPhotoDate')}
				<SettingRow title="Date taken format" nested>
					{#snippet control()}<SettingField
							field={generalField('photoDateFormat', '')}
							name="Date taken format"
							{target}
						/>{/snippet}
				</SettingRow>
			{/if}
			<SettingRow title="Place">
				{#snippet control()}
					<Toggle
						aria-label="Place"
						checked={get('showImageLocation')}
						onCheckedChange={(v) => (general.showImageLocation = v)}
					/>
				{/snippet}
			</SettingRow>
			{#if get('showImageLocation')}
				<SettingRow title="Place format" nested>
					{#snippet control()}<PopupSelect
							label="Place format"
							options={placeFormats.some((p) => p.value === get('imageLocationFormat'))
								? placeFormats
								: [
										...placeFormats,
										{
											value: get('imageLocationFormat') ?? '',
											// "Country,City" as words, like the presets: "Country, city".
											label: (get('imageLocationFormat') ?? '')
												.split(',')
												.map((part, i) => {
													const word = part.trim() === 'State' ? 'region' : part.trim();
													return i === 0 ? word : word.toLowerCase();
												})
												.join(', ')
										}
									]}
							value={get('imageLocationFormat') ?? 'City,State,Country'}
							onchange={(v) => (general.imageLocationFormat = v)}
						/>{/snippet}
				</SettingRow>
			{/if}
			<SettingRow title="People">
				{#snippet control()}
					<Toggle
						aria-label="People"
						checked={get('showPeopleDesc')}
						onCheckedChange={(v) => (general.showPeopleDesc = v)}
					/>
				{/snippet}
			</SettingRow>
			{#if get('showPeopleDesc')}
				<SettingRow
					title="Ages"
					description="How old each person was, from birthdays in Immich"
					nested
				>
					{#snippet control()}
						<Toggle
							aria-label="Ages"
							checked={get('showPeopleAge')}
							onCheckedChange={(v) => (general.showPeopleAge = v)}
						/>
					{/snippet}
				</SettingRow>
			{/if}
			<SettingRow title="Album name">
				{#snippet control()}
					<Toggle
						aria-label="Album name"
						checked={get('showAlbumName')}
						onCheckedChange={(v) => (general.showAlbumName = v)}
					/>
				{/snippet}
			</SettingRow>
			<SettingRow title="Tags">
				{#snippet control()}
					<Toggle
						aria-label="Tags"
						checked={get('showTagsDesc')}
						onCheckedChange={(v) => (general.showTagsDesc = v)}
					/>
				{/snippet}
			</SettingRow>
			<SettingRow
				title="Description"
				description={get('showImageDesc')
					? 'The photo’s description in Immich. Cameras often fill it with file names like DJI_0073.JPG'
					: 'The photo’s description in Immich'}
			>
				{#snippet control()}
					<Toggle
						aria-label="Description"
						checked={get('showImageDesc')}
						onCheckedChange={(v) => (general.showImageDesc = v)}
					/>
				{/snippet}
			</SettingRow>
		</PageCard>

		<PageCard title="Text and colors">
			<SettingRow title="Behind the clock and captions">
				{#snippet control()}
					<Segmented
						label="Behind the clock and captions"
						value={get('style') ?? 'none'}
						options={[
							{ value: 'blur', label: 'Frosted' },
							{ value: 'solid', label: 'Solid' },
							{ value: 'transition', label: 'Fade' },
							{ value: 'none', label: 'None' }
						]}
						onchange={(v) => (general.style = String(v))}
					/>
				{/snippet}
			</SettingRow>

			<SettingRow
				title="Text color"
				description="{colorName(
					textColors,
					general.primaryColor || '#f5deb3'
				)} · The clock and the captions"
			>
				{#snippet control()}
					{@render swatches(
						'Text color',
						textColors,
						general.primaryColor || defaultTextColor,
						(v) => (general.primaryColor = isDefault(v, defaultTextColor) ? null : v)
					)}
				{/snippet}
			</SettingRow>
			{#if general.primaryColor && !isColour(general.primaryColor)}
				<p class="pb-2.5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]" role="alert">
					“{general.primaryColor}” isn’t a color. Pick a swatch or a custom color.
				</p>
			{/if}
			{#if usesBox}
				<SettingRow
					title="Box color"
					description="{colorName(
						boxColors,
						general.secondaryColor || '#000000'
					)} · The box behind the clock and captions"
				>
					{#snippet control()}
						{@render swatches(
							'Box color',
							boxColors,
							general.secondaryColor || defaultBoxColor,
							(v) => (general.secondaryColor = isDefault(v, defaultBoxColor) ? null : v),
							!usesBox
						)}
					{/snippet}
				</SettingRow>
				{#if general.secondaryColor && !isColour(general.secondaryColor)}
					<p class="pb-2.5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]" role="alert">
						“{general.secondaryColor}” isn’t a color. Pick a swatch or a custom color.
					</p>
				{/if}
			{/if}
			<SettingRow title="Text size">
				{#snippet control()}
					<Segmented
						label="Text size"
						value={general.baseFontSize || '17px'}
						options={fontSizes}
						otherLabel={(v) => String(v)}
						onchange={(v) => (general.baseFontSize = v === '17px' ? null : v)}
					/>
					<!-- A size set elsewhere (e.g. 3rem) is shown, since no segment is selected for it. -->
					{#if general.baseFontSize && !fontSizes.some((f) => f.value === general.baseFontSize)}
						<span class="text-label-2 hidden text-sm tabular-nums sm:inline"
							>{general.baseFontSize}</span
						>
					{/if}
				{/snippet}
			</SettingRow>
			{#if general.baseFontSize && !isTextSize(general.baseFontSize)}
				<p class="pb-2.5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]" role="alert">
					“{general.baseFontSize}” isn’t a size the frame can use. Pick one of the sizes.
				</p>
			{/if}
			<SettingRow title="Language" description="For dates, the clock and the weather">
				{#snippet control()}
					<PopupSelect
						label="Language"
						options={languageOptions}
						value={get('language') ?? 'en'}
						onchange={(v) => (general.language = v)}
					/>
				{/snippet}
			</SettingRow>
			{#if general.language && !isLanguage(general.language)}
				<p class="pb-2.5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]" role="alert">
					“{general.language}” isn’t a language the frame has. Pick one from the list.
				</p>
			{/if}
		</PageCard>
	{:else if weather}
		<PageCard
			title={general.weatherApiKey || settingUpWeather ? 'Weather' : undefined}
			footer={weatherFooter}
		>
			<!-- Until there's a key, one row: the rest only means something once the frame can ask
			     OpenWeatherMap. -->
			{#if !general.weatherApiKey && !settingUpWeather}
				<div class="flex min-h-11 items-center justify-between gap-3 py-2" data-setting="API key">
					<span class="text-[0.9375rem] md:text-[0.875rem]">Weather</span>
					<span class="flex items-center gap-3">
						<span class="text-label-2 text-[0.9375rem] md:text-[0.875rem]">Off</span>
						<button
							type="button"
							id="weather-set-up"
							class="if-hit text-[0.9375rem] text-primary md:text-[0.875rem]"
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
						<div
							class="flex min-h-11 items-center justify-between gap-4 py-1"
							data-setting="API key"
						>
							<span class="text-[0.9375rem] md:text-[0.875rem]">API key</span>
							<span class="flex items-center gap-3">
								<span
									class="text-[0.9375rem] md:text-[0.875rem] {place.failed
										? 'text-[#d70015] dark:text-[#ff6961]'
										: 'text-label-2'}">{place.failed ? 'Not accepted' : 'Saved'}</span
								>
								<button
									type="button"
									class="if-hit text-[0.9375rem] text-primary md:text-[0.875rem]"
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
							invalid={!!place.failed}
							describedby={place.failed ? 'weather-problem' : undefined}
						/>
					{/if}
					<!-- A refused key or an OpenWeatherMap that doesn't answer is about the key's row, not the
			     location's. -->
					{#if place.failed}
						<p
							id="weather-problem"
							class="pb-2.5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]"
							role="alert"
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
						<span class="flex-1 text-[0.9375rem] md:text-[0.875rem]">Location</span>
						<span
							class="min-w-0 truncate text-[0.9375rem] md:text-[0.875rem] {badLatLong
								? 'text-[#d70015] dark:text-[#ff6961]'
								: 'text-label-2'}">{locationLabel}</span
						>
						<span class="text-label-3"><Glyph name="chevronRight" size={16} stroke={2} /></span>
					</button>
					{#if badLatLong}
						<p
							id="latlong-error"
							class="pb-2.5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]"
							aria-live="polite"
						>
							{latLongProblem}
						</p>
					{/if}
					{#if locationSheet}
						<Sheet
							title="Location"
							returnFocusTo="weather-location"
							onclose={() => (locationSheet = false)}
						>
							<PageCard footer={searchNote}>
								<FieldRow
									title="Search"
									id="place-search"
									placeholder="City or town"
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
											<span class="block truncate text-[0.9375rem] md:text-[0.875rem]"
												>{option.name}</span
											>
											<span class="text-label-2 block truncate text-[0.8125rem] md:text-[0.75rem]"
												>{[option.region, regionName(option.country)]
													.filter(Boolean)
													.join(', ')}</span
											>
										</span>
										{#if option.latLong === general.weatherLatLong}
											<span class="text-primary"><Glyph name="check" size={16} stroke={2.4} /></span
											>
										{/if}
									</button>
								{/each}
							</PageCard>
							{#if canLocate}
								<PageCard>
									<button
										type="button"
										class="flex min-h-11 w-full items-center gap-2 py-2 text-left text-[0.9375rem] text-primary aria-disabled:opacity-50 md:text-[0.875rem]"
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
											class="border-sep flex min-h-11 items-center border-t py-2 text-[0.9375rem] text-[#d70015] md:text-[0.875rem] dark:text-[#ff6961]"
										>
											{locateError}
										</p>{/if}
								</PageCard>
							{/if}
							<PageCard
								footer={badLatLong
									? latLongProblem
									: 'Latitude, longitude: for a place the search can’t find.'}
							>
								<FieldRow
									title="Coordinates"
									placeholder="38.72, -9.14"
									value={general.weatherLatLong}
									oninput={(v) => (general.weatherLatLong = v)}
									invalid={badLatLong}
								/>
							</PageCard>
						</Sheet>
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
							class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] text-primary md:text-[0.875rem]"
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
							description="e.g. “light rain” under the temperature"
						>
							{#snippet control()}
								<Toggle
									aria-label="Weather description"
									checked={get('showWeatherDescription')}
									onCheckedChange={(v) => (general.showWeatherDescription = v)}
								/>
							{/snippet}
						</SettingRow>
					{/if}
				</div>
			{/if}
		</PageCard>

		<PageCard
			title="Calendars"
			footer="Upcoming events appear in the corner on larger screens. Paste a calendar’s .ics link."
		>
			<div data-setting="Calendars">
				{#each general.webcalendars ?? [] as url, i (i)}
					<div class="border-sep flex min-h-11 items-center gap-3 border-t py-1.5 first:border-t-0">
						<span
							class="bg-fill text-label-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px]"
							><Glyph name="calendarHeart" size={15} stroke={2} /></span
						>
						<span class="min-w-0 flex-1 truncate text-[0.9375rem] md:text-[0.875rem]"
							>{calendarLabel(url)}</span
						>
						<button
							type="button"
							class="text-label-3 -my-2 -mr-3 rounded-full p-3 hover:text-[#d70015] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary dark:hover:text-[#ff6961]"
							id="remove-calendar-{i}"
							aria-label="Remove {calendarLabel(url)}"
							onclick={() => removeCalendar(i)}
						>
							<Glyph name="circleMinus" size={18} />
						</button>
					</div>
				{/each}
				{#if addingCalendar}
					<form
						class="border-sep flex min-h-11 items-center gap-3 border-t py-1.5 first:border-t-0"
						onsubmit={(e) => {
							e.preventDefault();
							if (addCalendar()) closeCalendarField();
						}}
					>
						<input
							use:focusOnMount
							bind:value={newCalendar}
							placeholder="https://… .ics"
							aria-label="Calendar link"
							aria-invalid={!!calendarProblem}
							aria-describedby={calendarProblem ? 'calendar-problem' : undefined}
							class="min-w-0 flex-1 bg-transparent py-2 text-[0.9375rem] outline-none placeholder:text-[#8e8e93] md:text-[0.875rem]"
							onkeydown={(e) => e.key === 'Escape' && closeCalendarField()}
						/>
						<button
							type="button"
							class="if-hit text-label-2 text-[0.875rem]"
							onclick={closeCalendarField}>Cancel</button
						>
						<button
							type="submit"
							class="if-hit text-[0.875rem] font-semibold text-primary disabled:opacity-40"
							disabled={!newCalendar.trim() || !!calendarProblem}>Add</button
						>
					</form>
					{#if calendarProblem}
						<p
							id="calendar-problem"
							class="pb-2 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]"
							aria-live="polite"
						>
							{calendarProblem}
						</p>
					{/if}
				{:else}
					<button
						id="add-calendar"
						type="button"
						class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] text-primary first:border-t-0 md:text-[0.875rem]"
						onclick={() => (addingCalendar = true)}>Add Calendar…</button
					>
				{/if}
			</div>
			{#if (general.webcalendars ?? []).length}
				<SettingRow title="Show events for">
					{#snippet control()}
						<PopupSelect
							label="Show events for"
							options={withSaved(calendarRanges, daysAhead, (n) =>
								n === 1 ? 'Today' : `Next ${n} Days`
							)}
							value={String(daysAhead)}
							onchange={(v) => (general.calendarDaysAhead = Number(v))}
						/>
					{/snippet}
				</SettingRow>
			{/if}
		</PageCard>
	{:else}
		<PageCard title="Slideshow">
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
						aria-valuetext={duration(interval)}
						class="if-slider min-w-0 flex-1 sm:w-52 sm:flex-none"
						style="--fill:{(stepIndex / (steps.length - 1)) * 100}%"
						oninput={(e) => (general.interval = steps[Number(e.currentTarget.value)])}
					/>
					<span class="text-label-2 shrink-0 text-right text-[0.875rem] tabular-nums sm:w-20"
						>{duration(interval)}</span
					>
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
					{#if !transitionIsPreset}<span class="text-sm tabular-nums">{transitionValue} s</span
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
						class="group flex max-w-[10.5rem] min-w-0 flex-1 flex-col items-center gap-2 focus-visible:outline-none"
						onclick={() => (general.layout = option.value)}
					>
						<span
							class="flex aspect-[16/9] w-full items-stretch justify-center gap-1 rounded-[8px] bg-neutral-900 p-1.5 transition-shadow group-focus-visible:outline-2 group-focus-visible:outline-offset-4 group-focus-visible:outline-primary {selected
								? 'ring-[3px] ring-[var(--if-accent-fill)] ring-offset-2 ring-offset-white dark:ring-offset-[#1c1c1e]'
								: 'shadow-[0_0_0_1px_rgb(0_0_0/0.16)] dark:shadow-[0_0_0_1px_rgb(255_255_255/0.24)]'}"
						>
							{#if option.value === 'single'}
								<span class="w-[36%] rounded-[3px] bg-gradient-to-b from-sky-300/85 to-amber-200/75"
								></span>
							{:else}
								<span class="w-[36%] rounded-[3px] bg-gradient-to-b from-sky-300/85 to-amber-200/75"
								></span>
								<span
									class="w-[36%] rounded-[3px] bg-gradient-to-b from-emerald-300/75 to-sky-200/75"
								></span>
							{/if}
						</span>
						<span class="text-[0.8125rem] {selected ? 'font-semibold' : ''}">{option.title}</span>
					</button>
				{/each}
			</div>
		</PageCard>

		<PageCard title="Photos">
			<SettingRow title="Photo size">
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
				description="Sharper on big screens. Needs Full-size images turned on in Immich"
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
							{ value: 'both', label: 'Zoom and pan' },
							{ value: 'still', label: 'Still' }
						]}
						onchange={setMovement}
					/>
				{/snippet}
			</SettingRow>
			<SettingRow title="Video sound">
				{#snippet control()}
					<Toggle
						aria-label="Video sound"
						checked={get('playAudio')}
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
				onclick={openCaptions}
			>
				<span class="min-w-0">
					<span class="block text-[0.9375rem] md:text-[0.875rem]">Clock & Captions</span>
					<!-- Wraps on a phone, as iOS subtitles do; one line on a Mac. -->
					<span class="text-label-2 block text-[0.8125rem] md:truncate md:text-[0.75rem]"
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
				onclick={openWeather}
			>
				<span class="min-w-0">
					<span class="block text-[0.9375rem] md:text-[0.875rem]">Weather & Calendars</span>
					<span class="text-label-2 block text-[0.8125rem] md:truncate md:text-[0.75rem]"
						>{weatherSummary}</span
					>
				</span>
				<span class="text-label-3"><Glyph name="chevronRight" size={16} stroke={2} /></span>
			</button>
		</PageCard>
	{/if}
</div>
