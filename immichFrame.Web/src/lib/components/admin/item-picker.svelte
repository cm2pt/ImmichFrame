<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { fade } from 'svelte/transition';
	import { fly } from './motion';
	import { cubicOut } from 'svelte/easing';
	import Btn from './btn.svelte';
	import { holdFocus } from './modal-focus';
	import Glyph from './glyph.svelte';
	import type { GlyphName } from './glyphs';
	import Thumbnail from './thumbnail.svelte';
	import { comboboxState } from './picker-aria';
	import { PHONE_MEDIA } from './idiom';
	import { placePopover, pushedBackText } from './picker-place';
	import type { ThumbnailKind } from '$lib/services/admin';

	export interface PickerItem {
		id: string;
		name: string;
		/** e.g. a photo count */
		detail?: string;
		thumb?: { kind: ThumbnailKind; id: string } | null;
	}

	interface Props {
		/** "Album", "Person", "Tag". */
		noun: string;
		/** What can be picked; null when the server couldn't list it (then an ID is pasted). */
		items: PickerItem[] | null;
		loading?: boolean;
		/** Already chosen here: left out of the results. */
		selected: string[];
		/** Chosen elsewhere (e.g. in Never show): listed but disabled, with the reason. */
		usedElsewhere?: Map<string, string>;
		manualPattern?: RegExp;
		manualPlaceholder?: string;
		accountIndex?: number | null;
		glyph?: GlyphName;
		/** The row that opened the picker: the popover points at it. */
		anchor: HTMLElement;
		onpick: (id: string) => void;
		onclose: () => void;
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
		anchor,
		onpick,
		onclose
	}: Props = $props();

	let query = $state('');
	const uid = $props.id();
	let manual = $state('');
	let manualError = $state('');
	let active = $state(0);
	// On a phone the highlight shows only once a hardware keyboard moves it (touch has none).
	let keyed = $state(false);
	let panel: HTMLElement | undefined = $state();
	let list: HTMLElement | undefined = $state();

	const matches = $derived(
		(items ?? [])
			.filter((item) => !selected.some((id) => id.toLowerCase() === item.id.toLowerCase()))
			.filter((item) => item.name.toLowerCase().includes(query.trim().toLowerCase()))
			.slice(0, 80)
	);
	const pickable = (item: PickerItem) => !usedElsewhere?.has(item.id.toLowerCase());

	// A phone gets an iOS sheet from the bottom; a computer a popover that points at the row,
	// below it or above it, wherever there's room in the window (picker-place.ts).
	const phone = typeof window !== 'undefined' && window.matchMedia(PHONE_MEDIA).matches;
	// What the search field tells VoiceOver, and which result is drawn highlighted.
	const combo = $derived(
		comboboxState({
			uid,
			count: matches.length,
			active,
			activePickable: !!matches[active] && pickable(matches[active]),
			phone,
			keyed
		})
	);
	// Opened from inside a sheet on a phone: it slides in over that sheet like a pushed page
	// (with Back), instead of stacking a second sheet on top.
	const pushed = $derived(phone && !!anchor?.closest('[role="dialog"]'));
	// Its back button says the sheet's name, as a pushed page names its parent, while it fits.
	const parentName = $derived(
		pushed ? (anchor.closest('[role="dialog"]')?.getAttribute('aria-label') ?? '') : ''
	);
	let backRoom = $state(0);
	let parentWidth = $state(0);
	let backWordWidth = $state(0);
	// The room beside the chevron (22 px, its 2 px gap and the button's 8 px end padding) in the
	// bar's first column.
	const backText = $derived(
		pushedBackText(parentName, { parent: parentWidth, back: backWordWidth, room: backRoom - 32 })
	);
	let place = $state({ left: 0, top: 0, up: false, maxList: 288 });
	function measure() {
		place = placePopover(anchor.getBoundingClientRect(), {
			width: window.innerWidth,
			height: window.innerHeight
		});
	}

	onMount(() => {
		if (!phone) measure();
		// The phone sheet is modal: the page behind goes inert, Tab stays inside, and focus comes
		// back to the button that opened it. Focus lands on the sheet itself, so the keyboard stays
		// down until someone taps the search field.
		const release = phone && panel ? holdFocus(panel, anchor) : () => {};
		if (phone) panel?.focus({ preventScroll: true });
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				onclose();
			}
		};
		const onDown = (e: MouseEvent) => {
			if (
				!phone &&
				panel &&
				!panel.contains(e.target as Node) &&
				!anchor.contains(e.target as Node)
			)
				onclose();
		};
		const onMove = () => !phone && measure();
		document.addEventListener('keydown', onKey);
		document.addEventListener('mousedown', onDown);
		window.addEventListener('resize', onMove);
		window.addEventListener('scroll', onMove, true);
		return () => {
			release();
			document.removeEventListener('keydown', onKey);
			document.removeEventListener('mousedown', onDown);
			window.removeEventListener('resize', onMove);
			window.removeEventListener('scroll', onMove, true);
		};
	});

	// Keep the highlighted result on a pickable row, and in view.
	$effect(() => {
		void query;
		active = Math.max(0, matches.findIndex(pickable));
	});
	async function move(step: number) {
		if (!matches.length) return;
		let next = active;
		for (let i = 0; i < matches.length; i++) {
			next = (next + step + matches.length) % matches.length;
			if (pickable(matches[next])) break;
		}
		active = next;
		await tick();
		list
			?.querySelector<HTMLElement>(`[data-index="${active}"]`)
			?.scrollIntoView({ block: 'nearest' });
	}
	function onSearchKey(e: KeyboardEvent) {
		if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !keyed) {
			// The first arrow on a phone shows the highlight where it is, then arrows move it.
			keyed = true;
			if (phone) {
				e.preventDefault();
				return;
			}
		}
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			move(1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			move(-1);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			// On a phone Return picks only a result the arrow keys highlighted, never an unseen one.
			if (phone && !keyed) return;
			const item = matches[active];
			if (item && pickable(item)) onpick(item.id);
		}
	}

	function addManual() {
		let value = manual.trim();
		if (!value) return;
		if (manualPattern) {
			// The whole Immich address pasted (…/albums/<id>): the ID is in it. IDs are compared and
			// stored in lower case, as Immich writes them.
			const id = value
				.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)
				?.at(-1);
			if (id && !manualPattern.test(value)) value = id;
			if (!manualPattern.test(value)) {
				manualError = 'That doesn’t look like an ID or an Immich address with one.';
				return;
			}
			value = value.toLowerCase();
		}
		manualError = '';
		if (!selected.some((s) => s.toLowerCase() === value.toLowerCase())) onpick(value);
		else manualError = 'That one is already in the list.';
	}

	// At the end of <body>, so no parent can clip it, and with the admin's styles.
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}
	function focusOnMount(node: HTMLInputElement) {
		// Not on a phone: the keyboard would cover half the sheet before anything is chosen.
		// A frame later, once the portal has moved the panel (moving a node drops its focus).
		if (!phone) requestAnimationFrame(() => node.focus());
	}

	const material = 'bg-white dark:bg-[#2c2c2e]';
</script>

{#snippet body()}
	{#if loading}
		<p class="text-label-2 px-2 py-3 text-[0.8125rem] split:text-[13px] mac:text-[11px]">
			Loading from Immich…
		</p>
	{:else if items}
		<div class="bg-fill rounded-control flex items-center gap-1.5 px-2.5 py-1.5">
			<Glyph name="search" size={15} class="text-label-2" />
			<!-- The search field keeps focus; ↑ ↓ move the highlight through the results, which it
			     names to VoiceOver as the active option, as a native combo box does. -->
			<input
				use:focusOnMount
				bind:value={query}
				role="combobox"
				aria-expanded={combo.expanded}
				aria-autocomplete="list"
				placeholder="Search"
				aria-label="Search {noun.toLowerCase()}s"
				aria-controls="{uid}-results"
				aria-activedescendant={combo.activeDescendant}
				onkeydown={onSearchKey}
				class="w-full bg-transparent text-[1rem] mac:text-[13px] outline-none placeholder:text-[#6e6e73] split:text-[17px] dark:placeholder:text-[#a1a1a6]"
			/>
		</div>
		<ul
			bind:this={list}
			id="{uid}-results"
			role="listbox"
			aria-label="{noun}s"
			class="overflow-y-auto overscroll-contain {pushed
				? 'bg-group rounded-group mt-3 min-h-0 flex-initial p-2'
				: phone
					? 'mt-1.5 min-h-0 flex-1'
					: 'mt-1.5'} {matches.length ? '' : 'hidden'}"
			style={phone ? '' : `max-height:${place.maxList}px`}
		>
			{#each matches as item, i (item.id)}
				{@const elsewhere = usedElsewhere?.get(item.id.toLowerCase())}
				{@const highlighted = i === combo.highlighted && !elsewhere}
				<!-- An option is the row itself (no button inside it): picked with a click or tap, or
				     with Return from the search field. Nothing listed is chosen yet (chosen ones
				     are left out), so no option is aria-selected; the highlight is the field's
				     aria-activedescendant. -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<li
					id="{uid}-option-{i}"
					role="option"
					aria-selected="false"
					aria-disabled={elsewhere ? 'true' : undefined}
					data-index={i}
					class="relative flex w-full items-center justify-between gap-3 rounded-md px-2.5 text-left {elsewhere
						? 'cursor-not-allowed opacity-45'
						: 'cursor-default'} {phone
						? 'min-h-11 py-1.5 text-[1rem] split:text-[17px] mac:text-[13px]'
						: 'py-1.5 text-[0.875rem] split:text-[15px] mac:text-[13px]'} {highlighted
						? 'bg-accent text-white'
						: elsewhere
							? ''
							: 'hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/10'}"
					onmouseenter={() => !elsewhere && (active = i)}
					onclick={() => !elsewhere && onpick(item.id)}
				>
					{#if phone && i > 0}
						<!-- An iOS list's inset separator, from the name's leading edge. -->
						<span
							aria-hidden="true"
							class="border-sep pointer-events-none absolute top-0 right-0 left-[52px] border-t"
						></span>
					{/if}
					<span class="flex min-w-0 items-center gap-2.5">
						<Thumbnail
							name={item.name}
							{accountIndex}
							thumb={item.thumb}
							{glyph}
							size={phone ? 32 : 24}
							onAccent={highlighted}
						/>
						<span class="min-w-0 truncate">{item.name}</span>
					</span>
					<span
						class="shrink-0 text-[0.75rem] split:text-[12px] mac:text-[11px] tabular-nums {highlighted
							? 'text-white'
							: 'text-label-2'}">{elsewhere ?? item.detail ?? ''}</span
					>
				</li>
			{/each}
		</ul>
		<!-- One live region, there from the start, so "No matches" is announced when it appears. -->
		<p
			class={matches.length
				? 'sr-only'
				: 'text-label-2 px-2.5 py-2 text-[0.8125rem] split:text-[13px] mac:text-[11px]'}
			role="status"
		>
			{matches.length ? '' : 'No matches'}
		</p>
	{:else}
		<p class="text-label-2 px-1 pb-2 text-[0.8125rem] split:text-[13px] mac:text-[11px]">
			Immich can’t be reached, so there’s no list to choose from. Open it in Immich and paste its
			link here instead.
		</p>
		<form
			class="flex gap-2"
			onsubmit={(e) => {
				e.preventDefault();
				addManual();
			}}
		>
			<input
				use:focusOnMount
				bind:value={manual}
				placeholder={manualPlaceholder}
				aria-label={manualPlaceholder}
				aria-invalid={!!manualError}
				aria-describedby={manualError ? `${uid}-manual-error` : undefined}
				oninput={() => (manualError = '')}
				onblur={() => {
					// Said once the field is left too, not only on Add.
					const v = manual.trim();
					if (
						v &&
						manualPattern &&
						!manualPattern.test(v) &&
						!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(v)
					)
						manualError = 'That doesn’t look like an ID or an Immich address with one.';
				}}
				class="bg-fill rounded-control w-full px-2.5 py-1.5 text-[1rem] mac:text-[13px] outline-none split:text-[17px]"
			/>
			<Btn type="submit" size="small" disabled={!manual.trim()}>Add</Btn>
		</form>
		{#if manualError}<p
				id="{uid}-manual-error"
				class="mt-1 px-1 text-[0.75rem] split:text-[12px] mac:text-[11px] text-[#d70015] dark:text-[#ff6961]"
				role="alert"
			>
				{manualError}
			</p>{/if}
	{/if}
{/snippet}

<div use:portal class="if-admin contents" style="background:transparent">
	{#if phone}
		<!-- iOS: a sheet from the bottom over a dimmed page, with its own title and Cancel. -->
		<div class="fixed inset-0 z-50 flex flex-col justify-end">
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
			<div
				class="absolute inset-0 bg-black/30 dark:bg-black/55"
				transition:fade={{ duration: 150 }}
				onclick={onclose}
			></div>
			<div
				bind:this={panel}
				role="dialog"
				aria-modal="true"
				aria-label="Add {noun}"
				tabindex="-1"
				class="relative flex flex-col bg-[#f5f5f7] pb-[calc(env(safe-area-inset-bottom)+12px)] dark:bg-[#1c1c1e] {pushed
					? 'h-[calc(100%-env(safe-area-inset-top)-24px)] rounded-t-[10px]'
					: 'max-h-[85dvh] min-h-[50dvh] rounded-t-[12px] px-4'}"
				transition:fly={pushed
					? { x: 60, duration: 260, easing: cubicOut }
					: { y: 40, duration: 240, easing: cubicOut }}
			>
				<!-- The grabber stays: pushed inside a sheet, this is still that sheet. -->
				<span class="mx-auto mt-1.5 h-[5px] w-9 shrink-0 rounded-full bg-black/20 dark:bg-white/25"
				></span>
				{#if pushed}
					<!-- The sheet's own nav bar (its height, padding and hairline), so only its words
					     change: Back with the sheet's name, and this page's title in the same place. -->
					<div class="border-sep grid grid-cols-[1fr_auto_1fr] items-center border-b px-3 py-2.5">
						<div class="relative min-w-0 justify-self-stretch" bind:clientWidth={backRoom}>
							<button
								type="button"
								class="flex max-w-full items-center gap-0.5 rounded-md py-1 pr-2 text-[1.0625rem] split:text-[17px] mac:text-[13px] whitespace-nowrap text-primary"
								aria-label={parentName ? `Back to ${parentName}` : 'Back'}
								onclick={onclose}
								><Glyph name="chevronLeft" size={22} stroke={2.2} />{#if backText}<span
										>{backText}</span
									>{/if}</button
							>
							<!-- Hidden copies in the bar's font, to measure what fits. -->
							<span
								class="pointer-events-none invisible absolute text-[1.0625rem] split:text-[17px] whitespace-nowrap"
								aria-hidden="true"
								bind:offsetWidth={parentWidth}>{parentName}</span
							>
							<span
								class="pointer-events-none invisible absolute text-[1.0625rem] split:text-[17px] whitespace-nowrap"
								aria-hidden="true"
								bind:offsetWidth={backWordWidth}>Back</span
							>
						</div>
						<h2 class="truncate text-[1.0625rem] split:text-[17px] mac:text-[13px] font-semibold">
							Add {noun}
						</h2>
						<span></span>
					</div>
					<!-- The search field on the sheet's background, the list a card under it as tall as
					     its rows, as iOS lists are. -->
					<div class="flex min-h-0 flex-1 flex-col px-4 pt-5">
						{@render body()}
					</div>
				{:else}
					<div class="grid grid-cols-[1fr_auto_1fr] items-center py-2.5">
						<button
							type="button"
							class="justify-self-start text-[1.0625rem] split:text-[17px] mac:text-[13px] text-primary"
							onclick={onclose}>Cancel</button
						>
						<h2 class="text-[1.0625rem] split:text-[17px] mac:text-[13px] font-semibold">
							Add {noun}
						</h2>
						<span></span>
					</div>
					<div class="bg-group rounded-group flex min-h-0 flex-1 flex-col p-2">
						{@render body()}
					</div>
				{/if}
			</div>
		</div>
	{:else}
		<div
			bind:this={panel}
			role="dialog"
			aria-label="Add {noun}"
			class="fixed z-50 w-[22rem] rounded-[10px] p-2 shadow-[0_10px_30px_rgb(0_0_0/0.18),0_0_0_0.5px_rgb(0_0_0/0.12)] dark:shadow-[0_10px_30px_rgb(0_0_0/0.5),0_0_0_0.5px_rgb(255_255_255/0.12)] {material}"
			style="left:{place.left}px;top:{place.top}px;{place.up ? 'transform:translateY(-100%)' : ''}"
			transition:fade={{ duration: 120 }}
		>
			<!-- The arrow, pointing at the row: on top, or underneath when it opens upward. -->
			<span
				aria-hidden="true"
				class="absolute left-6 h-3 w-3 rotate-45 {place.up
					? '-bottom-[6px] shadow-[0.5px_0.5px_0_rgb(0_0_0/0.12)]'
					: '-top-[6px] shadow-[-0.5px_-0.5px_0_rgb(0_0_0/0.12)]'} bg-white dark:bg-[#2c2c2e]"
			></span>
			{@render body()}
		</div>
	{/if}
</div>
