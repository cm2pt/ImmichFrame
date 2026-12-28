<script lang="ts">
	import PageCard from './page-card.svelte';
	import type { AdminPreview } from './admin-preview.svelte';

	interface Props {
		preview: AdminPreview;
		/** Why no sample can be asked for now (no saved account connects, or ImmichFrame isn’t
		 * responding), said in place of the photos; null when it can. */
		unavailable?: string | null;
	}

	let { preview, unavailable = null }: Props = $props();
	// The page loads the sample (once an account can show photos); Shuffle asks for another.
	let empty = $derived(preview.state === 'ready' && preview.items.length === 0);
</script>

<PageCard
	title="Up next"
	footer="A sample of what will show next, to spot screenshots or receipts that slip in."
>
	{#snippet actions()}
		<button
			type="button"
			class="if-hit text-primary disabled:opacity-40"
			disabled={!!unavailable || preview.state === 'loading' || preview.state === 'error' || empty}
			onclick={() => preview.load(4)}>Shuffle</button
		>
	{/snippet}
	<div class="py-4">
		{#if unavailable}
			<p class="text-label-2 text-center text-[0.875rem] mac:text-[11px] split:text-[15px]">
				{unavailable}
			</p>
		{:else if preview.state === 'error'}
			<p class="text-[0.8125rem] split:text-[13px] mac:text-[13px]">
				{preview.message}
				<button class="if-hit text-primary" onclick={() => preview.load(4)}>Try Again</button>
			</p>
		{:else if empty}
			<!-- Nothing to sample: no account yet, or nothing matches what's turned on. -->
			<p class="text-label-2 text-center text-[0.875rem] mac:text-[11px] split:text-[15px]">
				No photos to show yet. Add an account, or turn on more photos for one.
			</p>
		{:else}
			<div class="grid grid-cols-4 gap-2">
				{#each preview.state === 'ready' ? preview.items : [0, 1, 2, 3].map(() => null) as item, i (item?.id ?? i)}
					<div class="bg-fill aspect-[3/4] overflow-hidden rounded-[8px]">
						{#if item?.url}
							<img
								src={item.url}
								alt={item.fileName ?? ''}
								title={[item.fileName, item.city].filter(Boolean).join(', ')}
								class="h-full w-full object-cover"
							/>
						{/if}
					</div>
				{/each}
			</div>
		{/if}
	</div>
</PageCard>
