<script lang="ts">
	import { tick, untrack } from 'svelte';
	import Glyph from './glyph.svelte';

	interface Props {
		error?: string;
		/** Too many tries: the server won't take another until the wait is over. */
		locked?: boolean;
		/** Signs in; the button shows progress and ignores Return until the promise settles. */
		onlogin: (password: string) => void | Promise<unknown>;
	}

	let { error = '', locked = false, onlogin }: Props = $props();
	let password = $state('');
	let empty = $state(false);
	let signingIn = $state(false);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		// One attempt at a time: Return again while it's being checked doesn't send it twice.
		if (signingIn || locked) return;
		empty = !password;
		if (empty) return say('Enter the admin password.');
		signingIn = true;
		try {
			await onlogin(password);
		} finally {
			signingIn = false;
		}
		await say(error);
		// A wrong password comes back selected, ready to retype, as on a Mac. (Once per try: a
		// lockout's countdown changes the message every second while the field is being typed in.)
		if (error) field?.select();
	}

	let field: HTMLInputElement | undefined = $state();
	function focusOnMount(node: HTMLInputElement) {
		node.focus();
	}
	// What VoiceOver hears: each answer once, as it comes (emptied first, so the same words
	// again are said again), not a lockout's countdown every second; the screen shows that.
	let spoken = $state(untrack(() => error));
	async function say(words: string) {
		spoken = '';
		await tick();
		spoken = words;
	}
	// The wait is over: nothing is wrong any more.
	$effect(() => {
		if (!error && !empty) spoken = '';
	});
</script>

<!-- Like signing in to iCloud.com: the app's icon, a title, one field with its own arrow. -->
<main
	class="mx-auto flex min-h-[80dvh] max-w-sm flex-col items-center justify-center px-4 text-center"
>
	<img src="/logo.svg" alt="" class="h-16 w-16" />
	<h1 class="mt-5 text-[1.75rem] split:text-[28px] leading-tight font-semibold tracking-[-0.02em]">
		Sign in to ImmichFrame
	</h1>
	<p class="text-label-2 mt-1.5 text-[0.9375rem] split:text-[15px]">
		Enter the admin password to change the frame.
	</p>

	<form class="mt-7 w-full" onsubmit={submit}>
		<div class="if-signin-field bg-group flex items-center rounded-[12px] p-1 pl-4">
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
				readonly={signingIn}
				class="h-10 min-w-0 flex-1 bg-transparent text-[1.0625rem] split:text-[17px] outline-none placeholder:text-[#8e8e93]"
			/>
			<button
				type="submit"
				aria-label="Sign in"
				disabled={signingIn || locked}
				aria-busy={signingIn || undefined}
				class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition {password &&
				!locked
					? 'bg-accent'
					: 'bg-fill text-label-2'}"
			>
				{#if signingIn}
					<!-- Checking the password: a spinner in place of the arrow, as iCloud.com does. -->
					<svg class="animate-spin" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
						<circle
							cx="12"
							cy="12"
							r="9"
							fill="none"
							stroke="currentColor"
							stroke-width="3"
							opacity="0.3"
						/>
						<path
							d="M21 12a9 9 0 0 0-9-9"
							fill="none"
							stroke="currentColor"
							stroke-width="3"
							stroke-linecap="round"
						/>
					</svg>
				{:else}
					<Glyph name="arrowRight" size={18} stroke={2.2} />
				{/if}
			</button>
		</div>
		<!-- Said once to VoiceOver while the password is checked (the spinner is silent). -->
		<span class="sr-only" role="status" aria-live="polite">{signingIn ? 'Signing in…' : ''}</span>
		<p
			id="admin-login-message"
			class="mt-3 min-h-5 text-[0.8125rem] split:text-[13px] {error || empty
				? 'text-[#d70015] dark:text-[#ff6961]'
				: ''}"
			aria-hidden="true"
		>
			{error || (empty ? 'Enter the admin password.' : '')}
		</p>
		<span class="sr-only" role="alert">{spoken}</span>
	</form>

	<p class="text-label-2 mt-6 text-[0.8125rem] split:text-[13px]">
		Forgot it? Whoever runs ImmichFrame can reset it.
	</p>
</main>
