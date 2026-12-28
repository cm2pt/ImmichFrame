<script lang="ts">
	import Btn from './btn.svelte';
	import PageCard from './page-card.svelte';
	import type { ServerSettings } from '$lib/immichFrameApi';
	import {
		removedAccounts,
		SettingsFileError,
		settingsForExport,
		settingsFromFile
	} from './settings-file';
	import AlertDialog from './alert-dialog.svelte';

	interface Props {
		/** The last saved settings (a download never includes unsaved edits). */
		saved: ServerSettings;
		/** Loads a restored file into the editor as unsaved changes; false if nothing differs. */
		onrestore: (settings: ServerSettings) => boolean;
		/** Unsaved changes a file would replace (0 when there are none). */
		unsaved?: number;
	}

	let { saved, onrestore, unsaved = 0 }: Props = $props();

	let message = $state('');
	// A file that couldn't be read: shown in red as an alert, not as the card's footnote.
	let failed = $state(false);
	// The note is about the file just loaded: it goes once those changes are saved or discarded.
	$effect(() => {
		void saved;
		if (unsaved === 0) message = message.startsWith('Loaded') ? '' : message;
	});
	let input: HTMLInputElement | undefined = $state();

	function download() {
		// Every saved setting, unset ones as null, so loading it back restores exactly this.
		const copy = settingsForExport(saved);
		const blob = new Blob([JSON.stringify(copy, null, 2)], { type: 'application/json' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `immichframe-settings-${new Date().toISOString().slice(0, 10)}.json`;
		a.click();
		URL.revokeObjectURL(a.href);
	}

	// A file that would remove accounts asks first: it's easy to load the wrong one.
	// Raw: the settings are handed on as plain data (a reactive proxy can't be structuredClone'd).
	let pending: { settings: ServerSettings; removed: number; replacing: number } | null =
		$state.raw(null);
	function load(settings: ServerSettings) {
		message = onrestore(settings) ? '' : 'That file matches the current settings.';
	}

	async function restore(file: File) {
		message = '';
		failed = false;
		// A newer file replaces any question still open about an older one: its Load must never
		// bring the older file back.
		pending = null;
		try {
			const parsed = JSON.parse(await file.text());
			const settings = settingsFromFile(parsed, saved);
			// Accounts no file account matches leave the frame, however many accounts the file has.
			const removed = removedAccounts(
				parsed.Accounts ?? settings.Accounts,
				saved.Accounts ?? []
			).length;
			// Ask first when it would remove accounts or replace edits not saved yet.
			if (removed > 0 || unsaved > 0) pending = { settings, removed, replacing: unsaved };
			else load(settings);
		} catch (e) {
			failed = true;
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
	footer={(!failed && message) ||
		'Keys and passwords are left out. Calendar links stay in, so keep the file private.'}
>
	<!-- On a Mac a labelled row with its buttons trailing, as in macOS settings; on a phone or
	     an iPad two blue rows, as iOS lists actions. -->
	<div
		class="hidden min-h-11 items-center justify-between gap-3 py-2 mac:flex"
		data-setting="Backup"
	>
		<span class="text-[0.9375rem] mac:text-[13px] split:text-[17px]">Settings file</span>
		<span class="flex gap-2">
			<!-- Export first, as on a phone. -->
			<Btn size="small" variant="outline" color="secondary" class="if-hit" onclick={download}
				>Export Settings…</Btn
			>
			<Btn
				size="small"
				variant="outline"
				color="secondary"
				class="if-hit"
				onclick={() => input?.click()}>Restore from File…</Btn
			>
		</span>
	</div>
	<div class="mac:hidden">
		<button
			type="button"
			class="flex min-h-11 w-full items-center py-2 text-left text-[1.0625rem] split:text-[17px] mac:text-[13px] text-primary"
			onclick={download}>Export Settings…</button
		>
		<button
			type="button"
			class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[1.0625rem] split:text-[17px] mac:text-[13px] text-primary"
			onclick={() => input?.click()}>Restore from File…</button
		>
	</div>
	<div class="contents">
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
	<!-- Results are spoken (the footnote swap alone isn't), and a file that can't be read is
	     an alert in red, as other errors on the page are. -->
	{#if failed}
		<p
			class="pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
			role="alert"
		>
			{message}
		</p>
	{/if}
	<span class="sr-only" aria-live="polite">{failed ? '' : message}</span>
</PageCard>

{#if pending}
	<AlertDialog
		title={pending.removed > 0
			? pending.removed === 1
				? 'This file removes an account'
				: `This file removes ${pending.removed} accounts`
			: pending.replacing === 1
				? 'Replace your unsaved change?'
				: `Replace your ${pending.replacing} unsaved changes?`}
		message={[
			pending.removed > 0 ? 'Their photos leave the frame.' : '',
			pending.replacing > 0
				? `Loading the file replaces ${pending.replacing === 1 ? 'the change' : 'the changes'} you haven’t saved.`
				: '',
			'You can undo it right after.'
		]
			.filter(Boolean)
			.join(' ')}
		buttons={[
			{ label: 'Cancel', role: 'cancel', preferred: true, onclick: () => (pending = null) },
			{
				label: 'Restore',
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
