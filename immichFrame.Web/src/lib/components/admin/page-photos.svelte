<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
	import * as adminApi from '$lib/services/admin';
	import { accountDefaults, effective, memoriesOnly, showsMemories } from './admin-defaults';
	import {
		accountKey,
		accountLabel,
		albumGone,
		connectionOf,
		current as stillCurrent,
		formatCount,
		hasConnection,
		inRotation,
		isWebAddress,
		libraryFor,
		loadLibraries,
		monogramOf,
		refreshLibrary,
		refusal,
		serverAddress,
		signedInAs,
		UNREACHABLE,
		withScheme
	} from './admin-library.svelte';
	import { pairAccounts } from './admin-save-words';
	import { uniqueBy } from './item-ids';
	import { troubleOf, troubleWords } from './account-messages';
	import RemoveAccountAlert from './remove-account-alert.svelte';
	import AccountDetail, { type AccountStatus } from './account-detail.svelte';
	import AlertDialog from './alert-dialog.svelte';
	import Sheet from './sheet.svelte';
	import { openerOrTitle } from './focus-keep';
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
		/** Changes a saved account: the shell owns the settings and applies it. */
		oneditaccount: (index: number, patch: Partial<ServerAccountSettings>) => void;
		/** Why the last save of the open account was refused, without its name: shown at the
		 * field it's about. */
		saveError?: string | null;
		/** The last save was refused: an account whose connection changed since it was saved says
		 * that, not how its unsaved change connects (the frame still uses the saved one). */
		changeRefused?: boolean;
		/** The accounts as last saved (switching back from a key file restores the key). */
		savedAccounts?: ServerAccountSettings[];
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
		oneditaccount,
		saveError = null,
		changeRefused = false,
		savedAccounts = [],
		selected = $bindable(null),
		startNew = false,
		onstartednew,
		openIndex = null,
		onopened
	}: Props = $props();

	let accounts = $derived(settings.Accounts ?? []);
	// Each account's saved copy, matched by who it is, not by place: with an earlier account
	// removed and not saved yet, place i in the saved list is another account (and its key).
	let savedPair = $derived(pairAccounts(savedAccounts, accounts));
	// "immich.example.com" or "immich:2283", as people say it.
	const hostOf = (url: string | null | undefined) => {
		if (!url || !isWebAddress(url)) return url ?? '';
		try {
			return new URL(withScheme(url)).host;
		} catch {
			return url;
		}
	};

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
						note: res.data.note,
						for: checked
					}
				: // The server's own words when it refused the request (a value it can't take).
					{ testing: false, success: false, message: refusal(res), for: checked };
		} catch {
			return {
				testing: false,
				success: false,
				message: UNREACHABLE,
				for: checked
			};
		}
	}
	// Each check is numbered per account: an answer older than the latest one asked is dropped
	// (a slow first check mustn't overwrite the one after a fix).
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
	const latestCheck = new Map<number, number>();
	let checks = 0;
	async function test(i: number) {
		const account = settings.Accounts?.[i];
		if (!account) return;
		const id = accountKey(account);
		const n = ++checks;
		latestCheck.set(id, n);
		statuses[i] = { testing: true };
		const status = await check(account);
		if (latestCheck.get(id) !== n) return;
		// The account may have moved meanwhile (one before it removed).
		const at = (settings.Accounts ?? []).findIndex((a) => accountKey(a) === id);
		if (at >= 0) statuses[at] = status;
	}

	// The account whose removal is being confirmed.
	let confirmRemove: number | null = $state(null);
	// A new account lives in this draft until Add: Cancel (or Escape) leaves nothing behind.
	let draft = $state<ServerAccountSettings | null>(null);
	let draftStatus: AccountStatus | undefined = $state();
	let draftDetail: { focusKey: () => Promise<void> } | undefined = $state();
	let draftReady = $derived(
		isWebAddress(draft?.immichServerUrl) && !!(draft?.apiKey?.trim() || draft?.apiKeyFile?.trim())
	);
	function startNewAccount() {
		draft = {};
		draftStatus = undefined;
		// A check from an earlier sheet doesn't count: the same key is checked again.
		failedFor = verifiedFor = null;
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
	// the reason shows in the sheet, with Add Anyway under it (Immich may just be off), and the
	// button tries again.
	let verifying = $state(false);
	let verifiedFor: string | null = $state(null);
	let failedFor: string | null = $state(null);
	let draftFailed = $derived(draftReady && !!draft && failedFor === connectionOf(draft));
	// The new account's checks are numbered too: only the latest one's answer is shown.
	let draftChecks = 0;
	/** False when a later check (or closing the sheet) made this answer stale. */
	async function checkDraft(): Promise<boolean> {
		if (!draft) return false;
		const n = ++draftChecks;
		draftStatus = { testing: true };
		const status = await check(draft);
		if (n !== draftChecks || !draft) return false;
		draftStatus = status;
		return true;
	}
	async function addDraft(anyway = false) {
		if (!draft || !draftReady || verifying) return;
		const key = connectionOf(draft);
		if (verifiedFor !== key && !anyway) {
			verifying = true;
			const answered = await checkDraft();
			verifying = false;
			if (!answered || !draft) return;
			if (!draftStatus?.success) {
				failedFor = key;
				// Whatever started it (Add, Return in a field), focus goes to the key, said by why.
				await draftDetail?.focusKey();
				return;
			}
			verifiedFor = key;
		}
		const account = $state.snapshot(draft) as ServerAccountSettings;
		account.immichServerUrl = serverAddress(account.immichServerUrl ?? '');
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
		// Opening Photos asks again for an account that couldn't be reached a moment ago.
		loadLibraries(settings.Accounts ?? [], { retryFailed: true });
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
		untrack(async () => {
			onopened?.();
			if (accounts.length > 1) selected = i;
			// Check Account lands where it's put right: the list with the album that's gone, else the
			// server address.
			const gone = (list: 'albums' | 'excludedAlbums') =>
				albumGone(accounts[i], libraries[i], list);
			const place = gone('albums')
				? `#pick-albums-${i}`
				: gone('excludedAlbums')
					? `#pick-never-${i}`
					: `#account-${i}-connection input`;
			await tick();
			setTimeout(
				() => document.querySelector<HTMLElement>(place)?.focus({ preventScroll: false }),
				120
			);
		});
	});
	// Bumped by Try Again, so the counts are asked for again too.
	let retries = $state(0);
	// Lookups only: the shell loads each account's library when its connection is committed.
	let libraries = $derived(accounts.map((account) => libraryFor(account)));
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
	// Which accounts can't be reached. When that changes while the page is open (Immich stopped, or
	// it's back), the counts are asked for again, and a check that failed is made again.
	let outOfReach = $derived(accounts.map((_, i) => unreachable(i)).join());
	$effect(() => {
		void outOfReach;
		untrack(() =>
			statuses.forEach((status, i) => {
				if (!unreachable(i) && !status?.testing && status?.success === false) test(i);
			})
		);
	});
	// Why an account can't be read, as its page says it: the latest check's answer when it
	// failed, else what its library lookup said.
	const failure = (i: number) => {
		const status = stillCurrent(statuses[i], accounts[i]);
		return status && !status.testing && !status.success ? status.message : libraries[i]?.message;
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
	// Asked for once the choices settle (not per keystroke), and only with what changes the count:
	// a rename doesn't, and neither does an address that isn't a complete web address yet.
	const counted = (account: ServerAccountSettings) =>
		hasConnection(account) && isWebAddress(account.immichServerUrl) && !memoriesOnly(account);
	let countKey = $derived(
		JSON.stringify(accounts.map((account) => ({ ...account, name: undefined })))
	);
	$effect(() => {
		void retries;
		void outOfReach;
		const list: ServerAccountSettings[] = JSON.parse(countKey);
		// Only this run may write the counts: an older, slower answer must not overwrite a newer
		// one. Removed or disconnected accounts lose their old number at once.
		let current = true;
		const previous = untrack(() => matching);
		matching = list.map((account, i) => (counted(account) ? (previous[i] ?? null) : null));
		recounting = list.some(counted);
		const timer = setTimeout(async () => {
			await Promise.all(
				list.map(async (account, i) => {
					if (!counted(account)) return;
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
		}, 600);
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

	let rotation = $derived(inRotation(accounts, matching));

	const connectionUnsaved = (i: number) => {
		const saved = savedAccounts[savedPair[i]];
		return !saved || connectionOf(saved) !== connectionOf(accounts[i]);
	};

	function summary(account: ServerAccountSettings, i: number) {
		const library = libraries[i];
		if (!account.immichServerUrl) return 'No server yet';
		if (!hasConnection(account)) return 'No API key yet';
		if (changeRefused && connectionUnsaved(i)) return 'Change not saved';
		if (unreachable(i)) return troubleWords[troubleOf(failure(i), account.apiKeyFile)];
		if (albumGone(account, library)) return troubleWords.album;
		if (library?.state === 'error' && !library.albums)
			return library.message ?? 'Can’t reach Immich';
		const get = <K extends keyof ServerAccountSettings>(k: K) =>
			effective(account, accountDefaults, k);
		const some = (ids: readonly unknown[] | null | undefined, one: string, more: string) => {
			const n = uniqueBy(ids ?? [], String).length;
			return n > 0 && `${n} ${n === 1 ? one : more}`;
		};
		const parts = [
			get('showFavorites') && 'Favorites',
			get('showAssetsInAlbums') && 'All albums',
			showsMemories(account) && (memoriesOnly(account) ? 'Memories only' : 'Memories'),
			!get('showAssetsInAlbums') && some(account.albums, 'album', 'albums'),
			some(account.people, 'person', 'people'),
			some(account.tags, 'tag', 'tags')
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
		<p class="mt-4 text-[1.25rem] split:text-[20px] font-semibold">Show Your Immich Photos</p>
		<p
			class="text-label-2 mt-1 max-w-[24rem] text-[0.9375rem] split:text-[15px] mac:text-[13px] leading-snug"
		>
			Connect an Immich account, then choose which of its photos the frame shows.
		</p>
		<button
			type="button"
			id="photos-add-account"
			class="bg-accent mt-5 min-h-11 rounded-full px-6 text-[1.0625rem] split:text-[17px] mac:text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
			onclick={startNewAccount}>Add Immich Account…</button
		>
	</div>
{:else if !single && (selected === null || !accounts[selected])}
	<PageCard title="Accounts" footer={rotation ? `${rotation}.` : '\u00a0'}>
		{#each accounts as account, i (accountKey(account))}
			<button
				type="button"
				class="border-sep flex min-h-14 w-full items-center gap-3 border-t py-2 text-left first:border-t-0 focus-visible:outline-2 focus-visible:outline-primary"
				id="photos-account-{i}"
				onclick={() => (selected = i)}
			>
				<Monogram name={monogramOf(accountLabel(account, i, libraries[i]))} avatarOf={i} />
				<span class="min-w-0 flex-1">
					<span class="block truncate text-[0.9375rem] mac:text-[13px] split:text-[17px]"
						>{accountLabel(account, i, libraries[i])}</span
					>
					<span
						class="text-label-2 flex items-center gap-1.5 text-[0.8125rem] mac:text-[11px] split:text-[15px]"
						>{#if unreachable(i) || albumGone(account, libraries[i]) || (changeRefused && connectionUnsaved(i))}<span
								class="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ff3b30]"
							></span>{/if}<span class="min-w-0 truncate">{summary(account, i)}</span></span
					>
				</span>
				{#if matching[i] != null}
					<span
						class="text-label-2 text-[0.875rem] split:text-[15px] mac:text-[13px] tabular-nums transition-opacity {recounting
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
			class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] mac:text-[13px] text-primary first:border-t-0 split:text-[17px]"
			onclick={startNewAccount}
		>
			Add Immich Account…
		</button>
	</PageCard>
{:else}
	{@const i = single ? 0 : selected!}
	{@const signedIn = signedInAs(accounts[i], libraries[i])}
	<!-- Drilled in, the shell titles the page with the account's name and puts "‹ Photos" above
	     it; a single account sits under the Photos title. -->
	<!-- One identity, centred, as Internet Accounts shows an account: the picture, then where it
	     lives and what it adds (the connection problem, when there is one, is in the group below). -->
	<div class="flex flex-col items-center gap-1.5 text-center {single ? '' : '-mt-2'}">
		<Monogram
			name={monogramOf(accountLabel(accounts[i], i, libraries[i]))}
			size={64}
			avatarOf={i}
		/>
		{#if single}
			<p class="text-[1.0625rem] split:text-[17px] mac:text-[13px] font-semibold">
				{accountLabel(accounts[i], i, libraries[i])}
			</p>
		{/if}
		<!-- The caption lines sit together, as under an account in Internet Accounts. -->
		<div class="flex flex-col">
			{#if signedIn}
				<!-- Whose Immich account the key opens, when the account goes by another name here. -->
				<p class="text-label-2 text-[0.875rem] mac:text-[11px] leading-snug split:text-[15px]">
					{signedIn}
				</p>
			{/if}
			<p
				class="text-label-2 text-[0.875rem] mac:text-[11px] leading-snug transition-opacity split:text-[15px] {recounting &&
				matching[i] != null
					? 'opacity-40'
					: ''}"
				aria-live="polite"
				aria-busy={recounting}
			>
				{[
					hostOf(accounts[i].immichServerUrl),
					unreachable(i)
						? ''
						: (inRotation([accounts[i]], [matching[i]]) ?? summary(accounts[i], i))
				]
					.filter(Boolean)
					.join(' · ')}
			</p>
		</div>
	</div>
	{@const status = stillCurrent(statuses[i], accounts[i])}
	<!-- The account's server, key and name, edited in place: they save as you leave each field,
	     like every other setting. -->
	<section id="account-{i}-connection" data-setting="Server and key" class="flex flex-col gap-7">
		{#key `${version}-${i}`}
			<AccountDetail
				inline
				account={accounts[i]}
				otherNames={accounts.filter((_, j) => j !== i).map((a) => a.name ?? '')}
				index={i}
				onedit={(patch) => oneditaccount(i, patch)}
				{saveError}
				savedAccount={savedPair[i] >= 0 ? savedAccounts[savedPair[i]] : null}
				immichName={libraries[i]?.userName}
				{status}
				problem={unreachable(i)
					? status && !status.testing && !status.success
						? status.message
						: libraries[i]?.message
					: status && !status.testing && !status.success
						? status.message
						: null}
				ontest={() => {
					refreshLibrary(accounts[i]);
					retries++;
					test(i);
				}}
			/>
		{/key}
	</section>
	{#key `${version}-${i}`}
		<AccountPhotos
			account={accounts[i]}
			accountIndex={i}
			onedit={(patch) => oneditaccount(i, patch)}
		/>
	{/key}
	<PageCard>
		<button
			type="button"
			id="remove-account-{i}"
			class="flex min-h-11 w-full items-center py-2 text-left text-[0.9375rem] mac:text-[13px] text-[#d70015] split:text-[17px] dark:text-[#ff6961]"
			onclick={() => (confirmRemove = i)}
		>
			Remove Account…
		</button>
	</PageCard>
	{#if single}
		<PageCard>
			<button
				type="button"
				id="photos-add-account"
				class="flex min-h-11 w-full items-center py-2 text-left text-[0.9375rem] mac:text-[13px] text-primary split:text-[17px]"
				onclick={startNewAccount}
			>
				Add Immich Account…
			</button>
		</PageCard>
	{/if}
{/if}

{#if confirmRemove !== null && accounts[confirmRemove]}
	<RemoveAccountAlert
		label={accountLabel(accounts[confirmRemove], confirmRemove, libraries[confirmRemove])}
		oncancel={() => (confirmRemove = null)}
		onremove={() => {
			const i = confirmRemove!;
			confirmRemove = null;
			statuses = statuses.filter((_, j) => j !== i);
			selected = null;
			onremoveaccount(i);
		}}
	/>
{/if}

{#if draft}
	<Sheet
		title="Add Immich Account"
		returnFocusTo={() => openerOrTitle(document, 'photos-add-account')}
		onclose={closeDraft}
		confirm={{
			label: verifying ? 'Verifying…' : draftFailed ? 'Try Again' : 'Add',
			disabled: !draftReady,
			busy: verifying,
			onconfirm: addDraft
		}}
	>
		<AccountDetail
			bind:this={draftDetail}
			account={draft}
			otherNames={accounts.map((a) => a.name ?? '')}
			onedit={(patch) => draft && Object.assign(draft, patch)}
			testButton={false}
			status={stillCurrent(draftStatus, draft)}
			ontest={() => checkDraft()}
			onaddanyway={draftFailed ? () => addDraft(true) : undefined}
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
