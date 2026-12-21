<script lang="ts">
	import SettingRow from './setting-row.svelte';
	import Toggle from './toggle.svelte';

	interface Props {
		/** The row's title, which also names the switch for VoiceOver. */
		title: string;
		description?: string;
		/** Indent under a parent row. */
		nested?: boolean;
		checked: boolean | null | undefined;
		onchange: (checked: boolean) => void;
	}

	let { title, description, nested = false, checked, onchange }: Props = $props();
</script>

<!-- A settings row whose control is one switch. -->
<SettingRow {title} {description} {nested}>
	{#snippet control()}
		<Toggle aria-label={title} {checked} onCheckedChange={onchange} />
	{/snippet}
</SettingRow>
