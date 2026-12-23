<script lang="ts">
	import { newPasswordProblem, serverErrorFor, setupReturn, setupWrongField } from './sign-in';

	interface Props {
		/** The server refused the password ("Use at least 8 characters."): about the field. */
		error?: string;
		/** The password the server refused: its refusal goes once the field no longer holds it. */
		refused?: string | null;
		/** Setup didn't happen for another reason (the server couldn't be reached): said under
		 * the fields, but not about the password. */
		failure?: string;
		/** Claims the frame; the button shows progress until the promise settles. */
		onsetup: (password: string) => void | Promise<unknown>;
	}

	let { error = '', refused = null, failure = '', onsetup }: Props = $props();
	const uid = $props.id();

	let password = $state('');
	let confirmation = $state('');
	let working = $state(false);
	// Said once the second field is left (or Continue is pressed), not while it's being typed.
	let checked = $state(false);

	let mismatch = $derived(checked && confirmation.length > 0 && confirmation !== password);
	let missing = $derived(checked && password.length === 0);
	// Said at once on Return, before anything is sent (the server refuses it in the same words).
	let problem = $derived(checked ? newPasswordProblem(password) : null);
	// The server's refusal is about the password that was sent: it goes once that's changed.
	let serverError = $derived(serverErrorFor(error, password, refused));
	let wrong = $derived(setupWrongField({ problem, serverError, missing, mismatch }));
	let said = $derived(
		problem ||
			serverError ||
			(missing ? 'Choose a password.' : mismatch ? 'The passwords don’t match.' : failure)
	);
	let repeatField: HTMLInputElement | undefined = $state();
	let canSubmit = $derived(
		password.length > 0 && confirmation === password && !newPasswordProblem(password)
	);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		checked = true;
		// Return in the first field with the second still empty goes on to it, as iOS does.
		if (setupReturn(password, confirmation) === 'repeat') {
			repeatField?.focus();
			return;
		}
		if (!canSubmit || working) return;
		working = true;
		try {
			await onsetup(password);
		} finally {
			working = false;
		}
	}

	function focusOnMount(node: HTMLInputElement) {
		node.focus();
	}
</script>

<!-- First run, in the sign-in screen's style: the app's icon, a title, then a grouped list with
     the two password fields, as iOS sets up a passcode, and one button. -->
<main class="mx-auto flex min-h-[80dvh] max-w-sm flex-col justify-center px-4">
	<div class="text-center">
		<img src="/logo.svg" alt="" class="mx-auto h-16 w-16" />
		<h1
			class="mt-5 text-[1.75rem] split:text-[28px] leading-tight font-semibold tracking-[-0.02em]"
		>
			Welcome to ImmichFrame
		</h1>
		<p class="text-label-2 mt-1.5 text-[0.9375rem] split:text-[15px]">
			Choose a password for this page. You’ll sign in with it from now on, then add your Immich
			account.
		</p>
	</div>

	<form class="mt-7" onsubmit={submit}>
		<div class="bg-group rounded-group px-4">
			<div class="flex min-h-11 items-center gap-4">
				<label for="{uid}-password" class="w-24 shrink-0 text-[0.9375rem] split:text-[15px]"
					>Password</label
				>
				<input
					id="{uid}-password"
					use:focusOnMount
					type="password"
					autocomplete="new-password"
					placeholder="Required"
					bind:value={password}
					readonly={working}
					aria-invalid={wrong === 'password' || undefined}
					aria-describedby="{uid}-message {uid}-note"
					class="if-field min-w-0 flex-1 bg-transparent py-2 text-[1rem] split:text-[17px] outline-none placeholder:text-[#8e8e93] split:-ml-2 split:px-2"
				/>
			</div>
			<div class="border-sep flex min-h-11 items-center gap-4 border-t">
				<label for="{uid}-repeat" class="w-24 shrink-0 text-[0.9375rem] split:text-[15px]"
					>Repeat</label
				>
				<input
					id="{uid}-repeat"
					bind:this={repeatField}
					type="password"
					autocomplete="new-password"
					placeholder="Same password"
					bind:value={confirmation}
					readonly={working}
					aria-invalid={wrong === 'repeat' || undefined}
					aria-describedby="{uid}-message {uid}-note"
					onblur={() => (checked = true)}
					onkeydown={(e) => {
						if (e.key === 'Enter') checked = true;
					}}
					class="if-field min-w-0 flex-1 bg-transparent py-2 text-[1rem] split:text-[17px] outline-none placeholder:text-[#8e8e93] split:-ml-2 split:px-2"
				/>
			</div>
		</div>
		<p
			id="{uid}-message"
			class="mt-2 min-h-5 px-4 text-[0.8125rem] split:text-[13px] {wrong ||
			(failure && said === failure)
				? 'text-[#d70015] dark:text-[#ff6961]'
				: 'text-label-2'} {said ? '' : 'sr-only'}"
			role="alert"
		>
			{said}
		</p>
		<!-- Until something is wrong, the rule as the group's footer: it says why Continue is off
		     while the password is too short (a placeholder goes once you type). -->
		{#if !said}
			<p id="{uid}-note" class="text-label-2 mt-2 min-h-5 px-4 text-[0.8125rem] split:text-[13px]">
				At least 8 characters.
			</p>
		{/if}

		<!-- Continue stays focusable while it can't be used yet (aria-disabled), so Tab from the
		     fields reaches it rather than dropping to the page; submit() refuses meanwhile. -->
		<button
			type="submit"
			aria-disabled={!canSubmit || working || undefined}
			aria-busy={working || undefined}
			class="bg-accent mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-[12px] px-5 text-[1.0625rem] split:text-[17px] font-semibold aria-disabled:opacity-40"
		>
			{#if working}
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
			{/if}
			Continue
		</button>
	</form>
</main>
