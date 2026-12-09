<script lang="ts">
	import { tick, untrack } from 'svelte';
	import PopupSelect from './popup-select.svelte';
	import Glyph from './glyph.svelte';
	import type { GeneralSettings } from '$lib/immichFrameApi';
	import { effective, generalDefaults } from './admin-defaults';
	import { calendarKey, isCalendarLink } from './admin-editor.svelte';
	import PageCard from './page-card.svelte';
	import SettingRow from './setting-row.svelte';
	import {
		calendarStates,
		loadCalendar,
		refreshCalendars,
		rememberCalendar,
		type CalendarState
	} from './calendar-checks.svelte';
	import { calendarNames, calendarSource } from './calendar-words';

	interface Props {
		general: GeneralSettings;
	}

	let { general = $bindable() }: Props = $props();

	const get = <K extends keyof GeneralSettings>(key: K) => effective(general, generalDefaults, key);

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

	// The frame reads 0 days ahead as 1 (today): show what it does.
	const daysAhead = $derived(Math.max(1, get('calendarDaysAhead') ?? 1));

	// Each calendar is loaded as the frame would load it, so its row can say when it can't be,
	// and show its own name (shared with the preview, which shows its real events).
	const calendars = $derived(general.webcalendars ?? []);
	$effect(() => {
		const urls = calendars;
		const days = Math.min(31, daysAhead);
		untrack(() => refreshCalendars(urls, days));
	});
	const stateOf = (url: string): CalendarState | undefined => calendarStates[calendarKey(url)];
	// A calendar row shows its name, or where it comes from, never the link itself (it can carry
	// a password).
	const names = $derived(calendarNames(calendars, calendars.map(stateOf)));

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
	// Add loads the calendar first, as adding an account checks the connection: when it loads, it's
	// added; when it doesn't, the reason shows under the field and Add becomes Add Anyway (the
	// calendar's server may just be down).
	let checking = $state(false);
	let failed = $state<{ url: string; message: string } | null>(null);
	const failedNow = $derived(failed && failed.url === newCalendar.trim() ? failed : null);
	let addChecks = 0;
	async function addCalendar() {
		const url = newCalendar.trim();
		if (!url || calendarProblem || checking) return false;
		let state: CalendarState | null = null;
		if (!failedNow) {
			const n = ++addChecks;
			checking = true;
			state = await loadCalendar(url, Math.min(31, daysAhead));
			checking = false;
			// Cancelled, or the link changed while it loaded.
			if (n !== addChecks || !addingCalendar || newCalendar.trim() !== url) return false;
			if (!state.ok) {
				failed = { url, message: state.message || 'The calendar can’t be loaded.' };
				return false;
			}
		}
		if (state) rememberCalendar(url, state);
		general.webcalendars = [...(general.webcalendars ?? []), url];
		newCalendar = '';
		failed = null;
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
	// Escape and Cancel throw the half-typed address away, so Add Calendar… starts empty again.
	function cancelCalendar() {
		newCalendar = '';
		failed = null;
		checking = false;
		addChecks++;
		closeCalendarField();
	}
	async function removeCalendar(i: number) {
		general.webcalendars = (general.webcalendars ?? []).filter((_, j) => j !== i);
		await tick();
		const left = general.webcalendars.length;
		const next =
			left === 0 ? null : document.getElementById(`remove-calendar-${Math.min(i, left - 1)}`);
		(next ?? document.getElementById('add-calendar'))?.focus();
	}
</script>

<PageCard
	title="Calendars"
	footer="Upcoming events appear in the corner on larger screens. Paste a calendar’s .ics link."
>
	<div data-setting="Calendars">
		{#each calendars as url, i (i)}
			{@const state = stateOf(url)}
			{@const subtitle = state?.checking
				? 'Checking…'
				: state && !state.ok
					? state.message || 'This calendar can’t be loaded.'
					: state?.name
						? calendarSource(url)
						: ''}
			<div class="border-sep flex min-h-11 items-center gap-3 border-t py-1.5 first:border-t-0">
				<span
					class="bg-fill text-label-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px]"
					><Glyph name="calendarHeart" size={15} stroke={2} /></span
				>
				<span class="min-w-0 flex-1">
					<span class="block truncate text-[0.9375rem] mac:text-[13px] md:text-[0.875rem]"
						>{names[i]}</span
					>
					{#if subtitle}
						<!-- What loading it gave: why the frame can't show it, or where a named one comes
						     from. -->
						<span
							id="calendar-state-{i}"
							class="block text-[0.8125rem] mac:text-[11px] leading-snug {state &&
							!state.ok &&
							!state.checking
								? 'text-[#d70015] dark:text-[#ff6961]'
								: 'text-label-2 truncate'}">{subtitle}</span
						>
					{/if}
				</span>
				<button
					type="button"
					class="text-label-3 -my-2 -mr-3 rounded-full p-3 hover:text-[#d70015] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary dark:hover:text-[#ff6961]"
					id="remove-calendar-{i}"
					aria-label="Remove {names[i]}"
					onclick={() => removeCalendar(i)}
				>
					<Glyph name="circleMinus" size={18} />
				</button>
			</div>
		{/each}
		{#if addingCalendar}
			<form
				class="border-sep flex min-h-11 items-center gap-3 border-t py-1.5 first:border-t-0"
				onsubmit={async (e) => {
					e.preventDefault();
					if (await addCalendar()) closeCalendarField();
				}}
			>
				<input
					use:focusOnMount
					bind:value={newCalendar}
					placeholder="https://… .ics"
					aria-label="Calendar link"
					aria-invalid={!!calendarProblem || !!failedNow}
					aria-describedby={calendarProblem || failedNow ? 'calendar-problem' : undefined}
					class="min-w-0 flex-1 bg-transparent py-2 text-[0.9375rem] mac:text-[13px] outline-none placeholder:text-[#8e8e93] md:text-[0.875rem]"
					onkeydown={(e) => e.key === 'Escape' && cancelCalendar()}
				/>
				<button
					type="button"
					class="if-hit text-label-2 text-[0.875rem] mac:text-[13px]"
					onclick={cancelCalendar}>Cancel</button
				>
				<button
					type="submit"
					class="if-hit text-[0.875rem] mac:text-[13px] font-semibold whitespace-nowrap text-primary disabled:opacity-40"
					disabled={!newCalendar.trim() || !!calendarProblem || checking}
					>{checking ? 'Checking…' : failedNow ? 'Add Anyway' : 'Add'}</button
				>
			</form>
			{#if calendarProblem || failedNow}
				<p
					id="calendar-problem"
					class="pb-2 text-[0.8125rem] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
					aria-live="polite"
				>
					{calendarProblem || failedNow?.message}
				</p>
			{/if}
		{:else}
			<button
				id="add-calendar"
				type="button"
				class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] mac:text-[13px] text-primary first:border-t-0 md:text-[0.875rem]"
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
