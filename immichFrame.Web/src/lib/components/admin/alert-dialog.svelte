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

	interface Props {
		title: string;
		message?: string;
		/** In reading order. Two buttons sit side by side; three or more stack, as in iOS. */
		buttons: AlertButton[];
		/** id of the element to focus again when the alert closes. */
		returnFocusTo?: string;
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

	$effect(() => {
		const opener = document.activeElement as HTMLElement | null;
		const timer = setTimeout(() => {
			const preferred = panel?.querySelector<HTMLElement>('[data-preferred]');
			(preferred ?? panel?.querySelector<HTMLElement>('button'))?.focus();
		}, 30);
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				// The alert answers Escape alone: a sheet underneath must not also close.
				e.preventDefault();
				e.stopImmediatePropagation();
				cancel?.onclick();
			}
			// Focus stays inside the alert, as with a real modal.
			if (e.key === 'Tab' && panel) {
				const all = [...panel.querySelectorAll<HTMLElement>('button')];
				const i = all.indexOf(document.activeElement as HTMLElement);
				e.preventDefault();
				all[(i + (e.shiftKey ? all.length - 1 : 1)) % all.length]?.focus();
			}
		};
		window.addEventListener('keydown', onKey, true);
		return () => {
			clearTimeout(timer);
			window.removeEventListener('keydown', onKey, true);
			const back = returnFocusTo ? document.getElementById(returnFocusTo) : opener;
			requestAnimationFrame(() => back?.focus());
		};
	});
</script>

<!-- Apple's alert: a small centred card over a dimmed page, title and message centred, the
     buttons in a row under a hairline (stacked when there are three). -->
<!-- Transparent: .if-admin carries the page's opaque background, which would hide the page. -->
<div
	use:portal
	class="if-admin fixed inset-0 z-[60] flex items-center justify-center p-6"
	style="background:transparent"
>
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="absolute inset-0 bg-black/30 dark:bg-black/55"
		transition:fade={{ duration: 120 }}
		onclick={() => cancel?.onclick()}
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
			<h2 id="{uid}-title" class="text-[1.0625rem] leading-snug font-semibold md:text-[0.875rem]">
				{title}
			</h2>
			{#if message}
				<p id="{uid}-message" class="mt-1 text-[0.8125rem] leading-snug md:text-[0.75rem]">
					{message}
				</p>
			{/if}
		</div>
		<div class="border-sep border-t {stacked ? 'flex flex-col' : 'grid grid-cols-2'}">
			{#each buttons as button (button.label)}
				<button
					type="button"
					data-preferred={button.preferred ? '' : undefined}
					class="min-h-11 px-3 text-[1.0625rem] focus-visible:bg-black/5 focus-visible:outline-none md:text-[0.875rem] dark:focus-visible:bg-white/10 border-sep {stacked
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
	</div>
</div>
