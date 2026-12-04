<script lang="ts">
	import { fieldCommitter } from './field-commit';

	interface Props {
		title: string;
		value: string | null | undefined;
		placeholder?: string;
		type?: 'text' | 'password' | 'url';
		autocomplete?: HTMLInputElement['autocomplete'];
		oninput: (value: string) => void;
		/** When editing ends (Return, or the field loses focus, with a changed value), e.g. to tidy
		 * it up. */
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
	// Return commits the value just as leaving the field does, and focus stays in the field.
	const committer = fieldCommitter((v) => onchange?.(v));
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
	class="border-sep flex min-h-11 items-center gap-4 border-t py-1 first:border-t-0"
	data-setting={title}
	{id}
>
	<label for="{uid}-field" class="shrink-0 text-[0.9375rem] md:text-[0.875rem]">{title}</label>
	<span class="relative flex min-w-0 flex-1">
		<input
			id="{uid}-field"
			{type}
			{placeholder}
			{autocomplete}
			value={value ?? ''}
			title={truncate && value ? value : undefined}
			onfocus={(e) => {
				focused = true;
				committer.focus(e.currentTarget);
			}}
			onblur={() => (focused = false)}
			oninput={(e) => {
				committer.input(e.currentTarget);
				oninput(e.currentTarget.value);
			}}
			onkeydown={(e) => {
				if (e.key === 'Enter' && !e.isComposing) committer.commit(e.currentTarget);
			}}
			onchange={(e) => committer.commit(e.currentTarget)}
			aria-invalid={invalid || undefined}
			aria-describedby={describedby}
			{maxlength}
			class="if-field min-w-0 flex-1 bg-transparent py-2 text-right text-[1rem] outline-none placeholder:text-[#8e8e93] md:-my-0.5 md:px-2 md:py-1.5 md:text-[0.875rem] {parts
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
