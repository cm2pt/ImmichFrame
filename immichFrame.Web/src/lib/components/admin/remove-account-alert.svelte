<script lang="ts">
	import type { ServerAccountSettings } from '$lib/immichFrameApi';
	import AlertDialog from './alert-dialog.svelte';
	import { removeAccountMessage } from './admin-save-words';

	interface Props {
		/** What the alert calls the account ("Remove Family?"). */
		label: string;
		/** The accounts as saved, and as edited: the alert promises Undo only when the save keeps it. */
		savedAccounts: ServerAccountSettings[];
		accounts: ServerAccountSettings[];
		index: number;
		onremove: () => void;
		oncancel: () => void;
	}

	let { label, savedAccounts, accounts, index, onremove, oncancel }: Props = $props();
</script>

<AlertDialog
	title={`Remove ${label}?`}
	message={removeAccountMessage(savedAccounts, accounts, index, label)}
	buttons={[
		{ label: 'Cancel', role: 'cancel', preferred: true, onclick: oncancel },
		{ label: 'Remove', role: 'destructive', onclick: onremove }
	]}
/>
