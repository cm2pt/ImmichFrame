<script lang="ts">
	interface Props {
		/** The link as typed. */
		value: string;
		/** What's wrong with it as typed ("That isn’t a valid link."), or ''. */
		problem: string;
		/** Why loading it failed, once Add was pressed (Add becomes Add Anyway), or null. */
		failed: string | null;
		/** Add is loading the calendar. */
		checking: boolean;
		onsubmit: () => void;
		oncancel: () => void;
	}

	let { value = $bindable(), problem, failed, checking, onsubmit, oncancel }: Props = $props();

	const reason = $derived(problem || failed);

	function focusOnMount(node: HTMLInputElement) {
		node.focus();
	}

	// Where the reason sits: on a phone its own row between the link and Cancel / Add Anyway, on
	// a wider screen its own row under them.
	const reasonPlacement = 'basis-full sm:order-last';
</script>

<!-- On a phone the link gets the whole width, with Cancel and Add under it: next to "Add Anyway"
     it would be too narrow to read. -->
<form
	class="border-sep flex min-h-11 flex-wrap items-center gap-x-3 border-t py-1.5 first:border-t-0"
	onsubmit={(e) => {
		e.preventDefault();
		onsubmit();
	}}
>
	<input
		id="calendar-link"
		use:focusOnMount
		bind:value
		placeholder="https://… .ics"
		aria-label="Calendar link"
		aria-invalid={!!reason}
		aria-describedby={reason ? 'calendar-problem' : undefined}
		class="min-w-0 flex-1 basis-full bg-transparent py-2 text-[0.9375rem] mac:text-[13px] outline-none placeholder:text-[#8e8e93] sm:basis-0 split:text-[17px]"
		onkeydown={(e) => e.key === 'Escape' && oncancel()}
	/>
	{#if reason}
		<!-- A typing mistake is announced as it shows; a failed check is read with the link, where
		     focus goes (announcing it too would say it twice). -->
		<p
			id="calendar-problem"
			class="{reasonPlacement} pb-2 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
			aria-live={problem ? 'polite' : undefined}
		>
			{reason}
		</p>
	{/if}
	<div class="ml-auto flex items-center gap-3">
		<button
			type="button"
			class="if-hit text-label-2 text-[0.875rem] split:text-[15px] mac:text-[13px]"
			onclick={oncancel}>Cancel</button
		>
		<!-- Focusable while it checks (aria-disabled, pressing it does nothing), so focus doesn't
		     fall to the page through "Checking…". -->
		<button
			type="submit"
			class="if-hit text-[0.875rem] split:text-[15px] mac:text-[13px] font-semibold whitespace-nowrap text-primary disabled:opacity-40 aria-disabled:opacity-40"
			disabled={!value.trim() || !!problem}
			aria-disabled={checking || undefined}
			>{checking ? 'Checking…' : failed ? 'Add Anyway' : 'Add'}</button
		>
	</div>
</form>
