<script lang="ts">
	interface Props {
		title: string;
		value: string;
		secret?: boolean;
		/** Show a Copy button (default) */
		copyable?: boolean;
		oncopy?: () => void;
	}

	let { title, value, secret = false, copyable = true, oncopy }: Props = $props();

	let revealed = $state(false);
	let copied = $state(false);

	async function copy() {
		oncopy?.();
		try {
			await navigator.clipboard.writeText(value);
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			revealed = true;
		}
	}
</script>

<!-- A read-only value: label, the value in secondary text, then text buttons. Never a fake input.
     Shown values wrap rather than cut off: they're what someone types on a TV. -->
<div
	class="border-sep flex min-h-11 flex-wrap items-center gap-x-4 gap-y-0.5 border-t py-1.5 first:border-t-0"
	data-setting={title}
>
	<span class="shrink-0 text-[0.9375rem] md:text-[0.875rem]">{title}</span>
	<!-- What doesn't fit beside the title goes under it, rather than breaking mid-number. -->
	<span class="flex max-w-full min-w-0 flex-auto items-center gap-4">
		<span
			class="text-label-2 min-w-0 flex-1 text-right text-[0.9375rem] select-all md:text-[0.875rem] {secret &&
			!revealed
				? 'truncate tracking-[0.15em]'
				: '[overflow-wrap:anywhere]'}">{secret && !revealed ? '••••••••••••' : value}</span
		>
		{#if secret}
			<button
				type="button"
				class="if-hit shrink-0 text-[0.9375rem] text-primary md:text-[0.875rem]"
				onclick={() => (revealed = !revealed)}>{revealed ? 'Hide' : 'Show'}</button
			>
		{/if}
		{#if copyable}
			<button
				type="button"
				class="if-hit shrink-0 text-[0.9375rem] text-primary md:text-[0.875rem]"
				onclick={copy}>{copied ? 'Copied' : 'Copy'}</button
			>
		{/if}
	</span>
	<span class="sr-only" aria-live="polite">{copied ? `${title} copied` : ''}</span>
</div>
