<script lang="ts" module>
	import type { ServerAccountSettings } from '$lib/immichFrameApi';
	import { hasConnection, librariesPending, peekLibrary } from './admin-library.svelte';

	/** The accounts the frame can't read photos from right now: no server or key, or Immich
	 * didn't answer. Reads each account's shared library without starting a request: whoever
	 * calls this loads them first (loadLibraries, from an effect). */
	export function brokenAccounts(accounts: ServerAccountSettings[]): number[] {
		return accounts.flatMap((account, i) => {
			if (!hasConnection(account)) return [i];
			const library = peekLibrary(account);
			const failed =
				!!library &&
				library.state === 'error' &&
				!library.albums &&
				!library.people &&
				!library.tags;
			return failed ? [i] : [];
		});
	}
</script>

<script lang="ts">
	import Glyph from './glyph.svelte';
	import type { AdminPreview } from './admin-preview.svelte';

	interface Props {
		accounts: ServerAccountSettings[];
		/** brokenAccounts(accounts), worked out once by the shell (it also badges Photos). */
		broken: number[];
		/** Screens that asked for photos in the last few minutes; null while unknown. */
		liveScreens: number | null;
		/** The screens couldn't be asked: what's known is said without them. */
		screensUnknown?: boolean;
		preview: AdminPreview;
		/** Opens the first account that needs fixing. */
		onfix: (index: number) => void;
		onaddaccount: () => void;
		onaddscreen: () => void;
		/** On Photos the accounts are right below: no button pointing at them. */
		accountsBelow?: boolean;
	}

	let {
		accounts,
		broken,
		liveScreens,
		screensUnknown = false,
		preview,
		onfix,
		onaddaccount,
		onaddscreen,
		accountsBelow = false
	}: Props = $props();
	let photo = $derived(preview.items.find((item) => item.url)?.url ?? null);
	const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

	// One line that answers "is the frame working?", and the one thing to do about it.
	let status = $derived.by(
		(): {
			tone: 'bad' | 'warn' | 'good' | 'idle';
			title: string;
			text: string;
			action?: string;
		} => {
			const check = accountsBelow
				? undefined
				: broken.length === 1
					? 'Check Account'
					: 'Check Accounts';
			if (accounts.length === 0)
				return {
					tone: 'warn',
					title: 'Not Set Up',
					text: 'Add an Immich account to show photos.',
					action: 'Add Immich Account…'
				};
			// Nothing is said before it's known: not "Ready" while the accounts or the screens
			// haven't answered yet.
			if ((liveScreens === null && !screensUnknown) || librariesPending(accounts))
				return { tone: 'idle', title: 'Checking…', text: '' };
			if (broken.length === accounts.length)
				return {
					tone: 'bad',
					title: 'Not Showing Photos',
					text:
						accounts.length === 1
							? 'The account can’t connect to Immich.'
							: `${plural(broken.length, 'account')} can’t connect to Immich.`,
					action: check
				};
			if (broken.length)
				return {
					tone: 'warn',
					title: 'Showing Some Photos',
					text: `${plural(broken.length, 'account')} can’t connect. The others still show photos.`,
					action: check
				};
			if (liveScreens === null)
				return {
					tone: 'idle',
					title: 'Ready',
					text: 'Couldn’t check the screens just now.'
				};
			if (liveScreens === 0)
				return {
					tone: 'idle',
					title: 'Ready',
					text: 'No screen is showing it right now.',
					action: 'Add a Screen'
				};
			return {
				tone: 'good',
				title: 'Showing Photos',
				text: `On ${plural(liveScreens, 'screen')} right now.`
			};
		}
	);
	let checking = $derived(status.title === 'Checking…');
	const dot = {
		bad: 'bg-[#ff3b30]',
		warn: 'bg-[#ff9f0a]',
		good: 'bg-[#30d158]',
		idle: 'bg-[#8e8e93]'
	};

	function act() {
		if (accounts.length === 0) onaddaccount();
		else if (broken.length) onfix(broken[0]);
		else onaddscreen();
	}
</script>

<section class="bg-group rounded-group px-4" aria-label="Frame status" data-setting="Frame status">
	<div class="flex items-center gap-3.5 py-3.5">
		<!-- What the screens show, small: a photo once there's one, the frame's mark until then. -->
		<span
			class="relative flex h-12 w-[4.5rem] shrink-0 items-center justify-center overflow-hidden rounded-[8px] {photo &&
			status.tone !== 'bad'
				? 'bg-black shadow-[0_0_0_0.5px_rgb(0_0_0/0.12)]'
				: status.tone === 'bad'
					? 'bg-[#ff3b30]/12 text-[#ff3b30]'
					: status.tone === 'warn'
						? 'bg-[#ff9f0a]/14 text-[#ff9f0a]'
						: 'bg-[#0a84ff]/12 text-[#0a84ff]'}"
			aria-hidden="true"
		>
			{#if photo && status.tone !== 'bad'}
				<img src={photo} alt="" class="h-full w-full object-cover" />
			{:else}
				<Glyph
					name={status.tone === 'bad' || status.tone === 'warn' ? 'triangleAlert' : 'tv'}
					size={24}
					stroke={1.8}
				/>
			{/if}
		</span>
		<div class="relative min-w-0 flex-1" role="status">
			<!-- While checking, the two lines keep their room (the card doesn't change height) and
			     "Checking…" sits centred in it with a small spinner. -->
			<div class={checking ? 'invisible' : ''} aria-hidden={checking}>
				<p class="text-[1.0625rem] mac:text-[13px] font-semibold md:text-[0.9375rem]">
					{status.title}
				</p>
				<p
					class="text-label-2 flex items-start gap-1.5 text-[0.9375rem] mac:text-[11px] leading-snug md:text-[0.8125rem]"
				>
					{#if status.text}
						<span class="mt-[0.45em] h-2 w-2 shrink-0 rounded-full {dot[status.tone]}"></span>
						<span>{status.text}</span>
					{:else}
						<span aria-hidden="true">&nbsp;</span>
					{/if}
				</p>
			</div>
			{#if checking}
				<p
					class="text-label-2 absolute inset-0 flex items-center gap-2 text-[0.9375rem] mac:text-[13px] md:text-[0.875rem]"
				>
					<span
						class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
						aria-hidden="true"
					></span>
					Checking…
				</p>
			{/if}
		</div>
		{#if status.action}
			<!-- On a Mac the action sits at the end of the row; on a phone it is the row below. -->
			{@render action('hidden md:inline-flex')}
		{/if}
	</div>
	{#if status.action}
		<div class="border-sep border-t md:hidden">
			{@render action('flex w-full justify-between')}
		</div>
	{/if}
</section>

{#snippet action(cls: string)}
	<button
		type="button"
		class="{cls} if-hit min-h-11 shrink-0 items-center gap-0.5 text-left text-[1.0625rem] mac:text-[13px] text-primary focus-visible:outline-2 focus-visible:outline-primary md:min-h-0 md:rounded-full md:px-3 md:py-1 md:text-[0.8125rem] md:font-medium md:hover:bg-primary/10"
		onclick={act}
	>
		<span
			>{status.action}<span class="sr-only"
				>{status.tone === 'bad' || status.tone === 'warn' ? '' : ''}</span
			></span
		>
		<Glyph name="chevronRight" size={14} stroke={2.2} class="text-label-3 md:text-primary" />
	</button>
{/snippet}
