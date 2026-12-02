<script lang="ts">
	import { untrack } from 'svelte';
	import type { ServerAccountSettings } from '$lib/immichFrameApi';
	import FieldRow from './field-row.svelte';
	import InlineConfirm from './inline-confirm.svelte';
	import Monogram from './monogram.svelte';
	import { isWebAddress, monogramOf, withScheme } from './admin-library.svelte';
	import { cleanName, nameKey } from './admin-rules';
	import PageCard from './page-card.svelte';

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
		name: string;
		/** Its place in the saved settings, for the Immich profile picture. */
		index?: number | null;
		/** The Immich user the key belongs to, suggested as the name. */
		immichName?: string | null;
		status: AccountStatus | undefined;
		ontest: () => void;
		/** Absent for an account being added: there's nothing to remove yet. */
		onremove?: () => void;
		/** The other accounts' names, to flag a name that's already taken. */
		otherNames?: string[];
		/** False for a new account: its Add checks the connection, so there's no Test button. */
		testButton?: boolean;
		/** On the account's own page: no header, no Test or Remove (the page has them), and the
		 * connection problem, when there is one, under the server and key with Try Again. */
		inline?: boolean;
		problem?: string | null;
	}

	let {
		account,
		name,
		index = null,
		immichName,
		status,
		ontest,
		onremove,
		otherNames = [],
		testButton = true,
		inline = false,
		problem = null
	}: Props = $props();
	let nameTaken = $derived(
		!!nameKey(account.name) && otherNames.some((n) => nameKey(n) === nameKey(account.name))
	);
	// A new account's sheet starts in the address field, ready to type, as iOS does.
	$effect(() => {
		if (onremove || inline) return;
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
	let confirmRemove = $state(false);

	const uid = $props.id();
	let badAddress = $derived(
		!!account.immichServerUrl?.trim() && !isWebAddress(account.immichServerUrl)
	);
	// Something to test: a web address and a key (typed, saved, or a key file).
	let canTest = $derived(
		isWebAddress(account.immichServerUrl) && !!(account.apiKey || account.apiKeyFile)
	);

	function setUseFile(value: boolean) {
		useFile = value;
		if (value) account.apiKey = null;
		else account.apiKeyFile = null;
	}
</script>

<!-- The header follows what's typed. An account being added has no initials to show until it
     has a name (the Immich user's, once tested), so it shows the person silhouette, as Contacts does. -->
{#if !inline}<div class="flex flex-col items-center gap-2 pt-1 text-center">
		<Monogram
			name={cleanName(account.name) || immichName || (onremove ? monogramOf(name) : '')}
			size={56}
			avatarOf={index}
		/>
		{#if onremove || cleanName(account.name) || immichName}
			<!-- The sheet's title (its nav bar hides it, as a contact card does), so it's a heading. -->
			<h2 class="max-w-full text-[1.0625rem] font-semibold [overflow-wrap:anywhere]">
				<!-- A new account's sheet is already titled "New Account": a name shows here once typed. -->
				{onremove ? name : cleanName(account.name) || immichName || ''}
			</h2>
		{/if}
		{#if status}
			<p class="text-label-2 flex items-center gap-1.5 text-[0.8125rem]">
				{#if status?.testing}
					Checking…
				{:else if status?.success}
					<span class="h-1.5 w-1.5 rounded-full bg-[#30d158]"></span> Connected&nbsp;·&ensp;Immich {status.version}
				{:else if status}
					<span class="h-1.5 w-1.5 rounded-full bg-[#ff3b30]"></span> Not connected
				{/if}
			</p>
		{/if}
	</div>
{/if}

<PageCard>
	<FieldRow
		title="Server address"
		id="{uid}-server"
		placeholder="http://immich:2283"
		type="url"
		value={account.immichServerUrl}
		oninput={(v) => (account.immichServerUrl = v)}
		onchange={(v) => (account.immichServerUrl = withScheme(v))}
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
			oninput={(v) => (account.apiKeyFile = v)}
		/>
	{:else if hasSavedKey && !editingKey}
		<div class="border-sep flex min-h-11 items-center justify-between gap-4 border-t py-1">
			<span class="text-[0.9375rem] md:text-[0.875rem]">API key</span>
			<span class="flex items-center gap-3">
				<span class="text-label-2 text-[0.9375rem] md:text-[0.875rem]">Saved</span>
				<button
					type="button"
					class="text-[0.9375rem] text-primary md:text-[0.875rem]"
					onclick={() => (editingKey = true)}>Replace…</button
				>
			</span>
		</div>
	{:else}
		<FieldRow
			title="API key"
			type="password"
			placeholder="Required"
			value={account.apiKey}
			oninput={(v) => (account.apiKey = v)}
		/>
	{/if}
	<!-- The key file is for setups that keep secrets in files (Docker secrets): an option at the
	     end, not a switch between the address and the key. -->
	<button
		type="button"
		class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] text-primary md:text-[0.875rem]"
		onclick={() => setUseFile(!useFile)}
	>
		{useFile ? 'Use an API Key Instead' : 'Use a Key File Instead'}
	</button>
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
{#if !inline}
	<PageCard
		footer={useFile
			? 'The file holds an Immich API key with read access to assets, albums, people, memories and tags. The path is on the ImmichFrame server, e.g. a Docker secret.'
			: 'Read access to assets, albums, people, memories and tags is enough. Create a key in Immich under Account Settings → API Keys.'}
	>
		{#if testButton}
			<button
				type="button"
				class="flex min-h-11 w-full items-center py-2 text-left text-[0.9375rem] text-primary disabled:text-[#8e8e93] md:text-[0.875rem]"
				disabled={status?.testing || !canTest}
				onclick={ontest}
			>
				{status?.testing ? 'Testing…' : 'Test Connection'}
			</button>
		{:else if status?.testing}
			<p class="text-label-2 flex min-h-11 items-center gap-2 py-2 text-[0.875rem]" role="status">
				<span
					class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
					aria-hidden="true"
				></span>
				Verifying…
			</p>
		{/if}
		{#if status && !status.testing}
			<!-- The answer, right under the button that asked. -->
			<p
				class="border-sep flex gap-2 py-2.5 text-[0.875rem] leading-snug md:text-[0.8125rem] {testButton
					? 'border-t'
					: ''}"
				aria-live="polite"
			>
				<span
					class="mt-[0.4rem] h-1.5 w-1.5 shrink-0 rounded-full {status.success
						? 'bg-[#30d158]'
						: 'bg-[#ff3b30]'}"
				></span>
				<span class={status.success ? '' : 'text-[#d70015] dark:text-[#ff6961]'}
					>{status.success ? `Connected to Immich ${status.version}.` : status.message}</span
				>
			</p>
		{/if}
	</PageCard>
{/if}

<!-- What's required first (where it comes from), then the optional name, in both the Add and the
     Edit sheet. -->
<PageCard footer="Only for this page, e.g. Family or Grandma. The frame never shows it.">
	<FieldRow
		title="Name"
		maxlength={40}
		placeholder={immichName || 'Optional'}
		value={account.name}
		oninput={(v) => (account.name = v.trim() ? v : null)}
		invalid={nameTaken}
		describedby={nameTaken ? `${uid}-name` : undefined}
	/>
	{#if nameTaken}
		<p
			id="{uid}-name"
			class="pb-2.5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]"
			aria-live="polite"
		>
			Another account already has this name.
		</p>
	{/if}
</PageCard>

{#if onremove && !inline}
	<PageCard>
		{#if confirmRemove}
			<div class="pb-3">
				<InlineConfirm
					message={`Remove ${name}? Its photos leave the frame.`}
					confirmLabel="Remove"
					danger
					onconfirm={onremove}
					oncancel={() => (confirmRemove = false)}
				/>
			</div>
		{:else}
			<button
				type="button"
				class="flex min-h-11 w-full items-center py-2 text-left text-[0.9375rem] text-[#d70015] md:text-[0.875rem] dark:text-[#ff6961]"
				onclick={() => (confirmRemove = true)}
			>
				Remove Account…
			</button>
		{/if}
	</PageCard>
{/if}
