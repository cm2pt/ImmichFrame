<script lang="ts" module>
	import { languageCodes, languageName, nativeLanguageName } from './language-names';
	import type { GeneralSettings } from '$lib/immichFrameApi';
	import { effective, generalDefaults } from './admin-defaults';

	export interface SearchHit {
		title: string;
		page: string;
		pageTitle: string;
		/** A screen inside the page (Clock & Captions inside Slideshow & Look). */
		sub?: 'captions' | 'weather';
		/** With several accounts, the account a Photos setting belongs to. */
		account?: number;
		/** Rows to land on instead while this one is hidden (the switch that shows it). */
		then?: string[];
	}

	/** A setting that only shows once something else is set: why, and where to set that. */
	interface Gate {
		ok: (g: GeneralSettings) => boolean;
		reason: string;
		unlock: string;
		sub?: 'captions' | 'weather';
	}
	interface Entry {
		title: string;
		page: string;
		sub?: 'captions' | 'weather';
		words?: string;
		gate?: Gate;
	}

	const get = <K extends keyof GeneralSettings>(g: GeneralSettings, key: K) =>
		effective(g, generalDefaults, key);
	const needsClock: Gate = {
		ok: (g) => !!get(g, 'showClock'),
		reason: 'Turn on Clock first',
		unlock: 'Clock',
		sub: 'captions'
	};
	const needsWeatherKey: Gate = {
		ok: (g) => !!g.weatherApiKey,
		reason: 'Needs a weather API key',
		unlock: 'API key',
		sub: 'weather'
	};

	// Language names, in English and in the language itself ("German", "Deutsch"; "Portuguese
	// (Brazil)", "Brazilian Portuguese"), so typing any of them finds Language.
	const languageWords = (() => {
		const dialects = new Intl.DisplayNames(['en'], { type: 'language' });
		const words = languageCodes().flatMap((code) => {
			let dialect = '';
			try {
				dialect = dialects.of(code) ?? '';
			} catch {
				// a code this browser doesn't know
			}
			return [languageName(code), nativeLanguageName(code), dialect].map((w) =>
				w === code ? '' : w.toLowerCase()
			);
		});
		return words.filter((w, i) => w && words.indexOf(w) === i).join(' ');
	})();

	// Every setting by the title its row shows, with a few words people might type instead.
	export const index: Entry[] = [
		{
			title: 'Favorites',
			page: 'photos',
			words: 'favourites favourite favorite heart starred liked'
		},
		{ title: 'In any album', page: 'photos', words: 'all albums every album' },
		{ title: 'Full resolution', page: 'look', words: 'quality sharp 4k original high resolution' },
		{ title: 'Memories', page: 'photos', words: 'on this day birthdays' },
		{ title: 'Albums', page: 'photos' },
		{ title: 'People', page: 'photos', words: 'faces persons' },
		{ title: 'Tags', page: 'photos' },
		{
			title: 'Never show',
			page: 'photos',
			words: 'hide exclude remove block private albums people tags screenshots'
		},
		{ title: 'Order', page: 'look', words: 'shuffle random chronological oldest newest repeat' },
		{
			title: 'Ages',
			page: 'look',
			sub: 'captions',
			words: 'age birthday years old',
			gate: {
				ok: (g) => !!get(g, 'showPeopleDesc'),
				reason: 'Turn on People first',
				unlock: 'People',
				sub: 'captions'
			}
		},
		{
			title: 'Show events for',
			page: 'look',
			sub: 'weather',
			words: 'calendar days ahead week upcoming',
			gate: {
				ok: (g) => (g.webcalendars ?? []).length > 0,
				reason: 'Add a calendar first',
				unlock: 'Calendars',
				sub: 'weather'
			}
		},
		{ title: 'Taken', page: 'photos', words: 'date range year days custom when' },
		{ title: 'Minimum rating', page: 'photos', words: 'stars' },
		{ title: 'Videos', page: 'photos' },
		{ title: 'Archived photos', page: 'photos', words: 'archive' },
		{
			title: 'Time on each photo',
			page: 'look',
			words: 'interval seconds duration speed delay how long'
		},
		{
			title: 'Change between photos',
			page: 'look',
			words: 'transition fade crossfade cross-fade dissolve'
		},
		{ title: 'Progress bar', page: 'look' },
		{ title: 'Layout', page: 'look', words: 'split view portrait landscape two photos side' },
		{ title: 'Photo size', page: 'look', words: 'fit fill crop' },
		{ title: 'Movement', page: 'look', words: 'zoom pan ken burns motion animation' },
		{ title: 'Video sound', page: 'look', words: 'audio mute' },
		{ title: 'Clock', page: 'look', sub: 'captions', words: 'time' },
		{
			title: 'Time format',
			page: 'look',
			sub: 'captions',
			words: 'clock 24 24-hour 24h 12 12-hour 12h hour am pm am/pm military seconds',
			gate: needsClock
		},
		{
			title: 'Date format',
			page: 'look',
			sub: 'captions',
			words: 'clock today day month year weekday',
			gate: needsClock
		},
		{
			title: 'Date taken',
			page: 'look',
			sub: 'captions',
			words: 'photo date format when day month year'
		},
		{
			title: 'Place',
			page: 'look',
			sub: 'captions',
			words: 'location city country where gps format'
		},
		{ title: 'Album name', page: 'look', sub: 'captions' },
		{ title: 'Description', page: 'look', sub: 'captions', words: 'caption text notes' },
		{
			title: 'Behind the clock and captions',
			page: 'look',
			sub: 'captions',
			words: 'style blur frosted solid fade background box readable dark contrast'
		},
		{
			title: 'Text color',
			page: 'look',
			sub: 'captions',
			words: 'colour primary theme dark light white'
		},
		{
			title: 'Box color',
			page: 'look',
			sub: 'captions',
			words: 'colour background secondary theme dark',
			gate: {
				ok: (g) => ['solid', 'transition'].includes(get(g, 'style') ?? ''),
				reason: 'Needs Solid or Fade behind the text',
				unlock: 'Behind the clock and captions',
				sub: 'captions'
			}
		},
		{ title: 'Text size', page: 'look', sub: 'captions', words: 'font size bigger smaller' },
		{
			title: 'Language',
			page: 'look',
			sub: 'captions',
			words: `locale translation ${languageWords}`
		},
		{
			title: 'Weather',
			page: 'look',
			sub: 'weather',
			words: 'openweathermap temperature forecast api key token',
			gate: needsWeatherKey
		},
		{ title: 'Calendars', page: 'look', sub: 'weather', words: 'ics events appointments webcal' },
		{ title: 'Add a screen', page: 'screens', words: 'device apple tv ipad qr code new' },
		{
			title: 'Accounts',
			page: 'photos',
			words:
				'api key token key file server address url host connection user add delete remove login rename name'
		},
		{ title: 'Frame secret', page: 'security', words: 'authentication password screens' },
		{ title: 'Admin password', page: 'security', words: 'login sign in' },
		{ title: 'Keep images on disk', page: 'advanced', words: 'cache download' },
		{ title: 'Refresh albums and people', page: 'advanced', words: 'interval' },
		{ title: 'Webhook', page: 'advanced', words: 'home assistant automation' },
		{ title: 'Clock & Captions', page: 'look', words: 'overlay text corners info captions' },
		{ title: 'Weather & Calendars', page: 'look', words: 'forecast temperature events' },
		{
			title: 'Location',
			page: 'look',
			sub: 'weather',
			words: 'weather city coordinates latitude longitude where',
			gate: needsWeatherKey
		},
		{
			title: 'Units',
			page: 'look',
			sub: 'weather',
			words: 'celsius fahrenheit metric imperial temperature',
			gate: needsWeatherKey
		},
		{
			title: 'Weather description',
			page: 'look',
			sub: 'weather',
			words: 'rain sunny forecast',
			gate: needsWeatherKey
		},
		{
			title: 'Screens',
			page: 'screens',
			words: 'devices tv apple tv ipad frames connected rename forget'
		},
		{ title: 'Recent changes', page: 'history', words: 'history undo restore' },
		{
			title: 'Backup',
			page: 'history',
			words: 'download export import restore file settings file backup file json'
		},
		{ title: 'Preview', page: 'look', words: 'live preview' },
		{ title: 'Up next', page: 'photos', words: 'sample shuffle' }
	];

	const pageTitles: Record<string, string> = {
		photos: 'Photos',
		look: 'Slideshow & Look',
		screens: 'Screens',
		security: 'Privacy & Security',
		history: 'History & Backup',
		advanced: 'Advanced'
	};
</script>

<script lang="ts">
	import Glyph from './glyph.svelte';
	import { sidebarLabel, sidebarRing, sidebarSelected } from './sidebar-row';

	interface Props {
		onpick: (hit: SearchHit) => void;
		/** The settings being edited: a result whose row is hidden says why, and opens what unlocks it. */
		general: GeneralSettings;
		/** The accounts' names. With more than one, each Photos setting is found once per account. */
		accounts?: string[];
		autofocus?: boolean;
		/** True while there's a query: the results take the place of the sections list. */
		searching?: boolean;
		/** The phone's root list shows results as a grouped card; the sidebar as plain rows. */
		variant?: 'sidebar' | 'list';
		/** The query, kept after a result is opened (so the phone's Back returns to the results). */
		query?: string;
		/** True while the field is in use (focused or holding a query): the phone hides its large
		 * title and shows Cancel. */
		engaged?: boolean;
	}

	let {
		onpick,
		general,
		accounts = [],
		autofocus = false,
		searching = $bindable(false),
		variant = 'sidebar',
		query = $bindable(''),
		engaged = $bindable(false)
	}: Props = $props();

	let focused = $state(false);
	$effect(() => {
		engaged = variant === 'list' && (focused || query.trim().length > 0);
	});
	function cancel() {
		query = '';
		input?.blur();
	}
	let active = $state(0);
	let input: HTMLInputElement | undefined = $state();

	// Every word typed must start a word of the title or its keywords ("zoom" finds Movement,
	// "weather loc" finds Location). Title matches come first.
	interface Result extends SearchHit {
		/** Why the row isn't on screen now ("Needs a weather API key"). */
		reason?: string;
		/** Where picking it goes: the row itself, or the setting that makes it appear. */
		target: SearchHit;
	}
	let hits: Result[] = $derived.by(() => {
		const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
		if (!words.length) return [];
		const starts = (text: string, w: string) =>
			text.startsWith(w) || text.includes(` ${w}`) || text.includes(`-${w}`);
		const several = accounts.length > 1;
		const settings: Result[] = index
			.map((entry) => {
				const title = entry.title.toLowerCase();
				const all = `${title} ${entry.words ?? ''}`;
				if (!words.every((w) => starts(all, w))) return null;
				const score = title.startsWith(words[0]) ? 0 : words.every((w) => starts(title, w)) ? 1 : 2;
				return { entry, score };
			})
			.filter((r): r is { entry: Entry; score: number } => r !== null)
			.sort((a, b) => a.score - b.score)
			.flatMap(({ entry }) => {
				const pageTitle = pageTitles[entry.page];
				const blocked = entry.gate && !entry.gate.ok(general);
				// A Photos setting belongs to an account: one result per account when there are several.
				const perAccount =
					several && entry.page === 'photos' && !['Up next', 'Accounts'].includes(entry.title);
				const owners: (number | undefined)[] = perAccount ? accounts.map((_, i) => i) : [undefined];
				return owners.map((account) => {
					const hit: SearchHit = {
						title: entry.title,
						page: entry.page,
						pageTitle,
						sub: entry.sub,
						account
					};
					return {
						...hit,
						reason: blocked ? entry.gate!.reason : undefined,
						target: blocked
							? {
									title: entry.gate!.unlock,
									page: entry.page,
									pageTitle,
									sub: entry.gate!.sub,
									account
								}
							: hit
					};
				});
			});
		// An account found by its name, listed under Photos; picking it opens the account.
		const named: Result[] = several
			? accounts.flatMap((name, account) =>
					words.every((w) => starts(name.toLowerCase(), w))
						? [
								{
									title: name,
									page: 'photos',
									pageTitle: 'Photos',
									target: { title: name, page: 'photos', pageTitle: 'Photos', account }
								}
							]
						: []
				)
			: [];
		return [...named, ...settings];
	});
	// Shown grouped by where they live, in the sidebar's page order, as System Settings does;
	// Clock & Captions, and each account's Photos settings, are their own groups, titled with
	// their path ("Photos › Grandma").
	type Place = { page: string; sub?: 'captions' | 'weather'; account?: number; title: string };
	let places: Place[] = $derived(
		Object.keys(pageTitles).flatMap((page): Place[] => {
			const title = pageTitles[page];
			if (page === 'look')
				return [
					{ page, title },
					{ page, sub: 'captions', title: `${title} › Clock & Captions` },
					{ page, sub: 'weather', title: `${title} › Weather & Calendars` }
				];
			if (page === 'photos' && accounts.length > 1)
				return [
					{ page, title },
					...accounts.map((name, account) => ({ page, account, title: `${title} › ${name}` }))
				];
			return [{ page, title }];
		})
	);
	let groups = $derived(
		places
			.map((p) => ({
				key: `${p.page}/${p.sub ?? ''}/${p.account ?? ''}`,
				title: p.title,
				hits: hits.filter((h) => h.page === p.page && h.sub === p.sub && h.account === p.account)
			}))
			.filter((g) => g.hits.length)
	);
	let ordered = $derived(groups.flatMap((g) => g.hits));
	$effect(() => {
		searching = query.trim().length > 0;
	});

	$effect(() => {
		void hits;
		active = 0;
	});

	$effect(() => {
		if (autofocus) input?.focus();
	});

	// The query and results stay after a pick, as in System Settings and iOS Settings: the next
	// result is one click away, and Clear (or Escape) brings the sections back.
	function pick(hit: Result) {
		input?.blur();
		// The results stay, but none looks selected: the page shows where you are now.
		active = -1;
		onpick(hit.target);
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			active = Math.min(active + 1, ordered.length - 1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			active = Math.max(active - 1, 0);
		} else if (e.key === 'Enter' && ordered[Math.max(active, 0)]) {
			e.preventDefault();
			pick(ordered[Math.max(active, 0)]);
		} else if (e.key === 'Escape') {
			query = '';
		}
	}
</script>

<!-- In the sidebar a column that takes the list's room while searching: its results scroll under
     the field, which stays put. -->
<div
	class={variant === 'list' ? 'relative' : `relative flex flex-col ${query.trim() ? 'flex-1' : ''}`}
>
	<div class="flex items-center gap-3">
		<div
			class="bg-fill flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 {variant === 'list'
				? 'min-h-9 rounded-[10px]'
				: 'py-1.5'}"
		>
			<Glyph name="search" size={15} class="text-label-2" />
			<input
				bind:this={input}
				bind:value={query}
				type="search"
				placeholder="Search"
				aria-label="Search settings"
				role="combobox"
				aria-expanded={ordered.length > 0}
				aria-controls="settings-search-results"
				aria-activedescendant={ordered.length && active >= 0 ? `search-hit-${active}` : undefined}
				autocomplete="off"
				class="w-full min-w-0 bg-transparent outline-none focus-visible:outline-none {variant ===
				'list'
					? 'text-[1.0625rem] split:text-[17px]'
					: 'text-[0.875rem] split:text-[15px]'} [&::-webkit-search-cancel-button]:hidden"
				onkeydown={onKeydown}
				onfocus={() => (focused = true)}
				onblur={() => (focused = false)}
			/>
			{#if query}
				<button
					type="button"
					class="text-label-2 rounded-full p-0.5"
					aria-label="Clear search"
					onclick={() => (query = '')}
				>
					<Glyph name="x" size={13} stroke={2.2} />
				</button>
			{/if}
		</div>
		{#if engaged}
			<!-- iOS: Cancel beside the field while searching; it clears the query and leaves. -->
			<button
				type="button"
				class="min-h-11 shrink-0 text-[1.0625rem] split:text-[17px] text-primary"
				onpointerdown={(e) => e.preventDefault()}
				onclick={cancel}>Cancel</button
			>
		{/if}
	</div>
	{#if query.trim()}
		<div
			id="settings-search-results"
			role="listbox"
			aria-label="Search results"
			class={variant === 'list'
				? 'mt-5 flex flex-col gap-5'
				: 'mt-3 flex min-h-[88px] flex-1 flex-col gap-3 overflow-y-auto overscroll-contain [contain:size]'}
		>
			{#each groups as group (group.key)}
				<div role="group" aria-label={group.title}>
					<!-- On the sidebar's grey, the secondary label is a step darker, so it keeps 4.5:1. -->
					<p
						class="mb-1 px-2 {variant === 'list'
							? 'text-label-2 px-4 text-[13px] uppercase'
							: `text-[0.6875rem] split:text-[11px] font-semibold ${sidebarLabel}`}"
					>
						{group.title}
					</p>
					<div class={variant === 'list' ? 'bg-group rounded-group px-4' : ''}>
						{#each group.hits as hit (`${hit.page}/${hit.account ?? ''}/${hit.title}`)}
							{@const i = ordered.indexOf(hit)}
							<button
								id="search-hit-{i}"
								type="button"
								role="option"
								aria-selected={i === active}
								class={variant === 'list'
									? `border-sep flex min-h-11 w-full items-center justify-between border-t py-2 text-left text-[1.0625rem] split:text-[17px] first:border-t-0`
									: `flex w-full rounded-[6px] px-2 py-[5px] text-left text-[0.875rem] split:text-[15px] ${i === active ? sidebarSelected : `hover:bg-black/5 dark:hover:bg-white/10 ${sidebarRing}`}`}
								onmouseenter={() => (active = i)}
								onclick={() => pick(hit)}
							>
								<span class="min-w-0">
									<span class="block">{hit.title}</span>
									{#if hit.reason}
										<span
											class="block {variant === 'list'
												? 'text-label-2 text-[0.8125rem] split:text-[13px]'
												: i === active
													? 'text-[0.75rem] split:text-[12px] text-white/80'
													: `text-[0.75rem] split:text-[12px] ${sidebarLabel}`}">{hit.reason}</span
										>
									{/if}
								</span>
								{#if variant === 'list'}<Glyph
										name="chevronRight"
										size={16}
										class="text-label-3 shrink-0"
									/>{/if}
							</button>
						{/each}
					</div>
				</div>
			{:else}
				<p
					class="px-2 py-2 text-center text-[0.875rem] split:text-[15px] {variant === 'list'
						? 'text-label-2'
						: sidebarLabel}"
				>
					No Results for “{query.trim()}”
				</p>
			{/each}
		</div>
	{/if}
	<!-- How many results, read out as the query changes (always in the page, so it's read). -->
	<p class="sr-only" role="status" aria-live="polite">
		{query.trim()
			? ordered.length
				? `${ordered.length} ${ordered.length === 1 ? 'result' : 'results'}`
				: `No results for “${query.trim()}”`
			: ''}
	</p>
</div>
