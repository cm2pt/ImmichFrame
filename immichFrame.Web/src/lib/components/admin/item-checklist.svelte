<script lang="ts">
	import { tick, untrack } from 'svelte';
	import ActivitySpinner from './activity-spinner.svelte';
	import type { LibraryItem } from './admin-library.svelte';
	import Btn from './btn.svelte';
	import Glyph from './glyph.svelte';
	import type { GlyphName } from './glyphs';
	import { itemKey, nameHas, uniqueBy } from './item-ids';
	import PageCard from './page-card.svelte';
	import { pressesDefault } from './sheet-default';
	import Thumbnail from './thumbnail.svelte';

	interface Props {
		/** "albums", "people", "tags". */
		noun: string;
		/** What can be ticked; null while loading, or when the server couldn't list it (then a link
		 * is pasted). */
		items: LibraryItem[] | null;
		loading?: boolean;
		selected: string[];
		/** What's used elsewhere (e.g. in Never show), by itemKey: listed but off, with the reason. */
		usedElsewhere?: Map<string, string>;
		/** What an ID looks like; none for tags, which are stored by name. */
		manualPattern?: RegExp;
		manualPlaceholder?: string;
		/** The saved account whose faces and album covers to show; null for an unsaved one. */
		accountIndex?: number | null;
		/** Shown beside items that have no picture (tags). */
		glyph?: GlyphName;
		onchange: (ids: string[]) => void;
	}

	let {
		noun,
		items,
		loading = false,
		selected,
		usedElsewhere,
		manualPattern,
		manualPlaceholder = 'Paste a link from Immich',
		accountIndex = null,
		glyph,
		onchange
	}: Props = $props();

	const uid = $props.id();
	let query = $state('');
	let list: HTMLElement | undefined = $state();
	let search: HTMLInputElement | undefined = $state();

	const same = (a: string, b: string) => itemKey(a) === itemKey(b);
	const isTicked = (id: string) => selected.some((s) => same(s, id));

	// What was ticked when the list opened comes first; rows then stay where they are while they're
	// ticked and unticked. Pasted ones join them.
	let first = $state(untrack(() => [...selected]));
	let rows = $derived.by((): (LibraryItem & { missing?: boolean })[] => {
		const all = items ?? [];
		const top = first.map(
			(id) => all.find((item) => same(item.id, id)) ?? { id, name: id, missing: !!items }
		);
		return uniqueBy([...top, ...all], (row) => row.id);
	});
	let matches = $derived(rows.filter((row) => nameHas(row.name, query)));
	// A big library's people come a screenful at a time.
	const PAGE = 100;
	let limit = $state(PAGE);
	let visible = $derived(matches.slice(0, limit));

	function toggle(id: string) {
		onchange(isTicked(id) ? selected.filter((s) => !same(s, id)) : [...selected, id]);
	}

	const boxes = () => [
		...(list?.querySelectorAll<HTMLElement>('[role=checkbox]:not([disabled])') ?? [])
	];
	function onSearchKey(e: KeyboardEvent) {
		// Down or Return goes on to the list, where Space or Return ticks the row in focus: never one
		// nobody looked at.
		if (pressesDefault(e) || (e.key === 'ArrowDown' && !e.isComposing)) {
			e.preventDefault();
			boxes()[0]?.focus();
		} else if (e.key === 'Escape' && query) {
			// Clears the search first; the next one closes the sheet.
			e.preventDefault();
			query = '';
		}
	}
	function onListKey(e: KeyboardEvent) {
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		const all = boxes();
		const at = all.indexOf(document.activeElement as HTMLElement);
		if (at < 0) return;
		e.preventDefault();
		if (e.key === 'ArrowUp' && at === 0) search?.focus();
		else all[at + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
	}
	async function showMore() {
		const at = visible.length;
		limit += PAGE * 5;
		await tick();
		list?.querySelectorAll<HTMLElement>('[role=checkbox]')[at]?.focus();
	}

	const anyId = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
	const notAnId = 'Open it in Immich and copy the address from the browser.';
	let manual = $state('');
	let manualError = $state('');
	function addManual() {
		let value = manual.trim();
		if (!value) return;
		if (manualPattern) {
			// The whole Immich address pasted (…/albums/<id>): the ID is in it. IDs are compared and
			// stored in lower case, as Immich writes them.
			if (!manualPattern.test(value)) value = value.match(anyId)?.at(-1) ?? value;
			if (!manualPattern.test(value)) {
				manualError = notAnId;
				return;
			}
			value = value.toLowerCase();
		}
		const elsewhere = usedElsewhere?.get(itemKey(value));
		if (isTicked(value)) manualError = 'That one is already in the list.';
		else if (elsewhere) manualError = `That one can’t be added: ${elsewhere}.`;
		else {
			if (!first.some((id) => same(id, value))) first = [...first, value];
			onchange([...selected, value]);
			manual = '';
		}
	}
</script>

<div class="flex flex-col gap-3">
	{#if items && rows.length}
		<!-- Stays in reach at the top of the sheet while the list scrolls under it. -->
		<div class="sticky -top-5 z-10 -mx-1 bg-[#f5f5f7] px-1 py-1 split:-top-6 dark:bg-[#1c1c1e]">
			<div class="bg-fill rounded-control flex items-center gap-1.5 px-2.5 py-1.5">
				<Glyph name="search" size={15} class="text-label-2" />
				<input
					bind:this={search}
					type="search"
					value={query}
					placeholder="Search"
					aria-label="Search {noun}"
					aria-controls="{uid}-list"
					autocomplete="off"
					oninput={(e) => {
						query = e.currentTarget.value;
						limit = PAGE;
					}}
					onkeydown={onSearchKey}
					class="w-full min-w-0 bg-transparent text-[1rem] outline-none split:text-[17px] mac:text-[13px] [&::-webkit-search-cancel-button]:hidden"
				/>
				{#if query}
					<button
						type="button"
						class="if-hit text-label-2 rounded-full focus-visible:outline-2 focus-visible:outline-primary"
						aria-label="Clear search"
						onclick={() => {
							query = '';
							search?.focus();
						}}><Glyph name="x" size={13} stroke={2.2} /></button
					>
				{/if}
			</div>
		</div>
	{/if}
	{#if rows.length}
		<PageCard>
			<!-- Keys bubble up from the rows inside: the group only listens. -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<div bind:this={list} id="{uid}-list" role="group" aria-label={noun} onkeydown={onListKey}>
				{#each visible as item (itemKey(item.id))}
					{@const ticked = isTicked(item.id)}
					{@const elsewhere = ticked ? undefined : usedElsewhere?.get(itemKey(item.id))}
					<button
						type="button"
						role="checkbox"
						aria-checked={ticked}
						disabled={!!elsewhere}
						title={item.missing || !items ? item.id : undefined}
						class="border-sep flex min-h-11 w-full items-center gap-3 border-t py-1.5 text-left first:border-t-0 focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed"
						onclick={() => toggle(item.id)}
					>
						<span class="flex min-w-0 flex-1 items-center gap-3 {elsewhere ? 'opacity-45' : ''}">
							<Thumbnail name={item.name} {accountIndex} thumb={item.thumb} {glyph} />
							<span
								class="min-w-0 flex-1 truncate text-[0.9375rem] split:text-[17px] mac:text-[13px]"
							>
								{#if loading && !items}
									<span
										class="bg-fill inline-block h-3 w-28 animate-pulse rounded"
										role="img"
										aria-label="Loading"
									></span>
								{:else}
									{item.missing ? 'Not found in Immich' : item.name}
								{/if}
							</span>
						</span>
						<span
							class="text-label-2 shrink-0 text-[0.8125rem] tabular-nums split:text-[13px] mac:text-[11px]"
							>{elsewhere ?? item.detail ?? ''}</span
						>
						<span class="w-[18px] shrink-0 text-primary">
							{#if ticked}<Glyph name="check" size={18} stroke={2.6} />{/if}
						</span>
					</button>
				{/each}
				<!-- There from the start, so it's read out when it appears. -->
				<p
					class={matches.length
						? 'sr-only'
						: 'text-label-2 py-3 text-[0.9375rem] split:text-[17px] mac:text-[13px]'}
					role="status"
				>
					{matches.length ? '' : `No ${noun} match “${query.trim()}”.`}
				</p>
				{#if matches.length > visible.length}
					<button
						type="button"
						class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] text-primary focus-visible:outline-2 focus-visible:outline-primary split:text-[17px] mac:text-[13px]"
						onclick={showMore}
					>
						Show More ({(matches.length - visible.length).toLocaleString('en')})
					</button>
				{/if}
			</div>
		</PageCard>
	{/if}
	{#if loading && !items}
		<p
			class="text-label-2 flex items-center justify-center gap-2 py-4 text-[0.875rem] split:text-[15px] mac:text-[13px]"
			role="status"
		>
			<ActivitySpinner /> Loading {noun} from Immich…
		</p>
	{:else if items && !rows.length}
		<p
			class="text-label-2 px-4 py-6 text-center text-[0.9375rem] split:text-[15px] mac:text-[13px]"
		>
			There are no {noun} in Immich yet.
		</p>
	{:else if !items}
		<PageCard
			footer="The list can’t be loaded right now. To add one, open it in Immich and paste its {manualPattern
				? 'link'
				: 'name'}&nbsp;here."
		>
			<form
				class="flex min-h-11 items-center gap-2 py-1.5"
				onsubmit={(e) => {
					e.preventDefault();
					addManual();
				}}
			>
				<input
					bind:value={manual}
					placeholder={manualPlaceholder}
					aria-label={manualPlaceholder}
					aria-invalid={!!manualError}
					aria-describedby={manualError ? `${uid}-manual-error` : undefined}
					oninput={() => (manualError = '')}
					onblur={() => {
						// Said once the field is left too, not only on Add.
						const v = manual.trim();
						if (v && manualPattern && !manualPattern.test(v) && !v.match(anyId))
							manualError = notAnId;
					}}
					class="min-w-0 flex-1 bg-transparent py-1 text-[1rem] outline-none split:text-[17px] mac:text-[13px]"
				/>
				<Btn type="submit" size="small" disabled={!manual.trim()}>Add</Btn>
			</form>
			{#if manualError}<p
					id="{uid}-manual-error"
					class="pb-2.5 text-[0.8125rem] text-[#d70015] split:text-[13px] mac:text-[13px] dark:text-[#ff6961]"
					role="alert"
				>
					{manualError}
				</p>{/if}
		</PageCard>
	{/if}
</div>
