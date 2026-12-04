<script lang="ts" module>
	export interface AlertButton {
		label: string;
		/** cancel: the Escape key and the dimmed background choose it. destructive: red. */
		role?: 'default' | 'cancel' | 'destructive';
		/** The preferred choice: bold, and focused when the alert opens. */
		preferred?: boolean;
		onclick: () => void;
	}
</script>

<script lang="ts">
	import { fade, scale } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { untrack } from 'svelte';
	import { holdFocus, type FocusReturn } from './modal-focus';

	interface Props {
		title: string;
		message?: string;
		/** In reading order. Two buttons sit side by side; three or more stack, as in iOS. */
		buttons: AlertButton[];
		/**
		 * What to focus again when the alert closes: an element's id, or a function asked then
		 * (when the alert's action removes its opener).
		 */
		returnFocusTo?: FocusReturn;
	}

	let { title, message, buttons, returnFocusTo }: Props = $props();

	const uid = $props.id();
	let panel: HTMLElement | undefined = $state();
	let stacked = $derived(buttons.length > 2);
	let cancel = $derived(buttons.find((b) => b.role === 'cancel'));

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	let root: HTMLElement | undefined = $state();
	$effect(() => {
		// The page behind goes inert, Tab stays in the alert, and focus returns when it closes.
		const returnTo = untrack(() => returnFocusTo);
		const release = root ? holdFocus(root, returnTo) : () => {};
		const timer = setTimeout(() => {
			// The buttons shown on this device (the iPhone and Mac rows are both in the page).
			const shown = (sel: string) =>
				[...(panel?.querySelectorAll<HTMLElement>(sel) ?? [])].find(
					(el) => el.getClientRects().length > 0
				);
			(shown('[data-preferred]') ?? shown('button'))?.focus();
		}, 30);
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				// The alert answers Escape alone: a sheet underneath must not also close.
				e.preventDefault();
				e.stopImmediatePropagation();
				cancel?.onclick();
			}
		};
		window.addEventListener('keydown', onKey, true);
		return () => {
			clearTimeout(timer);
			window.removeEventListener('keydown', onKey, true);
			release();
		};
	});
</script>

<!-- Apple's alert: a small centred card over a dimmed page, title and message centred, the
     buttons in a row under a hairline (stacked when there are three). -->
<!-- Transparent: .if-admin carries the page's opaque background, which would hide the page. -->
<div
	use:portal
	bind:this={root}
	class="if-admin fixed inset-0 z-[60] flex items-center justify-center p-6"
	style="background:transparent"
>
	<!-- The dimmed page ignores clicks, as an Apple alert does: answer it with a button. -->
	<div
		class="absolute inset-0 bg-black/30 dark:bg-black/55"
		transition:fade={{ duration: 120 }}
	></div>
	<div
		bind:this={panel}
		role="alertdialog"
		aria-modal="true"
		aria-labelledby="{uid}-title"
		aria-describedby={message ? `${uid}-message` : undefined}
		class="relative w-[270px] overflow-hidden rounded-[14px] bg-[rgb(242_242_247/0.97)] text-center shadow-[0_16px_48px_rgb(0_0_0/0.25)] backdrop-blur-xl md:w-[260px] md:rounded-[12px] dark:bg-[rgb(44_44_46/0.97)]"
		transition:scale={{ start: 1.08, duration: 180, easing: cubicOut }}
	>
		<div class="px-4 pt-5 pb-4">
			<!-- A Mac alert carries the app's icon. -->
			<img src="/logo.svg" alt="" class="mx-auto mb-2.5 hidden h-12 w-12 md:block" />
			<h2 id="{uid}-title" class="text-[1.0625rem] leading-snug font-semibold md:text-[0.875rem]">
				{title}
			</h2>
			{#if message}
				<!-- A line break in the message starts a note of its own ("Unsaved changes will be
				     lost."), a little apart from the rest. -->
				<div id="{uid}-message" class="mt-1 text-[0.8125rem] leading-snug md:text-[0.75rem]">
					{#each message.split('\n') as part, i (i)}
						<p class={i ? 'mt-1' : ''}>{part}</p>
					{/each}
				</div>
			{/if}
		</div>
		<!-- iPhone: text buttons under a hairline. -->
		<div
			class="border-sep border-t md:hidden {stacked
				? 'flex flex-col'
				: buttons.length === 1
					? 'grid grid-cols-1'
					: 'grid grid-cols-2'}"
		>
			{#each buttons as button (button.label)}
				<button
					type="button"
					data-preferred={button.preferred ? '' : undefined}
					class="min-h-11 px-3 text-[1.0625rem] focus-visible:bg-black/10 focus-visible:!outline-none md:text-[0.875rem] dark:focus-visible:bg-white/15 border-sep {stacked
						? 'border-t first:border-t-0'
						: 'border-l first:border-l-0'} {button.preferred
						? 'font-semibold'
						: ''} {button.role === 'destructive'
						? 'text-[#d70015] dark:text-[#ff6961]'
						: 'text-primary'} hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/10"
					onclick={button.onclick}>{button.label}</button
				>
			{/each}
		</div>
		<!-- Mac: push buttons, the default filled with the accent, as macOS alerts have them. -->
		<div class="hidden gap-2 px-4 pb-4 md:flex {stacked ? 'flex-col' : ''}">
			{#each buttons as button (button.label)}
				<button
					type="button"
					data-preferred={button.preferred ? '' : undefined}
					class="h-7 flex-1 rounded-[6px] px-3 text-[13px] font-medium shadow-[0_0.5px_1px_rgb(0_0_0/0.15)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--if-accent-fill)] {button.preferred
						? `bg-[var(--if-accent-fill)] text-white ${stacked ? 'order-first' : 'order-last'}`
						: button.role === 'destructive'
							? 'bg-black/[0.06] text-[#d70015] dark:bg-white/[0.12] dark:text-[#ff6961]'
							: 'bg-black/[0.06] dark:bg-white/[0.12]'}"
					onclick={button.onclick}>{button.label}</button
				>
			{/each}
		</div>
	</div>
</div>
