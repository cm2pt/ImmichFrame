<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		title: string;
		message: string;
		children: Snippet;
	}

	let { title, message, children }: Props = $props();
</script>

<!-- Before the settings (signing in, or choosing the password): like signing in to iCloud.com, the
     app's icon, a title, one line and the fields. -->
<div
	class="mx-auto flex min-h-[80dvh] max-w-sm flex-col items-center justify-center px-4 text-center"
>
	<img src="/logo.svg" alt="" class="h-16 w-16" />
	<h1 class="mt-5 text-[1.75rem] leading-tight font-semibold tracking-[-0.02em] text-balance">
		{title}
	</h1>
	<p class="text-label-2 mt-1.5 text-[0.9375rem] text-balance">{message}</p>
	{@render children()}
</div>
