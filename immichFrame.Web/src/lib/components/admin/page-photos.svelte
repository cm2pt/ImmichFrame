<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
	import * as adminApi from '$lib/services/admin';
	import { accountDefaults, effective } from './admin-defaults';
	import {
		accountLabel,
		connectionOf,
		current as stillCurrent,
		formatCount,
		hasConnection,
		isWebAddress,
		libraryFor,
		monogramOf,
		withScheme
	} from './admin-library.svelte';
	import AccountDetail, { type AccountStatus } from './account-detail.svelte';
	import AlertDialog from './alert-dialog.svelte';
	import Sheet from './sheet.svelte';
	import AccountPhotos from './account-photos.svelte';
	import Glyph from './glyph.svelte';
	import Monogram from './monogram.svelte';
	import PageCard from './page-card.svelte';

	interface Props {
		settings: ServerSettings;
		version: number;
		/** Appends a finished account (from the Add sheet). */
		onaddaccount: (account: ServerAccountSettings) => void;
		onremoveaccount: (index: number) => void;
		/** The account drilled into, or null for the list. The shell titles the page with it. */
		selected?: number | null;
		/** Opens the Add sheet straight away (the status card's "Add Account"). */
		startNew?: boolean;
		onstartednew?: () => void;
		/** Opens this account's Server and Key sheet straight away (the status card's Fix). */
		openIndex?: number | null;
		onopened?: () => void;
	}

	let {
		settings,
		version,
		onaddaccount,
		onremoveaccount,
		selected = $bindable(null),
		startNew = false,
		onstartednew,
		openIndex = null,
		onopened
	}: Props = $props();

	let accounts = $derived(settings.Accounts ?? []);

	// Each account's connection: checked once when the page opens, and again from its sheet.
	let statuses: AccountStatus[] = $state([]);
	async function check(account: ServerAccountSettings): Promise<AccountStatus> {
		const checked = connectionOf(account);
		try {
			const res = await adminApi.testAccount(JSON.parse(JSON.stringify(account)));
			return res.status === 200
				? {
						testing: false,
						success: !!res.data.success,
						message: res.data.message ?? '',
						version: res.data.version,
						for: checked
					}
				: { testing: false, success: false, message: 'The test request failed.', for: checked };
		} catch {
			return {
				testing: false,
				success: false,
				message: 'Couldn’t reach the ImmichFrame server.',
				for: checked
			};
		}
	}
	async function test(i: number) {
		const account = settings.Accounts?.[i];
		if (!account) return;
		statuses[i] = { testing: true };
		statuses[i] = await check(account);
	}

	// The account's Server and Key, in a sheet over the page.
	let openAccount: number | null = $state(null);
	// A new account lives in this draft until Add: Cancel (or Escape) leaves nothing behind.
	let draft = $state<ServerAccountSettings | null>(null);
	let draftStatus: AccountStatus | undefined = $state();
	let draftReady = $derived(
		isWebAddress(draft?.immichServerUrl) && !!(draft?.apiKey?.trim() || draft?.apiKeyFile?.trim())
	);
	function startNewAccount() {
		draft = {};
		draftStatus = undefined;
	}
	// Leaving a new account with something typed in asks first, as iOS does for a sheet with edits.
	let confirmDiscardDraft = $state(false);
	let draftTouched = $derived(
		!!(draft?.name || draft?.immichServerUrl || draft?.apiKey || draft?.apiKeyFile)
	);
	function closeDraft() {
		if (draftTouched) confirmDiscardDraft = true;
		else draft = null;
	}
	// Add checks the connection first, as Mail does: on success the account is added; on failure
	// the reason shows in the sheet and the button becomes Add Anyway (Immich may just be off).
	let verifying = $state(false);
	let verifiedFor: string | null = $state(null);
	let failedFor: string | null = $state(null);
	async function addDraft() {
		if (!draft || !draftReady || verifying) return;
		const key = connectionOf(draft);
		if (verifiedFor !== key && failedFor !== key) {
			verifying = true;
			draftStatus = { testing: true };
			draftStatus = await check(draft);
			verifying = false;
			if (!draft) return;
			if (!draftStatus.success) {
				failedFor = key;
				return;
			}
			verifiedFor = key;
		}
		const account = $state.snapshot(draft) as ServerAccountSettings;
		account.immichServerUrl = withScheme(account.immichServerUrl ?? '');
		const status = draftStatus;
		draft = null;
		onaddaccount(account);
		const index = (settings.Accounts?.length ?? 1) - 1;
		if (status) statuses[index] = status;
		// Choosing its photos is what comes next: go there (a second account makes a list).
		if ((settings.Accounts?.length ?? 0) > 1) selected = index;
	}

	onMount(() => {
		(settings.Accounts ?? []).forEach((account, i) => {
			if (hasConnection(account)) test(i);
		});
	});
	// The status card's Add Account and Check Account arrive while this page may already be on
	// screen: each opens its sheet once, then is cleared by the shell.
	$effect(() => {
		if (!startNew) return;
		untrack(() => {
			startNewAccount();
			onstartednew?.();
		});
	});
	$effect(() => {
		const i = openIndex;
		if (i === null || !settings.Accounts?.[i]) return;
		untrack(() => {
			openAccount = i;
			onopened?.();
		});
	});
	// "immich.example.com" or "immich:2283", as people say it.
	const hostOf = (url: string | null | undefined) => {
		if (!url || !isWebAddress(url)) return url ?? '';
		try {
			return new URL(withScheme(url)).host;
		} catch {
			return url;
		}
	};
	// Bumped by Try Again: libraryFor fetches again for an account whose last try failed.
	let retries = $state(0);
	let libraries = $derived.by(() => {
		void retries;
		return accounts.map((account) => libraryFor(account));
	});
	// Immich couldn't be reached at all (not just one part of it): say so plainly.
	const unreachable = (i: number) => {
		const library = libraries[i];
		return (
			hasConnection(accounts[i]) &&
			library?.state === 'error' &&
			!library.albums &&
			!library.people &&
			!library.tags
		);
	};
	// Several accounts: a list that drills into one, like a list in System Settings. A single
	// account has nothing to choose from, so its settings are the page itself, with no extra level.
	let single = $derived(accounts.length === 1);

	// The count the frame's own search draws from for each account's current choices,
	// refreshed shortly after each change.
	let matching: (number | null)[] = $state([]);
	// While a change is being counted the old number stays, dimmed, so it's clear a new one is
	// on its way (instead of a number that seems not to react).
	let recounting = $state(false);
	$effect(() => {
		void retries;
		const snapshot = JSON.stringify(accounts);
		const list: ServerAccountSettings[] = JSON.parse(snapshot);
		// Only this run may write the counts: an older, slower answer must not overwrite a newer
		// one. Removed or disconnected accounts lose their old number at once.
		let current = true;
		const previous = untrack(() => matching);
		matching = list.map((account, i) => (hasConnection(account) ? (previous[i] ?? null) : null));
		recounting = list.some(hasConnection);
		const timer = setTimeout(async () => {
			await Promise.all(
				list.map(async (account, i) => {
					if (!hasConnection(account)) return;
					let count: number | null = null;
					try {
						const res = await adminApi.countMatchingAssets(account);
						count = res.status === 200 ? (res.data.count ?? null) : null;
					} catch {
						count = null;
					}
					if (current) matching[i] = count;
				})
			);
			if (current) recounting = false;
		}, 500);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	});
	// Search can jump to an account's setting: open the first account if none is open.
	$effect(() => {
		const reveal = (e: Event) => {
			const title = (e as CustomEvent<string>).detail;
			if (selected === null && accounts.length > 1 && !['Accounts', 'Up next'].includes(title))
				selected = 0;
		};
		window.addEventListener('if-reveal', reveal);
		return () => window.removeEventListener('if-reveal', reveal);
	});

	let total = $derived(
		accounts.length && matching.length >= accounts.length && matching.every((n) => n != null)
			? matching.reduce<number>((sum, n) => sum + (n ?? 0), 0)
			: null
	);

	const memoriesOn = (account: ServerAccountSettings) =>
		!!effective(account, accountDefaults, 'showMemories');
	const inRotation = (n: number, memories: boolean) =>
		`${formatCount(n)} ${n === 1 ? 'photo' : 'photos'} in rotation${memories ? ', plus memories' : ''}.`;

	function summary(account: ServerAccountSettings, i: number) {
		const library = libraries[i];
		if (!hasConnection(account)) return 'No server or API key yet';
		if (unreachable(i)) return 'Not connected';
		if (library?.state === 'error' && !library.albums)
			return library.message ?? 'Can’t reach Immich.';
		const get = <K extends keyof ServerAccountSettings>(k: K) =>
			effective(account, accountDefaults, k);
		const parts = [
			get('showFavorites') && 'Favorites',
			get('showMemories') && 'Memories',
			(account.albums?.length ?? 0) > 0 &&
				`${account.albums!.length} album${account.albums!.length === 1 ? '' : 's'}`,
			(account.people?.length ?? 0) > 0 &&
				`${account.people!.length} ${account.people!.length === 1 ? 'person' : 'people'}`
		].filter(Boolean);
		return parts.length ? parts.join(', ') : 'The whole library';
	}
</script>

{#if accounts.length === 0}
	<!-- First run: one thing to do, as Apple TV setup asks one question at a time. -->
	<div class="bg-group rounded-group flex flex-col items-center px-6 py-10 text-center">
		<span
			class="flex h-16 w-16 items-center justify-center rounded-[16px] bg-[#0a84ff] text-white shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.12)]"
			aria-hidden="true"><Glyph name="images" size={34} stroke={1.8} /></span
		>
		<p class="mt-4 text-[1.25rem] font-semibold">Show Your Immich Photos</p>
		<p class="text-label-2 mt-1 max-w-[24rem] text-[0.9375rem] leading-snug">
			Connect an Immich account, then choose which of its photos the frame shows.
		</p>
		<button
			type="button"
			id="photos-add-account"
			class="mt-5 min-h-11 rounded-full bg-[var(--if-accent-fill)] px-6 text-[1.0625rem] font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
			onclick={startNewAccount}>Add Account</button
		>
	</div>
{:else if !single && (selected === null || !accounts[selected])}
	<PageCard
		title="Accounts"
		footer={total != null ? inRotation(total, accounts.some(memoriesOn)) : undefined}
	>
		{#each accounts as account, i (i)}
			<button
				type="button"
				class="border-sep flex min-h-14 w-full items-center gap-3 border-t py-2 text-left first:border-t-0 focus-visible:outline-2 focus-visible:outline-primary"
				id="photos-account-{i}"
				onclick={() => (selected = i)}
			>
				<Monogram name={monogramOf(accountLabel(account, i, libraries[i]))} avatarOf={i} />
				<span class="min-w-0 flex-1">
					<span class="block truncate text-[0.9375rem] md:text-[0.875rem]"
						>{accountLabel(account, i, libraries[i])}</span
					>
					<span
						class="text-label-2 flex items-center gap-1.5 truncate text-[0.8125rem] md:text-[0.75rem]"
						>{#if unreachable(i)}<span class="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ff3b30]"
							></span>{/if}{summary(account, i)}</span
					>
				</span>
				{#if matching[i] != null}
					<span
						class="text-label-2 text-[0.875rem] tabular-nums transition-opacity {recounting
							? 'opacity-40'
							: ''}"
						title="Photos these choices match, not counting memories"
						>{formatCount(matching[i])}</span
					>
				{/if}
				<span class="text-label-3"><Glyph name="chevronRight" size={16} stroke={2} /></span>
			</button>
		{/each}
		<button
			type="button"
			id="photos-add-account"
			class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] text-primary first:border-t-0 md:text-[0.875rem]"
			onclick={startNewAccount}
		>
			Add Immich Account…
		</button>
	</PageCard>
{:else}
	{@const i = single ? 0 : selected!}
	<!-- Drilled in, the shell titles the page with the account's name and puts "‹ Photos" above
	     it; a single account sits under the Photos title. -->
	<div class="flex items-center gap-3 {single ? '' : '-mt-3'}">
		<Monogram
			name={monogramOf(accountLabel(accounts[i], i, libraries[i]))}
			size={36}
			avatarOf={i}
		/>
		<div class="min-w-0">
			{#if single}
				<p class="text-[0.9375rem] font-medium">{accountLabel(accounts[i], i, libraries[i])}</p>
			{/if}
			<p
				class="text-label-2 transition-opacity {single
					? 'text-[0.8125rem]'
					: 'text-[0.9375rem]'} {recounting && matching[i] != null ? 'opacity-40' : ''}"
				aria-live="polite"
				aria-busy={recounting}
			>
				{matching[i] != null
					? inRotation(matching[i]!, memoriesOn(accounts[i]))
					: summary(accounts[i], i)}
			</p>
		</div>
	</div>
	{@const status = stillCurrent(statuses[i], accounts[i])}
	<!-- The connection, once: its row opens the server and key; while Immich can't be reached the
	     reason and Try Again sit under it, before the settings that can't load. -->
	<PageCard title="Connection">
		<button
			type="button"
			id="account-row-{i}"
			data-setting="Server and key"
			class="flex min-h-11 w-full items-center gap-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
			onclick={() => (openAccount = i)}
		>
			<span class="min-w-0 flex-1 text-[0.9375rem] md:text-[0.875rem]">Server and key</span>
			<span
				class="text-label-2 flex min-w-0 items-center gap-1.5 truncate text-[0.9375rem] md:text-[0.875rem]"
			>
				{#if status?.success && !unreachable(i)}
					<span class="h-1.5 w-1.5 shrink-0 rounded-full bg-[#30d158]"></span>
				{:else if unreachable(i) || (status && !status.testing)}
					<span class="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ff3b30]"></span>
				{/if}
				<span class="truncate">{hostOf(accounts[i].immichServerUrl) || 'Not set'}</span>
			</span>
			<span class="text-label-3"><Glyph name="chevronRight" size={16} stroke={2} /></span>
		</button>
		{#if unreachable(i)}
			<div class="border-sep flex items-start gap-3 border-t py-2.5" role="status">
				<p
					class="min-w-0 flex-1 text-[0.875rem] leading-snug [overflow-wrap:anywhere] md:text-[0.8125rem]"
				>
					<span class="font-medium">Can’t connect.</span>
					<span class="text-label-2">{libraries[i]?.message}</span>
				</p>
				<button
					type="button"
					id="edit-server-key"
					class="if-hit shrink-0 text-[0.875rem] text-primary md:text-[0.8125rem]"
					onclick={() => {
						libraryFor(accounts[i], true);
						retries++;
						test(i);
					}}>Try Again</button
				>
			</div>
		{/if}
	</PageCard>
	{#key `${version}-${i}`}
		<AccountPhotos account={accounts[i]} accountIndex={i} />
	{/key}
	{#if single}
		<PageCard>
			<button
				type="button"
				id="photos-add-account"
				class="flex min-h-11 w-full items-center py-2 text-left text-[0.9375rem] text-primary md:text-[0.875rem]"
				onclick={startNewAccount}
			>
				Add Another Immich Account…
			</button>
		</PageCard>
	{/if}
{/if}

{#if openAccount !== null && accounts[openAccount]}
	{#key `${version}-${openAccount}`}
		<Sheet
			title={accountLabel(accounts[openAccount], openAccount, libraries[openAccount])}
			returnFocusTo={`account-row-${openAccount}`}
			hideTitle
			onclose={() => (openAccount = null)}
		>
			<AccountDetail
				account={accounts[openAccount]}
				otherNames={accounts.filter((_, j) => j !== openAccount).map((a) => a.name ?? '')}
				name={accountLabel(accounts[openAccount], openAccount, libraries[openAccount])}
				index={openAccount}
				immichName={libraries[openAccount]?.userName}
				status={stillCurrent(statuses[openAccount], accounts[openAccount])}
				ontest={() => openAccount !== null && test(openAccount)}
				onremove={() => {
					const i = openAccount!;
					openAccount = null;
					statuses = statuses.filter((_, j) => j !== i);
					selected = null;
					onremoveaccount(i);
				}}
			/>
		</Sheet>
	{/key}
{/if}

{#if draft}
	<Sheet
		title="New Account"
		returnFocusTo="photos-add-account"
		onclose={closeDraft}
		confirm={{
			label: verifying
				? 'Verifying…'
				: draft && failedFor === connectionOf(draft)
					? 'Add Anyway'
					: 'Add',
			disabled: !draftReady || verifying,
			onconfirm: addDraft
		}}
	>
		<AccountDetail
			account={draft}
			otherNames={accounts.map((a) => a.name ?? '')}
			name="New Account"
			testButton={false}
			status={stillCurrent(draftStatus, draft)}
			ontest={async () => {
				if (!draft) return;
				draftStatus = { testing: true };
				draftStatus = await check(draft);
			}}
		/>
	</Sheet>
	{#if confirmDiscardDraft}
		<AlertDialog
			title="Discard this account?"
			message="What you’ve entered won’t be kept."
			buttons={[
				{
					label: 'Keep Editing',
					role: 'cancel',
					preferred: true,
					onclick: () => (confirmDiscardDraft = false)
				},
				{
					label: 'Discard',
					role: 'destructive',
					onclick: () => {
						confirmDiscardDraft = false;
						draft = null;
					}
				}
			]}
		/>
	{/if}
{/if}
