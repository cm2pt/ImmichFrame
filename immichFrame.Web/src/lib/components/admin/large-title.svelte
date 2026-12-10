<script lang="ts">
	import { slide } from './motion';

	interface Props {
		title: string;
		/** iOS collapses the large title while the search field is in use. */
		collapsed?: boolean;
	}

	let { title, collapsed = false }: Props = $props();
</script>

{#if !collapsed}
	<h1
		data-page-title
		tabindex="-1"
		class="mb-4 text-[2.125rem] split:text-[34px] leading-tight font-bold tracking-[-0.02em] outline-none"
		transition:slide={{ duration: 180 }}
	>
		{title}
	</h1>
{:else}
	<!-- Out of sight, the page keeps its heading for VoiceOver's headings list. -->
	<h1 class="sr-only">{title}</h1>
{/if}
