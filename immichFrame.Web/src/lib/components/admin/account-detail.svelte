<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { ServerAccountSettings } from '$lib/immichFrameApi';
	import FieldRow from './field-row.svelte';
	import { commitConnection, isWebAddress, withScheme } from './admin-library.svelte';
	import { MAX_NAME, nameKey } from './admin-rules';
	import PageCard from './page-card.svelte';
	import Spinner from './spinner.svelte';

	export interface AccountStatus {
		testing: boolean;
		success?: boolean;
		message?: string;
		version?: string | null;
		/** The address and key it was checked with: edit either and the result no longer applies. */
		for?: string;
	}

	interface Props {
		account: ServerAccountSettings;
		/** The Immich user the key belongs to, suggested as the name. */
		immichName?: string | null;
		status: AccountStatus | undefined;
		/** Checks the connection again (on the account's own page). */
		ontest?: () => void;
		/** Adds a new account although it couldn't connect. */
		onaddanyway?: () => void;
		/** The other accounts' names, to flag a name that's already taken. */
		otherNames?: string[];
		/** On the account's own page, rather than a new account's sheet: the connection problem, when
		 * there is one, shows under the server and key with Try Again. */
		inline?: boolean;
		problem?: string | null;
	}

	let {
		account,
		immichName,
		status,
		ontest,
		onaddanyway,
		otherNames = [],
		inline = false,
		problem = null
	}: Props = $props();
	let nameTaken = $derived(
		!!nameKey(account.name) && otherNames.some((n) => nameKey(n) === nameKey(account.name))
	);
	// The field stops at the limit without a word: said once it's reached.
	let nameFull = $derived((account.name?.length ?? 0) >= MAX_NAME);
	// A new account's sheet starts in the address field, ready to type, as iOS does.
	$effect(() => {
		if (inline) return;
		const t = setTimeout(
			() => document.getElementById(`${uid}-server`)?.querySelector('input')?.focus(),
			80
		);
		return () => clearTimeout(t);
	});

	// Initial values only: the sheet is created fresh each time it opens.
	const initial = untrack(() => ({ key: account.apiKey, file: account.apiKeyFile }));
	let useFile = $state(!!initial.file && !initial.key);
	const hasSavedKey = !!initial.key;
	let editingKey = $state(!initial.key);
	let newKey = $state('');
	async function startReplace() {
		newKey = '';
		editingKey = true;
		await tick();
		document.querySelector<HTMLInputElement>(`[id="${uid}-newkey"] input`)?.focus();
	}
	function commitReplace() {
		if (!editingKey || !hasSavedKey) return;
		const key = newKey.trim();
		if (key) {
			account.apiKey = key;
			commitConnection(account);
		}
		newKey = '';
		editingKey = false;
	}
	function cancelReplace() {
		newKey = '';
		editingKey = false;
	}

	const uid = $props.id();
	let badAddress = $derived(
		!!account.immichServerUrl?.trim() && !isWebAddress(account.immichServerUrl)
	);
	// Switching between a key and a key file only changes which field shows: the account keeps
	// what it has until the other one is actually entered (then the old one is dropped).
	function setUseFile(value: boolean) {
		useFile = value;
	}
	function commitKeyFile(path: string) {
		const v = path.trim();
		account.apiKeyFile = v || null;
		if (v) account.apiKey = null;
		commitConnection(account);
	}
</script>

<!-- The header follows what's typed. An account being added has no initials to show until it
     has a name (the Immich user's, once tested), so it shows the person silhouette, as Contacts does. -->
<PageCard
	footer={inline
		? undefined
		: useFile
			? 'The file holds an Immich API key with read access to assets, albums, people, memories and tags. The path is on the ImmichFrame server, e.g. a Docker secret.'
			: 'Read access to assets, albums, people, memories and tags is enough. Create a key in Immich under Account Settings → API Keys.'}
>
	<FieldRow
		title="Server address"
		id="{uid}-server"
		placeholder="http://immich:2283"
		type="url"
		value={account.immichServerUrl}
		oninput={(v) => (account.immichServerUrl = v)}
		onchange={(v) => {
			account.immichServerUrl = withScheme(v);
			commitConnection(account);
		}}
		invalid={badAddress}
		describedby={badAddress ? `${uid}-address` : undefined}
	/>
	{#if badAddress}
		<!-- Right under the field it's about, in red, and read out with it. -->
		<p
			id="{uid}-address"
			class="pb-2.5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]"
			aria-live="polite"
		>
			A server address looks like http://immich:2283, with http:// or https:// at the start.
		</p>
	{/if}
	{#if useFile}
		<FieldRow
			title="Key file"
			truncate="middle"
			placeholder="/run/secrets/immich-api-key"
			value={account.apiKeyFile}
			oninput={(v) => {
				// A new account has nothing saved to keep: it takes the path as typed.
				if (!inline) account.apiKeyFile = v;
			}}
			onchange={commitKeyFile}
		/>
	{:else if hasSavedKey && !editingKey}
		<div class="border-sep flex min-h-11 items-center justify-between gap-4 border-t py-1">
			<span class="text-[0.9375rem] md:text-[0.875rem]">API key</span>
			<span class="flex items-center gap-3">
				<span class="text-label-2 text-[0.9375rem] md:text-[0.875rem]">Saved</span>
				<button
					type="button"
					class="if-hit text-[0.9375rem] text-primary md:text-[0.875rem]"
					onclick={startReplace}>Replace…</button
				>
			</span>
		</div>
	{:else if hasSavedKey}
		<!-- Replacing a saved key: an empty field for the new one (the old key is never shown or
		     edited). It changes once a new key is typed and the field is left or Return pressed;
		     Escape, Cancel or leaving it empty keeps the saved key. -->
		<!-- Keys bubble up from the field inside: the group only listens. -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			role="group"
			aria-label="Replace the API key"
			onkeydown={(e) => {
				if (e.key === 'Escape') {
					e.stopPropagation();
					cancelReplace();
				} else if (e.key === 'Enter') commitReplace();
			}}
			onfocusout={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commitReplace();
			}}
		>
			<FieldRow
				title="New API key"
				id="{uid}-newkey"
				type="password"
				autocomplete="off"
				placeholder="Paste the new key"
				value={newKey}
				oninput={(v) => (newKey = v)}
			/>
			<button
				type="button"
				class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] text-primary md:text-[0.875rem]"
				onmousedown={(e) => e.preventDefault()}
				onclick={cancelReplace}>Keep the Saved Key</button
			>
		</div>
	{:else}
		<FieldRow
			title="API key"
			type="password"
			placeholder="Required"
			value={account.apiKey}
			oninput={(v) => (account.apiKey = v)}
			onchange={(v) => {
				if (v.trim()) account.apiKeyFile = null;
				commitConnection(account);
			}}
		/>
	{/if}
	{#if !inline && status?.testing}
		<p
			class="border-sep text-label-2 flex min-h-11 items-center gap-2 border-t py-2 text-[0.875rem]"
			role="status"
		>
			<Spinner /> Verifying…
		</p>
	{:else if !inline && status && !status.success}
		<!-- Right under the address and key it's about, with the way round it. -->
		<div class="border-sep border-t py-2.5" role="alert">
			<p
				class="text-[0.875rem] leading-snug [overflow-wrap:anywhere] text-[#d70015] md:text-[0.8125rem] dark:text-[#ff6961]"
			>
				{status.message}
			</p>
			{#if onaddanyway}
				<button
					type="button"
					class="if-hit mt-2 text-[0.875rem] text-primary md:text-[0.8125rem]"
					onclick={onaddanyway}>Add Anyway</button
				>
			{/if}
		</div>
	{/if}
	{#if inline && problem}
		<!-- Why it can't connect, in secondary text with a red dot, and the way to try again. -->
		<div class="border-sep flex items-start gap-3 border-t py-2.5" role="status">
			<span class="mt-[0.45rem] h-1.5 w-1.5 shrink-0 rounded-full bg-[#ff3b30]"></span>
			<p
				class="text-label-2 min-w-0 flex-1 text-[0.875rem] leading-snug [overflow-wrap:anywhere] md:text-[0.8125rem]"
			>
				{problem}
			</p>
			<button
				type="button"
				id="edit-server-key"
				class="if-hit shrink-0 text-[0.875rem] text-primary md:text-[0.8125rem]"
				onclick={ontest}>Try Again</button
			>
		</div>
	{/if}
</PageCard>
<!-- The key file is for setups that keep secrets in files (Docker secrets): a quiet option under
     the group, not a row that reads like the main action. -->
<button
	type="button"
	class="if-hit -mt-4 self-start px-4 text-left text-[0.8125rem] text-primary md:-mt-5 md:text-[0.875rem]"
	onclick={() => setUseFile(!useFile)}
>
	{useFile ? 'Use an API key instead' : 'Use a key file instead'}
</button>

<!-- What's required first (where it comes from), then the optional name, in both the Add and the
     Edit sheet. -->
<PageCard footer="Only for this page, e.g. Family or Grandma. The frame never shows it.">
	<FieldRow
		title="Name"
		maxlength={MAX_NAME}
		placeholder={immichName || 'Optional'}
		value={account.name}
		oninput={(v) => (account.name = v.trim() ? v : null)}
		invalid={nameTaken}
		describedby={nameTaken || nameFull ? `${uid}-name` : undefined}
	/>
	{#if nameTaken}
		<p
			id="{uid}-name"
			class="pb-2.5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]"
			aria-live="polite"
		>
			Another account already has this name.
		</p>
	{:else if nameFull}
		<p id="{uid}-name" class="text-label-2 pb-2.5 text-[0.8125rem]" aria-live="polite">
			That’s the longest a name can be: {MAX_NAME} characters.
		</p>
	{/if}
</PageCard>
