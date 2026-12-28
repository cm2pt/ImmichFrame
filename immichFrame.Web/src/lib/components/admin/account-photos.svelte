<script lang="ts">
	import { tick } from 'svelte';
	import PopupSelect from './popup-select.svelte';
	import type { ServerAccountSettings } from '$lib/immichFrameApi';
	import { accountDefaults, effective, hasSource, showsMemories } from './admin-defaults';
	import { datesBackwards, validDays } from './admin-editor.svelte';
	import { albumGone, formatCount, libraryFor } from './admin-library.svelte';
	import ItemChecklist from './item-checklist.svelte';
	import { itemKey, uniqueBy } from './item-ids';
	import NeverShow from './never-show.svelte';
	import PageCard from './page-card.svelte';
	import Glyph from './glyph.svelte';
	import Sheet from './sheet.svelte';
	import Segmented from './segmented.svelte';
	import SettingRow from './setting-row.svelte';
	import Toggle from './toggle.svelte';

	interface Props {
		account: ServerAccountSettings;
		/** Its place in the saved settings, for faces and album covers. */
		accountIndex?: number | null;
		/** Changes the account: the settings belong to the page above, which applies the change. */
		onedit: (patch: Partial<ServerAccountSettings>) => void;
	}

	let { account, accountIndex = null, onedit }: Props = $props();

	const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

	let library = $derived(libraryFor(account));
	let loading = $derived(library.state === 'loading');
	const get = <K extends keyof ServerAccountSettings>(key: K) =>
		effective(account, accountDefaults, key);

	let memoriesOn = $derived(showsMemories(account));
	// As iOS does with a parent switch: turning off its last kind turns Memories off, and turning
	// Memories on with no kind on brings both back.
	function setMemories(on: boolean) {
		onedit({ showMemories: on });
		if (on && !get('showOnThisDayMemories') && !get('showBirthdayMemories'))
			onedit({ showOnThisDayMemories: true, showBirthdayMemories: true });
	}
	function setMemoryKind(kind: 'showOnThisDayMemories' | 'showBirthdayMemories', on: boolean) {
		onedit({ [kind]: on });
		const other =
			kind === 'showOnThisDayMemories' ? 'showBirthdayMemories' : 'showOnThisDayMemories';
		if (!on && !get(other)) onedit({ showMemories: false });
	}

	// Immich then refuses the whole search: said under the list it's in, where it's put right.
	const GONE =
		'An album chosen here is gone from Immich, or no longer shared with this account. Take it off the list to see photos again.';
	let pickedGone = $derived(albumGone(account, library, 'albums'));
	let leftOutGone = $derived(albumGone(account, library, 'excludedAlbums'));
	let includeFooter = $derived.by(() => {
		if (pickedGone) return GONE;
		if (!hasSource(account))
			return memoriesOn
				? 'Only memories: nothing else is picked.'
				: 'Nothing is picked, so the frame shows the whole library.';
		return 'Each source adds photos: a photo shows if it matches any of them.';
	});

	// One album, person or tag can't be both shown and hidden: each list marks the other's.
	const marks = (ids: readonly unknown[] | null | undefined, reason: string) =>
		new Map((ids ?? []).map((id) => [itemKey(String(id)), reason]));
	let includedMap = $derived(marks(account.albums, 'Shown'));
	let excludedMap = $derived(marks(account.excludedAlbums, 'In Never show'));
	let includedPeopleMap = $derived(marks(account.people, 'Shown'));
	let excludedPeopleMap = $derived(marks(account.excludedPeople, 'In Never show'));
	let includedTagsMap = $derived(marks(account.tags, 'Shown'));
	let excludedTagsMap = $derived(marks(account.excludedTags, 'In Never show'));

	const dateOnly = (iso: string | null | undefined) => (iso ?? '').substring(0, 10);
	let badDays = $derived(account.imagesFromDays != null && !validDays(account.imagesFromDays));
	// Dates that run backwards match nothing; saving is blocked until they're fixed.
	let backwards = $derived(datesBackwards(account.imagesFromDate, account.imagesUntilDate));
	// The frame starts at "last N days" when there's no start date (an older file can have both).
	let daysRangeEmpty = $derived(
		!account.imagesFromDate &&
			account.imagesFromDays != null &&
			!!account.imagesUntilDate &&
			Date.parse(account.imagesUntilDate) < Date.now() - account.imagesFromDays * 86_400_000
	);
	// Which empty date is being picked (its field shows only while it is).
	let editingDate: string | null = $state(null);
	// A date field that has just replaced its button: focused, with the picker open.
	function openPicker(node: HTMLInputElement, open: boolean) {
		if (open)
			requestAnimationFrame(() => {
				node.focus();
				try {
					node.showPicker?.();
				} catch {
					// not allowed here: focusing is enough
				}
			});
	}
	const toIso = (raw: string) => (raw === '' ? null : new Date(raw).toISOString());

	// "Taken" maps onto ImagesFromDays / ImagesFromDate / ImagesUntilDate.
	type Taken = 'any' | '365' | '1825' | 'custom';
	let takenCustom = $state(false);
	// Clear stays in Between Dates (even with both dates gone) and puts focus on the button that
	// takes the field's place ("Oldest Photo", "Today"), not on the page.
	async function clearDate(label: string, set: (v: string | null) => void) {
		takenCustom = true;
		customDatesPicked = true;
		editingDate = null;
		set(null);
		await tick();
		document.getElementById(`date-none-${label}`)?.focus();
	}
	let taken: Taken = $derived.by(() => {
		if (takenCustom || account.imagesFromDate || account.imagesUntilDate) return 'custom';
		if (account.imagesFromDays == null) return 'any';
		if (account.imagesFromDays === 365) return '365';
		if (account.imagesFromDays === 1825) return '1825';
		return 'custom';
	});

	// Choosing Custom commits a real window straight away (the last 90 days), so the save bar
	// shows and the choice survives leaving the page; a placeholder alone would be lost.
	const DEFAULT_DAYS = 90;
	function setTaken(value: Taken) {
		const wasCustom = taken === 'custom';
		takenCustom = value === 'custom';
		if (value === 'custom') {
			if (!wasCustom) {
				customDatesPicked = false;
				onedit({ imagesFromDays: DEFAULT_DAYS });
			}
			return;
		}
		onedit({
			imagesFromDate: null,
			imagesUntilDate: null,
			imagesFromDays: value === 'any' ? null : Number(value)
		});
	}

	// Custom is either a moving window ("the last 90 days") or fixed dates, never both: the
	// server lets a From date override the days, which a page showing both couldn't explain.
	let customDatesPicked = $state(false);
	let customMode: 'days' | 'dates' = $derived(
		customDatesPicked || account.imagesFromDate || account.imagesUntilDate ? 'dates' : 'days'
	);
	// Each mode starts from a real value: the window becomes From that many days ago, and back.
	function setCustomMode(mode: 'days' | 'dates') {
		if (mode === customMode) return;
		customDatesPicked = mode === 'dates';
		if (mode === 'dates') {
			const days = account.imagesFromDays ?? DEFAULT_DAYS;
			const from = new Date(Date.now() - days * 86_400_000);
			// As the date field would send it: the calendar day, at midnight UTC.
			const day = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`;
			onedit({ imagesFromDays: null, imagesFromDate: toIso(day), imagesUntilDate: null });
		} else {
			onedit({ imagesFromDate: null, imagesUntilDate: null, imagesFromDays: DEFAULT_DAYS });
		}
	}

	// Which list is open in its sheet (albums, people, tags, never show).
	let picking: 'albums' | 'people' | 'tags' | 'never' | null = $state(null);
	const countOf = (...lists: (readonly unknown[] | null | undefined)[]) =>
		formatCount(
			lists.reduce<number>((n, ids) => n + uniqueBy(ids ?? [], String).length, 0) || null
		) || 'None';
	let pickRows = $derived([
		{
			key: 'albums' as const,
			title: 'Albums',
			value: get('showAssetsInAlbums') ? 'All' : countOf(account.albums)
		},
		{ key: 'people' as const, title: 'People', value: countOf(account.people) },
		{ key: 'tags' as const, title: 'Tags', value: countOf(account.tags) }
	]);
	let neverValue = $derived(
		countOf(account.excludedAlbums, account.excludedPeople, account.excludedTags)
	);
	// Above the list, not under it: a long list would push it out of sight.
	let pickNote = $derived(
		picking === 'albums'
			? get('showAssetsInAlbums')
				? '“In any album” is on, so every album already shows.'
				: 'Every photo in these albums, favorite or not.'
			: picking === 'people'
				? 'Any photo with one of them in it.'
				: picking === 'tags'
					? 'Photos with any of these tags.'
					: 'Photos in these albums, with these people or with these tags never show. Memories ignore this.'
	);
</script>

<PageCard title="Include" footer={includeFooter} footerError={pickedGone}>
	<SettingRow
		title="Favorites"
		description={library.favoriteCount != null
			? `${formatCount(library.favoriteCount)} photos with a heart`
			: 'Photos with a heart'}
	>
		{#snippet control()}
			<Toggle
				aria-label="Favorites"
				checked={get('showFavorites')}
				onCheckedChange={(v) => onedit({ showFavorites: v })}
			/>
		{/snippet}
	</SettingRow>
	<SettingRow
		title="In any album"
		description="Every photo you’ve put in an album, new albums included"
	>
		{#snippet control()}
			<Toggle
				aria-label="In any album"
				checked={get('showAssetsInAlbums')}
				onCheckedChange={(v) => onedit({ showAssetsInAlbums: v })}
			/>
		{/snippet}
	</SettingRow>
	<SettingRow
		title="Memories"
		description="On this day and birthdays from past years, refreshed daily"
	>
		{#snippet control()}
			<Toggle aria-label="Memories" checked={memoriesOn} onCheckedChange={setMemories} />
		{/snippet}
	</SettingRow>
	{#if memoriesOn}
		<SettingRow title="On this day" nested>
			{#snippet control()}
				<Toggle
					aria-label="On this day"
					checked={get('showOnThisDayMemories')}
					onCheckedChange={(v) => setMemoryKind('showOnThisDayMemories', v)}
				/>
			{/snippet}
		</SettingRow>
		<SettingRow
			title="Birthdays"
			description="People with a birth date, on Immich 3.3 or newer"
			nested
		>
			{#snippet control()}
				<Toggle
					aria-label="Birthdays"
					checked={get('showBirthdayMemories')}
					onCheckedChange={(v) => setMemoryKind('showBirthdayMemories', v)}
				/>
			{/snippet}
		</SettingRow>
	{/if}
	<!-- Albums, people and tags as one row each, Apple-style: the value, and a sheet to change it. -->
	{#each pickRows as row (row.key)}
		<button
			type="button"
			id="pick-{row.key}-{accountIndex}"
			data-setting={row.title}
			class="border-sep flex min-h-11 w-full items-center gap-3 border-t py-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
			onclick={() => (picking = row.key)}
		>
			<span class="flex-1 text-[0.9375rem] mac:text-[13px] split:text-[17px]">{row.title}</span>
			<span class="text-label-2 text-[0.9375rem] mac:text-[13px] split:text-[17px]"
				>{row.value}</span
			>
			<span class="text-label-3"><Glyph name="chevronRight" size={16} stroke={2} /></span>
		</button>
	{/each}
</PageCard>

<PageCard
	footer={leftOutGone ? GONE : 'Albums, people or tags to leave out. Memories ignore this.'}
	footerError={leftOutGone}
>
	<button
		type="button"
		id="pick-never-{accountIndex}"
		data-setting="Never show"
		class="flex min-h-11 w-full items-center gap-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
		onclick={() => (picking = 'never')}
	>
		<span class="flex-1 text-[0.9375rem] mac:text-[13px] split:text-[17px]">Never show</span>
		<span class="text-label-2 text-[0.9375rem] mac:text-[13px] split:text-[17px]">{neverValue}</span
		>
		<span class="text-label-3"><Glyph name="chevronRight" size={16} stroke={2} /></span>
	</button>
</PageCard>

{#if picking}
	<Sheet
		title={picking === 'never'
			? 'Never Show'
			: (pickRows.find((r) => r.key === picking)?.title ?? '')}
		returnFocusTo="pick-{picking}-{accountIndex}"
		onclose={() => (picking = null)}
	>
		<p
			class="text-label-2 -mb-3 px-4 text-[0.8125rem] leading-snug split:text-[13px] mac:px-0 mac:text-center mac:text-[11px]"
		>
			{pickNote}
		</p>
		{#if picking === 'albums'}
			<!-- With "In any album" on, picking albums adds nothing: shown dimmed and inert, unless one
			     that's gone has to come off. -->
			{@const idle = get('showAssetsInAlbums') && !pickedGone}
			<div inert={idle} class="transition-opacity {idle ? 'opacity-40' : ''}">
				<ItemChecklist
					noun="albums"
					glyph="images"
					{accountIndex}
					selected={(account.albums ?? []) as string[]}
					items={library.albums}
					{loading}
					usedElsewhere={excludedMap}
					manualPattern={guid}
					onchange={(ids) => onedit({ albums: ids })}
				/>
			</div>
		{:else if picking === 'people'}
			<ItemChecklist
				noun="people"
				{accountIndex}
				selected={(account.people ?? []) as string[]}
				items={library.people}
				{loading}
				usedElsewhere={excludedPeopleMap}
				manualPattern={guid}
				onchange={(ids) => onedit({ people: ids })}
			/>
		{:else if picking === 'tags'}
			<ItemChecklist
				noun="tags"
				glyph="tag"
				selected={account.tags ?? []}
				items={library.tags}
				{loading}
				usedElsewhere={excludedTagsMap}
				manualPlaceholder="Tag, like Family/Holidays"
				onchange={(ids) => onedit({ tags: ids })}
			/>
		{:else}
			<NeverShow
				{account}
				{onedit}
				{library}
				{loading}
				{accountIndex}
				shown={{ albums: includedMap, people: includedPeopleMap, tags: includedTagsMap }}
			/>
		{/if}
	</Sheet>
{/if}

<PageCard
	title="Narrow down"
	footer="These apply to everything above. Memories only follow Videos."
>
	<SettingRow title="Taken">
		{#snippet control()}
			<Segmented
				label="Taken"
				value={taken}
				options={[
					{ value: 'any', label: 'Any Time' },
					{ value: '365', label: 'Past Year' },
					{ value: '1825', label: 'Past 5 Years' },
					{ value: 'custom', label: 'Custom…' }
				]}
				onchange={setTaken}
			/>
		{/snippet}
	</SettingRow>
	{#if taken === 'custom'}
		<SettingRow title="Range" nested>
			{#snippet control()}
				<Segmented
					label="Range"
					value={customMode}
					options={[
						{ value: 'days', label: 'Last Days' },
						{ value: 'dates', label: 'Between Dates' }
					]}
					onchange={setCustomMode}
				/>
			{/snippet}
		</SettingRow>
		{#if customMode === 'days'}
			<SettingRow title="Taken in the last" nested>
				{#snippet control()}
					<span class="flex items-center gap-2">
						<!-- Numbers sit right-aligned in a filled field, as iOS does. -->
						<input
							type="number"
							inputmode="numeric"
							min="1"
							placeholder={String(DEFAULT_DAYS)}
							aria-label="Number of days"
							max="36500"
							aria-invalid={badDays || undefined}
							aria-describedby={badDays ? 'days-error' : undefined}
							class="bg-fill h-8 w-20 rounded-[7px] px-2.5 text-right text-[0.9375rem] mac:text-[13px] tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-primary mac:h-7 split:text-[17px]"
							value={account.imagesFromDays?.toString() ?? ''}
							oninput={(e) => {
								const v = e.currentTarget.value;
								onedit({ imagesFromDays: v === '' ? null : Number(v) });
							}}
							onchange={(e) => {
								// Left empty, there's no window: show it as what it is, Any Time.
								if (e.currentTarget.value === '') takenCustom = false;
							}}
						/>
						<span class="text-label-2 text-[0.875rem] split:text-[15px] mac:text-[13px]">days</span>
					</span>
				{/snippet}
			</SettingRow>
			{#if badDays}
				<p
					id="days-error"
					class="ml-6 pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
					role="alert"
				>
					Enter a whole number of days, from 1 to 36,500.
				</p>
			{/if}
		{:else}
			<SettingRow title="From" nested>
				{#snippet control()}{@render datePick(
						'From',
						account.imagesFromDays != null
							? `${account.imagesFromDays.toLocaleString('en')} Days Ago`
							: 'Oldest Photo',
						account.imagesFromDate,
						(v) => onedit({ imagesFromDate: v })
					)}{/snippet}
			</SettingRow>
			<SettingRow title="Until" nested>
				{#snippet control()}{@render datePick('Until', 'Today', account.imagesUntilDate, (v) =>
						onedit({ imagesUntilDate: v })
					)}{/snippet}
			</SettingRow>
			{#if backwards}
				<p
					id="date-range-error"
					class="ml-6 pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
					role="alert"
				>
					The start date is after the end date, so no photo would match.
				</p>
			{/if}
			{#if !backwards && daysRangeEmpty}
				<p class="text-label-2 ml-6 pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[11px]">
					{account.imagesFromDays} days ago is after the end date, so no photo would match. Pick a start
					date.
				</p>
			{/if}
		{/if}
	{/if}
	<SettingRow title="Minimum rating">
		{#snippet control()}
			<PopupSelect
				label="Minimum rating"
				options={[
					{ value: '0', label: 'Any' },
					// In words, which VoiceOver reads well; stars on the phone's narrow button.
					{ value: '1', label: '1 Star and Up', short: '★ and Up' },
					{ value: '2', label: '2 Stars and Up', short: '★★ and Up' },
					{ value: '3', label: '3 Stars and Up', short: '★★★ and Up' },
					{ value: '4', label: '4 Stars and Up', short: '★★★★ and Up' },
					{ value: '5', label: '5 Stars', short: '★★★★★' },
					// A saved value that isn't one of these (2.5 from a file) shows as itself.
					...(account.rating != null && ![0, 1, 2, 3, 4, 5].includes(account.rating)
						? [{ value: String(account.rating), label: `${account.rating} Stars` }]
						: [])
				]}
				value={String(account.rating ?? 0)}
				onchange={(v) => onedit({ rating: v === '0' ? null : Number(v) })}
			/>
		{/snippet}
	</SettingRow>
	<SettingRow title="Videos">
		{#snippet control()}
			<Toggle
				aria-label="Videos"
				checked={get('showVideos')}
				onCheckedChange={(v) => onedit({ showVideos: v })}
			/>
		{/snippet}
	</SettingRow>
	<SettingRow title="Archived photos" description="Photos hidden from the Immich timeline">
		{#snippet control()}
			<Toggle
				aria-label="Archived photos"
				checked={get('showArchived')}
				onCheckedChange={(v) => onedit({ showArchived: v })}
			/>
		{/snippet}
	</SettingRow>
</PageCard>

<!-- A date, or a button naming what "no date" means ("Today"), as Calendar does: an empty date
     field shows a greyed date that looks like a value. Tapping it, or Clear, switches between them. -->
{#snippet datePick(
	label: string,
	none: string,
	value: string | null | undefined,
	set: (v: string | null) => void
)}
	{#if value || editingDate === label}
		<span class="flex items-center gap-2">
			<input
				type="date"
				aria-label={label}
				min={label === 'Until' ? dateOnly(account.imagesFromDate) || undefined : undefined}
				max={label === 'From' ? dateOnly(account.imagesUntilDate) || undefined : undefined}
				aria-invalid={backwards}
				aria-describedby={backwards ? 'date-range-error' : undefined}
				class="bg-fill h-8 rounded-[7px] px-2.5 text-[0.9375rem] mac:text-[13px] tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-primary mac:h-7 split:text-[17px]"
				value={dateOnly(value)}
				oninput={(e) => set(toIso(e.currentTarget.value))}
				onblur={() => editingDate === label && !value && (editingDate = null)}
				use:openPicker={editingDate === label && !value}
			/>
			{#if value}
				<button
					type="button"
					class="if-hit text-label-2 text-[0.8125rem] split:text-[13px] mac:text-[11px]"
					aria-label="Clear {label.toLowerCase()} date"
					onclick={() => clearDate(label, set)}>Clear</button
				>
			{/if}
		</span>
	{:else}
		<button
			type="button"
			id="date-none-{label}"
			aria-label="{label}: {none}. Choose a date"
			class="bg-fill h-8 rounded-[7px] px-3 text-[0.9375rem] mac:text-[13px] mac:h-7 split:text-[17px]"
			onclick={() => (editingDate = label)}>{none}</button
		>
	{/if}
{/snippet}
