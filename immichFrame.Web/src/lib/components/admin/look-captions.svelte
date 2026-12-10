<script lang="ts">
	import PopupSelect from './popup-select.svelte';
	import Toggle from './toggle.svelte';
	import { languageCodes, languageName, sameLanguage } from './language-names';
	import type { GeneralSettings } from '$lib/immichFrameApi';
	import { effective, generalDefaults } from './admin-defaults';
	import { isColour, isLanguage, isTextSize } from './admin-rules';
	import { radioGroup } from './radio-group';
	import { generalField } from './admin-fields';
	import PageCard from './page-card.svelte';
	import Segmented from './segmented.svelte';
	import SettingField from './setting-field.svelte';
	import SettingRow from './setting-row.svelte';

	interface Props {
		general: GeneralSettings;
	}

	let { general = $bindable() }: Props = $props();

	const get = <K extends keyof GeneralSettings>(key: K) => effective(general, generalDefaults, key);
	const target = $derived(general as Record<string, unknown>);

	const placeFormats = [
		{ value: 'City,State,Country', label: 'City, Region, Country' },
		{ value: 'City,Country', label: 'City, Country' },
		{ value: 'City', label: 'City' },
		{ value: 'Country', label: 'Country' }
	];

	// Named swatches: screen readers say the name, not a hex code.
	const textColors = [
		{ value: '#f5deb3', name: 'Wheat' },
		{ value: '#ffffff', name: 'White' },
		{ value: '#1f2937', name: 'Charcoal' }
	];
	const boxColors = [
		{ value: '#000000', name: 'Black' },
		{ value: '#1f2937', name: 'Charcoal' },
		{ value: '#ffffff', name: 'White' }
	];
	// The chosen swatch by name, shown in the row's subtitle (the swatches only show colour).
	const colorName = (colors: { value: string; name: string }[], current: string) =>
		colors.find((c) => c.value === current.toLowerCase())?.name ?? `Custom (${current})`;
	const usesBox = $derived(get('style') === 'solid' || get('style') === 'transition');

	// Languages: the saved value keeps its spelling ("ptBR" from an older file stays "ptBR").
	const languageOptions = $derived.by(() => {
		const codes = languageCodes();
		const current = get('language') ?? 'en';
		const same = codes.findIndex((code) => sameLanguage(code, current));
		if (same < 0) codes.push(current);
		else codes[same] = current;
		return codes
			.map((code) => ({ value: code, label: languageName(code) }))
			.sort((a, b) => a.label.localeCompare(b.label));
	});

	// The default swatch is stored as "not set", as Text size does: picking it after another
	// colour leaves nothing to save, and the frame follows its own default.
	const defaultTextColor = '#f5deb3';
	const defaultBoxColor = '#000000';
	const isDefault = (v: string, d: string) => v.toLowerCase() === d;
	// The colour picker only takes #rrggbb: open it at the current colour, whatever its form
	// ("rgb(255 0 0 / 50%)", "teal"), by letting the browser resolve it.
	function hexOf(css: string): string {
		if (/^#[0-9a-f]{6}$/i.test(css)) return css;
		const ctx = document.createElement('canvas').getContext('2d');
		if (!ctx) return '#000000';
		ctx.fillStyle = '#000000';
		ctx.fillStyle = css;
		const resolved = String(ctx.fillStyle);
		if (resolved.startsWith('#')) return resolved;
		const rgb = /(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(resolved);
		return rgb
			? '#' +
					rgb
						.slice(1, 4)
						.map((n) => Number(n).toString(16).padStart(2, '0'))
						.join('')
			: '#000000';
	}

	const fontSizes = [
		{ value: '14px', label: 'Small' },
		{ value: '17px', label: 'Default' },
		{ value: '21px', label: 'Large' },
		{ value: '26px', label: 'Largest' }
	];
</script>

{#snippet swatches(
	label: string,
	colors: { value: string; name: string }[],
	current: string,
	set: (v: string) => void,
	disabled = false
)}
	{@const custom = !colors.some((c) => c.value === current.toLowerCase())}
	<!-- The named swatches are a radio group; the custom colour is a colour well beside it (a
	     colour input can't be a radio). -->
	<div class="flex items-center gap-3.5 split:gap-2">
		<div
			class="flex items-center gap-3.5 split:gap-2"
			role="radiogroup"
			aria-label={label}
			use:radioGroup
		>
			{#each colors as color (color.value)}
				{@const selected = current.toLowerCase() === color.value}
				<button
					type="button"
					role="radio"
					aria-checked={selected}
					aria-label={color.name}
					title={color.name}
					{disabled}
					class="if-hit h-[30px] w-[30px] rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.18)] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-40 mac:h-6 mac:w-6 dark:shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.5)] {selected
						? 'outline-2 outline-offset-2 outline-primary'
						: ''}"
					style="background:{color.value}"
					onclick={() => set(color.value)}
				></button>
			{/each}
		</div>
		<label
			class="if-hit relative h-[30px] w-[30px] cursor-pointer rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.18)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary mac:h-6 mac:w-6 dark:shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.5)] {custom
				? 'outline-2 outline-offset-2 outline-primary'
				: ''} {disabled ? 'pointer-events-none opacity-40' : ''}"
			style="background:{custom
				? current
				: 'conic-gradient(#f87171,#fbbf24,#34d399,#60a5fa,#a78bfa,#f87171)'}"
			title="Custom color"
		>
			<input
				type="color"
				aria-label="Custom {label.toLowerCase()}"
				class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
				value={hexOf(current)}
				{disabled}
				oninput={(e) => set(e.currentTarget.value)}
			/>
		</label>
	</div>
{/snippet}

<PageCard title="Show" footer="Shown in the corners of every slide.">
	<SettingRow title="Clock" description="With today’s date, and the weather when it’s set up">
		{#snippet control()}
			<Toggle
				aria-label="Clock"
				checked={get('showClock')}
				onCheckedChange={(v) => (general.showClock = v)}
			/>
		{/snippet}
	</SettingRow>
	{#if get('showClock')}
		<SettingRow title="Time format" nested>
			{#snippet control()}<SettingField
					field={generalField('clockFormat', '')}
					name="Time format"
					{target}
				/>{/snippet}
		</SettingRow>
		<SettingRow title="Date format" nested>
			{#snippet control()}<SettingField
					field={generalField('clockDateFormat', '')}
					name="Date format"
					{target}
				/>{/snippet}
		</SettingRow>
	{/if}
	<SettingRow title="Date taken">
		{#snippet control()}
			<Toggle
				aria-label="Date taken"
				checked={get('showPhotoDate')}
				onCheckedChange={(v) => (general.showPhotoDate = v)}
			/>
		{/snippet}
	</SettingRow>
	{#if get('showPhotoDate')}
		<SettingRow title="Date taken format" nested>
			{#snippet control()}<SettingField
					field={generalField('photoDateFormat', '')}
					name="Date taken format"
					{target}
				/>{/snippet}
		</SettingRow>
	{/if}
	<SettingRow title="Place">
		{#snippet control()}
			<Toggle
				aria-label="Place"
				checked={get('showImageLocation')}
				onCheckedChange={(v) => (general.showImageLocation = v)}
			/>
		{/snippet}
	</SettingRow>
	{#if get('showImageLocation')}
		<SettingRow title="Place format" nested>
			{#snippet control()}<PopupSelect
					label="Place format"
					options={placeFormats.some((p) => p.value === get('imageLocationFormat'))
						? placeFormats
						: [
								...placeFormats,
								{
									value: get('imageLocationFormat') ?? '',
									// "Country,City" as words, like the presets: "Country, City".
									label: (get('imageLocationFormat') ?? '')
										.split(',')
										.map((part) => (part.trim() === 'State' ? 'Region' : part.trim()))
										.join(', ')
								}
							]}
					value={get('imageLocationFormat') ?? 'City,State,Country'}
					onchange={(v) => (general.imageLocationFormat = v)}
				/>{/snippet}
		</SettingRow>
	{/if}
	<SettingRow title="People">
		{#snippet control()}
			<Toggle
				aria-label="People"
				checked={get('showPeopleDesc')}
				onCheckedChange={(v) => (general.showPeopleDesc = v)}
			/>
		{/snippet}
	</SettingRow>
	{#if get('showPeopleDesc')}
		<SettingRow title="Ages" description="How old each person was, from birthdays in Immich" nested>
			{#snippet control()}
				<Toggle
					aria-label="Ages"
					checked={get('showPeopleAge')}
					onCheckedChange={(v) => (general.showPeopleAge = v)}
				/>
			{/snippet}
		</SettingRow>
	{/if}
	<SettingRow title="Album name">
		{#snippet control()}
			<Toggle
				aria-label="Album name"
				checked={get('showAlbumName')}
				onCheckedChange={(v) => (general.showAlbumName = v)}
			/>
		{/snippet}
	</SettingRow>
	<SettingRow title="Tags">
		{#snippet control()}
			<Toggle
				aria-label="Tags"
				checked={get('showTagsDesc')}
				onCheckedChange={(v) => (general.showTagsDesc = v)}
			/>
		{/snippet}
	</SettingRow>
	<SettingRow
		title="Description"
		description={get('showImageDesc')
			? 'The photo’s description in Immich. Cameras often fill it with file names like DJI_0073.JPG'
			: 'The photo’s description in Immich'}
	>
		{#snippet control()}
			<Toggle
				aria-label="Description"
				checked={get('showImageDesc')}
				onCheckedChange={(v) => (general.showImageDesc = v)}
			/>
		{/snippet}
	</SettingRow>
</PageCard>

<PageCard title="Text and colors">
	<SettingRow title="Behind the clock and captions">
		{#snippet control()}
			<Segmented
				label="Behind the clock and captions"
				value={get('style') ?? 'none'}
				options={[
					{ value: 'blur', label: 'Frosted' },
					{ value: 'solid', label: 'Solid' },
					{ value: 'transition', label: 'Fade' },
					{ value: 'none', label: 'None' }
				]}
				onchange={(v) => (general.style = String(v))}
			/>
		{/snippet}
	</SettingRow>

	<SettingRow
		title="Text color"
		description="{colorName(
			textColors,
			general.primaryColor || '#f5deb3'
		)} · The clock and the captions"
	>
		{#snippet control()}
			{@render swatches(
				'Text color',
				textColors,
				general.primaryColor || defaultTextColor,
				(v) => (general.primaryColor = isDefault(v, defaultTextColor) ? null : v)
			)}
		{/snippet}
	</SettingRow>
	{#if general.primaryColor && !isColour(general.primaryColor)}
		<p
			class="pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
			role="alert"
		>
			“{general.primaryColor}” isn’t a color. Pick a swatch or a custom color.
		</p>
	{/if}
	{#if usesBox}
		<SettingRow
			title="Box color"
			description="{colorName(
				boxColors,
				general.secondaryColor || '#000000'
			)} · The box behind the clock and captions"
		>
			{#snippet control()}
				{@render swatches(
					'Box color',
					boxColors,
					general.secondaryColor || defaultBoxColor,
					(v) => (general.secondaryColor = isDefault(v, defaultBoxColor) ? null : v),
					!usesBox
				)}
			{/snippet}
		</SettingRow>
		{#if general.secondaryColor && !isColour(general.secondaryColor)}
			<p
				class="pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
				role="alert"
			>
				“{general.secondaryColor}” isn’t a color. Pick a swatch or a custom color.
			</p>
		{/if}
	{/if}
	<SettingRow title="Text size">
		{#snippet control()}
			<Segmented
				label="Text size"
				value={general.baseFontSize || '17px'}
				options={fontSizes}
				otherLabel={(v) => String(v)}
				onchange={(v) => (general.baseFontSize = v === '17px' ? null : v)}
			/>
			<!-- A size set elsewhere (e.g. 3rem) is shown, since no segment is selected for it. -->
			{#if general.baseFontSize && !fontSizes.some((f) => f.value === general.baseFontSize)}
				<span class="text-label-2 hidden text-sm split:text-[15px] tabular-nums sm:inline"
					>{general.baseFontSize}</span
				>
			{/if}
		{/snippet}
	</SettingRow>
	{#if general.baseFontSize && !isTextSize(general.baseFontSize)}
		<p
			class="pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
			role="alert"
		>
			“{general.baseFontSize}” isn’t a size the frame can use. Pick one of the sizes.
		</p>
	{/if}
	<SettingRow title="Language" description="For dates, the clock and the weather">
		{#snippet control()}
			<PopupSelect
				label="Language"
				options={languageOptions}
				value={get('language') ?? 'en'}
				onchange={(v) => (general.language = v)}
			/>
		{/snippet}
	</SettingRow>
	{#if general.language && !isLanguage(general.language)}
		<p
			class="pb-2.5 text-[0.8125rem] split:text-[13px] mac:text-[13px] text-[#d70015] dark:text-[#ff6961]"
			role="alert"
		>
			“{general.language}” isn’t a language the frame has. Pick one from the list.
		</p>
	{/if}
</PageCard>
