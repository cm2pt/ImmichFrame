<script lang="ts">
	import Toggle from './toggle.svelte';
	import PopupSelect from './popup-select.svelte';
	import type { ServerSettings } from '$lib/immichFrameApi';
	import { effective, generalDefaults } from './admin-defaults';
	import { isFullWebAddress } from './admin-editor.svelte';
	import { withScheme } from './admin-library.svelte';
	import FieldRow from './field-row.svelte';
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
	}

	let { settings }: Props = $props();

	const general = $derived(settings.General ?? {});
	const get = <K extends keyof typeof generalDefaults>(key: K) =>
		effective(general, generalDefaults, key);
	let badWebhook = $derived(!!general.webhook?.trim() && !isFullWebAddress(general.webhook));
</script>

<div class="flex flex-col gap-7">
	<PageCard title="Cache and refresh" footer="Useful when Immich is far away or slow.">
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
				class="pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
				aria-live="polite"
			>
				The webhook must be a web address, like https://example.com/hook.
			</p>
		{/if}
	</PageCard>
</div>
