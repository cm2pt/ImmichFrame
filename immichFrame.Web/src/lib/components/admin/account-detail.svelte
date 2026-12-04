<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { ServerAccountSettings } from '$lib/immichFrameApi';
	import FieldRow from './field-row.svelte';
	import InlineConfirm from './inline-confirm.svelte';
	import { isWebAddress, withScheme } from './admin-library.svelte';
	import { nameKey } from './admin-rules';
	import { SAVED_KEY } from './admin-save-words';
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
	let newKey = $state('');
	async function startReplace() {
		newKey = '';
		editingKey = true;
		await tick();
		document.querySelector<HTMLInputElement>(`[id="${uid}-newkey"] input`)?.focus();
	}
	// A replaced key is saved, and checked, once the field is committed (left, or Return): the
	// check says "Checking…" right here while it runs.
	function commitReplace() {
		if (!editingKey || !hasSavedKey) return;
		const key = newKey.trim();
		newKey = '';
		editingKey = false;
		if (key) {
			account.apiKey = key;
			committed();
		}
	}
	// On the account's page, the connection is checked whenever its address or key is committed.
	let checking = $state(false);
	function committed() {
		if (!inline) return;
		checking = true;
		ontest();
	}
	$effect(() => {
		if (checking && status && !status.testing) checking = false;
	});
	// On the account's page the address and key go into the settings once committed, never half
	// typed (each change looks the library up again); a new account's sheet takes them as typed,
	// so its Add button knows when it can be pressed.
	let typedAddress: string | null = $state(null);
	// The address changed while the key was a saved one: the key field comes back empty and
	// focused, with why under it; until a key is entered, the bar says it can't be saved.
	let keyAgain = $state(false);
	async function askKeyAgain() {
		account.apiKey = null;
		keyAgain = true;
		editingKey = false;
		await tick();
		document.querySelector<HTMLInputElement>(`[id="${uid}-keyagain"] input`)?.focus();
	}
	function cancelReplace() {
		newKey = '';
		editingKey = false;
	}
	let confirmRemove = $state(false);

	const uid = $props.id();
	// The last two words held together, so no single word sits on a line of its own.
	const nameNote = 'Only for this page, e.g. Family or Grandma. The frame never shows\u00a0it.';
	// Under the server and key, as their note: what the key needs, or where the file lives.
	let keyHelp = $derived(
		useFile
			? 'The file holds an Immich API key with read access to assets, albums, people, memories and tags. The path is on the ImmichFrame server, e.g. a Docker secret.'
			: 'Read access to assets, albums, people, memories and tags is enough. Create a key in Immich under Account Settings → API Keys.'
	);
	let shownAddress = $derived(typedAddress ?? account.immichServerUrl);
	let badAddress = $derived(!!shownAddress?.trim() && !isWebAddress(shownAddress));
	// Something to test: a web address and a key (typed, saved, or a key file).
	let canTest = $derived(
		isWebAddress(account.immichServerUrl) && !!(account.apiKey || account.apiKeyFile)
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
		if (v) committed();
	}
	// A key file the server can't read is said at the field itself; trying again won't help until
	// the file (or the path) is fixed.
	let keyFileProblem = $derived(
		inline &&
			useFile &&
			!!problem &&
			(/key file|can.t read|allowed to read/i.test(problem) ||
				(!!account.apiKeyFile && problem.includes(account.apiKeyFile)))
			? problem
			: null
	);
</script>

<!-- The header follows what's typed. An account being added has no initials to show until it
     has a name (the Immich user's, once tested), so it shows the person silhouette, as Contacts does. -->
<PageCard footer={inline ? undefined : keyHelp}>
	<FieldRow
		title="Server address"
		id="{uid}-server"
		placeholder="http://immich:2283"
		type="url"
		value={account.immichServerUrl}
		oninput={(v) => {
			if (inline) typedAddress = v;
			else account.immichServerUrl = v;
		}}
		onchange={(v) => {
			typedAddress = null;
			const address = withScheme(v);
			if (address === account.immichServerUrl) return;
			account.immichServerUrl = address;
			// A saved key only works with the server it was saved for: a new address needs the key
			// again (the server won't send the old one anywhere else).
			if (inline && account.apiKey?.startsWith(SAVED_KEY)) askKeyAgain();
			else committed();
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
				if (!onremove && !inline) account.apiKeyFile = v;
			}}
			onchange={commitKeyFile}
			invalid={!!keyFileProblem}
			describedby={keyFileProblem ? `${uid}-keyfile` : undefined}
		/>
		{#if keyFileProblem}
			<p
				id="{uid}-keyfile"
				class="pb-2.5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]"
				aria-live="polite"
			>
				{keyFileProblem}
			</p>
		{/if}
	{:else if keyAgain}
		<FieldRow
			title="API key"
			id="{uid}-keyagain"
			type="password"
			placeholder="Required"
			value={account.apiKey}
			oninput={() => {}}
			onchange={(v) => {
				account.apiKey = v.trim() ? v.trim() : null;
				if (v.trim()) committed();
			}}
			invalid={!account.apiKey}
			describedby={account.apiKey ? undefined : `${uid}-keyagain-why`}
		/>
		{#if !account.apiKey}
			<p
				id="{uid}-keyagain-why"
				class="pb-2.5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]"
				aria-live="polite"
			>
				Enter the API key again for the new server address.
			</p>
		{/if}
	{:else if hasSavedKey && !editingKey}
		<div class="border-sep flex min-h-11 items-center justify-between gap-4 border-t py-1">
			<span class="text-[0.9375rem] md:text-[0.875rem]">API key</span>
			<span class="flex items-center gap-3">
				<span class="text-label-2 text-[0.9375rem] md:text-[0.875rem]">Saved</span>
				<button
					type="button"
					class="text-[0.9375rem] text-primary md:text-[0.875rem]"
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
			oninput={(v) => {
				if (!inline) account.apiKey = v;
			}}
			onchange={(v) => {
				if (inline) account.apiKey = v.trim() ? v : null;
				if (v.trim()) account.apiKeyFile = null;
				if (v.trim()) committed();
			}}
		/>
	{/if}
	{#if inline && checking && status?.testing}
		<p
			class="border-sep text-label-2 flex min-h-11 items-center gap-2 border-t py-2 text-[0.875rem] md:text-[0.8125rem]"
			role="status"
		>
			<span
				class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
				aria-hidden="true"
			></span>
			Checking…
		</p>
	{:else if inline && problem && !keyFileProblem}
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
	class="-mt-4 self-start px-4 text-left text-[0.8125rem] text-primary md:-mt-5"
	onclick={() => setUseFile(!useFile)}
>
	{useFile ? 'Use an API key instead' : 'Use a key file instead'}
</button>
{#if !inline && (testButton || status)}
	<PageCard>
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
<!-- The last two words of the note kept together, so no single word sits on a line of its own. -->
<PageCard footer={nameNote}>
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
