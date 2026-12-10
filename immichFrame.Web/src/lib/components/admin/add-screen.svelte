<script lang="ts">
	import QrCode from '@castlenine/svelte-qrcode';
	import ActivitySpinner from './activity-spinner.svelte';
	import FieldRow from './field-row.svelte';
	import ValueRow from './value-row.svelte';
	import PageCard from './page-card.svelte';
	import Glyph from './glyph.svelte';
	import type { GlyphName } from './glyphs';
	import { radioGroup } from './radio-group';
	import {
		addScreenNote,
		linkStep,
		screenNameProblem,
		screenNameSender,
		screenWait
	} from './screen-expect';
	import { AddScreenEntry, type Device } from './add-screen-entry.svelte';
	import { expectScreen } from '$lib/services/admin';
	import type { ScreenDto } from '$lib/immichFrameApi';
	import { onDestroy } from 'svelte';

	interface Props {
		/** The saved frame secret (screens use the saved one, not an unsaved edit). */
		secret: string | null | undefined;
		ongotoaccess: () => void;
		/** The listed screens (null until loaded): the steps end with "Waiting for …" until the
		 * screen named here is listed, or while there's none. */
		screens: ScreenDto[] | null;
		/** The screen it's waiting for, named here, so the list refreshes every few seconds. */
		onexpecting?: (name: string | null) => void;
		/** The device and name chosen (a new one each time the page opens). */
		entry?: AddScreenEntry;
	}

	let {
		secret,
		ongotoaccess,
		screens,
		onexpecting,
		entry = new AddScreenEntry()
	}: Props = $props();

	const devices: { value: Device; label: string; glyph: GlyphName }[] = [
		{ value: 'appletv', label: 'Apple TV', glyph: 'tv' },
		{ value: 'ios', label: 'iPad or iPhone', glyph: 'tablet' },
		{ value: 'android', label: 'Android', glyph: 'smartphone' },
		{ value: 'browser', label: 'Browser', glyph: 'monitor' }
	];
	// The name goes into the link as the screen's identifier; the server is told too, so the
	// screen is listed by that name (not "Unnamed …") once it opens the link.
	const nameSender = screenNameSender((name) => {
		entry.sent = name;
		expectScreen(name).catch(() => {});
	});
	onDestroy(() => {
		nameSender.stop();
		onexpecting?.(null);
	});
	// Said under the field, as Rename says it: a name that won't be the screen's. Until it's
	// changed (or cleared) there's no link or code to open and nothing to wait for.
	let usesApp = $derived(entry.device === 'appletv' || entry.device === 'android');
	// (The TV and Android apps have no Name field.)
	const nameProblem = $derived(usesApp ? '' : screenNameProblem(entry.name, screens ?? []));
	const offerLink = $derived(!nameProblem);

	const origin = typeof window === 'undefined' ? '' : window.location.origin;
	const isLocal = /\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(origin);

	let frameUrl = $derived.by(() => {
		// Rebuilt on every change, so a plain (non-reactive) instance is right here.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const params = new URLSearchParams();
		if (entry.name.trim()) params.set('client', entry.name.trim());
		if (secret) params.set('authsecret', secret);
		const query = params.toString();
		return `${origin}/${query ? '?' + query : ''}`;
	});

	// Waiting for the named screen once the server knows its name (not while it's being typed).
	const expected = $derived(
		!usesApp && offerLink && entry.sent && entry.sent === entry.name.trim() ? entry.sent : null
	);
	$effect(() => onexpecting?.(expected));
	const waiting = $derived(screenWait(screens, expected));
	// The name's example fits the device being added (only the web devices have a Name field).
	let nameExample = $derived(entry.device === 'ios' ? 'Kitchen iPad' : 'Hallway Display');
	let note = $derived(addScreenNote({ isLocal, secret: !!secret, usesApp, nameProblem }));
</script>

{#snippet enterAddress()}
	Open it and enter the server address{secret && !isLocal ? ' and secret' : ''} below{#if secret && isLocal},
		and the frame secret from <button
			type="button"
			class="if-hit text-primary underline-offset-2 hover:underline"
			onclick={ongotoaccess}>Privacy &amp; Security</button
		>{/if}.
{/snippet}

<PageCard title="Add a screen" footer={note}>
	<!-- Rows like the rest of Settings: which device, its name (for the web ones), then the steps. -->
	<!-- Which device, as tiles, the way Apple's setup asks it: a picture of each. -->
	<div
		class="grid grid-cols-4 gap-2 py-3"
		role="radiogroup"
		aria-label="Device"
		data-setting="Device"
		use:radioGroup
	>
		{#each devices as d (d.value)}
			{@const selected = entry.device === d.value}
			<button
				type="button"
				role="radio"
				aria-checked={selected}
				class="flex min-h-11 flex-col items-center gap-1.5 rounded-[10px] px-1 py-2.5 text-center text-[0.75rem] mac:text-[13px] leading-tight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary {selected
					? 'bg-[var(--if-accent-fill)]/12 text-primary ring-2 ring-[var(--if-accent-fill)]'
					: 'bg-fill hover:opacity-90'}"
				onclick={() => (entry.device = d.value)}
			>
				<Glyph name={d.glyph} size={26} stroke={1.6} />
				<!-- In dark, the label on the blue-tinted tile takes a lighter blue (5.7:1). -->
				<span class={selected ? 'font-semibold dark:text-[#64b5ff]' : ''}>{d.label}</span>
			</button>
		{/each}
	</div>
	{#if !usesApp}
		<!-- Before the steps: the name goes into the link and the code, so it comes before scanning. -->
		<FieldRow
			title="Name"
			placeholder={`Optional, like ${nameExample}`}
			value={entry.name}
			maxlength={40}
			invalid={!!nameProblem}
			describedby={nameProblem ? 'screen-name-problem' : undefined}
			oninput={(v) => {
				entry.name = v;
				nameSender.typed(v);
			}}
			onchange={(v) => nameSender.now(v)}
		/>
		{#if nameProblem}
			<p
				id="screen-name-problem"
				class="pb-2 text-[0.8125rem] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
				aria-live="polite"
			>
				{nameProblem}
			</p>
		{/if}
	{/if}
	<div class="border-sep border-t py-3">
		<div class="flex gap-5">
			<ol
				class="min-w-0 flex-1 list-inside list-decimal space-y-0.5 text-[0.8125rem] mac:text-[13px] leading-[1.45]"
			>
				{#if entry.device === 'appletv'}
					<li>On the Apple TV, install <strong>ImmichFrame</strong> from the App Store.</li>
					<li>{@render enterAddress()}</li>
				{:else if entry.device === 'ios'}
					<li>{linkStep('ios', isLocal, nameProblem)}</li>
					<li>Tap Share, then <em>Add to Home Screen</em>, for a full-screen frame.</li>
					<li>Turn off Auto-Lock in Settings → Display &amp; Brightness if it stays plugged in.</li>
				{:else if entry.device === 'android'}
					<li>
						Install <strong>ImmichFrame</strong> from Google Play. For a Frameo frame, follow the
						<a
							class="text-primary"
							href="https://immichframe.dev/docs/getting-started/apps#frameo"
							target="_blank"
							rel="noreferrer">Frameo guide</a
						>.
					</li>
					<li>{@render enterAddress()}</li>
				{:else}
					<li>{linkStep('browser', isLocal, nameProblem)}</li>
					<li>Switch the browser to full screen and leave it running.</li>
				{/if}
			</ol>
			<!-- The code opens the frame in a browser: no use to the TV and Android apps. -->
			{#if !isLocal && !usesApp && offerLink}
				<div class="hidden w-28 shrink-0 sm:block">
					<div class="rounded-[8px] bg-white p-2 shadow-[0_0_0_0.5px_rgb(0_0_0/0.15)]">
						<QrCode data={frameUrl} isResponsive />
					</div>
				</div>
			{/if}
		</div>
	</div>
	{#if waiting}
		<p
			class="border-sep text-label-2 flex min-h-11 items-center gap-2 border-t py-2 text-[0.875rem] mac:text-[11px] md:text-[0.8125rem]"
			role="status"
		>
			<ActivitySpinner />
			{waiting}
		</p>
	{/if}
	{#if usesApp}
		<ValueRow title="Server address" value={origin} copyable={!isLocal} />
		{#if secret && !isLocal}<ValueRow title="Secret" value={secret} secret />{/if}
	{:else if offerLink}
		<ValueRow title="Link" value={frameUrl} secret={!!secret} copyable={!isLocal} />
	{/if}
	{#if !isLocal && !usesApp && offerLink}
		<div class="border-sep flex justify-center border-t py-4 sm:hidden">
			<div class="w-40 rounded-[8px] bg-white p-2 shadow-[0_0_0_0.5px_rgb(0_0_0/0.15)]">
				<QrCode data={frameUrl} isResponsive />
			</div>
		</div>
	{/if}
	{#if !secret && !isLocal}
		<button
			type="button"
			class="border-sep flex min-h-11 w-full items-center border-t py-2 text-left text-[0.9375rem] mac:text-[13px] text-primary md:text-[0.875rem]"
			onclick={ongotoaccess}>Create Secret…</button
		>
	{/if}
</PageCard>
