<script lang="ts">
	import Btn from './btn.svelte';
	import type { ServerSettings } from '$lib/immichFrameApi';
	import Sheet from './sheet.svelte';
	import ValueRow from './value-row.svelte';
	import FieldRow from './field-row.svelte';
	import InlineConfirm from './inline-confirm.svelte';
	import PageCard from './page-card.svelte';

	interface Props {
		settings: ServerSettings;
		/** IMMICHFRAME_ADMIN_PASSWORD is set on the server, so the password here has no effect. */
		passwordFromEnvironment?: boolean;
	}

	let { settings, passwordFromEnvironment = false }: Props = $props();

	const general = $derived(settings.General ?? {});

	let secretAction: 'new' | 'off' | null = $state(null);
	function newSecret() {
		const bytes = new Uint8Array(18);
		crypto.getRandomValues(bytes);
		general.authenticationSecret = btoa(String.fromCharCode(...bytes))
			.replace(/\+/g, '-')
			.replace(/\//g, '_');
		secretAction = null;
	}

	let newPassword = $state('');
	let confirmPassword = $state('');
	let passwordReady = $state(false);
	let mismatch = $derived(confirmPassword.length > 0 && newPassword !== confirmPassword);
	let canChange = $derived(newPassword.length >= 8 && newPassword === confirmPassword);
	function setPassword() {
		if (!canChange) return;
		general.adminPassword = newPassword;
		newPassword = confirmPassword = '';
		passwordReady = true;
		passwordSheet = false;
	}
	let passwordSheet = $state(false);
</script>

<div class="flex flex-col gap-7">
	<PageCard
		title="Frame secret"
		footer={general.authenticationSecret
			? 'Screens send this to show photos.'
			: 'There’s no secret, so anyone who can reach the frame can see the photos.'}
	>
		{#if general.authenticationSecret}
			<ValueRow title="Secret" value={general.authenticationSecret} secret />
		{/if}
		{#if secretAction}
			<div class="pb-3">
				<InlineConfirm
					message={secretAction === 'new'
						? 'Every screen will need the new secret before it shows photos again.'
						: 'Anyone who can reach the frame will be able to see the photos.'}
					confirmLabel={secretAction === 'new' ? 'Create Secret' : 'Turn Off'}
					danger={secretAction === 'off'}
					returnFocusTo="secret-new"
					onconfirm={() => {
						if (secretAction === 'new') newSecret();
						else {
							general.authenticationSecret = null;
							secretAction = null;
						}
					}}
					oncancel={() => (secretAction = null)}
				/>
			</div>
		{:else}
			<button
				id="secret-new"
				type="button"
				class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] text-primary first:border-t-0 md:text-[0.875rem]"
				onclick={() => (secretAction = 'new')}
			>
				{general.authenticationSecret ? 'Create New Secret…' : 'Create Secret…'}
			</button>
			{#if general.authenticationSecret}
				<button
					type="button"
					class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] text-[#d70015] md:text-[0.875rem] dark:text-[#ff6961]"
					onclick={() => (secretAction = 'off')}
				>
					Turn Off Secret…
				</button>
			{/if}
		{/if}
	</PageCard>

	<PageCard
		title="Admin password"
		footer={passwordFromEnvironment
			? 'To change it, edit IMMICHFRAME_ADMIN_PASSWORD on the server and restart ImmichFrame.'
			: passwordReady
				? 'Password changed. Use it the next time you open this page.'
				: 'For this page only. Screens never need it.'}
	>
		{#if passwordFromEnvironment}
			<div class="flex min-h-11 items-center justify-between py-2">
				<span class="text-[0.9375rem] md:text-[0.875rem]">Password</span>
				<span class="text-label-2 text-[0.9375rem] md:text-[0.875rem]">Set on the server</span>
			</div>
		{:else}
			<button
				id="change-password"
				type="button"
				class="flex min-h-11 w-full items-center py-2 text-left text-[0.9375rem] text-primary md:text-[0.875rem]"
				onclick={() => (passwordSheet = true)}
			>
				Change Password…
			</button>
		{/if}
	</PageCard>

	{#if passwordSheet}
		<Sheet
			title="Change Password"
			returnFocusTo="change-password"
			onclose={() => (passwordSheet = false)}
		>
			{#snippet actions()}
				<Btn
					size="small"
					variant="outline"
					color="secondary"
					onclick={() => (passwordSheet = false)}>Cancel</Btn
				>
				<Btn size="small" type="submit" form="password-form" disabled={!canChange}
					>Change Password</Btn
				>
			{/snippet}
			<form
				id="password-form"
				onsubmit={(e) => {
					e.preventDefault();
					setPassword();
				}}
			>
				<PageCard
					footer={mismatch
						? 'The passwords don’t match.'
						: 'At least 8 characters. Screens never need it.'}
				>
					<FieldRow
						title="New password"
						type="password"
						autocomplete="new-password"
						placeholder="Required"
						value={newPassword}
						oninput={(v) => (newPassword = v)}
					/>
					<FieldRow
						title="Confirm"
						type="password"
						autocomplete="new-password"
						placeholder="Required"
						value={confirmPassword}
						oninput={(v) => (confirmPassword = v)}
					/>
				</PageCard>
				<!-- Phone: the sheet has no bottom bar, so the button sits under the fields. -->
				<div class="mt-5 flex justify-end md:hidden">
					<Btn type="submit" disabled={!canChange}>Change Password</Btn>
				</div>
			</form>
		</Sheet>
	{/if}
</div>
