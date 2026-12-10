<script lang="ts">
	import type { Snippet } from 'svelte';
	import { describeLoneControl } from './describe-controls';

	interface Props {
		/** The group's header, shown above it in small capitals (Apple's grouped-list style). */
		title?: string;
		/** A note under the group: words, or a snippet when it holds a link. */
		footer?: string | Snippet;
		/** Older name for the note; shown under the group too. */
		description?: string;
		actions?: Snippet;
		children?: Snippet;
		/** Extra content under the group's note (e.g. a link button). */
		after?: Snippet;
		id?: string;
		/** An id for the note, so a field can point at it (aria-describedby). */
		footerId?: string;
		/** The note says what's wrong (a field's error): red, as the setup screen says it. */
		footerError?: boolean;
		/** Left out of view (the hidden attribute): for a group that would only say something
		 * another group contradicts (No Screens Yet under a screen that was turned away). */
		hidden?: boolean;
	}

	let {
		title,
		footer,
		description,
		actions,
		children,
		after,
		id,
		footerId,
		footerError,
		hidden = false
	}: Props = $props();
	let note = $derived(footer ?? description);
	const uid = $props.id();
	// A group with a single setting (Webhook, Time format): its note is about that setting, so
	// the setting's control points at it and VoiceOver reads it with the control.
	let noteId = $derived(footerId ?? `${uid}-note`);
	let noteClass = $derived(
		`if-group-footer mt-1.5 ${footerError ? 'text-[#d70015] dark:text-[#ff6961]' : 'text-label-2'} px-4 text-[0.8125rem] leading-snug mac:text-[11px] mac:leading-[1.4]`
	);
</script>

<section class="scroll-mt-24" {id} aria-label={title} {hidden}>
	{#if title || actions}
		<div class="mb-1.5 flex min-h-6 items-baseline justify-between gap-3 px-4">
			{#if title}
				<!-- iOS: small capitals in secondary gray. macOS: sentence case, semibold, label color. -->
				<h2
					class="if-group-header text-label-2 text-[0.8125rem] tracking-[0.02em] mac:text-[13px] uppercase sm:font-semibold sm:tracking-normal sm:!text-current sm:normal-case"
				>
					{title}
				</h2>
			{/if}
			{#if actions}<div
					class="if-group-header flex items-baseline gap-3 text-[0.8125rem] mac:text-[13px]"
				>
					{@render actions()}
				</div>{/if}
		</div>
	{/if}
	<div class="bg-group rounded-group px-4" use:describeLoneControl={note ? noteId : null}>
		{@render children?.()}
	</div>
	{#if typeof note === 'function'}
		<p id={noteId} class={noteClass}>{@render note()}</p>
	{:else if note}
		<p id={noteId} class={noteClass}>
			{note}
		</p>
	{/if}
	{@render after?.()}
</section>
