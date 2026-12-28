<script lang="ts" generics="T extends string | number">
	import { untrack } from 'svelte';
	import PopupSelect from './popup-select.svelte';

	interface Option {
		value: T;
		label: string;
	}

	interface Props {
		options: Option[];
		value: T | undefined;
		label: string;
		onchange: (value: T) => void;
		/** How to name a value that isn't one of the options (one set elsewhere, like "1.5 s"). */
		otherLabel?: (value: T) => string;
		/** Tabs over a list: segments across the full width, on phones too. */
		inline?: boolean;
	}

	let { options, value, label, onchange, otherLabel, inline = false }: Props = $props();

	// Four or more choices are a pop-up everywhere, as System Settings shows them; two or three
	// short, equal modes stay a segmented control on a Mac.
	let asMenu = $derived(!inline && options.length > 3);
	let buttons: HTMLButtonElement[] = $state([]);
	let selectedIndex = $derived(options.findIndex((o) => o.value === value));
	// One tab stop for the group (the selected option, or the first); arrows move and select,
	// like a native radio group.
	let focusIndex = $derived(Math.max(0, selectedIndex));

	// The highlight slides to the selected option.
	let thumb = $state({ left: 0, width: 0, ready: false });
	$effect(() => {
		const el = buttons[selectedIndex];
		if (!el) {
			// No option matches (a value set elsewhere): no highlight. Written without reading
			// `thumb` here, or the effect would depend on what it writes and loop.
			untrack(() => {
				if (thumb.width) thumb = { left: 0, width: 0, ready: thumb.ready };
			});
			return;
		}
		const update = () => (thumb = { left: el.offsetLeft, width: el.offsetWidth, ready: true });
		update();
		const observer = new ResizeObserver(update);
		observer.observe(el);
		return () => observer.disconnect();
	});

	function onKeydown(event: KeyboardEvent, index: number) {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
		const jump = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : null;
		if (step === undefined && jump === null) return;
		event.preventDefault();
		const next = jump ?? (index + step! + options.length) % options.length;
		onchange(options[next].value);
		buttons[next]?.focus();
	}
</script>

<!-- One focus ring goes round the whole control (as macOS draws it: the page's ring for a
     .bg-fill holding the focus), not round a segment; the arrow keys move the selection inside. -->
<!-- A row of mutually exclusive choices on desktop; on phones a pop-up button, as iOS Settings
     shows choices. -->
{#if !inline}
	<div class={asMenu ? 'w-full sm:w-auto' : 'w-full sm:hidden'} role="group" aria-label={label}>
		<PopupSelect
			{label}
			options={[
				...options.map((o) => ({ value: String(o.value), label: o.label })),
				// A value outside the choices shows as itself, not as the first choice.
				...(selectedIndex < 0 && value !== undefined && value !== null
					? [{ value: String(value), label: otherLabel?.(value) ?? String(value) }]
					: [])
			]}
			value={value === undefined ? undefined : String(value)}
			onchange={(v) => {
				const match = options.find((o) => String(o.value) === v);
				if (match) onchange(match.value);
			}}
		/>
	</div>
{/if}
<div
	role="radiogroup"
	aria-label={label}
	class="{inline
		? 'flex'
		: asMenu
			? 'hidden'
			: 'hidden sm:inline-flex'} if-seg bg-fill relative max-w-full rounded-[9px] p-[2px]"
>
	{#if thumb.width}
		<span
			aria-hidden="true"
			class="absolute top-[2px] bottom-[2px] rounded-[7px] bg-white shadow-[0_3px_8px_rgba(0,0,0,0.12),0_3px_1px_rgba(0,0,0,0.04)] dark:bg-[#636366] {thumb.ready
				? 'transition-all duration-200 ease-out'
				: ''}"
			style="left:{thumb.left}px;width:{thumb.width}px"
		></span>
	{/if}
	{#each options as option, index (option.value)}
		{@const selected = option.value === value}
		<button
			type="button"
			role="radio"
			aria-checked={selected}
			tabindex={index === focusIndex ? 0 : -1}
			bind:this={buttons[index]}
			class="relative z-[1] {inline
				? 'min-h-8 flex-1 mac:min-h-0'
				: ''} rounded-[7px] px-3 py-[3px] text-[0.8125rem] split:text-[13px] whitespace-nowrap transition-colors focus-visible:outline-none! mac:py-[2px] mac:text-[13px] mac:leading-[18px] {selected
				? 'font-semibold'
				: 'font-medium opacity-80 hover:opacity-100'}"
			onclick={() => onchange(option.value)}
			onkeydown={(e) => onKeydown(e, index)}
		>
			{option.label}
		</button>
	{/each}
</div>
