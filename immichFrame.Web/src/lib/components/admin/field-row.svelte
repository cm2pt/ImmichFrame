<script lang="ts">
	interface Props {
		title: string;
		value: string | null | undefined;
		placeholder?: string;
		type?: 'text' | 'password' | 'url';
		autocomplete?: HTMLInputElement['autocomplete'];
		oninput: (value: string) => void;
		/** When editing ends (the field loses focus with a changed value), e.g. to tidy it up. */
		onchange?: (value: string) => void;
		/** Marks the value as wrong, and names the element that says why. */
		invalid?: boolean;
		describedby?: string;
		maxlength?: number;
		id?: string;
		/** Long paths: show the start and the end ("/run/…/immich.key") until the field is edited. */
		truncate?: 'middle';
	}

	let {
		title,
		value,
		placeholder = '',
		type = 'text',
		autocomplete = 'off',
		oninput,
		onchange,
		invalid = false,
		describedby,
		maxlength,
		id,
		truncate
	}: Props = $props();
	const uid = $props.id();
	let focused = $state(false);
	// An address that doesn't fit beside its title goes on a line of its own under it, whole. It
	// doesn't move while it's being typed.
	let field: HTMLInputElement | undefined = $state();
	let width: string | undefined = $state();
	$effect(() => {
		if (type !== 'url' || focused || !field) return;
		const canvas = document.createElement('canvas').getContext('2d');
		if (!canvas) return;
		const { font, paddingLeft, paddingRight } = getComputedStyle(field);
		canvas.font = font;
		const text = canvas.measureText(value || placeholder).width;
		width = `${Math.ceil(text + parseFloat(paddingLeft) + parseFloat(paddingRight)) + 2}px`;
	});
	// Long paths, while not being edited: the folder shrinks with an ellipsis and the file name
	// always shows ("/private/tmp/c…/immich.key"), by the room there is, like Finder.
	const parts = $derived.by(() => {
		const v = value ?? '';
		if (truncate !== 'middle' || focused || !v) return null;
		const cut = v.lastIndexOf('/');
		return cut > 0 ? { folder: v.slice(0, cut), file: v.slice(cut) } : null;
	});
</script>

<!-- A label on the left and a borderless, right-aligned field: iOS Settings' text rows. -->
<div
	class="border-sep flex min-h-11 items-center gap-x-4 border-t py-1 first:border-t-0 {width
		? 'flex-wrap'
		: ''}"
	data-setting={title}
	{id}
>
	<label for="{uid}-field" class="shrink-0 text-[0.9375rem] md:text-[0.875rem]">{title}</label>
	<span class="relative flex max-w-full min-w-0 flex-1" style:flex-basis={width}>
		<input
			bind:this={field}
			id="{uid}-field"
			{type}
			{placeholder}
			{autocomplete}
			value={value ?? ''}
			title={truncate && value ? value : undefined}
			onfocus={() => (focused = true)}
			onblur={() => (focused = false)}
			oninput={(e) => oninput(e.currentTarget.value)}
			onchange={(e) => onchange?.(e.currentTarget.value)}
			aria-invalid={invalid || undefined}
			aria-describedby={describedby}
			{maxlength}
			class="if-field min-w-0 flex-1 bg-transparent py-2 text-right text-[1rem] outline-none md:-my-0.5 md:px-2 md:py-1.5 md:text-[0.875rem] {parts
				? 'text-transparent'
				: ''}"
		/>
		{#if parts}
			<span
				aria-hidden="true"
				class="pointer-events-none absolute inset-0 flex min-w-0 items-center justify-end text-[1rem] md:text-[0.875rem]"
			>
				<span class="min-w-0 truncate">{parts.folder}</span><span class="shrink-0"
					>{parts.file}</span
				>
			</span>
		{/if}
	</span>
</div>
