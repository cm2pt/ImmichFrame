<script lang="ts">
	import WelcomePage from './welcome-page.svelte';

	interface Props {
		error?: string;
		onsetup: (password: string) => void;
	}

	let { error = '', onsetup }: Props = $props();

	let password = $state('');
	let confirmation = $state('');

	let mismatch = $derived(confirmation.length > 0 && confirmation !== password);
	let canSubmit = $derived(password.length > 0 && confirmation === password);

	function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!canSubmit) return;
		onsetup(password);
	}
	function focusOnMount(node: HTMLInputElement) {
		node.focus();
	}
	const field =
		'h-11 w-full min-w-0 bg-transparent pr-4 text-[1.0625rem] outline-none focus-visible:outline-none';
</script>

<WelcomePage
	title="Create a Password"
	message="It protects these settings: you’ll enter it to change the frame."
>
	<form class="mt-7 w-full" onsubmit={submit}>
		<!-- Two rows in one group, as in the password sheets of iOS Settings. -->
		<div class="if-entry bg-group rounded-[12px] py-1 pl-4 text-left">
			<input
				use:focusOnMount
				type="password"
				autocomplete="new-password"
				placeholder="Password"
				aria-label="Password"
				bind:value={password}
				class={field}
			/>
			<input
				type="password"
				autocomplete="new-password"
				placeholder="Password again"
				aria-label="Password again"
				aria-invalid={mismatch || undefined}
				aria-describedby="admin-setup-message"
				bind:value={confirmation}
				class="border-sep border-t {field}"
			/>
		</div>
		<p
			id="admin-setup-message"
			class="mt-3 min-h-5 text-[0.8125rem] text-[#d70015] dark:text-[#ff6961]"
			role="alert"
		>
			{mismatch ? 'The passwords don’t match.' : error}
		</p>
		<button
			type="submit"
			disabled={!canSubmit}
			class="mt-3 min-h-11 w-full rounded-full px-6 text-[1.0625rem] font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary {canSubmit
				? 'bg-accent'
				: 'bg-fill text-label-2'}">Continue</button
		>
	</form>

	<p class="text-label-2 mt-6 text-[0.8125rem]">Next, you’ll connect your Immich account.</p>
</WelcomePage>
