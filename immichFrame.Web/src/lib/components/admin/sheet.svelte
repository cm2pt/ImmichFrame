<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import { fade } from 'svelte/transition';
	import { sheetMotion } from './motion';
	import { holdFocus, type FocusReturn } from './modal-focus';
	import { focusLost, nextRequired, pressFromField, returnAction } from './sheet-default';
	import { initialFocusIn } from './focus-keep';

	interface Props {
		title: string;
		onclose: () => void;
		/** id of the element that opened the sheet, to focus again when it closes. */
		returnFocusTo?: FocusReturn;
		children: Snippet;
		/** Buttons for the bottom of the desktop sheet; defaults to a prominent Done. */
		actions?: Snippet;
		/** Leaves the phone nav bar untitled when the content already starts with the name. */
		hideTitle?: boolean;
		/** A sheet that creates something: Cancel and this button (e.g. Add) instead of Done,
		 * in the phone's nav bar and at the bottom right on desktop. */
		confirm?: {
			label: string;
			disabled?: boolean;
			/** Drawn as a plain button, not the default one (Add Anyway): Return doesn't press it. */
			plain?: boolean;
			/** Working on it (Verifying…): it can't be pressed, but stays focusable (aria-disabled),
			 * as a disabled button would drop keyboard and VoiceOver focus to the page. */
			busy?: boolean;
			onconfirm: () => void;
		};
		/** The id of what to focus when the sheet opens (a field row's id focuses its field);
		 * by default the sheet itself. */
		initialFocus?: string;
		/** Done is off while something in the sheet can't be kept as it is. */
		doneDisabled?: boolean;
	}

	let {
		title,
		onclose,
		returnFocusTo,
		children,
		actions,
		hideTitle = false,
		confirm,
		doneDisabled = false,
		initialFocus
	}: Props = $props();
	const confirmNow = () => {
		if (confirm && !confirm.busy && !confirm.disabled) confirm.onconfirm();
	};

	let panel: HTMLElement | undefined = $state();
	let root: HTMLElement | undefined = $state();
	// Captured when the sheet opens: props are live, and by the time it closes the opener's
	// state (and so this id) may already have changed.
	const returnId = untrack(() => returnFocusTo);

	// At the end of <body>, so no sticky or transformed parent can trap it.
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	// Return in a field, as in a macOS sheet: presses the default button (Add, Change) exactly as
	// a click would, or, while it can't be pressed, goes on to the next required field.
	function onReturn(e: KeyboardEvent) {
		const action = returnAction(e, confirm);
		if (!action) return;
		e.preventDefault();
		const field = e.target as HTMLInputElement;
		if (action === 'next') {
			const required = panel?.querySelectorAll<HTMLInputElement>('input[aria-required="true"]');
			nextRequired([...(required ?? [])], field)?.focus();
		} else
			pressFromField(
				field,
				() => confirm,
				tick,
				() => focusLost(document.activeElement, document.body)
			);
	}

	$effect(() => {
		const timer = setTimeout(
			() => ((initialFocus && initialFocusIn(document, initialFocus)) || panel)?.focus(),
			30
		);
		const onKey = (e: KeyboardEvent) => {
			// A popover inside the sheet (the item picker) answers Escape first and marks it handled:
			// only that popover closes, as on a Mac.
			if (e.key === 'Escape' && !e.defaultPrevented) {
				e.preventDefault();
				onclose();
			}
		};
		window.addEventListener('keydown', onKey);
		const overflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		// The page behind steps back around the part of it in view (CSS applies it on phones).
		const shell = document.querySelector<HTMLElement>('.if-shell');
		if (shell) shell.style.transformOrigin = `50% ${window.scrollY + 150}px`;
		document.body.classList.add('if-sheet-open');
		const release = root ? holdFocus(root, returnId) : () => {};
		return () => {
			clearTimeout(timer);
			window.removeEventListener('keydown', onKey);
			document.body.style.overflow = overflow;
			document.body.classList.remove('if-sheet-open');
			release();
		};
	});
</script>

<!-- A sheet: on a Mac it comes down from the top of the window, as a macOS sheet hangs from the
     title bar; an iPadOS form sheet, centred, on an iPad; full screen on a phone. -->
<div
	use:portal
	bind:this={root}
	class="if-admin fixed inset-0 z-50 flex items-end justify-center split:items-center split:p-6 mac:items-start mac:pt-[52px]"
	style="background:transparent"
>
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class="absolute inset-0 bg-black/30 dark:bg-black/55"
		transition:fade={{ duration: 150 }}
		onclick={onclose}
	></div>
	<div
		bind:this={panel}
		role="dialog"
		aria-modal="true"
		aria-label={title}
		tabindex="-1"
		onkeydown={onReturn}
		class="relative mt-[calc(env(safe-area-inset-top)+24px)] flex h-[calc(100%-env(safe-area-inset-top)-24px)] w-full flex-col overflow-hidden rounded-t-[10px] bg-[#f5f5f7] outline-none split:mt-0 split:h-auto split:max-h-[calc(100dvh-76px)] split:w-[30rem] ipad:min-h-[min(540px,calc(100dvh-76px))] ipad:w-[540px] split:rounded-[12px] mac:rounded-t-none split:shadow-[0_24px_64px_rgb(0_0_0/0.3),0_0_0_0.5px_rgb(0_0_0/0.15)] dark:bg-[#1c1c1e] dark:split:shadow-[0_24px_64px_rgb(0_0_0/0.6),0_0_0_0.5px_rgb(255_255_255/0.12)]"
		transition:sheetMotion
	>
		<!-- Phone: an iOS page sheet, with a grabber and a nav bar; an iPad's has the nav bar too.
		     Mac: a macOS sheet, with no title bar and its buttons at the bottom right. -->
		<!-- The grabber is a picture of a handle, as on iOS: not a control for VoiceOver or the
		     keyboard (Cancel and Done are), though a tap on it still closes, with a full-size hit area. -->
		<button
			type="button"
			class="if-hit mx-auto mt-1.5 h-[5px] w-9 shrink-0 rounded-full bg-black/20 split:hidden dark:bg-white/25"
			aria-hidden="true"
			tabindex="-1"
			onclick={onclose}
		></button>
		<!-- The buttons keep to one line; a long title is cut short first, as on iOS. -->
		<div
			class="border-sep grid grid-cols-[1fr_auto_1fr] items-center border-b px-3 py-2.5 mac:hidden"
		>
			{#if confirm}
				<button
					type="button"
					class="justify-self-start rounded-md px-2 py-1 text-[1.0625rem] mac:text-[13px] whitespace-nowrap text-primary focus-visible:outline-2 focus-visible:outline-primary split:text-[17px]"
					onclick={onclose}>Cancel</button
				>
			{:else}
				<span></span>
			{/if}
			<h2
				class="truncate text-[1.0625rem] mac:text-[13px] font-semibold split:text-[17px] {hideTitle
					? 'invisible'
					: ''}"
			>
				{title}
			</h2>
			<button
				type="button"
				class="justify-self-end rounded-md px-2 py-1 text-[1.0625rem] split:text-[17px] mac:text-[13px] whitespace-nowrap {confirm?.plain
					? ''
					: 'font-semibold'} text-primary focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-35 aria-disabled:opacity-35"
				disabled={confirm ? confirm.disabled : doneDisabled}
				aria-disabled={confirm?.busy || undefined}
				onclick={confirm ? confirmNow : onclose}>{confirm?.label ?? 'Done'}</button
			>
		</div>
		<div class="flex-1 overflow-y-auto px-4 py-5 split:px-5 split:pt-6">
			{#if !hideTitle}
				<!-- macOS sheets have no title bar: the sheet says what it is, centred, in bold. -->
				<h2
					class="mb-4 hidden text-center text-[0.9375rem] split:text-[15px] mac:text-[13px] font-semibold mac:block"
				>
					{title}
				</h2>
			{/if}
			<div class="flex flex-col gap-6">
				{@render children()}
			</div>
		</div>
		<div class="hidden justify-end gap-2 px-5 pt-1 pb-5 mac:flex">
			{#if actions}
				{@render actions()}
			{:else if confirm}
				<button
					type="button"
					class="bg-fill h-7 rounded-[6px] px-4 text-[0.8125rem] split:text-[13px] mac:text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
					onclick={onclose}>Cancel</button
				>
				<button
					type="button"
					class="{confirm.plain
						? 'bg-fill'
						: 'bg-accent'} h-7 rounded-[6px] px-4 text-[0.8125rem] split:text-[13px] mac:text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-40 aria-disabled:opacity-40"
					disabled={confirm.disabled}
					aria-disabled={confirm.busy || undefined}
					onclick={confirmNow}>{confirm.label}</button
				>
			{:else}
				<button
					type="button"
					class="bg-accent h-7 rounded-[6px] px-4 text-[0.8125rem] split:text-[13px] mac:text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-40"
					disabled={doneDisabled}
					onclick={onclose}>Done</button
				>
			{/if}
		</div>
	</div>
</div>
