<script lang="ts">
	import { tick, untrack } from 'svelte';
	import ActivitySpinner from './activity-spinner.svelte';
	import type { ServerAccountSettings } from '$lib/immichFrameApi';
	import FieldRow from './field-row.svelte';
	import { describedBy } from './describe-controls';
	import { isWebAddress, serverAddress } from './admin-library.svelte';
	import { MAX_NAME, nameKey, savedKeyBack, serverKey } from './admin-rules';
	import { SAVED_KEY } from './admin-save-words';
	import { aboutKeyFile, keyPermissions, keyRefused, worthRetrying } from './account-messages';
	import PageCard from './page-card.svelte';
	import { returnKeyHint } from './sheet-default';

	export interface AccountStatus {
		testing: boolean;
		success?: boolean;
		message?: string;
		version?: string | null;
		/** Worth knowing although it's connected: an Immich newer than this version was made for, or
		 * one that doesn't say which version it is. */
		note?: string | null;
		/** The address and key it was checked with: edit either and the result no longer applies. */
		for?: string;
	}

	interface Props {
		account: ServerAccountSettings;
		/** Its place in the saved settings, for the Immich profile picture. */
		index?: number | null;
		/** The Immich user the key belongs to, suggested as the name. */
		immichName?: string | null;
		status: AccountStatus | undefined;
		ontest: () => void;
		/** Adds a new account although it couldn't connect. */
		onaddanyway?: () => void;
		/** The other accounts' names, to flag a name that's already taken. */
		otherNames?: string[];
		/** False for a new account: its Add checks the connection, so there's no Test button. */
		testButton?: boolean;
		/** On the account's own page: no header, no Test or Remove (the page has them), and the
		 * connection problem, when there is one, under the server and key with Try Again. */
		inline?: boolean;
		problem?: string | null;
		/** Changes the account: whoever owns the settings applies it (the shell, or the sheet's
		 * draft), so this component never writes into a prop. */
		onedit: (patch: Partial<ServerAccountSettings>) => void;
		/** Why the last save of this account was refused, when it's about a field here (a key
		 * file the server can't use): said at that field instead of in a toast. */
		saveError?: string | null;
		/** The account as last saved (its own page): going back from a key file to the API key
		 * puts the saved key back, so the row says Saved again and the file's error goes. */
		savedAccount?: ServerAccountSettings | null;
	}

	let {
		account,
		immichName,
		status,
		ontest,
		onaddanyway,
		otherNames = [],
		testButton = true,
		inline = false,
		problem = null,
		onedit,
		saveError = null,
		savedAccount = null
	}: Props = $props();
	let nameTaken = $derived(
		!!nameKey(account.name) && otherNames.some((n) => nameKey(n) === nameKey(account.name))
	);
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
	// A replaced key is saved, and checked, once the field is committed (left, or Return): the
	// check says "Checking…" right here while it runs.
	function commitReplace() {
		if (!editingKey || !hasSavedKey) return;
		const key = newKey.trim();
		newKey = '';
		editingKey = false;
		if (key) {
			onedit({ apiKey: key });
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
	// The saved key and the address it belongs to, while it's being asked for again: going back to
	// that address brings it back.
	let heldKey: { url: string; key: string } | null = null;
	async function askKeyAgain(url: string, key: string) {
		heldKey = { url, key };
		onedit({ apiKey: null });
		keyAgain = true;
		editingKey = false;
		await tick();
		document.querySelector<HTMLInputElement>(`[id="${uid}-keyagain"] input`)?.focus();
	}
	function cancelReplace() {
		newKey = '';
		editingKey = false;
	}
	// Return, Escape or Keep the Saved Key close the field the keyboard was in: focus goes back
	// to Replace…, which takes its place, not to the top of the page. (Leaving the field by
	// Tab or a click keeps focus where it went.)
	async function backToReplace() {
		await tick();
		document.getElementById(`${uid}-replace`)?.focus();
	}

	const uid = $props.id();
	// The last two words held together, so no single word sits on a line of its own.
	const nameNote = 'Only for this page, like Family or Grandma. The frame never shows\u00a0it.';
	// Under the server and key, as their note: what the key needs, or where the file lives.
	const permissions = `${keyPermissions.slice(0, -1).join(', ')} and ${keyPermissions.at(-1)}`;
	let keyHelp = $derived(
		useFile
			? `The file holds an Immich API key with these permissions: ${permissions}. The path is on the ImmichFrame server, like a Docker secret.`
			: `Use the address you open Immich with on another device. Create a key in Immich under Account Settings → API Keys, with these permissions: ${permissions}.`
	);
	let shownAddress = $derived(typedAddress ?? account.immichServerUrl);
	let badAddress = $derived(!!shownAddress?.trim() && !isWebAddress(shownAddress));
	// Something to test: a web address and a key (typed, saved, or a key file).
	let canTest = $derived(
		isWebAddress(account.immichServerUrl) && !!(account.apiKey || account.apiKeyFile)
	);
	// In the Add sheet, the return key says "next" while another required field is empty.
	let keyValue = $derived(useFile ? account.apiKeyFile : account.apiKey);
	const hint = (others: (string | null | undefined)[]) =>
		inline ? undefined : returnKeyHint(others);

	// Switching between a key and a key file only changes which field shows: the account keeps
	// what it has until the other one is actually entered (then the old one is dropped).
	async function setUseFile(value: boolean) {
		useFile = value;
		if (!value) {
			// Back to the API key: an unsaved key file (refused, or not entered yet) gives way to
			// the key that was saved for this address, so nothing claims to be saved that isn't.
			const back = savedKeyBack(account, savedAccount);
			if (back) onedit(back);
			return;
		}
		await tick();
		document.querySelector<HTMLInputElement>(`[id="${uid}-keyfile"] input`)?.focus();
	}
	function commitKeyFile(path: string) {
		const v = path.trim();
		onedit(v ? { apiKeyFile: v, apiKey: null } : { apiKeyFile: null });
		if (v) committed();
	}
	// A key file the server can't read is said at the field itself; trying again won't help until
	// the file (or the path) is fixed.
	const onKeyFile = (text: string | null | undefined): text is string =>
		aboutKeyFile(text, account.apiKeyFile);
	let keyFileProblem = $derived(
		inline && useFile
			? onKeyFile(saveError)
				? saveError
				: onKeyFile(problem)
					? problem
					: null
			: null
	);
	// What the check found, by what helps: a key Immich refused is replaced (the row says Not
	// Accepted); a server that can't be reached right now is tried again; anything else (not an
	// Immich server, an address that doesn't resolve) is fixed at the address.
	let refusedKey = $derived(keyRefused(problem));
	let canRetry = $derived(worthRetrying(problem));
	// Switched to a key file that isn't entered yet: the key's problem no longer applies.
	let shownProblem = $derived(useFile && !account.apiKeyFile?.trim() ? null : problem);
	// On the account's page, why it can't connect, under the server and key (not while checking).
	let problemLine = $derived(
		inline && !!shownProblem && !keyFileProblem && !(checking && status?.testing)
	);
	// In the new account's sheet, a check that failed is said under the server and key group.
	let sheetProblem = $derived(
		!inline && status && !status.testing && !status.success ? (status.message ?? null) : null
	);
	// The fields for the key are described by what's said under the group: why the check failed,
	// or else the key's note.
	let keyHelpId = $derived(
		inline ? undefined : sheetProblem ? `${uid}-check-why` : `${uid}-key-help`
	);
	/** Puts focus on the key (its field, or Replace… for a saved key), which reads why the check
	 * failed: called once by whoever ran the check, right after it came back failed. Nothing else
	 * moves it (an edit that brings the same answer back leaves focus where the typing is). */
	export async function focusKey() {
		await tick();
		const field = document.querySelector<HTMLElement>(
			['keyfile', 'keyagain', 'newkey', 'key'].map((f) => `[id="${uid}-${f}"] input`).join()
		);
		(field ?? document.getElementById(`${uid}-replace`))?.focus();
	}
</script>

<!-- The header follows what's typed. An account being added has no initials to show until it
     has a name (the Immich user's, once tested), so it shows the person silhouette, as Contacts does. -->
<PageCard footer={inline || sheetProblem ? undefined : keyHelp} footerId="{uid}-key-help">
	{#snippet after()}
		{#if sheetProblem}
			<!-- Read with the key field, where focus goes (not a live region as well, which would
			     say it twice). -->
			<p
				id="{uid}-check-why"
				class="mt-1.5 px-4 text-[0.8125rem] split:text-[13px] mac:text-[13px] leading-snug [overflow-wrap:anywhere] text-[#d70015] dark:text-[#ff6961]"
			>
				{sheetProblem}
			</p>
			{#if onaddanyway}
				<button
					type="button"
					class="if-hit mt-1.5 px-4 text-[0.8125rem] text-primary split:text-[13px] mac:text-[13px]"
					onclick={onaddanyway}>Add Anyway</button
				>
			{/if}
		{/if}
	{/snippet}
	<FieldRow
		title="Server address"
		id="{uid}-server"
		placeholder="http://10.0.0.5:2283"
		type="url"
		value={account.immichServerUrl}
		oninput={(v) => {
			if (inline) typedAddress = v;
			else onedit({ immichServerUrl: v });
		}}
		required={!inline}
		enterkeyhint={hint([keyValue])}
		onchange={(v) => {
			// A field left as its sheet closes (Chromium sends its change then) has no account.
			if (!account) return;
			typedAddress = null;
			const address = serverAddress(v);
			const before = account.immichServerUrl ?? '';
			if (address === before) return;
			const key = account.apiKey;
			onedit({ immichServerUrl: address });
			// Back at the address the saved key belongs to, before another key was entered.
			if (inline && heldKey && !account.apiKey && serverKey(address) === serverKey(heldKey.url)) {
				onedit({ apiKey: heldKey.key });
				heldKey = null;
				keyAgain = false;
				committed();
				return;
			}
			// A saved key only works with the server it was saved for (compared as the server
			// compares them: case, a default port and a trailing slash don't count): a new server
			// needs the key again (the server won't send the old one anywhere else).
			if (inline && key?.startsWith(SAVED_KEY) && serverKey(address) !== serverKey(before))
				askKeyAgain(before, key);
			else committed();
		}}
		invalid={badAddress}
		describedby={badAddress ? `${uid}-address` : sheetProblem ? `${uid}-check-why` : undefined}
	/>
	{#if badAddress}
		<!-- Right under the field it's about, in red, and read out with it. -->
		<p
			id="{uid}-address"
			class="pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
			aria-live="polite"
		>
			A server address looks like http://10.0.0.5:2283, with http:// or https:// at the start.
		</p>
	{/if}
	{#if useFile}
		<FieldRow
			title="Key file"
			id="{uid}-keyfile"
			truncate="middle"
			placeholder="/run/secrets/immich-api-key"
			value={account.apiKeyFile}
			oninput={(v) => {
				// A new account has nothing saved to keep: it takes the path as typed.
				if (!inline) onedit({ apiKeyFile: v });
			}}
			onchange={commitKeyFile}
			required={!inline}
			enterkeyhint={hint([account.immichServerUrl])}
			invalid={!!keyFileProblem}
			describedby={describedBy(keyFileProblem && `${uid}-keyfile-why`, keyHelpId)}
		/>
		{#if keyFileProblem}
			<!-- The field's description, not a live region: a key file the server can't use is also
			     a refused save, which the save bar reads out once (the check that finds it first
			     would otherwise read the same sentence a moment before). -->
			<p
				id="{uid}-keyfile-why"
				class="pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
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
				onedit({ apiKey: v.trim() ? v.trim() : null });
				if (v.trim()) committed();
			}}
			invalid={!account.apiKey}
			describedby={describedBy(!account.apiKey && `${uid}-keyagain-why`, keyHelpId)}
		/>
		{#if !account.apiKey}
			<p
				id="{uid}-keyagain-why"
				class="pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
				aria-live="polite"
			>
				Enter the API key again for the new server address.
			</p>
		{/if}
	{:else if hasSavedKey && !editingKey}
		<div class="border-sep flex min-h-11 items-center justify-between gap-4 border-t py-1">
			<span class="text-[0.9375rem] mac:text-[13px] split:text-[17px]">API key</span>
			<span class="flex items-center gap-3">
				{#if refusedKey}
					<span
						id="{uid}-key-state"
						class="text-[0.9375rem] mac:text-[13px] text-[#d70015] split:text-[17px] dark:text-[#ff6961]"
						>Not Accepted</span
					>
				{:else}
					<span class="text-label-2 text-[0.9375rem] mac:text-[13px] split:text-[17px]">Saved</span>
				{/if}
				<!-- While the key is refused, Replace… reads that, and why. -->
				<button
					id="{uid}-replace"
					type="button"
					aria-describedby={refusedKey
						? describedBy(`${uid}-key-state`, problemLine && `${uid}-why`)
						: undefined}
					class="text-[0.9375rem] mac:text-[13px] text-primary split:text-[17px]"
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
					backToReplace();
				} else if (e.key === 'Enter') {
					// Focus moves to Replace… before the key's own action runs: without this, that
					// action would press Replace… and open the field again.
					e.preventDefault();
					commitReplace();
					backToReplace();
				}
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
				describedby={keyHelpId}
				value={newKey}
				oninput={(v) => (newKey = v)}
			/>
			<button
				type="button"
				class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] mac:text-[13px] text-primary split:text-[17px]"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => {
					cancelReplace();
					backToReplace();
				}}>Keep the Saved Key</button
			>
		</div>
	{:else}
		<FieldRow
			title="API key"
			id="{uid}-key"
			type="password"
			placeholder="Required"
			describedby={keyHelpId}
			value={account.apiKey}
			required={!inline}
			enterkeyhint={hint([account.immichServerUrl])}
			oninput={(v) => {
				if (!inline) onedit({ apiKey: v });
			}}
			onchange={(v) => {
				if (inline) onedit({ apiKey: v.trim() ? v : null });
				if (v.trim()) onedit({ apiKeyFile: null });
				if (v.trim()) committed();
			}}
		/>
	{/if}
	{#if inline && checking && status?.testing}
		<p
			class="border-sep text-label-2 flex min-h-11 items-center gap-2 border-t py-2 text-[0.875rem] mac:text-[11px] split:text-[15px]"
			role="status"
		>
			<ActivitySpinner />
			Checking…
		</p>
	{:else if problemLine}
		<!-- Why it can't connect, in secondary text with a red dot, and the way to try again. -->
		<div class="border-sep flex items-start gap-3 border-t py-2.5" role="status">
			<span class="mt-[0.45rem] mac:mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#ff3b30]"></span>
			<p
				id="{uid}-why"
				class="text-label-2 min-w-0 flex-1 text-[0.875rem] mac:text-[11px] leading-snug [overflow-wrap:anywhere] split:text-[15px]"
			>
				{shownProblem}
			</p>
			{#if canRetry}
				<button
					type="button"
					id="edit-server-key"
					class="if-hit shrink-0 text-[0.875rem] mac:text-[13px] text-primary split:text-[15px]"
					onclick={ontest}>Try Again</button
				>
			{/if}
		</div>
	{/if}
	{#if inline && status?.note}
		<div class="border-sep flex items-start gap-3 border-t py-2.5" role="status">
			<span class="mt-[0.45rem] mac:mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#ff9f0a]"></span>
			<p
				class="text-label-2 min-w-0 flex-1 text-[0.875rem] mac:text-[11px] leading-snug split:text-[15px]"
			>
				{status.note}
			</p>
		</div>
	{/if}
</PageCard>
<!-- The key file is for setups that keep secrets in files (Docker secrets): a quiet option under
     the group, not a row that reads like the main action. -->
<button
	type="button"
	class="-mt-4 self-start px-4 text-left text-[0.8125rem] split:text-[13px] mac:text-[13px] text-primary split:-mt-5"
	onclick={() => setUseFile(!useFile)}
>
	{useFile ? 'Use an API key instead' : 'Use a key file instead'}
</button>
{#if !inline && (testButton || status?.testing)}
	<PageCard>
		{#if testButton}
			<button
				type="button"
				class="flex min-h-11 w-full items-center py-2 text-left text-[0.9375rem] mac:text-[13px] text-primary disabled:text-[#8e8e93] split:text-[17px]"
				disabled={status?.testing || !canTest}
				onclick={ontest}
			>
				{status?.testing ? 'Testing…' : 'Test Connection'}
			</button>
		{:else if status?.testing}
			<p
				class="text-label-2 flex min-h-11 items-center gap-2 py-2 text-[0.875rem] split:text-[15px] mac:text-[13px]"
				role="status"
			>
				<ActivitySpinner />
				Verifying…
			</p>
		{/if}
		{#if testButton && status && !status.testing}
			<!-- The answer, right under the button that asked. -->
			<p
				class="border-sep flex gap-2 py-2.5 text-[0.875rem] mac:text-[13px] leading-snug split:text-[15px] {testButton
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
<PageCard footer={nameNote} footerId="{uid}-name-note">
	<FieldRow
		title="Name"
		maxlength={MAX_NAME}
		placeholder={immichName || 'Optional'}
		value={account.name}
		enterkeyhint={hint([account.immichServerUrl, keyValue])}
		oninput={(v) => onedit({ name: v.trim() ? v : null })}
		invalid={nameTaken}
		describedby={describedBy(nameTaken && `${uid}-name`, `${uid}-name-note`)}
	/>
	{#if nameTaken}
		<p
			id="{uid}-name"
			class="pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
			aria-live="polite"
		>
			Another account already has this name.
		</p>
	{/if}
</PageCard>
