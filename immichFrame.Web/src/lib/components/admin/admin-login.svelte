<script lang="ts">
	import Glyph from './glyph.svelte';
	import WelcomePage from './welcome-page.svelte';

	interface Props {
		error?: string;
		onlogin: (password: string) => void;
	}

	let { error = '', onlogin }: Props = $props();
	let password = $state('');
	let empty = $state(false);

	function submit(e: SubmitEvent) {
		e.preventDefault();
		empty = !password;
		if (empty) return;
		onlogin(password);
	}

	let field: HTMLInputElement | undefined = $state();
	function focusOnMount(node: HTMLInputElement) {
		node.focus();
	}
	// A wrong password comes back selected, ready to retype, as on a Mac.
	$effect(() => {
		if (error) field?.select();
	});
</script>

<WelcomePage title="Sign in to ImmichFrame" message="Enter the admin password to change the frame.">
	<form class="mt-7 w-full" onsubmit={submit}>
		<div class="if-entry bg-group flex items-center rounded-[12px] p-1 pl-4">
			<input
				use:focusOnMount
				bind:this={field}
				type="password"
				autocomplete="current-password"
				placeholder="Admin password"
				aria-label="Admin password"
				aria-invalid={!!error || undefined}
				aria-describedby="admin-login-message"
				bind:value={password}
				class="h-10 min-w-0 flex-1 bg-transparent text-[1.0625rem] outline-none"
			/>
			<button
				type="submit"
				aria-label="Sign in"
				class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition {password
					? 'bg-accent'
					: 'bg-fill text-label-2'}"
			>
				<Glyph name="arrowRight" size={18} stroke={2.2} />
			</button>
		</div>
		<p
			id="admin-login-message"
			class="mt-3 min-h-5 text-[0.8125rem] {error || empty
				? 'text-[#d70015] dark:text-[#ff6961]'
				: ''}"
			role="alert"
		>
			{error || (empty ? 'Enter the admin password.' : '')}
		</p>
	</form>

	<p class="text-label-2 mt-6 text-[0.8125rem]">
		Forgot it? Whoever runs ImmichFrame can reset it.
	</p>
</WelcomePage>
