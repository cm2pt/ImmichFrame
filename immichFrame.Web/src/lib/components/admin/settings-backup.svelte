<script lang="ts">
	import Btn from './btn.svelte';
	import PageCard from './page-card.svelte';
	import type { ServerSettings } from '$lib/immichFrameApi';
	import { accountSecrets, generalSecrets } from './admin-defaults';
	import { SettingsFileError, settingsFromFile } from './settings-file';
	import AlertDialog from './alert-dialog.svelte';

	interface Props {
		/** The last saved settings (a download never includes unsaved edits). */
		saved: ServerSettings;
		/** Loads a restored file into the editor as unsaved changes; false if nothing differs. */
		onrestore: (settings: ServerSettings) => boolean;
	}

	let { saved, onrestore }: Props = $props();

	let message = $state('');
	let input: HTMLInputElement | undefined = $state();

	function download() {
		const copy: ServerSettings = JSON.parse(JSON.stringify(saved));
		for (const key of generalSecrets)
			delete (copy.General as Record<string, unknown> | undefined)?.[key];
		for (const account of copy.Accounts ?? []) {
			for (const key of accountSecrets) delete (account as Record<string, unknown>)[key];
		}
		const blob = new Blob([JSON.stringify(copy, null, 2)], { type: 'application/json' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `immichframe-settings-${new Date().toISOString().slice(0, 10)}.json`;
		a.click();
		URL.revokeObjectURL(a.href);
	}

	// A file that would remove accounts asks first: it's easy to load the wrong one.
	// Raw: the settings are handed on as plain data (a reactive proxy can't be structuredClone'd).
	let pending: { settings: ServerSettings; removed: number } | null = $state.raw(null);
	function load(settings: ServerSettings) {
		message = onrestore(settings)
			? 'Loaded. Review the changes, then Save.'
			: 'That file matches the current settings.';
	}

	async function restore(file: File) {
		try {
			const settings = settingsFromFile(JSON.parse(await file.text()), saved);
			const removed = (saved.Accounts?.length ?? 0) - (settings.Accounts?.length ?? 0);
			if (removed > 0) pending = { settings, removed };
			else load(settings);
		} catch (e) {
			message =
				e instanceof SettingsFileError
					? e.message
					: 'That file isn’t an ImmichFrame settings download.';
		} finally {
			if (input) input.value = '';
		}
	}
</script>

<PageCard
	title="Backup"
	footer={message || 'Exports every setting as one file, without secrets, or restores one.'}
>
	<!-- A labeled row with its buttons trailing, as in macOS settings. -->
	<div
		class="flex min-h-11 flex-wrap items-center justify-between gap-3 py-2"
		data-setting="Backup"
	>
		<span class="text-[0.9375rem] md:text-[0.875rem]">Settings file</span>
		<span class="flex gap-2">
			<Btn
				size="small"
				variant="outline"
				color="secondary"
				class="if-hit"
				onclick={() => input?.click()}>Restore from File…</Btn
			>
			<Btn size="small" variant="outline" color="secondary" class="if-hit" onclick={download}
				>Export</Btn
			>
		</span>
		<input
			bind:this={input}
			type="file"
			accept="application/json,.json"
			class="hidden"
			aria-label="Settings file to restore"
			onchange={(e) => {
				const file = e.currentTarget.files?.[0];
				if (file) restore(file);
			}}
		/>
	</div>
</PageCard>

{#if pending}
	<AlertDialog
		title={pending.removed === 1
			? 'This file removes an account'
			: `This file removes ${pending.removed} accounts`}
		message="Their photos leave the frame if you save. Nothing changes until then."
		buttons={[
			{ label: 'Cancel', role: 'cancel', preferred: true, onclick: () => (pending = null) },
			{
				label: 'Load',
				role: 'destructive',
				onclick: () => {
					const settings = pending!.settings;
					pending = null;
					load(settings);
				}
			}
		]}
	/>
{/if}
