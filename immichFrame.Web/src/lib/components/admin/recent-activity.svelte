<script lang="ts">
	import Btn from './btn.svelte';
	import { onMount, tick } from 'svelte';
	import PageCard from './page-card.svelte';
	import type { ServerAccountSettings, SettingsHistoryEntryDto } from '$lib/immichFrameApi';
	import * as adminApi from '$lib/services/admin';
	import { savedAt } from './admin-format';
	import { humanizeChange } from './admin-history';
	import { accountLabel, peekLibrary } from './admin-library.svelte';
	import InlineConfirm from './inline-confirm.svelte';

	interface Props {
		/** Bumped after each save so the list refreshes. */
		refreshKey: number;
		dirty: boolean;
		accounts: ServerAccountSettings[];
		/** After a restore, with when the restored version was saved ("Today, 2:34 AM"). */
		onrestored: (when: string) => void;
	}

	let { refreshKey, dirty, accounts, onrestored }: Props = $props();

	let entries: SettingsHistoryEntryDto[] | null = $state(null);
	let error = $state('');
	let busy: number | null = $state(null);
	let confirming: number | null = $state(null);
	let showAll = $state(false);

	let names = $derived(accounts.map((a, i) => accountLabel(a, i, peekLibrary(a))));

	async function load() {
		error = '';
		try {
			const res = await adminApi.getSettingsHistory();
			if (res.status !== 200) throw new Error();
			entries = res.data;
		} catch {
			error = 'Couldn’t load the history.';
		}
	}

	onMount(load);
	$effect(() => {
		void refreshKey;
		load();
	});

	/**
	 * Rows are versions, newest first, as in Time Machine: each says what changed and when, and
	 * Restore… brings back the settings as they were right after it. A run of saves that only
	 * flipped the same setting back and forth is one row.
	 */
	// Rows opened to show all their changes.
	let expanded: number[] = $state([]);
	interface Row {
		version: number;
		savedAtUtc: string;
		lines: string[];
		saves: number;
		/** The newest save this row stands for, when it's newer than the row's own (saves that
		 * changed nothing in the end count with it). */
		latestUtc?: string;
	}
	const arrow = /^(.*): (.*) → (.*)$/;
	let rows: Row[] = $derived.by(() => {
		const out: (Row & { key?: string; from?: string; to?: string; changed?: string })[] = [];
		for (const entry of entries ?? []) {
			const changes = entry.changes ?? [];
			const m = changes.length === 1 ? arrow.exec(changes[0]) : null;
			const last = out.at(-1);
			if (m && last?.key === m[1]) {
				// Older save of the same setting: the run now starts from its "from" value.
				last.from = m[2];
				last.saves += 1;
				const line = `${m[1]}: ${last.from} → ${last.to}`;
				// Changed and changed back: say so in plain words ("Full resolution: changed, then
				// set back to off"), not "off → off".
				last.lines = [
					last.from === last.to
						? `${humanizeChange(`${m[1]}: x → ${last.to}`, names).replace(/: x → (.*)$/, ': changed, then set back to $1')}`
						: humanizeChange(line, names)
				];
				continue;
			}
			// Saves that each changed the same list ("Calendars changed", "Family: Albums changed") are
			// one row, as repeated changes of one setting are.
			const listChange =
				changes.length === 1 && / changed$/.test(changes[0]) ? changes[0] : undefined;
			if (listChange && last?.changed === listChange) {
				last.saves += 1;
				continue;
			}
			// A save with nothing you'd see isn't a row of its own, nor counted in "saved N times".
			if (last && summary(entry)[0] === noChange) continue;
			out.push({
				version: entry.version!,
				savedAtUtc: entry.savedAtUtc!,
				lines: summary(entry),
				saves: 1,
				...(m ? { key: m[1], from: m[2], to: m[3] } : {}),
				...(listChange ? { changed: listChange } : {})
			});
		}
		// A run that changed one setting and changed it back says nothing: it goes, and its saves
		// count with the version before it, which is what the settings equal now. So does a
		// newest save with nothing you'd see.
		const shown: typeof out = [];
		let carried = 0;
		let latestUtc: string | undefined;
		for (const row of out) {
			const empty = shown.length === 0 && row.lines.length === 1 && row.lines[0] === noChange;
			// A newest save that changed nothing isn't counted, nor named as the last save.
			if (empty && out.length > 1) continue;
			if (row.key !== undefined && row.from === row.to) {
				carried += row.saves;
				latestUtc ??= row.savedAtUtc;
				continue;
			}
			shown.push({ ...row, saves: row.saves + carried, latestUtc });
			carried = 0;
			latestUtc = undefined;
		}
		return shown;
	});

	async function restore(row: Row) {
		busy = row.version;
		confirming = null;
		try {
			const res = await adminApi.restoreSettingsVersion(row.version);
			if (res.status !== 200) throw new Error();
			onrestored(savedAt(new Date(row.savedAtUtc).getTime()));
			// The restore is itself a new version: list it, and put focus on it (the button that
			// had focus is gone).
			await load();
			await tick();
			document.querySelector<HTMLElement>('[data-history-row]')?.focus({ preventScroll: true });
		} catch {
			error = 'That didn’t work. Try again.';
		} finally {
			busy = null;
		}
	}

	// ", last today at 5:24 AM" when a row's newest save was at another time than its own.
	function latestNote(row: Row, when: string) {
		if (!row.latestUtc) return '';
		const latest = savedAt(new Date(row.latestUtc).getTime());
		return latest === when ? '' : `, last ${inSentence(latest)}`;
	}

	// "Today, 5:20 AM" in a sentence: "today at 5:20 AM".
	const inSentence = (when: string) =>
		when
			.replace(/^(Today|Yesterday), /, (_, day: string) => `${day.toLowerCase()} at `)
			.replace(/, /, ' at ');
	// Each row can stand for several saves (repeated toggles of one setting), so count saves.
	function restoreMessage(index: number, when: string) {
		const undone = rows.slice(0, index).reduce((n, r) => n + r.saves, 0);
		// What changes back that people would want warned about: who can see the photos.
		const lines = rows.slice(0, index).flatMap((r) => r.lines);
		const secret = lines.some((l) => /Frame secret/.test(l));
		const access = lines.some((l) => /API key|Key file|Server address/.test(l));
		return (
			`Go back to the settings from ${inSentence(when)}? This undoes ${undone === 1 ? 'the save' : `${undone} saves`} since then.` +
			(secret
				? ' The frame secret changes back too, so screens set up since then need it again.'
				: '') +
			(access ? ' Server addresses and API keys change back too.' : '') +
			(dirty ? ' Your unsaved changes are lost too.' : '')
		);
	}

	// A setting going from "not set" to its own default ("off → off") changes nothing you'd see.
	const noChange = 'No changes';
	const noOp = (line: string) => /: (.+) → \1$/.test(line);
	function summary(entry: SettingsHistoryEntryDto) {
		const lines = (entry.changes ?? [])
			.map((c) => humanizeChange(c, names))
			.filter((l) => !noOp(l));
		return lines.length ? lines : [noChange];
	}
</script>

<PageCard
	title="Recent changes"
	footer="Every save, newest first. Restoring never changes the admin password."
>
	{#if error}
		<div class="flex min-h-11 items-center justify-between gap-2 py-2">
			<p class="text-[0.875rem]">{error}</p>
			<Btn size="small" variant="ghost" color="primary" onclick={load}>Try Again</Btn>
		</div>
	{:else if entries === null}
		{#each [0, 1, 2] as i (i)}
			<div
				class="border-sep flex min-h-12 items-center border-t py-2 first:border-t-0"
				aria-busy="true"
			>
				<span class="bg-fill h-3 w-48 animate-pulse rounded"></span>
			</div>
		{/each}
	{:else}
		{#each showAll ? rows : rows.slice(0, 6) as row, index (row.version)}
			{@const when = savedAt(new Date(row.savedAtUtc).getTime())}
			<div
				class="border-sep border-t py-2.5 outline-none first:border-t-0"
				data-history-row={index}
				tabindex="-1"
			>
				<div class="flex items-center gap-3">
					<div class="min-w-0 flex-1 [overflow-wrap:anywhere]">
						{#each expanded.includes(row.version) ? row.lines : row.lines.slice(0, 3) as line (line)}
							<p class="text-[0.9375rem] leading-snug md:text-[0.875rem]">{line}</p>
						{/each}
						<!-- The full list, so what a restore brings back can be read before restoring. -->
						{#if row.lines.length > 3}<button
								type="button"
								class="if-hit text-[0.8125rem] text-primary"
								aria-expanded={expanded.includes(row.version)}
								onclick={() =>
									(expanded = expanded.includes(row.version)
										? expanded.filter((v) => v !== row.version)
										: [...expanded, row.version])}
								>{expanded.includes(row.version)
									? 'Show Less'
									: `and ${row.lines.length - 3} more`}</button
							>{/if}
						<p class="text-label-2 mt-0.5 text-[0.8125rem] md:text-[0.75rem]">
							{when}{row.saves > 1 ? ` · saved ${row.saves} times` : ''}{latestNote(row, when)}
						</p>
					</div>
					{#if index === 0}
						<span class="text-label-2 text-[0.8125rem]">Current</span>
					{:else if confirming !== row.version}
						<Btn
							id={`history-${row.version}`}
							aria-label={`Restore the settings from ${when} (version ${row.version})`}
							class="if-hit"
							size="small"
							variant="outline"
							color="secondary"
							loading={busy === row.version}
							onclick={() => (confirming = row.version)}
						>
							Restore…
						</Btn>
					{/if}
				</div>
				{#if confirming === row.version}
					<InlineConfirm
						message={restoreMessage(index, when)}
						confirmLabel="Restore"
						returnFocusTo={`history-${row.version}`}
						onconfirm={() => restore(row)}
						oncancel={() => (confirming = null)}
					/>
				{/if}
			</div>
		{/each}
		{#if rows.length > 6 && !showAll}
			<button
				type="button"
				class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.875rem] text-primary"
				onclick={async () => {
					showAll = true;
					// The button goes away: focus moves to the first row it revealed.
					await tick();
					document.querySelector<HTMLElement>('[data-history-row="6"]')?.focus();
				}}>Show All {rows.length}</button
			>
		{/if}
	{/if}
</PageCard>
