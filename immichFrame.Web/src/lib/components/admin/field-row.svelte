<script lang="ts">
	import { fullNote } from './admin-rules';
	import { fieldCommitter, sizerText } from './field-commit';
	import { fontOf, middleTruncate, textWidth } from './middle-truncate';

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
		/** Must be filled in (in a sheet, Return goes on to the next required field until it is). */
		required?: boolean;
		/** What the on-screen keyboard's return key says: "next" when another field must follow. */
		enterkeyhint?: 'next' | 'done';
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
		truncate,
		required = false,
		enterkeyhint
	}: Props = $props();
	const uid = $props.id();
	let focused = $state(false);
	// Return commits the value just as leaving the field does, and focus stays in the field.
	const committer = fieldCommitter((v) => onchange?.(v));
	// Long paths, while not being edited: cut in the middle to the room there is, like Finder
	// ("/srv/photos/k…/immich.key", or "/run/secr…mily-frame" when the file name alone is too
	// long), measured in the field's own font and again whenever the column resizes.
	// The text as typed: some rows keep it to themselves until it's committed (an account's
	// server address, a key entered again), so `value` alone would leave the field its old width.
	let live = $derived(value ?? '');
	let room = $state(0);
	let font = $state('');
	const shown = $derived.by(() => {
		if (truncate !== 'middle' || focused || !live || !room || !font) return null;
		const width = textWidth(font);
		return width ? middleTruncate(live, room, width) : null;
	});
	function measureRoom(node: HTMLElement) {
		const update = () => {
			room = node.clientWidth;
			font = fontOf(getComputedStyle(node));
		};
		const observer = new ResizeObserver(update);
		observer.observe(node);
		return { destroy: () => observer.disconnect() };
	}
	// What the invisible sizer holds: the text as typed, as drawn (sizerText).
	const sizer = $derived(sizerText(type, live, placeholder));
	const full = $derived(fullNote(live, maxlength));
</script>

<!-- A label on the left and a borderless, right-aligned field: iOS Settings' text rows. -->
<div
	class="border-sep flex min-h-11 items-center gap-4 border-t py-1 first:border-t-0"
	data-setting={title}
	{id}
>
	<label for="{uid}-field" class="shrink-0 text-[0.9375rem] mac:text-[13px] split:text-[17px]"
		>{title}</label
	>
	<!-- The value column. On a Mac the field (and its hover fill) is as wide as its text, with a
	     minimum, and its text ends on the row's trailing edge (the negative margin takes back
	     the fill's padding); on a phone or an iPad the whole column is the field, an easy tap. -->
	<span class="relative flex min-w-0 flex-1 justify-end">
		<span
			class="grid min-w-0 flex-1 mac:-mr-2 mac:max-w-[calc(100%+0.5rem)] mac:min-w-24 mac:flex-none"
		>
			<!-- Sizes the field to its text on a Mac (invisible; the field draws the text). -->
			<span
				aria-hidden="true"
				class="invisible col-start-1 row-start-1 hidden overflow-hidden px-2 text-[0.875rem] split:text-[15px] mac:text-[13px] whitespace-pre mac:block"
				>{sizer}</span
			>
			<input
				id="{uid}-field"
				{type}
				{placeholder}
				{autocomplete}
				size={1}
				value={value ?? ''}
				title={truncate && value ? value : undefined}
				onfocus={(e) => {
					focused = true;
					committer.focus(e.currentTarget);
				}}
				onblur={() => (focused = false)}
				oninput={(e) => {
					live = e.currentTarget.value;
					committer.input(e.currentTarget);
					oninput(e.currentTarget.value);
				}}
				onkeydown={(e) => {
					if (e.key === 'Enter' && !e.isComposing) committer.commit(e.currentTarget);
				}}
				onchange={(e) => committer.commit(e.currentTarget)}
				aria-invalid={invalid || undefined}
				aria-required={required || undefined}
				{enterkeyhint}
				aria-describedby={[describedby, full && `${uid}-full`].filter(Boolean).join(' ') ||
					undefined}
				{maxlength}
				class="if-field col-start-1 row-start-1 w-full min-w-0 bg-transparent py-2 text-right text-[1rem] mac:text-[13px] outline-none not-focus:text-ellipsis mac:-my-0.5 mac:px-2 mac:py-1.5 split:text-[17px] {shown
					? 'text-transparent'
					: ''}"
			/>
		</span>
		{#if truncate === 'middle' && !focused && live}
			<!-- Drawn over the field (whose own text is transparent meanwhile) and clipped to the
			     column, so a long path never runs over the label. -->
			<span
				aria-hidden="true"
				use:measureRoom
				class="pointer-events-none absolute inset-0 overflow-hidden text-right text-[1rem] mac:text-[13px] leading-[inherit] whitespace-pre split:text-[17px] {shown
					? 'flex items-center justify-end'
					: 'invisible'}">{shown ?? ''}</span
			>
		{/if}
	</span>
</div>
{#if full}
	<p
		id="{uid}-full"
		class="text-label-2 pb-2 text-[0.8125rem] split:text-[13px] mac:text-[13px]"
		aria-live="polite"
	>
		{full}
	</p>
{/if}
