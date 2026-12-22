<script lang="ts">
	import { weatherPlace } from './weather-place.svelte';
	import { onMount } from 'svelte';
	import PageCard from './page-card.svelte';
	import type { GeneralSettings } from '$lib/immichFrameApi';
	import { effective, generalDefaults } from './admin-defaults';
	import { holdFocus, portal } from './modal-focus';
	import { formatExample } from './format-presets';
	import type { AdminPreview } from './admin-preview.svelte';

	interface Props {
		general: GeneralSettings;
		preview: AdminPreview;
	}

	let { general, preview }: Props = $props();

	const get = <K extends keyof GeneralSettings>(key: K) => effective(general, generalDefaults, key);

	// The frame is drawn on a 1920×1080 stage with the slideshow's own sizes, then scaled to
	// fit, so text sizes look as they will on a TV.
	const STAGE_W = 1920;
	const STAGE_H = 1080;
	let width = $state(360);
	let scale = $derived(width / STAGE_W);
	let expanded = $state(false);
	// The large preview fills the screen. A phone held upright gets it turned sideways, as a TV
	// would be, so the 16:9 frame uses the screen's height rather than its narrow width.
	let viewW = $state(1280);
	let viewH = $state(800);
	let sideways = $derived(viewH > viewW && viewW < 700);
	// Only the frame turns: the row under it (summary and Done) stays upright, in reach of a thumb.
	const ROW = 60;
	let bigWidth = $derived(
		Math.floor(
			sideways
				? Math.min(viewH - ROW - 48, (viewW - 24) * (16 / 9), 1280)
				: Math.min(viewW - 32, (viewH - 32 - ROW) * (16 / 9), 1280)
		)
	);
	let bigHeight = $derived(Math.round((bigWidth * 9) / 16));

	let overlay: HTMLElement | undefined = $state();
	let largerButton: HTMLElement | undefined = $state();
	$effect(() => {
		if (!expanded || !overlay) return;
		// Focus stays in the preview, and goes back to "Larger" when it closes.
		const release = holdFocus(overlay, largerButton);
		// After the portal has moved the overlay (moving an element drops its focus).
		const frame = window.setTimeout(() => document.getElementById('preview-close')?.focus(), 50);
		const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (expanded = false);
		window.addEventListener('keydown', onKey);
		return () => {
			clearTimeout(frame);
			window.removeEventListener('keydown', onKey);
			release();
		};
	});

	// The side column is sticky, which traps fixed children under the header; render the
	// large preview at the end of <body> instead.

	let now = $state(new Date());
	let slide = $state(0);
	onMount(() => {
		const clock = setInterval(() => (now = new Date()), 15_000);
		return () => clearInterval(clock);
	});

	// Cycle the sample every few seconds, with the configured cross-fade.
	const reducedMotion =
		typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	$effect(() => {
		if (reducedMotion || preview.items.length < 2) return;
		const timer = setInterval(() => (slide = slide + 1), 5000);
		return () => clearInterval(timer);
	});

	const lang = $derived(get('language'));
	const split = $derived(get('layout') === 'splitview');
	const perSlide = $derived(split ? 2 : 1);
	const slides = $derived.by(() => {
		const items = preview.items;
		if (!items.length) return [];
		const groups = [];
		for (let i = 0; i + perSlide <= items.length || (i === 0 && items.length); i += perSlide) {
			groups.push(items.slice(i, i + perSlide));
		}
		return groups;
	});
	const active = $derived(slides.length ? slide % slides.length : 0);
	const first = $derived(slides[active]?.[0]);

	const clock = $derived(formatExample(get('clockFormat') ?? 'hh:mm', lang, false, now) ?? '');
	const clockDate = $derived(
		formatExample(get('clockDateFormat') ?? 'eee, MMM d', lang, true, now) ?? ''
	);
	const taken = $derived(
		formatExample(
			get('photoDateFormat') ?? 'MM/dd/yyyy',
			lang,
			true,
			first?.takenAt ? new Date(first.takenAt) : new Date(2024, 11, 24)
		) ?? ''
	);
	// Captions come from the sample photo itself. Where it has none, or there's no photo yet, a
	// believable sample line stands in, so each switch adds or removes a line you can read; on a
	// real photo the stand-in is dimmed, so it never passes for the photo's own text.
	const sampleCity = { City: 'Lisbon', State: 'Lisbon', Country: 'Portugal' } as Record<
		string,
		string
	>;
	const placeOf = (pick: (part: string) => string | null | undefined) =>
		(get('imageLocationFormat') ?? 'City,State,Country')
			.split(',')
			.map(pick)
			.filter((v, i, all) => !!v && all.indexOf(v) === i)
			.join(', ');
	const place = $derived(
		placeOf((part) => (part === 'City' ? first?.city : part === 'Country' ? first?.country : null))
	);
	const samplePlace = $derived(placeOf((part) => sampleCity[part]));
	type Caption = { text: string; sample: boolean };
	const real = (text: string | null | undefined, stand: string): Caption =>
		text ? { text, sample: false } : { text: stand, sample: !!first };
	const captions: Caption[] = $derived(
		[
			get('showPhotoDate') && { text: taken, sample: !!first && !first.takenAt },
			get('showImageDesc') && real(first?.description, 'Christmas Eve at Grandma’s'),
			// Album names need a lookup per photo, which the sample doesn't do.
			get('showAlbumName') && { text: 'Christmas 2024', sample: !!first },
			get('showPeopleDesc') && real((first?.people ?? []).join(', '), 'Grandma, Leo'),
			get('showTagsDesc') && real((first?.tags ?? []).join(', '), 'Family'),
			get('showImageLocation') && real(place, samplePlace)
		].filter((x): x is Caption => !!x)
	);

	// The sample weather: the frame's own place once it's known, and none when the key was refused.
	const weather = $derived(!!general.weatherApiKey && !weatherPlace.failed);
	const calendars = $derived((general.webcalendars ?? []).length > 0);

	const text = $derived(general.primaryColor || '#f5deb3');
	const box = $derived(general.secondaryColor || '#000000');
	const style = $derived(get('style'));
	// What each CSS unit is worth on the stage, and the browser's size for each keyword. Anything
	// else (calc(…)) is shown at the usual size.
	const unitPx: Record<string, number> = {
		px: 1,
		rem: 16,
		em: 16,
		'%': 0.16,
		pt: 4 / 3,
		pc: 16,
		in: 96,
		cm: 96 / 2.54,
		mm: 9.6 / 2.54,
		q: 2.4 / 2.54,
		vw: STAGE_W / 100,
		vh: STAGE_H / 100,
		vmin: STAGE_H / 100,
		vmax: STAGE_W / 100
	};
	const keywordPx: Record<string, number> = {
		'xx-small': 9,
		'x-small': 10,
		small: 13,
		medium: 16,
		large: 18,
		'x-large': 24,
		'xx-large': 32,
		'xxx-large': 48,
		smaller: 13.3,
		larger: 19.2
	};
	// The frame's root font size in px, from any size it takes ("20px", "1.3rem", "110%").
	const base = $derived.by(() => {
		const size = (general.baseFontSize ?? '').toLowerCase();
		const m = /^([0-9]*\.?[0-9]+)([a-z%]+)$/.exec(size);
		const px = m ? Number(m[1]) * (unitPx[m[2]] ?? 0) : keywordPx[size];
		return px || 16;
	});
	const fit = $derived(get('imageFill') ? 'object-cover' : 'object-contain');
	const zoom = $derived(!!get('imageZoom'));
	const pan = $derived(!!get('imagePan'));
	const motion = $derived(
		reducedMotion ? '' : zoom && pan ? 'kb-both' : zoom ? 'kb-zoom' : pan ? 'kb-pan' : ''
	);
	const fade = $derived(get('transitionDuration') ?? 1);

	function boxStyle(side: 'left' | 'right') {
		const corner = side === 'left' ? 'border-top-right-radius' : 'border-top-left-radius';
		if (style === 'solid') return `background:${box};${corner}:16px;`;
		if (style === 'transition')
			return `background:linear-gradient(to ${side === 'left' ? 'right' : 'left'}, ${box}, transparent);padding-${side === 'left' ? 'right' : 'left'}:40px;`;
		if (style === 'blur')
			return `backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);${corner}:16px;`;
		return '';
	}

	const summary = $derived(
		[
			split
				? 'Two portraits share the screen; a landscape photo fills it alone.'
				: 'One photo at a time.',
			get('showClock') ? null : 'Clock off.'
		]
			.filter(Boolean)
			.join(' ')
	);
</script>

<PageCard title="Preview" footer="What your screens show, with a sample of the photos.">
	{#snippet actions()}
		<button
			type="button"
			bind:this={largerButton}
			class="if-hit text-primary"
			aria-label="Show the preview larger"
			onclick={() => (expanded = true)}>Larger</button
		>
	{/snippet}
	<div class="py-4">
		<button
			type="button"
			class="relative block w-full cursor-zoom-in overflow-hidden rounded-[10px] bg-black shadow-[0_0_0_0.5px_rgb(0_0_0/0.15)]"
			style="aspect-ratio:16/9"
			bind:clientWidth={width}
			aria-label="Preview of the frame: {summary} Show larger."
			onclick={() => (expanded = true)}
		>
			{@render stage(scale)}
		</button>
	</div>
</PageCard>

<svelte:window bind:innerWidth={viewW} bind:innerHeight={viewH} />

{#if expanded}
	<div
		use:portal
		bind:this={overlay}
		class="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black"
		role="dialog"
		aria-modal="true"
		aria-label="Larger preview"
		tabindex="-1"
		onkeydown={(e) => e.key === 'Escape' && (expanded = false)}
		onclick={(e) => e.target === e.currentTarget && (expanded = false)}
	>
		<div class="shrink-0" style="width:{sideways ? viewW - 32 : bigWidth}px">
			<!-- As much room as the frame takes on screen, turned or not. -->
			<div
				class="relative mx-auto"
				style="width:{sideways ? bigHeight : bigWidth}px;height:{sideways ? bigWidth : bigHeight}px"
			>
				<div
					class="absolute top-1/2 left-1/2 overflow-hidden rounded-xl bg-black shadow-[0_0_0_0.5px_rgb(255_255_255/0.15)]"
					style="width:{bigWidth}px;height:{bigHeight}px;transform:translate(-50%,-50%){sideways
						? ' rotate(90deg)'
						: ''}"
				>
					{@render stage(bigWidth / STAGE_W)}
				</div>
			</div>
			<div
				class="flex items-center justify-between gap-3 pt-3 text-sm text-white/80"
				style="height:{ROW}px"
			>
				<span class="line-clamp-2">{summary}</span>
				{@render done()}
			</div>
		</div>
	</div>
{/if}

<!-- Over the dark backdrop in either appearance: a light, frosted pill, as in Photos. -->
{#snippet done()}
	<button
		type="button"
		id="preview-close"
		class="min-h-11 rounded-full bg-white/20 px-5 text-[0.9375rem] font-semibold text-white backdrop-blur-md hover:bg-white/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
		onclick={() => (expanded = false)}>Done</button
	>
{/snippet}

{#snippet scene(kind: 'hills' | 'lake')}
	<svg
		class="absolute inset-0 h-full w-full"
		viewBox="0 0 160 90"
		preserveAspectRatio="xMidYMid slice"
		aria-hidden="true"
	>
		{#if kind === 'hills'}
			<defs>
				<linearGradient id="if-sky-hills" x1="0" y1="0" x2="0" y2="1">
					<stop offset="0" stop-color="#2b3a67" />
					<stop offset="0.55" stop-color="#e07a5f" />
					<stop offset="1" stop-color="#f2cc8f" />
				</linearGradient>
			</defs>
			<rect width="160" height="90" fill="url(#if-sky-hills)" />
			<circle cx="112" cy="52" r="11" fill="#fbe3a1" opacity="0.95" />
			<path d="M0 62 Q30 44 62 58 T120 54 T160 58 V90 H0Z" fill="#5b4b6b" />
			<path d="M0 72 Q40 58 80 70 T160 66 V90 H0Z" fill="#3d3553" />
			<path d="M0 82 Q50 72 100 82 T160 80 V90 H0Z" fill="#26223a" />
		{:else}
			<!-- A lake at dusk: dark enough that light caption text reads on it, as on most photos. -->
			<defs>
				<linearGradient id="if-sky-lake" x1="0" y1="0" x2="0" y2="1">
					<stop offset="0" stop-color="#1b2a49" />
					<stop offset="0.6" stop-color="#4a6fa5" />
					<stop offset="1" stop-color="#9db4c0" />
				</linearGradient>
			</defs>
			<rect width="160" height="90" fill="url(#if-sky-lake)" />
			<circle cx="34" cy="18" r="3" fill="#f1f5f9" opacity="0.85" />
			<path
				d="M0 52 L18 40 L30 50 L46 36 L64 52 L82 42 L100 52 L120 38 L140 52 L160 44 V58 H0Z"
				fill="#14213d"
			/>
			<rect y="56" width="160" height="34" fill="#1d3557" />
			<rect y="60" width="160" height="2" fill="#9db4c0" opacity="0.35" />
			<rect y="68" width="160" height="1.5" fill="#9db4c0" opacity="0.2" />
		{/if}
	</svg>
{/snippet}

{#snippet stage(stageScale: number)}
	<div
		class="absolute top-0 left-0 origin-top-left"
		style="width:{STAGE_W}px;height:{STAGE_H}px;transform:scale({stageScale});color:{text};font-size:{base}px;--legible:{Math.round(
			9 / stageScale
		)}px"
	>
		<!-- Photos, cross-fading between sample slides -->
		{#if slides.length}
			{#each slides as group, i (i)}
				<div
					class="absolute inset-0 flex gap-[6px] transition-opacity ease-in-out"
					style="opacity:{i === active ? 1 : 0};transition-duration:{fade}s"
				>
					{#each group as photo (photo.id)}
						<div class="relative h-full flex-1 overflow-hidden">
							{#if photo.url}
								<img
									src={photo.url}
									alt=""
									class="h-full w-full {fit} {i === active ? motion : ''}"
								/>
							{/if}
						</div>
					{/each}
				</div>
			{/each}
		{:else}
			<!-- No photos to sample (yet): drawn scenes stand in, so the preview still looks like a
			     frame: a sunset over hills, and a beach for the second portrait. -->
			<div class="absolute inset-0 flex gap-[6px]">
				<div class="relative h-full flex-1 overflow-hidden {motion}">
					{@render scene('hills')}
				</div>
				{#if split}<div class="relative h-full flex-1 overflow-hidden">
						{@render scene('lake')}
					</div>{/if}
			</div>
		{/if}

		{#if get('showProgressBar')}
			<div class="absolute top-0 left-0 h-[6px] w-1/3" style="background:{text}"></div>
		{/if}

		{#if calendars}
			<div
				class="absolute top-0 right-0 m-5 text-center"
				style="text-shadow:2px 2px 4px rgb(0 0 0/.8)"
			>
				<div class="font-semibold" style="font-size:max(1.25em, var(--legible))">Today</div>
				<div style="font-size:max(1em, var(--legible))">14:00&nbsp;·&ensp;Swimming</div>
				<div style="font-size:max(1em, var(--legible))">18:30&nbsp;·&ensp;Dinner at grandma's</div>
			</div>
		{/if}

		{#if get('showClock')}
			<div class="absolute bottom-0 left-0 p-3 text-center" style={boxStyle('left')}>
				<!-- Thin on the frame. Scaled down, strokes thinner than a pixel all but vanish, so a small
				     preview draws them heavier, to look as light as the frame's do. -->
				<p
					class="mt-2"
					style="font-weight:{stageScale < 0.5
						? 500
						: stageScale < 1
							? 300
							: 100};font-size:max(1.25em, var(--legible));text-shadow:2px 2px 4px rgb(0 0 0/.8)"
				>
					{clockDate}
				</p>
				<p
					class="mt-2 leading-none font-bold"
					style="font-size:6em;text-shadow:3px 3px 6px rgb(0 0 0/.5)"
				>
					{clock}
				</p>
				{#if weather}
					<p
						class="mt-2 font-semibold"
						style="font-size:max(1.875em, var(--legible));text-shadow:2px 2px 4px rgb(0 0 0/.8)"
					>
						{weatherPlace.name ?? 'Your location'}, {get('unitSystem') === 'imperial'
							? '65.3'
							: '18.5'}°
					</p>
					{#if get('showWeatherDescription')}
						<p style="font-size:max(1.25em, var(--legible));text-shadow:2px 2px 4px rgb(0 0 0/.8)">
							light rain
						</p>
					{/if}
				{/if}
			</div>
		{/if}

		{#if captions.length}
			<div
				class="absolute right-0 bottom-0 max-w-[45%] p-1 text-right"
				style="{boxStyle('right')};text-shadow:2px 2px 4px rgb(0 0 0/.8)"
			>
				{#each captions as line, i (i)}
					<p
						class="truncate px-2 py-0.5 {line.sample ? 'opacity-55' : ''}"
						style="font-size:max(1em, var(--legible))"
					>
						{line.text}
					</p>
				{/each}
			</div>
		{/if}
	</div>
{/snippet}

<style>
	/* A few seconds of the slideshow's movement, looping. */
	:global(.kb-zoom) {
		animation: kb-zoom 6s ease-in-out infinite alternate;
	}
	:global(.kb-pan) {
		animation: kb-pan 6s ease-in-out infinite alternate;
	}
	:global(.kb-both) {
		animation: kb-both 6s ease-in-out infinite alternate;
	}
	@keyframes kb-zoom {
		from {
			transform: scale(1);
		}
		to {
			transform: scale(1.12);
		}
	}
	@keyframes kb-pan {
		from {
			transform: scale(1.1) translateX(-3%);
		}
		to {
			transform: scale(1.1) translateX(3%);
		}
	}
	@keyframes kb-both {
		from {
			transform: scale(1) translateX(-2%);
		}
		to {
			transform: scale(1.14) translateX(2%);
		}
	}
</style>
