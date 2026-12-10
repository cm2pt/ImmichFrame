<script lang="ts">
	import { weatherPlace } from './weather-place.svelte';
	import { onMount, untrack } from 'svelte';
	import { calendarStates, refreshCalendars } from './calendar-checks.svelte';
	import { cardsThatFit, eventCard, previewEvents } from './calendar-words';
	import { calendarKey } from './admin-editor.svelte';
	import PageCard from './page-card.svelte';
	import type { GeneralSettings } from '$lib/immichFrameApi';
	import { effective, generalDefaults } from './admin-defaults';
	import { holdFocus } from './modal-focus';
	import { formatExample } from './format-presets';
	import { previewSlides } from './preview-slides';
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
	// The slide plus the row under it (summary and Done) turn together, so all of it reads the
	// right way up once the phone is turned.
	const ROW = 60;
	let bigWidth = $derived(
		Math.floor(
			sideways
				? Math.min(viewH - 32, (viewW - 24 - ROW) * (16 / 9), 1280)
				: Math.min(viewW - 32, (viewH - 32 - ROW) * (16 / 9), 1280)
		)
	);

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
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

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
	// Two portraits share a slide only when both are portrait stills, as on the frame.
	const slides = $derived(previewSlides(preview.items, split));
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
	// The calendars' real events (loaded as the frame loads them), not invented ones.
	const calendarLinks = $derived(general.webcalendars ?? []);
	const calendarDays = $derived(Math.min(31, Math.max(1, get('calendarDaysAhead') ?? 1)));
	$effect(() => {
		const urls = calendarLinks;
		const days = calendarDays;
		untrack(() => refreshCalendars(urls, days));
	});
	const agenda = $derived(
		previewEvents(
			calendarLinks.map((url) => calendarStates[calendarKey(url)]),
			calendarDays
		)
	);
	// Drawn as the frame's appointments are: a grey card each, times over the title. When there
	// are none, the frame shows nothing, and so does the preview (the Calendars card says so).
	const agendaCards = $derived(
		agenda.events.map((e) =>
			eventCard(
				e,
				now,
				(d) => formatExample(get('clockFormat') ?? 'HH:mm', lang, false, d) ?? '',
				(d) => formatExample(get('clockDateFormat') ?? 'eee, MMM d', lang, true, d) ?? ''
			)
		)
	);

	// The event cards stop above the photo's date and caption: as many as fit whole are drawn.
	// Their text keeps a legible size however small the preview is, so a phone shows fewer.
	// Measured in the stage's own pixels (the scale transform doesn't change them).
	function fitAboveInfo(node: HTMLElement) {
		const stageEl = node.parentElement!;
		const resized = new ResizeObserver(() => update());
		let info: HTMLElement | null = null;
		function update() {
			const now = stageEl.querySelector<HTMLElement>('[data-preview-info]');
			if (now !== info) {
				if (info) resized.unobserve(info);
				info = now;
				if (info) resized.observe(info);
			}
			const limit = (info ? info.offsetTop : stageEl.offsetHeight) - 12;
			const cards = [...node.children] as HTMLElement[];
			const shown = cardsThatFit(
				cards.map((c) => node.offsetTop + c.offsetTop + c.offsetHeight),
				limit
			);
			cards.forEach((c, i) => (c.style.visibility = i < shown ? '' : 'hidden'));
		}
		resized.observe(node);
		// The date and caption come and go with their settings.
		const changed = new MutationObserver(() => update());
		changed.observe(stageEl, { childList: true });
		update();
		return {
			destroy() {
				resized.disconnect();
				changed.disconnect();
			}
		};
	}

	const text = $derived(general.primaryColor || '#f5deb3');
	const box = $derived(general.secondaryColor || '#000000');
	const style = $derived(get('style'));
	// The frame's root font size in px, from any size it takes ("20px", "1.3rem", "110%").
	const base = $derived.by(() => {
		const m = /^([0-9]+(?:\.[0-9]+)?)(px|rem|em|%)$/.exec(general.baseFontSize ?? '');
		if (!m) return 16;
		const n = Number(m[1]);
		return m[2] === 'px' ? n : m[2] === '%' ? (n * 16) / 100 : n * 16;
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
		<!-- The one control for VoiceOver: named by its own text, with what the preview shows as its
		     description. -->
		<button
			type="button"
			bind:this={largerButton}
			class="if-hit text-primary"
			aria-describedby="preview-summary"
			onclick={() => (expanded = true)}>Larger</button
		>
	{/snippet}
	<div class="py-4">
		<span id="preview-summary" class="sr-only">Preview of the frame: {summary}</span>
		<div
			class="relative w-full overflow-hidden rounded-[10px] bg-black shadow-[0_0_0_0.5px_rgb(0_0_0/0.15)]"
			style="aspect-ratio:16/9"
			bind:clientWidth={width}
		>
			<div aria-hidden="true">{@render stage(scale)}</div>
			<!-- Clicking the picture opens it larger too; for the pointer only, as Larger does it for
			     the keyboard and VoiceOver. -->
			<button
				type="button"
				tabindex="-1"
				aria-hidden="true"
				class="absolute inset-0 block h-full w-full cursor-zoom-in"
				onclick={() => (expanded = true)}
			></button>
		</div>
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
		<div class="shrink-0" style="width:{bigWidth}px;{sideways ? 'transform:rotate(90deg)' : ''}">
			<div
				class="relative overflow-hidden rounded-xl bg-black shadow-[0_0_0_0.5px_rgb(255_255_255/0.15)]"
				style="width:{bigWidth}px;height:{Math.round((bigWidth * 9) / 16)}px"
			>
				{@render stage(bigWidth / STAGE_W)}
			</div>
			<div
				class="flex items-center justify-between gap-3 pt-3 text-sm text-white/80"
				style="height:{ROW}px"
			>
				<!-- Two lines when it needs them (a phone turned sideways): the whole sentence, never
				     cut mid-word. -->
				<span class="line-clamp-2 min-w-0 leading-snug">{summary}</span>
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

		{#if agendaCards.length}
			<div class="absolute top-0 right-0 m-[1.25em] max-w-[20%] min-w-[10%]" use:fitAboveInfo>
				{#each agendaCards as card, i (i)}
					<div
						class="mb-[0.5em] rounded-[0.375em] p-[0.75em] text-left"
						style="background:rgb(75 85 99/.9)"
					>
						<p style="font-size:max(0.75em, var(--legible))">{card.when}</p>
						<p style="font-size:max(1em, var(--legible))">{card.summary}</p>
					</div>
				{/each}
			</div>
		{/if}

		{#if get('showClock')}
			<div class="absolute bottom-0 left-0 p-3 text-center" style={boxStyle('left')}>
				<p
					class="mt-2 font-thin"
					style="font-size:max(1.25em, var(--legible));text-shadow:2px 2px 4px rgb(0 0 0/.8)"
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
				data-preview-info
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
