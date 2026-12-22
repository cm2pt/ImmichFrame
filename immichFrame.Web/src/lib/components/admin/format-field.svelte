<script lang="ts" module>
	/** The date and time patterns offered for each format setting, plus Custom. */
	const formats = {
		clockFormat: { localized: false, presets: ['HH:mm', 'HH:mm:ss', 'h:mm a', 'hh:mm'] },
		clockDateFormat: {
			localized: true,
			presets: [
				'eee, MMM d',
				'eee, d MMM',
				'EEEE, MMMM d',
				'EEEE, d MMMM',
				'dd/MM/yyyy',
				'yyyy-MM-dd'
			]
		},
		photoDateFormat: {
			localized: true,
			presets: ['MM/dd/yyyy', 'dd/MM/yyyy', 'dd.MM.yyyy', 'yyyy-MM-dd', 'd MMM yyyy', 'MMMM yyyy']
		}
	};
	export type FormatKey = keyof typeof formats;
</script>

<script lang="ts">
	import { generalDefaults } from './admin-defaults';
	import PopupSelect from './popup-select.svelte';
	import { untrack } from 'svelte';
	import {
		CUSTOM_FORMAT,
		formatDrafts,
		formatExample,
		formatHint,
		invalidFormats
	} from './format-presets';

	interface Props {
		key: FormatKey;
		target: Record<string, unknown>;
		/** What VoiceOver calls the control: the row's title is its only visible label. */
		name: string;
	}

	let { key, target, name }: Props = $props();

	let presets = $derived(formats[key].presets);
	let localized = $derived(formats[key].localized);
	/** The server's value when the setting is unset, so an unset format shows its preset. */
	let defaultValue = $derived(generalDefaults[key] || '');
	let textValue = $derived((target[key] as string | null) ?? '');

	// A list of examples, or a pattern typed by hand. Custom holds its own draft: the settings
	// only receive a pattern date-fns can format, so an invalid draft stays on screen for
	// correcting but can never be saved and break the frame's clock or date.
	const uid = $props.id();
	let customFormat = $state(false);
	let customDraft = $state('');

	// Re-derive the mode whenever the settings document is replaced (e.g. a reload), but not
	// while typing: a typed pattern that happens to match a preset keeps Custom open.
	// On mount, an unfinished draft (kept while a section was collapsed) comes back as it was.
	let mounted = false;
	$effect.pre(() => {
		const doc = target;
		untrack(() => {
			const draft = formatDrafts.get(key);
			if (!mounted && draft !== undefined) {
				customDraft = draft;
				customFormat = true;
			} else {
				const saved = (doc[key] as string | null) || defaultValue;
				customDraft = saved;
				customFormat = !presets.includes(saved);
			}
			mounted = true;
		});
	});

	let formatOptions = $derived([
		...presets.map((pattern) => {
			const example = formatExample(pattern, target.language, localized) ?? pattern;
			const hint = formatHint(pattern);
			// The phone's button keeps a short hint for times, where "02:30" alone is ambiguous.
			const shortHint = hint === '24-hour' ? ' · 24h' : hint === '12-hour' ? ' · 12h' : '';
			return {
				value: pattern,
				label: hint ? `${example} · ${hint}` : example,
				short: example + shortHint
			};
		}),
		{ value: CUSTOM_FORMAT, label: 'Custom…' }
	]);
	// What an empty pattern shows (the frame's default), so clearing the field isn't a mystery.
	let defaultExample = $derived(
		defaultValue ? formatExample(defaultValue, target.language, localized) : null
	);
	let formatPreview = $derived(
		customDraft === '' ? '' : formatExample(customDraft, target.language, localized)
	);

	// No cleanup on unmount: an invalid draft keeps Save blocked until it's fixed, a preset is
	// picked, or the settings are reloaded (clearFormatDrafts).
	$effect(() => {
		if (customFormat && formatPreview === null) {
			invalidFormats.add(key);
			formatDrafts.set(key, customDraft);
		} else {
			invalidFormats.delete(key);
			formatDrafts.delete(key);
		}
	});

	function selectFormat(value: string) {
		customFormat = value === CUSTOM_FORMAT;
		if (customFormat) {
			customDraft = textValue;
		} else {
			target[key] = value;
		}
	}

	function updateCustom(value: string) {
		customDraft = value;
		// An emptied pattern means the default, as the frame reads it: not a change of its own when
		// the default is what's saved (the server returns its defaults written out).
		if (value === '') target[key] = defaultValue || null;
		else if (formatExample(value, target.language, localized) !== null) {
			target[key] = value;
		}
	}

	// Moves the pattern field to the end of its row (a [data-setting] block), so it spans the row
	// under the title and pop-up instead of growing the control beside the title.
	function belowRow(node: HTMLElement) {
		node.parentElement?.closest('[data-setting]')?.appendChild(node);
		return { destroy: () => node.remove() };
	}
</script>

<!-- In a row: the pop-up stays on the title's line, and the pattern opens as a line of its own
     under the whole row (belowRow), a title and a field like every other text setting. -->
<div class="flex flex-col items-end">
	<PopupSelect
		label={name}
		options={formatOptions}
		value={customFormat ? CUSTOM_FORMAT : textValue || defaultValue}
		onchange={selectFormat}
	/>
	{#if customFormat}
		<div use:belowRow class="if-pattern border-sep mt-2.5 -mb-1.5 border-t text-left">
			<div class="flex min-h-11 items-center gap-4 py-1">
				<label for="{uid}-pattern" class="shrink-0 text-[0.9375rem] md:text-[0.875rem]"
					>Pattern</label
				>
				<!-- Named for its row ("Time format: custom pattern"): three of these can be open at once. -->
				<span id="{uid}-pattern-name" class="sr-only">{name}: custom pattern</span>
				<input
					id="{uid}-pattern"
					placeholder={presets[0] ?? ''}
					value={customDraft}
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					aria-labelledby="{uid}-pattern-name"
					aria-invalid={formatPreview === null}
					aria-describedby="{uid}-format-help"
					oninput={(e) => updateCustom(e.currentTarget.value)}
					class="if-field min-w-0 flex-1 bg-transparent py-2 text-right text-[1rem] outline-none md:-my-0.5 md:px-2 md:py-1.5 md:text-[0.875rem]"
				/>
			</div>
			<p
				id="{uid}-format-help"
				aria-live="polite"
				class="pb-1 text-[0.8125rem] leading-snug md:text-[0.75rem] {formatPreview === null
					? 'text-[#d70015] dark:text-[#ff6961]'
					: 'text-label-2'}"
			>
				{#if formatPreview === null}
					That pattern can’t be read: letters must be date codes (like HH:mm), other text in
					'quotes'. It isn’t used until it can be read.
				{:else}
					{formatPreview
						? `Shows as: ${formatPreview}${formatPreview.endsWith('.') ? '' : '.'} `
						: defaultExample
							? `Empty uses the default: ${defaultExample}. `
							: ''}Patterns follow date-fns (<a
						class="whitespace-nowrap text-primary"
						href="https://date-fns.org/docs/format"
						target="_blank"
						rel="noopener noreferrer">date-fns.org/docs/format</a
					>).
				{/if}
			</p>
		</div>
	{/if}
</div>
