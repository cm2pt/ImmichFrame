<script lang="ts">
	import { slide } from 'svelte/transition';
	import { onMount, tick } from 'svelte';
	import type { RejectedScreenDto, ScreenDto } from '$lib/immichFrameApi';
	import * as adminApi from '$lib/services/admin';
	import AddScreen from './add-screen.svelte';
	import AlertDialog from './alert-dialog.svelte';
	import { describeDevice, relativeTime } from './admin-format';
	import { cleanName, MAX_NAME } from './admin-rules';
	import Btn from './btn.svelte';
	import Glyph from './glyph.svelte';
	import type { GlyphName } from './glyphs';
	import PageCard from './page-card.svelte';
	import RowMenu from './row-menu.svelte';

	interface Props {
		secret: string | null | undefined;
		ongotoaccess: () => void;
		onscreens?: (screens: ScreenDto[]) => void;
	}

	let { secret, ongotoaccess, onscreens }: Props = $props();

	let screens: ScreenDto[] | null = $state(null);
	// Screens turned away for a wrong or missing secret; a hint, so a failed load just hides it.
	let rejected: RejectedScreenDto[] = $state([]);
	let error = $state('');
	let renaming: string | null = $state(null);
	let renameValue = $state('');
	let confirmForget: ScreenDto | null = $state(null);
	let now = $state(Date.now());
	// The screen that just connected, shown with a green confirmation for a few seconds.
	let connected: string | null = $state(null);

	async function load() {
		error = '';
		try {
			const [res, turnedAway] = await Promise.all([
				adminApi.getScreens(),
				adminApi.getRejectedScreens().catch(() => null)
			]);
			if (res.status !== 200) throw new Error();
			// A screen that wasn't here a moment ago: say so, as setup says "Connected".
			if (screens !== null) {
				const before = new Set(screens.map((x) => x.clientIdentifier));
				const added = res.data.find((x) => !before.has(x.clientIdentifier));
				if (added) {
					connected = added.clientIdentifier ?? null;
					setTimeout(() => (connected = null), 8_000);
				}
			}
			screens = res.data;
			onscreens?.(res.data);
			rejected = turnedAway?.status === 200 ? turnedAway.data : [];
		} catch {
			error = 'Couldn’t load the screens.';
		} finally {
			now = Date.now();
		}
	}

	// A screen is likely to connect for a few minutes after Add a Screen was last used.
	let expectingUntil = 0;

	onMount(() => {
		load();
		const timer = setInterval(load, 30_000);
		// Every few seconds while there's no screen yet, or one is being set up, so a new one
		// appears while you watch.
		const fast = setInterval(() => {
			if (document.hidden) return;
			if (screens?.length === 0 || Date.now() < expectingUntil) load();
		}, 4_000);
		return () => {
			clearInterval(timer);
			clearInterval(fast);
		};
	});

	// What went wrong with the last rename or forget, shown under the list.
	let actionError = $state('');
	// After renaming (or not), focus goes back to the row's ⋯ button.
	async function endRename(id: string) {
		renaming = null;
		renameError = '';
		await tick();
		document.getElementById(`screen-menu-${id}`)?.focus();
	}
	// A name the server refused (another screen's, or "Unnamed …"): said under the field, which
	// stays open with what was typed, selected, to correct.
	let renameError = $state('');
	async function rename(screen: ScreenDto) {
		const id = screen.clientIdentifier!;
		actionError = '';
		renameError = '';
		try {
			const res = await adminApi.renameScreen(id, cleanName(renameValue) || null);
			if (res.status === 409) {
				renameError = res.data.detail ?? 'Another screen has that name.';
				await tick();
				document.querySelector<HTMLInputElement>(`#rename-${CSS.escape(id)}`)?.select();
				return;
			}
			if (res.status >= 400) throw new Error();
		} catch {
			actionError = `Couldn’t rename ${screenName(screen)}. Try again.`;
		}
		await load();
		await endRename(id);
	}
	// At most MAX_NAME characters, cut between whole characters (a pasted emoji never ends half-way).
	function capName(value: string) {
		if (value.length <= MAX_NAME) return value;
		let out = '';
		for (const { segment } of new Intl.Segmenter().segment(value)) {
			if (out.length + segment.length > MAX_NAME) break;
			out += segment;
		}
		return out;
	}
	function focusOnMount(node: HTMLInputElement) {
		requestAnimationFrame(() => node.select());
	}

	async function dismiss(screen: RejectedScreenDto) {
		rejected = rejected.filter((r) => r.clientIdentifier !== screen.clientIdentifier);
		await adminApi.dismissRejectedScreen(screen.clientIdentifier!);
	}

	function showHow() {
		const target = document.querySelector<HTMLElement>('section[aria-label="Add a screen"]');
		target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
	}

	// The row being forgotten, and where it was. Once it's gone (with the button that had focus),
	// focus goes to the screen that took its place, else the one above, else the page title.
	let forgetting = { id: '', index: 0 };
	function askForget(screen: ScreenDto) {
		const id = screen.clientIdentifier!;
		forgetting = { id, index: (screens ?? []).findIndex((s) => s.clientIdentifier === id) };
		confirmForget = screen;
	}
	function afterForget(): HTMLElement | null | undefined {
		const menus = [...document.querySelectorAll<HTMLElement>('[id^="screen-menu-"]')];
		return (
			document.getElementById(`screen-menu-${forgetting.id}`) ??
			menus[Math.min(forgetting.index, menus.length - 1)] ??
			[...document.querySelectorAll<HTMLElement>('[data-page-title]')].find(
				(el) => el.getClientRects().length > 0
			)
		);
	}

	async function forget(screen: ScreenDto) {
		confirmForget = null;
		actionError = '';
		try {
			const res = await adminApi.forgetScreen(screen.clientIdentifier!);
			if (res.status >= 400) throw new Error();
		} catch {
			actionError = `Couldn’t forget ${screenName(screen)}. Try again.`;
		}
		await load();
		await tick();
		// Does nothing while the alert is still fading out (the page is inert): it does the same then.
		afterForget()?.focus();
	}

	const tiles: Record<string, { glyph: GlyphName; color: string }> = {
		tv: { glyph: 'tv', color: '#8e8e93' },
		tablet: { glyph: 'tablet', color: '#8e8e93' },
		phone: { glyph: 'smartphone', color: '#8e8e93' },
		desktop: { glyph: 'monitor', color: '#8e8e93' }
	};
	// Says why each was turned away: a wrong secret, or none at all.
	let turnedAwayNote = $derived.by(() => {
		const one = rejected.length === 1;
		const wrong = rejected.filter((r) => r.sentSecret).length;
		const why =
			wrong === rejected.length
				? `${one ? 'This screen asks' : 'These screens ask'} for photos with a secret that doesn’t match the frame’s.`
				: wrong === 0
					? `${one ? 'This screen asks' : 'These screens ask'} for photos without the frame’s secret.`
					: 'These screens ask for photos without the frame’s secret or with an old one.';
		return `${why} Open the frame on ${one ? 'it' : 'them'} again with the current secret.`;
	});
	// A screen without a name is called by what it is ("Unnamed iPad"), never by its raw ID; a
	// second unnamed iPad is "Unnamed iPad 2", numbered by when each was first seen, so the
	// numbers don't move as screens come and go.
	const unnamedNumbers = $derived.by(() => {
		const numbers: Record<string, number> = {};
		const counts: Record<string, number> = {};
		const first = (s: ScreenDto | RejectedScreenDto) =>
			('firstSeenUtc' in s ? s.firstSeenUtc : 'firstRejectedUtc' in s ? s.firstRejectedUtc : '') ??
			'';
		const all = [...(screens ?? []), ...rejected];
		const unnamed = all
			.filter((s, i) => all.findIndex((t) => t.clientIdentifier === s.clientIdentifier) === i)
			.filter((s) => !s.name?.trim())
			.sort((a, b) => first(a).localeCompare(first(b)));
		for (const screen of unnamed) {
			const kind = describeDevice(screen.userAgent).label;
			counts[kind] = (counts[kind] ?? 0) + 1;
			numbers[screen.clientIdentifier ?? ''] = counts[kind];
		}
		return numbers;
	});
	// Where the screen asks from ("192.168.1.40"), so two unnamed iPads can be told apart.
	const addressOf = (screen: ScreenDto) => {
		const address = screen.remoteAddress?.replace(/^::ffff:/, '') ?? '';
		// The frame's own computer asks from the loopback address.
		return /^(::1|127\.\d+\.\d+\.\d+)$/.test(address) ? 'This computer' : address;
	};
	const screenName = (screen: ScreenDto) => {
		if (screen.name?.trim()) return screen.name.trim();
		const n = unnamedNumbers[screen.clientIdentifier ?? ''] ?? 1;
		return `Unnamed ${describeDevice(screen.userAgent).label}${n > 1 ? ` ${n}` : ''}`;
	};
</script>

{#if rejected.length}
	<PageCard title="Turned away" footer={turnedAwayNote}>
		{#each rejected as screen (screen.clientIdentifier)}
			{@const device = describeDevice(screen.userAgent)}
			{@const tries = screen.attempts ?? 1}
			<div class="border-sep flex min-h-14 items-center gap-3 border-t py-2 first:border-t-0">
				<span
					class="flex h-[29px] w-[29px] shrink-0 items-center justify-center rounded-[7px] bg-[#ff9f0a] text-white"
				>
					<Glyph name="triangleAlert" size={17} stroke={2} />
				</span>
				<div class="min-w-0 flex-1">
					<p class="truncate text-[0.9375rem] md:text-[0.875rem]">
						{screenName(screen)}
					</p>
					<p class="text-label-2 text-[0.8125rem] md:text-[0.75rem]">
						{[
							device.label,
							screen.sentSecret ? 'Wrong secret' : 'No secret',
							`${tries} ${tries === 1 ? 'try' : 'tries'}, last ${relativeTime(new Date(screen.lastRejectedUtc!).getTime(), now)}`
						].join(' · ')}
					</p>
				</div>
				<RowMenu
					id={`rejected-menu-${screen.clientIdentifier}`}
					label="Actions for {screenName(screen)}"
					items={[
						{ label: 'Show How to Add It', onselect: showHow },
						{ label: 'Dismiss', onselect: () => dismiss(screen) }
					]}
				/>
			</div>
		{/each}
	</PageCard>
{/if}

<PageCard
	footer={screens?.length
		? `Updated ${relativeTime(now)}. A screen shows up after it first opens the frame.`
		: undefined}
>
	{#if actionError}
		<p
			class="border-sep border-b py-2.5 text-[0.875rem] text-[#d70015] dark:text-[#ff6961]"
			role="alert"
		>
			{actionError}
		</p>
	{/if}
	{#if error}
		<div class="flex min-h-11 items-center justify-between gap-3 py-2">
			<p class="text-[0.875rem]">{error}</p>
			<Btn variant="ghost" color="primary" size="small" onclick={load}>Try Again</Btn>
		</div>
	{:else if screens === null}
		{#each [0, 1] as i (i)}
			<div
				class="border-sep flex min-h-14 items-center gap-3 border-t py-2 first:border-t-0"
				aria-busy="true"
			>
				<span class="bg-fill h-[29px] w-[29px] animate-pulse rounded-[7px]"></span>
				<span class="bg-fill h-3 w-40 animate-pulse rounded"></span>
			</div>
		{/each}
	{:else if screens.length === 0}
		<!-- What's expected; the waiting itself shows with the steps below. -->
		<div class="flex flex-col items-center px-4 py-8 text-center">
			<span class="text-label-3"><Glyph name="tv" size={44} stroke={1.5} /></span>
			<p class="mt-3 text-[1.0625rem] font-semibold">No screens yet</p>
			<p class="text-label-2 mt-1 max-w-[22rem] text-[0.875rem] leading-snug">
				Choose a device below and follow its steps. It appears here as soon as it opens the frame.
			</p>
		</div>
	{:else}
		{#if connected && screens.some((x) => x.clientIdentifier === connected)}
			{@const fresh = screens.find((x) => x.clientIdentifier === connected)!}
			<p
				class="flex items-center gap-2 border-b border-sep py-2.5 text-[0.9375rem] font-medium md:text-[0.875rem]"
				role="status"
				transition:slide={{ duration: 200 }}
			>
				<span class="text-[#30d158]"><Glyph name="circleCheck" size={18} stroke={2} /></span>
				{screenName(fresh)} connected
			</p>
		{/if}
		{#each screens as screen (screen.clientIdentifier)}
			{@const device = describeDevice(screen.userAgent)}
			{@const seen = new Date(screen.lastSeenUtc!).getTime()}
			{@const live = now - seen < 3 * 60_000}
			{@const look = tiles[device.kind] ?? tiles.desktop}
			<div class="border-sep border-t py-2 first:border-t-0">
				<div class="flex min-h-11 items-center gap-3">
					<span
						class="flex h-[29px] w-[29px] shrink-0 items-center justify-center rounded-[7px] text-white"
						style="background:{look.color}"
					>
						<Glyph name={look.glyph} size={17} stroke={2} />
					</span>
					<div class="min-w-0 flex-1">
						{#if renaming === screen.clientIdentifier}
							<!-- The field takes the whole line on a narrow screen, with Save and Cancel under it. -->
							<form
								class="flex flex-wrap items-center gap-2"
								onsubmit={(e) => {
									e.preventDefault();
									rename(screen);
								}}
							>
								<!-- Starts selected; Escape cancels, as a text field in a list does. -->
								<input
									id="rename-{screen.clientIdentifier}"
									use:focusOnMount
									value={renameValue}
									oninput={(e) => {
										renameValue = capName(e.currentTarget.value);
										if (e.currentTarget.value !== renameValue) e.currentTarget.value = renameValue;
										renameError = '';
									}}
									aria-label="Screen name"
									aria-invalid={!!renameError}
									aria-describedby={renameError
										? `rename-error-${screen.clientIdentifier}`
										: undefined}
									placeholder={screenName(screen)}
									class="bg-fill h-8 min-w-0 flex-[1_1_100%] sm:flex-[1_1_12rem] rounded-[7px] px-2.5 text-[0.9375rem] outline-none focus-visible:outline-2 focus-visible:outline-primary md:h-7 md:text-[0.875rem]"
									onkeydown={(e) => {
										if (e.key === 'Escape') {
											e.preventDefault();
											endRename(screen.clientIdentifier!);
										}
									}}
								/>
								<span class="ml-auto flex gap-2">
									<Btn
										variant="ghost"
										color="primary"
										size="small"
										onclick={() => endRename(screen.clientIdentifier!)}>Cancel</Btn
									>
									<Btn type="submit" size="small">Save</Btn>
								</span>
								{#if renameError}
									<p
										id="rename-error-{screen.clientIdentifier}"
										class="basis-full text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]"
										role="alert"
									>
										{renameError}
									</p>
								{:else if renameValue.length >= MAX_NAME}
									<p class="text-label-2 basis-full text-[0.8125rem]" aria-live="polite">
										That’s the longest a name can be: {MAX_NAME} characters.
									</p>
								{/if}
							</form>
						{:else}
							<!-- Wraps rather than cutting off: the number that tells two unnamed tablets apart
							     is at the end. -->
							<p class="text-[0.9375rem] [overflow-wrap:anywhere] md:text-[0.875rem]">
								{screenName(screen)}
							</p>
							<p class="text-label-2 flex items-start gap-1.5 text-[0.8125rem] md:text-[0.75rem]">
								<span
									class="mt-[0.4rem] h-1.5 w-1.5 shrink-0 rounded-full {live
										? 'bg-[#30d158]'
										: 'bg-[#ff9f0a]'}"
								></span>
								<!-- The line wraps at the spaces before each "·", and a no-break space ties each "·" to what
								     follows, so a wrapped line never ends in one; a long address can break anywhere. -->
								<span class="min-w-0 [overflow-wrap:anywhere]"
									>{device.label}{addressOf(screen)
										? ` ·\u00a0${addressOf(screen)}`
										: ''}{` ·\u00a0${live ? 'Online' : `Last seen ${relativeTime(seen, now)}`}`}</span
								>
							</p>
						{/if}
					</div>
					{#if renaming !== screen.clientIdentifier}
						<RowMenu
							id={`screen-menu-${screen.clientIdentifier}`}
							label="Actions for {screenName(screen)}"
							items={[
								{
									label: 'Rename…',
									onselect: () => {
										renaming = screen.clientIdentifier!;
										renameValue = screen.name ?? '';
									}
								},
								{
									label: 'Forget…',
									destructive: true,
									onselect: () => askForget(screen)
								}
							]}
						/>
					{/if}
				</div>
			</div>
		{/each}
	{/if}
</PageCard>

<AddScreen
	{secret}
	{ongotoaccess}
	waiting={screens !== null && screens.length === 0}
	onused={() => (expectingUntil = Date.now() + 5 * 60_000)}
/>

{#if confirmForget}
	{@const screen = confirmForget}
	<AlertDialog
		title={`Forget “${screenName(screen)}”?`}
		message="It’s listed again the next time it opens the frame, but a name you gave it here is gone."
		returnFocusTo={afterForget}
		buttons={[
			{ label: 'Cancel', role: 'cancel', preferred: true, onclick: () => (confirmForget = null) },
			{ label: 'Forget', role: 'destructive', onclick: () => forget(screen) }
		]}
	/>
{/if}
