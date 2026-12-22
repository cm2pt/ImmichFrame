<script lang="ts">
	import Btn from './btn.svelte';
	import { tick } from 'svelte';
	import PageCard from './page-card.svelte';
	import Glyph from './glyph.svelte';
	import type { ServerAccountSettings, SettingsHistoryEntryDto } from '$lib/immichFrameApi';
	import * as adminApi from '$lib/services/admin';
	import { savedAt } from './admin-format';
	import { humanizeChange } from './admin-history';
	import { accountLabel, peekLibrary } from './admin-library.svelte';
	import AlertDialog from './alert-dialog.svelte';

	interface Props {
		/** Bumped after each save so the list refreshes. */
		refreshKey: number;
		dirty: boolean;
		accounts: ServerAccountSettings[];
		/** Restores a version, saved then ("today at 2:34 AM"). Whether it did. */
		onrestore: (version: number, when: string) => Promise<boolean>;
	}

	let { refreshKey, dirty, accounts, onrestore }: Props = $props();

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

	// Runs on mount too.
	$effect(() => {
		void refreshKey;
		load();
	});

	/**
	 * Rows are versions, newest first, as in Time Machine: each says what changed and when, and
	 * Restore… brings back the settings as they were right after it. A run of saves that only
	 * flipped the same setting back and forth is one row.
	 */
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
						: sentence(humanizeChange(line, names))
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
			const when = inSentence(savedAt(new Date(row.savedAtUtc).getTime()));
			if (!(await onrestore(row.version, when))) return;
			// The restore is itself a new version: list it, and put focus on it (the button that
			// had focus is gone).
			await load();
			await tick();
			document.querySelector<HTMLElement>('[data-history-row]')?.focus({ preventScroll: true });
		} finally {
			busy = null;
		}
	}

	// "Today, 5:20 AM" in a sentence: "today at 5:20 AM".
	const inSentence = (when: string) =>
		when
			.replace(/^(Today|Yesterday), /, (_, day: string) => `${day.toLowerCase()} at `)
			.replace(/, /, ' at ');
	// Each row can stand for several saves (repeated toggles of one setting), so count saves.
	// What a restore does, as an outcome: that row's change stays, the later ones are undone
	// (named, the first two), plus who-can-see-the-photos warnings.
	function restoreMessage(index: number) {
		const later = rows.slice(0, index);
		const lines = later.flatMap((r) => r.lines);
		const named = lines.slice(0, 2).map((l) => `“${l}”`);
		const more = lines.length - named.length;
		const undoneText = !lines.length
			? ''
			: `${named.join(lines.length === 2 && !more ? ' and ' : ', ')}${more ? ` and ${more} more change${more === 1 ? '' : 's'}` : ''} ${lines.length === 1 ? 'is' : 'are'} undone.`;
		const secret = lines.some((l) => /Frame secret/.test(l));
		const access = lines.some((l) => /API key|Key file|Server address/.test(l));
		return (
			`“${rows[index]?.lines[0] ?? ''}” stays. ${undoneText}` +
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
		const lines = joinTaken(
			(entry.changes ?? []).map((c) => humanizeChange(c, names)).filter((l) => !noOp(l))
		)
			.map(sentence)
			.map((l) =>
				/^Weather location: /.test(l)
					? 'Weather location changed'
					: l === 'Weather key removed'
						? 'Weather turned off'
						: l === 'Weather key added'
							? 'Weather set up'
							: l
			);
		return lines.length ? lines : [noChange];
	}

	// History in sentences, as Apple writes it: "Renamed Grandma to Granny", "Turned off video
	// sound" (with the account in brackets when it's one account's setting).
	function sentence(line: string): string {
		const named = /^(?:.*?: )?Name: (.*) → (.*)$/.exec(line);
		if (named && named[1] !== 'not set') return `Renamed ${named[1]} to ${named[2]}`;
		const onOff = /^(?:(.*?): )?([^:]+): (on|off) → (on|off)$/.exec(line);
		if (onOff) {
			const [, who, label, , to] = onOff;
			const what = label.charAt(0).toLowerCase() + label.slice(1);
			return `Turned ${to} ${what}${who ? ` (${who})` : ''}`;
		}
		// "Family: API key changed" → "Changed Family’s API key"; "Calendars changed" → "Changed calendars".
		const verb = /^(?:(.+?): )?(.+) (changed|added|removed)$/.exec(line);
		if (verb) {
			const [, who, label, did] = verb;
			const what = who ? label : label.charAt(0).toLowerCase() + label.slice(1);
			return `${did.charAt(0).toUpperCase()}${did.slice(1)} ${who ? `${who}’s ` : ''}${what}`;
		}
		return line;
	}

	// "2024‑01‑01" (non-breaking hyphens) → "1 Jan 2024"; "not set" stays as it is.
	function dayOf(value: string) {
		const iso = value.replace(/\u2011/g, '-').trim();
		const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
		if (!m) return value;
		return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString(undefined, {
			day: 'numeric',
			month: 'short',
			year: 'numeric'
		});
	}
	function range(from: string, until: string) {
		const f = from === 'not set' ? '' : dayOf(from);
		const u = until === 'not set' ? '' : dayOf(until);
		return f && u ? `${f} – ${u}` : f ? `since ${f}` : u ? `until ${u}` : 'any time';
	}
	/** "Family: Taken from: a → b" + "Family: Taken until: c → d" → "Family: taken any time
	 * (was 1 Jan – 30 Jun 2024)". A lone one keeps its own line. */
	function joinTaken(lines: string[]) {
		const re = /^(.*?)Taken (from|until): (.*) → (.*)$/;
		// "Taken" is one control that stores a day count or dates: when its own line is there, the
		// dates it set or cleared along with it say nothing more.
		const plain = new Set(
			lines.map((l) => /^(.*?)Taken: /.exec(l)?.[1]).filter((w): w is string => w !== undefined)
		);
		lines = lines.filter((l) => {
			const m = re.exec(l);
			return !m || !plain.has(m[1]);
		});
		const out: string[] = [];
		const seen: Record<string, number> = {};
		for (const line of lines) {
			const m = re.exec(line);
			if (!m) {
				out.push(line);
				continue;
			}
			const [, who, which, was, now] = m;
			const at = seen[who];
			if (at === undefined) {
				seen[who] = out.length;
				out.push(line);
				continue;
			}
			const other = re.exec(out[at])!;
			const [fromWas, fromNow, untilWas, untilNow] =
				which === 'until' ? [other[3], other[4], was, now] : [was, now, other[3], other[4]];
			const label = who ? `${who}photos taken` : 'Photos taken';
			out[at] = `${label} ${range(fromNow, untilNow)} (was ${range(fromWas, untilWas)})`;
		}
		return out;
	}

	// Rows grouped by the day of their newest save, as Time Machine and Notes group them.
	const dayLabel = (iso: string) => {
		const d = new Date(iso);
		const today = new Date();
		const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
		if (d.toDateString() === today.toDateString()) return 'Today';
		if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
		return d.toLocaleDateString(undefined, {
			weekday: 'long',
			day: 'numeric',
			month: 'long',
			...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' })
		});
	};
	const timeOf = (iso: string) =>
		new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
	let days = $derived.by(() => {
		const list = (showAll ? rows : rows.slice(0, 6)).map((row, index) => ({ row, index }));
		const out: { label: string; items: typeof list }[] = [];
		for (const item of list) {
			const label = dayLabel(item.row.latestUtc ?? item.row.savedAtUtc);
			if (out.at(-1)?.label === label) out.at(-1)!.items.push(item);
			else out.push({ label, items: [item] });
		}
		return out;
	});
</script>

<section aria-label="Recent changes" class="flex flex-col gap-7">
	{#if error}
		<PageCard title="Recent changes">
			<div class="flex min-h-11 items-center justify-between gap-2 py-2">
				<p class="text-[0.875rem]">{error}</p>
				<Btn size="small" variant="ghost" color="primary" onclick={load}>Try Again</Btn>
			</div>
		</PageCard>
	{:else if entries === null}
		<PageCard title="Recent changes">
			{#each [0, 1, 2] as i (i)}
				<div
					class="border-sep flex min-h-12 items-center border-t py-2 first:border-t-0"
					aria-busy="true"
				>
					<span class="bg-fill h-3 w-48 animate-pulse rounded"></span>
				</div>
			{/each}
		</PageCard>
	{:else if !rows.length}
		<PageCard
			title="Recent changes"
			footer="Each save is listed here, so you can go back to how things were."
		>
			<p class="text-label-2 flex min-h-11 items-center py-2 text-[0.9375rem] md:text-[0.875rem]">
				No changes yet
			</p>
		</PageCard>
	{:else}
		{#each days as day, d (day.label)}
			<PageCard
				title={day.label}
				footer={d === days.length - 1 && (showAll || rows.length <= 6)
					? 'Every save, newest first. Restoring never changes the admin password.'
					: undefined}
			>
				{#each day.items as { row, index } (row.version)}
					{@const when = savedAt(new Date(row.savedAtUtc).getTime())}
					{@const shownAt = row.latestUtc ?? row.savedAtUtc}
					{@const open = confirming === row.version}
					<div
						class="border-sep border-t outline-none first:border-t-0"
						data-history-row={index}
						tabindex="-1"
					>
						<!-- The whole row is the button (iOS: a row you tap); the newest is where you are. -->
						<button
							type="button"
							id={`history-${row.version}`}
							class="flex w-full items-start gap-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-default"
							disabled={index === 0 || busy !== null}
							aria-expanded={index === 0 ? undefined : open}
							aria-label={index === 0
								? undefined
								: `${row.lines[0]}, ${when}. Restore the settings from then`}
							onclick={() => (confirming = open ? null : row.version)}
						>
							<span class="min-w-0 flex-1 [overflow-wrap:anywhere]">
								<span class="block text-[0.9375rem] leading-snug md:text-[0.875rem]"
									>{row.lines[0]}</span
								>
								{#if row.lines.length > 1}
									<!-- The other changes by name (two at most), so nothing is hidden behind a count. -->
									<span class="text-label-2 block text-[0.8125rem]"
										>{row.lines.slice(1, 3).join(' · ')}{row.lines.length > 3
											? ` and ${row.lines.length - 3} more`
											: ''}</span
									>
								{/if}
							</span>
							<span
								class="text-label-2 flex shrink-0 items-center gap-1 text-[0.8125rem] tabular-nums"
							>
								{index === 0 ? 'Now' : timeOf(shownAt)}
								{#if index !== 0}<Glyph
										name="chevronRight"
										size={14}
										stroke={2}
										class="text-label-3"
									/>{/if}
							</span>
						</button>
					</div>
				{/each}
				{#if d === days.length - 1 && rows.length > 6 && !showAll}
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
			</PageCard>
		{/each}
	{/if}
</section>

{#if confirming !== null}
	{@const index = rows.findIndex((r) => r.version === confirming)}
	{@const row = rows[index]}
	{#if row}
		{@const when = savedAt(new Date(row.savedAtUtc).getTime())}
		<AlertDialog
			title={`Restore Settings from ${inSentence(when)}?`}
			message={restoreMessage(index)}
			buttons={[
				{ label: 'Cancel', role: 'cancel', preferred: true, onclick: () => (confirming = null) },
				{ label: 'Restore', onclick: () => restore(row) }
			]}
		/>
	{/if}
{/if}
