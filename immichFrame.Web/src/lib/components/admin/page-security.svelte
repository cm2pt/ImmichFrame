<script lang="ts">
	import Btn from './btn.svelte';
	import Toggle from './toggle.svelte';
	import PopupSelect from './popup-select.svelte';
	import Glyph from './glyph.svelte';
	import type { ServerSettings } from '$lib/immichFrameApi';
	import { effective, generalDefaults } from './admin-defaults';
	import { isFullWebAddress } from './admin-editor.svelte';
	import { withScheme } from './admin-library.svelte';
	import Sheet from './sheet.svelte';
	import ValueRow from './value-row.svelte';
	import FieldRow from './field-row.svelte';
	import InlineConfirm from './inline-confirm.svelte';
	import PageCard from './page-card.svelte';
	import SettingRow from './setting-row.svelte';

	// Pop-up choices, like macOS, with a value set by hand elsewhere kept as one more option.
	const refreshOptions = [
		{ value: '1', label: 'Every Hour' },
		{ value: '6', label: 'Every 6 Hours' },
		{ value: '12', label: 'Every 12 Hours' },
		{ value: '24', label: 'Once a Day' }
	];
	const renewOptions = [
		{ value: '1', label: '1 Day' },
		{ value: '7', label: '1 Week' },
		{ value: '30', label: '30 Days' },
		{ value: '90', label: '90 Days' }
	];
	function withCurrent(
		options: { value: string; label: string }[],
		current: number | null | undefined,
		label: (n: number) => string
	) {
		if (current == null || options.some((o) => o.value === String(current))) return options;
		// In its place by value ("Every 3 Hours" before "Once a Day"), not at the end.
		return [...options, { value: String(current), label: label(current) }].sort(
			(a, b) => Number(a.value) - Number(b.value)
		);
	}

	interface Props {
		settings: ServerSettings;
		/** IMMICHFRAME_ADMIN_PASSWORD is set on the server, so the password here has no effect. */
		passwordFromEnvironment?: boolean;
		/** Showing the Advanced sub-page (the shell titles it, with "‹ Privacy & Security" above). */
		advanced?: boolean;
	}

	let { settings, passwordFromEnvironment = false, advanced = $bindable(false) }: Props = $props();

	const general = $derived(settings.General ?? {});
	const get = <K extends keyof typeof generalDefaults>(key: K) =>
		effective(general, generalDefaults, key);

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

	let badWebhook = $derived(!!general.webhook?.trim() && !isFullWebAddress(general.webhook));
</script>

<div class="flex flex-col gap-7">
	{#if advanced}
		<PageCard
			title="Cache and refresh"
			footer="Keeping photos on disk helps when Immich is far away or slow."
		>
			<SettingRow
				title="Keep images on disk"
				description="Downloads each photo once and serves it from a local cache"
			>
				{#snippet control()}
					<Toggle
						aria-label="Keep images on disk"
						checked={get('downloadImages')}
						onCheckedChange={(v) => (general.downloadImages = v)}
					/>
				{/snippet}
				{#if get('downloadImages')}
					<SettingRow title="Download again after" nested>
						{#snippet control()}
							<PopupSelect
								label="Download again after"
								options={withCurrent(renewOptions, get('renewImagesDuration'), (n) =>
									n === 0 ? 'Every Time' : n === 1 ? '1 Day' : `${n} Days`
								)}
								value={String(get('renewImagesDuration'))}
								onchange={(v) => (general.renewImagesDuration = Number(v))}
							/>
						{/snippet}
					</SettingRow>
				{/if}
			</SettingRow>
			<SettingRow
				title="Refresh albums and people"
				description="How often the frame re-reads what’s in them"
			>
				{#snippet control()}
					<PopupSelect
						label="Refresh albums and people"
						options={withCurrent(refreshOptions, get('refreshAlbumPeopleInterval'), (n) =>
							n === 0 ? 'Every Request' : `Every ${n} Hours`
						)}
						value={String(get('refreshAlbumPeopleInterval'))}
						onchange={(v) => (general.refreshAlbumPeopleInterval = Number(v))}
					/>
				{/snippet}
			</SettingRow>
		</PageCard>
		<PageCard title="Home automation" footer="Called each time a screen loads a photo.">
			<FieldRow
				title="Webhook"
				type="url"
				placeholder="https://…"
				value={general.webhook ?? ''}
				oninput={(v) => (general.webhook = v)}
				onchange={(v) => (general.webhook = v.trim() ? withScheme(v) : v)}
				invalid={badWebhook}
				describedby={badWebhook ? 'webhook-error' : undefined}
			/>
			{#if badWebhook}
				<p
					id="webhook-error"
					class="pb-2.5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]"
					aria-live="polite"
				>
					The webhook must be a web address, like https://example.com/hook.
				</p>
			{/if}
		</PageCard>
	{:else}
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
				? 'Set on the server (IMMICHFRAME_ADMIN_PASSWORD). Change it there and restart ImmichFrame.'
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

		<PageCard>
			<button
				type="button"
				id="open-advanced"
				data-setting="Advanced"
				class="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
				onclick={() => (advanced = true)}
			>
				<span class="text-[0.9375rem] md:text-[0.875rem]">Advanced</span>
				<span class="text-label-3"><Glyph name="chevronRight" size={16} stroke={2} /></span>
			</button>
		</PageCard>
	{/if}
</div>
