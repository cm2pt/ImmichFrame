<script lang="ts" module>
	import type { ServerAccountSettings, ServerSettings } from '$lib/immichFrameApi';
	import type { SlideParams, TransitionConfig } from 'svelte/transition';
	import { slide } from './motion';
	import { NARROW_PHONE_MEDIA, SPLIT_MEDIA } from './idiom';
	import {
		accountLabel,
		albumGone,
		hasConnection,
		librariesPending,
		peekLibrary
	} from './admin-library.svelte';
	import { troubleOf, type AccountTrouble } from './account-messages';
	import { pairAccounts } from './admin-rules';

	// On the phone the same card also sits in the pane that isn't showing (the list behind a
	// page, or the page behind the list): there it has no box, and slide would measure NaN.
	// It appears or goes at once there; nobody sees it.
	export function slideIfShown(node: HTMLElement, params: SlideParams): TransitionConfig {
		return node.getClientRects().length ? slide(node, params) : { duration: 0 };
	}

	/** The accounts the frame is using: the saved ones. The status card says how they're doing,
	 * so a change that isn't saved (one the server refused, say) doesn't change it: the save bar
	 * speaks for that. */
	export function frameAccounts(saved: string): ServerAccountSettings[] {
		return (JSON.parse(saved) as ServerSettings).Accounts ?? [];
	}

	/** Where a saved account is on the page now, for the card's Check Account (-1 once it's been
	 * removed there). Matched by who it is, as a save matches them. */
	export function pageIndexOf(
		saved: ServerAccountSettings[],
		edited: ServerAccountSettings[],
		savedIndex: number
	): number {
		return pairAccounts(saved, edited).indexOf(savedIndex);
	}

	/** Whether a sample of the frame's photos is worth asking for: every account has answered,
	 * and at least one of them can be read (otherwise there's nothing to show, and the status
	 * card says why). */
	export function previewable(accounts: ServerAccountSettings[]): boolean {
		return !librariesPending(accounts) && brokenAccounts(accounts).length < accounts.length;
	}

	/** The accounts the frame can't read photos from right now: no server or key, Immich didn't
	 * answer, or it no longer has an album in the settings. Reads each account's shared library without starting a request: whoever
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
			return failed || albumGone(account, library) ? [i] : [];
		});
	}

	/** What keeps a broken account from showing photos, from its library. */
	export function accountTrouble(account: ServerAccountSettings): AccountTrouble {
		if (!hasConnection(account)) return 'setup';
		const library = peekLibrary(account);
		if (albumGone(account, library)) return 'album';
		return troubleOf(library?.message, account.apiKeyFile);
	}
</script>

<script lang="ts">
	import { cubicOut } from 'svelte/easing';
	import { MediaQuery } from 'svelte/reactivity';
	import Glyph from './glyph.svelte';
	import ActivitySpinner from './activity-spinner.svelte';
	import { frameStatus } from './frame-status';
	import type { AdminPreview } from './admin-preview.svelte';

	interface Props {
		accounts: ServerAccountSettings[];
		/** brokenAccounts(accounts), worked out once by the shell (it also badges Photos). */
		broken: number[];
		/** Screens that asked for photos in the last few minutes; null while unknown. */
		liveScreens: number | null;
		/** The screens couldn't be asked: what's known is said without them. */
		screensUnknown?: boolean;
		/** The ImmichFrame server didn't answer the last check. */
		unreachable?: boolean;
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
		unreachable = false,
		preview,
		onfix,
		onaddaccount,
		onaddscreen,
		accountsBelow = false
	}: Props = $props();
	// The split view, a Mac's or an iPad's (SPLIT_MEDIA), where the action sits in the status row.
	const wide = new MediaQuery(SPLIT_MEDIA);
	// The narrowest phones, where a long status gives way to its short form.
	const narrow = new MediaQuery(NARROW_PHONE_MEDIA);
	let photo = $derived(preview.items.find((item) => item.url)?.url ?? null);
	// What an account is called on its row.
	const labelOf = (i: number) => accountLabel(accounts[i], i, peekLibrary(accounts[i]));
	let status = $derived(
		frameStatus({
			accounts: accounts.length,
			broken: broken.length,
			troubles: broken.map((i) => accountTrouble(accounts[i])),
			names: broken.map((i) => labelOf(i)),
			working: accounts.flatMap((_, i) => (broken.includes(i) ? [] : [labelOf(i)])),
			liveScreens,
			screensUnknown,
			unreachable,
			pending: librariesPending(accounts),
			accountsBelow
		})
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
	<!-- A container: in a narrow card (an iPad mini's pane) the action moves under the status,
	     so the status doesn't wrap word by word beside it. -->
	<div class="@container flex items-center gap-3.5 py-3.5">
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
				<p class="text-[1.0625rem] mac:text-[13px] font-semibold split:text-[17px]">
					{status.title}
				</p>
				<p
					class="text-label-2 flex items-start gap-1.5 text-[0.9375rem] mac:text-[11px] leading-snug split:text-[15px]"
				>
					{#if status.text}
						<span class="mt-[0.45em] h-2 w-2 shrink-0 rounded-full {dot[status.tone]}"></span>
						<span>{narrow.current && status.short ? status.short : status.text}</span>
					{:else}
						<span aria-hidden="true">&nbsp;</span>
					{/if}
				</p>
			</div>
			{#if checking}
				<p
					class="text-label-2 absolute inset-0 flex items-center gap-2 text-[0.9375rem] mac:text-[13px] split:text-[17px]"
				>
					<ActivitySpinner />
					Checking…
				</p>
			{/if}
			{#if status.action}
				{@render action('-ml-3 mt-1 hidden split:@max-[440px]:inline-flex')}
			{/if}
		</div>
		{#if status.action}
			<!-- Beside the sidebar the action sits at the end of the row (under the status in a narrow
			     card); on a phone it is the row below. -->
			{@render action('hidden split:@min-[440px]:inline-flex')}
		{/if}
	</div>
	{#if status.action && !wide.current}
		<!-- Slides in once the status is known, rather than pushing the page down at once. Only in
		     the phone layout: hidden from md up, the slide would measure nothing (NaN keyframes). -->
		<div class="border-sep border-t" transition:slideIfShown={{ duration: 200, easing: cubicOut }}>
			{@render action('flex w-full justify-between')}
		</div>
	{/if}
</section>

{#snippet action(cls: string)}
	<button
		type="button"
		class="{cls} if-hit min-h-11 shrink-0 items-center gap-0.5 text-left text-[1.0625rem] mac:text-[13px] text-primary focus-visible:outline-2 focus-visible:outline-primary split:rounded-full split:px-3 mac:min-h-0 mac:py-1 split:text-[15px] split:font-medium split:hover:bg-primary/10"
		onclick={act}
	>
		<span
			>{status.action}<span class="sr-only"
				>{status.tone === 'bad' || status.tone === 'warn' ? '' : ''}</span
			></span
		>
		<Glyph name="chevronRight" size={14} stroke={2.2} class="text-label-3 split:text-primary" />
	</button>
{/snippet}
