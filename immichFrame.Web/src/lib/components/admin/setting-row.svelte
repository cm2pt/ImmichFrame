<script lang="ts">
	import type { Snippet } from 'svelte';
	import { describeControls } from './describe-controls';

	interface Props {
		title: string;
		description?: string;
		/** A leading 29 px tile (System Settings style), when the row needs an icon. */
		icon?: Snippet;
		/** The control on the right (switch, choices…). */
		control?: Snippet;
		/** Anything that needs the full width under the title. */
		children?: Snippet;
		/** Indent under a parent row (e.g. memory types under Memories). */
		nested?: boolean;
		/** A control that needs room (a slider): full width when it wraps under the title. */
		wide?: boolean;
		/** Can't be used right now: the title dims, as a dimmed row in System Settings does. */
		disabled?: boolean;
		id?: string;
	}

	let {
		title,
		description,
		icon,
		control,
		children,
		nested = false,
		wide = false,
		disabled = false,
		id
	}: Props = $props();
	const uid = $props.id();
	// The subtitle explains the row: its controls point at it, so VoiceOver reads it with them.
	let describedBy = $derived(description ? `${uid}-description` : null);
</script>

<!-- A dimmed row is a disabled group, so its dimmed title reads as part of a control that can't
     be used (and contrast checks, like WCAG's, leave it out) rather than as faint body text. -->
<div
	class="border-sep min-h-11 border-t py-2.5 first:border-t-0 {nested ? 'ml-4 split:ml-6' : ''}"
	{id}
	data-setting={title}
	role={disabled ? 'group' : undefined}
	aria-disabled={disabled || undefined}
	aria-labelledby={disabled ? `${uid}-title` : undefined}
>
	<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
		<!-- A real basis (not flex-1's 0) so the control wraps under the title when both don't
		     fit, instead of covering it. -->
		<!-- Beside a wide control (a slider) it grows a thousand times as fast, so the control
		     keeps its width there and takes the whole line only once it wraps. -->
		<div
			class="flex min-w-0 {nested
				? 'flex-[1_1_4rem]'
				: wide
					? 'flex-[1000_1_8rem]'
					: 'flex-[1_1_8rem]'} items-center gap-3"
		>
			{#if icon}{@render icon()}{/if}
			<div class="min-w-0">
				<p
					id="{uid}-title"
					class="text-[0.9375rem] mac:text-[13px] leading-snug split:text-[17px] {disabled
						? 'text-label-3'
						: ''}"
				>
					{title}
				</p>
				{#if description}
					<p
						id="{uid}-description"
						class="text-label-2 mt-0.5 text-[0.8125rem] mac:text-[11px] leading-snug split:text-[15px]"
					>
						{description}
					</p>
				{/if}
			</div>
		</div>
		{#if control}
			<div
				use:describeControls={describedBy}
				class="flex max-w-full min-w-0 flex-wrap items-center gap-2.5 sm:justify-end {wide
					? 'w-full sm:w-auto sm:grow'
					: ''}"
			>
				{@render control()}
			</div>
		{/if}
	</div>
	{#if children}
		<!-- Hidden when the snippet renders nothing (Keep images on disk off), so the row keeps its
		     single-line height. -->
		<div use:describeControls={describedBy} class="mt-2.5 pb-0.5 empty:hidden">
			{@render children()}
		</div>
	{/if}
</div>
