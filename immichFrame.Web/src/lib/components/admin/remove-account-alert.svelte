<script lang="ts">
	import AlertDialog from './alert-dialog.svelte';

	interface Props {
		/** What the alert calls the account ("Remove Family?"). */
		label: string;
		onremove: () => void;
		oncancel: () => void;
	}

	let { label, onremove, oncancel }: Props = $props();
</script>

<!-- The account is named, not "it": it's usually a person ("Grandma’s photos"). -->
<AlertDialog
	title={`Remove ${label}?`}
	message={`${label}’s photos leave the frame. You can undo this right after.`}
	buttons={[
		{ label: 'Cancel', role: 'cancel', preferred: true, onclick: oncancel },
		{ label: 'Remove', role: 'destructive', onclick: onremove }
	]}
/>
