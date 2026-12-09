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
	import { tick, untrack } from 'svelte';
	import { fade } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { holdFocus, type FocusReturn } from './modal-focus';
	import { scale } from './motion';
	import { alertOrder } from './alert-order';
	import { measureButton, mustStack, resizeGuard } from './alert-fit';

	interface Props {
		title: string;
		message?: string;
		/** In reading order; each platform arranges them its own way (see alert-order.ts). Two
		 * buttons sit side by side; three or more, or labels too long for half the width, stack. */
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
	// Two buttons sit side by side, in equal halves, unless a label doesn't fit its half: then
	// they stack full width, as both iOS and macOS do. Measured, since labels and text size vary.
	let tooLong = $state(false);
	let stacked = $derived(buttons.length > 2 || tooLong);
	let cancel = $derived(buttons.find((b) => b.role === 'cancel'));
	// The order each platform puts them in, which is also the Tab order:
	// iPhone side by side, Cancel on the left; stacked, Cancel at the bottom.
	let phoneOrder = $derived(
		stacked ? alertOrder(buttons, 'phone-stacked') : alertOrder(buttons, 'phone-row')
	);
	// Mac side by side, the preferred button on the right; stacked, it goes on top.
	let macOrder = $derived(
		stacked ? alertOrder(buttons, 'mac-stacked') : alertOrder(buttons, 'mac-row')
	);

	// The label of the button that last had focus: crossing the Mac/iPhone breakpoint hides the
	// row it was in (focus drops to the page before any resize handler runs), so it is put back
	// on the same button in the row now shown.
	let lastFocused: string | null = null;
	const visibleRow = () =>
		[...(panel?.querySelectorAll<HTMLElement>('[data-alert-row]') ?? [])].find(
			(el) => el.getClientRects().length > 0
		);

	/** Whether a button's label is cut off in the row shown on this device. */
	async function measure() {
		if (buttons.length !== 2) return;
		tooLong = false;
		await tick();
		tooLong = mustStack(
			[...(visibleRow()?.querySelectorAll<HTMLElement>('button') ?? [])].map((b) =>
				measureButton(b)
			)
		);
		await tick();
		// Focus may still sit on a button the breakpoint just hid (browsers move it to the page
		// a moment later), so a hidden one counts as lost too.
		const at = document.activeElement as HTMLElement | null;
		if (lastFocused && (!at || !panel?.contains(at) || !at.getClientRects().length)) {
			[...(visibleRow()?.querySelectorAll<HTMLElement>('button') ?? [])]
				.find((b) => b.textContent === lastFocused)
				?.focus();
		}
	}
	$effect(() => {
		void buttons.map((b) => b.label).join();
		// Held for two frames after each measure (stacking resizes the row), never dropped.
		const guard = resizeGuard(
			() => void measure(),
			(callback) => requestAnimationFrame(callback)
		);
		untrack(guard.run);
		const onFocus = (e: FocusEvent) => (lastFocused = (e.target as HTMLElement).textContent);
		panel?.addEventListener('focusin', onFocus);
		// A ResizeObserver also catches what fires no resize event: a larger text size, the font
		// loading, the breakpoint flipping which row is shown.
		const observer = new ResizeObserver(() => guard.resized());
		for (const row of panel?.querySelectorAll('[data-alert-row]') ?? []) observer.observe(row);
		return () => {
			observer.disconnect();
			panel?.removeEventListener('focusin', onFocus);
		};
	});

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
     buttons in a row under a hairline (stacked when there are three, or a label doesn't fit). -->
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
		class="relative w-[270px] overflow-hidden rounded-[14px] bg-[rgb(242_242_247/0.97)] text-center shadow-[0_16px_48px_rgb(0_0_0/0.25)] backdrop-blur-xl mac:w-[260px] mac:rounded-[12px] dark:bg-[rgb(44_44_46/0.97)]"
		transition:scale={{ start: 1.08, duration: 180, easing: cubicOut }}
	>
		<div class="px-4 pt-5 pb-4">
			<!-- A Mac alert carries the app's icon. -->
			<img src="/logo.svg" alt="" class="mx-auto mb-2.5 hidden h-12 w-12 mac:block" />
			<h2
				id="{uid}-title"
				class="text-[17px] leading-snug font-semibold mac:text-[13px] mac:font-bold"
			>
				{title}
			</h2>
			{#if message}
				<!-- A line break in the message starts a note of its own ("Unsaved changes will be
				     lost."), a little apart from the rest. -->
				<div id="{uid}-message" class="mt-1 text-[13px] leading-snug mac:text-[11px]">
					{#each message.split('\n') as part, i (i)}
						<p class={i ? 'mt-1' : ''}>{part}</p>
					{/each}
				</div>
			{/if}
		</div>
		<!-- iPhone and iPad: text buttons under a hairline. -->
		<div
			data-alert-row
			class="border-sep border-t mac:hidden {stacked
				? 'flex flex-col'
				: buttons.length === 1
					? 'grid grid-cols-1'
					: 'grid grid-cols-2'}"
		>
			{#each phoneOrder as button (button.label)}
				<button
					type="button"
					data-preferred={button.preferred ? '' : undefined}
					class="min-h-11 px-3 text-[17px] focus-visible:bg-black/10 focus-visible:!outline-none dark:focus-visible:bg-white/15 border-sep {stacked
						? 'border-t py-2 leading-snug first:border-t-0'
						: 'overflow-hidden border-l whitespace-nowrap first:border-l-0'} {button.preferred
						? 'font-semibold'
						: ''} {button.role === 'destructive'
						? 'text-[#d70015] dark:text-[#ff6961]'
						: 'text-primary'} hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/10"
					onclick={button.onclick}><span data-label>{button.label}</span></button
				>
			{/each}
		</div>
		<!-- Mac: push buttons, the default filled with the accent, as macOS alerts have them. -->
		<div
			data-alert-row
			class="hidden gap-2 px-4 pb-4 {stacked
				? 'mac:flex mac:flex-col'
				: buttons.length === 1
					? 'mac:grid mac:grid-cols-1'
					: 'mac:grid mac:grid-cols-2'}"
		>
			{#each macOrder as button (button.label)}
				<button
					type="button"
					data-preferred={button.preferred ? '' : undefined}
					class="min-h-[28px] rounded-[6px] px-2 text-[13px] font-medium shadow-[0_0.5px_1px_rgb(0_0_0/0.15)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--if-accent-fill)] {stacked
						? 'w-full py-1 leading-snug'
						: 'overflow-hidden whitespace-nowrap'} {button.preferred
						? 'bg-accent'
						: button.role === 'destructive'
							? 'bg-black/[0.06] text-[#bf0010] dark:bg-white/[0.12] dark:text-[#ff9b96]'
							: 'bg-black/[0.06] dark:bg-white/[0.12]'}"
					onclick={button.onclick}><span data-label>{button.label}</span></button
				>
			{/each}
		</div>
	</div>
</div>
