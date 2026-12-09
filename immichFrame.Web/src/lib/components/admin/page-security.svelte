<script lang="ts">
	import type { ServerSettings } from '$lib/immichFrameApi';
	import ValueRow from './value-row.svelte';
	import AlertDialog from './alert-dialog.svelte';
	import PageCard from './page-card.svelte';
	import { PasswordChange } from './change-password.svelte';
	import ChangePasswordSheet from './change-password-sheet.svelte';
	import { firstShown } from './focus-keep';

	interface Props {
		settings: ServerSettings;
		/** IMMICHFRAME_ADMIN_PASSWORD is set on the server, so the password here has no effect. */
		passwordFromEnvironment?: boolean;
	}

	let { settings, passwordFromEnvironment = false }: Props = $props();

	const general = $derived(settings.General ?? {});

	let secretAction: 'new' | 'off' | null = $state(null);
	// When the alert closes, focus goes back to the button that opened it; Turn Off removes its
	// own button, so then to Create Secret…, which takes its place.
	let openedFrom: 'secret-new' | 'secret-off' = 'secret-new';
	const afterSecretAlert = () => firstShown(document, openedFrom, 'secret-new');
	function newSecret() {
		const bytes = new Uint8Array(18);
		crypto.getRandomValues(bytes);
		general.authenticationSecret = btoa(String.fromCharCode(...bytes))
			.replace(/\+/g, '-')
			.replace(/\//g, '_');
		secretAction = null;
	}

	// Setup's rules and words (sign-in.ts): Change stays off until the password could sign in.
	let passwordReady = $state(false);
	const change = new PasswordChange((password) => {
		general.adminPassword = password;
		passwordReady = true;
		passwordSheet = false;
	});
	function closePasswordSheet() {
		change.clear();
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
		{#if general.authenticationSecret}
			<button
				id="secret-new"
				type="button"
				class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] mac:text-[13px] text-primary first:border-t-0 md:text-[0.875rem]"
				onclick={() => {
					openedFrom = 'secret-new';
					secretAction = 'new';
				}}
			>
				Create New Secret…
			</button>
		{:else}
			<!-- The state as a row, with the action at its end. -->
			<div class="flex min-h-11 items-center justify-between gap-3 py-2">
				<span class="text-[0.9375rem] mac:text-[13px] md:text-[0.875rem]">Secret</span>
				<span class="flex items-center gap-3">
					<span class="text-label-2 text-[0.9375rem] mac:text-[13px] md:text-[0.875rem]">Off</span>
					<button
						id="secret-new"
						type="button"
						class="if-hit text-[0.9375rem] mac:text-[13px] text-primary md:text-[0.875rem]"
						onclick={() => (secretAction = 'new')}>Create Secret…</button
					>
				</span>
			</div>
		{/if}
		{#if general.authenticationSecret}
			<button
				id="secret-off"
				type="button"
				class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] mac:text-[13px] text-[#d70015] md:text-[0.875rem] dark:text-[#ff6961]"
				onclick={() => {
					openedFrom = 'secret-off';
					secretAction = 'off';
				}}
			>
				Turn Off Secret…
			</button>
		{/if}
	</PageCard>

	{#if secretAction}
		<!-- An alert, as iOS and macOS confirm a change with consequences, not a box in the card. -->
		<AlertDialog
			title={secretAction === 'new'
				? general.authenticationSecret
					? 'Create a new secret?'
					: 'Create a secret?'
				: 'Turn off the secret?'}
			message={secretAction === 'new'
				? general.authenticationSecret
					? 'Every screen will need the new secret before it shows photos again.'
					: 'Every screen will need it to show photos, including ones already set up.'
				: 'Anyone who can reach the frame will be able to see the photos.'}
			returnFocusTo={afterSecretAlert}
			buttons={[
				{ label: 'Cancel', role: 'cancel', preferred: true, onclick: () => (secretAction = null) },
				{
					label: secretAction === 'new' ? 'Create Secret' : 'Turn Off',
					role: secretAction === 'off' ? 'destructive' : undefined,
					onclick: () => {
						if (secretAction === 'new') newSecret();
						else {
							general.authenticationSecret = null;
							secretAction = null;
						}
					}
				}
			]}
		/>
	{/if}

	<PageCard
		title={passwordFromEnvironment ? undefined : 'Admin password'}
		footer={passwordFromEnvironment
			? 'Whoever runs ImmichFrame sets it, and can change it on the server.'
			: passwordReady
				? 'Password changed. Use it the next time you open this page.'
				: 'For this page only. Screens never need it.'}
	>
		{#if passwordFromEnvironment}
			<div class="flex min-h-11 items-center justify-between py-2">
				<span class="text-[0.9375rem] mac:text-[13px] md:text-[0.875rem]">Admin password</span>
				<span class="text-label-2 text-[0.9375rem] mac:text-[13px] md:text-[0.875rem]"
					>Set on the server</span
				>
			</div>
		{:else}
			<button
				id="change-password"
				type="button"
				class="flex min-h-11 w-full items-center py-2 text-left text-[0.9375rem] mac:text-[13px] text-primary md:text-[0.875rem]"
				onclick={() => (passwordSheet = true)}
			>
				Change Password…
			</button>
		{/if}
	</PageCard>

	{#if passwordSheet}
		<ChangePasswordSheet {change} onclose={closePasswordSheet} />
	{/if}
</div>
