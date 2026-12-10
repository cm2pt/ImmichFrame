<script lang="ts">
	import Glyph from './glyph.svelte';

	interface Props {
		/** The page's title, centred in the bar. */
		title: string;
		/** The parent's name on a page pushed inside a section ("Slideshow & Look"); none at a
		 * section's top level. */
		back?: string | null;
		/** Whether the page has scrolled under the bar. */
		scrolled: boolean;
		onback: () => void;
	}

	let { title, back = null, scrolled, onback }: Props = $props();
	let backWidth = $state(0);
</script>

<!-- A touch iPad's nav bar over the page, as iPadOS Settings has it: pinned, the title centred
     in 17 pt semibold and always shown (the page has no large title there; the sidebar has the
     app's), and "‹ Parent" on a page pushed inside a section. Transparent at the top; the
     material and hairline come in once the page scrolls under it. -->
<div
	class="if-pane-bar sticky top-0 z-20 -mx-10 -mt-10 mb-6 hidden h-[50px] items-center border-b px-2 transition-[background-color,border-color] duration-200 ipad:flex {scrolled
		? 'border-sep bg-[rgb(249_249_249/0.92)] backdrop-blur-[20px] backdrop-saturate-[180%] dark:bg-[rgb(22_22_22/0.92)]'
		: 'border-transparent'}"
>
	{#if back}
		<button
			type="button"
			bind:clientWidth={backWidth}
			class="relative z-10 flex min-h-11 max-w-[40%] min-w-11 items-center gap-0.5 rounded-md px-1 text-[17px] text-primary"
			aria-label="Back to {back}"
			onclick={onback}
		>
			<Glyph name="chevronLeft" size={22} stroke={2.2} />
			<span class="truncate">{back}</span>
		</button>
	{/if}
	<!-- The heading itself stays in the page for VoiceOver and focus; this is its picture. -->
	<span
		class="pointer-events-none absolute left-1/2 -translate-x-1/2 truncate text-center text-[17px] font-semibold"
		style="max-width: calc(100% - {2 * backWidth + 32}px)"
		aria-hidden="true">{title}</span
	>
</div>
