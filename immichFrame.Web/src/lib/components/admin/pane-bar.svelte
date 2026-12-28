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
	// As iOS lays out a nav bar: the title is centred and never cut off; the back button gets
	// the room on either side of it. The parent's name while it fits there, else "Back", else
	// the chevron alone. Each width is measured from a hidden copy in the bar's font.
	let barWidth = $state(0);
	let labelWidth = $state(0);
	let backWordWidth = $state(0);
	let titleWidth = $state(0);
	// The bar's padding (8 each side), a gap before the title (8), and the button's chevron and
	// padding (30) around its words.
	let sideRoom = $derived((barWidth - 16 - titleWidth) / 2 - 8);
	let backText = $derived(
		labelWidth + 30 <= sideRoom ? back : backWordWidth + 30 <= sideRoom ? 'Back' : ''
	);
</script>

<!-- A touch iPad's nav bar over the page, as iPadOS Settings has it: pinned, the title centred
     in 17 pt semibold and always shown (the page has no large title there; the sidebar has the
     app's), and "‹ Parent" on a page pushed inside a section. Transparent at the top; the
     material and hairline come in once the page scrolls under it. -->
<div
	bind:clientWidth={barWidth}
	class="if-pane-bar sticky top-0 z-20 -mx-10 -mt-10 ipad:-mx-[20px] mb-6 hidden h-[50px] items-center border-b px-2 transition-[background-color,border-color] duration-200 ipad:flex {scrolled
		? 'border-sep bg-[rgb(249_249_249/0.92)] backdrop-blur-[20px] backdrop-saturate-[180%] dark:bg-[rgb(22_22_22/0.92)]'
		: 'border-transparent'}"
>
	{#if back}
		<button
			type="button"
			bind:clientWidth={backWidth}
			class="relative z-10 flex min-h-11 min-w-11 shrink-0 items-center gap-0.5 rounded-md px-1 text-[17px] whitespace-nowrap text-primary"
			aria-label="Back to {back}"
			onclick={onback}
		>
			<Glyph name="chevronLeft" size={22} stroke={2.2} />
			{#if backText}<span>{backText}</span>{/if}
		</button>
		<span
			bind:clientWidth={labelWidth}
			class="pointer-events-none invisible absolute text-[17px] whitespace-nowrap"
			aria-hidden="true">{back}</span
		>
		<span
			bind:clientWidth={backWordWidth}
			class="pointer-events-none invisible absolute text-[17px] whitespace-nowrap"
			aria-hidden="true">Back</span
		>
	{/if}
	<span
		bind:clientWidth={titleWidth}
		class="pointer-events-none invisible absolute text-[17px] font-semibold whitespace-nowrap"
		aria-hidden="true">{title}</span
	>
	<!-- The heading itself stays in the page for VoiceOver and focus; this is its picture. A
	     title longer than the room beside the chevron wraps rather than being cut off. -->
	<span
		class="pointer-events-none absolute left-1/2 -translate-x-1/2 text-center text-[17px] leading-tight font-semibold text-balance"
		style="width: max-content; max-width: calc(100% - {2 * backWidth + 16}px)"
		aria-hidden="true">{title}</span
	>
</div>
