<script lang="ts">
	interface Props {
		title: string;
		value: string;
		secret?: boolean;
		/** Show a Copy button (default) */
		copyable?: boolean;
	}

	let { title, value, secret = false, copyable = true }: Props = $props();

	let revealed = $state(false);
	let copied = $state(false);

	async function copy() {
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
     Shown values are never cut off, since they're what someone types on a TV: when the value and
     its buttons don't fit beside the label they move to their own line together, and only a value
     longer than a whole line wraps. A hidden secret is dots and can shrink instead. -->
<div
	class="border-sep flex min-h-11 flex-wrap items-center gap-x-4 gap-y-0.5 border-t py-1.5 first:border-t-0"
	data-setting={title}
>
	<span class="shrink-0 text-[0.9375rem] mac:text-[13px]! md:text-[0.875rem]">{title}</span>
	<span
		class="flex max-w-full items-center justify-end gap-4 {secret && !revealed
			? 'min-w-0 flex-1'
			: 'shrink-0 grow'}"
	>
		<span
			class="text-label-2 min-w-0 text-right text-[0.9375rem] mac:text-[13px]! select-all md:text-[0.875rem] {secret &&
			!revealed
				? 'truncate tracking-[0.15em]'
				: '[overflow-wrap:anywhere]'}">{secret && !revealed ? '••••••••••••' : value}</span
		>
		{#if secret}
			<button
				type="button"
				class="if-hit shrink-0 text-[0.9375rem] mac:text-[13px]! text-primary md:text-[0.875rem]"
				onclick={() => (revealed = !revealed)}>{revealed ? 'Hide' : 'Show'}</button
			>
		{/if}
		{#if copyable}
			<button
				type="button"
				class="if-hit shrink-0 text-[0.9375rem] mac:text-[13px]! text-primary md:text-[0.875rem]"
				onclick={copy}>{copied ? 'Copied' : 'Copy'}</button
			>
		{/if}
	</span>
	<span class="sr-only" aria-live="polite">{copied ? `${title} copied` : ''}</span>
</div>
