<script lang="ts">
	import Glyph from './glyph.svelte';

	interface Option {
		value: string;
		label: string;
		/** What the button shows on a phone when the label is long ("14:30" for
		 * "14:30 · 24-hour"); the menu always lists the full label. */
		short?: string;
	}

	interface Props {
		options: Option[];
		value: string | undefined;
		label: string;
		onchange: (value: string) => void;
		disabled?: boolean;
	}

	let { options, value, label, onchange, disabled = false }: Props = $props();
	let chosen = $derived(options.find((o) => o.value === value));
	let current = $derived(chosen?.label ?? '');
	let short = $derived(chosen?.short ?? current);
</script>

<!-- Apple's pop-up button: the current value and an up-down chevron. A native <select>
     underneath opens the system's own menu (and its picker wheel on iPhone). It is clipped to
     the button: unclipped, its width (that of the longest option) widened the page on phones.
     The wrapper is a flex box, so the button never sits on a surrounding line of text (it sat a
     pixel below the row label's baseline). On a Mac it is 24 px with the label's line height and
     shows a soft rounded fill under the pointer, as fields do; it is drawn shifted right by its
     own padding (a translate, which leaves the layout alone; leftwards in right-to-left text), so
     the chevron ends on the row's trailing edge. Sizes in px: the page's root size is the frame's
     17 px, so h-6 would be 25.5 px. -->
<span class="flex max-w-full min-w-0 mac:translate-x-[8px] mac:rtl:-translate-x-[8px]">
	<label
		class="if-popup relative inline-flex h-11 -my-1.5 max-w-full split:my-0 split:h-7 min-w-0 cursor-pointer overflow-hidden items-center gap-1.5 rounded-[7px] max-split:text-primary split:ps-2 text-[0.875rem] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary split:text-[17px] mac:h-[24px] mac:pe-[8px] mac:text-[13px] mac:leading-[1.375] transition-[background-color] pointer-fine:hover:bg-black/5 dark:pointer-fine:hover:bg-white/8 {disabled
			? 'pointer-events-none opacity-40'
			: ''}"
	>
		{#if short !== current}
			<span class="truncate sm:hidden">{short}</span>
			<span class="hidden truncate sm:inline">{current}</span>
		{:else}
			<span class="truncate">{current}</span>
		{/if}
		<Glyph name="chevronsUpDown" size={13} stroke={2} class="text-label-2" />
		<select
			class="absolute inset-0 h-full w-full min-w-0 cursor-pointer opacity-0"
			aria-label={label}
			{disabled}
			{value}
			onchange={(e) => onchange(e.currentTarget.value)}
		>
			{#each options as option (option.value)}
				<option value={option.value}>{option.label}</option>
			{/each}
		</select>
	</label>
</span>
