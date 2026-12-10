<script lang="ts">
	import { generalDefaults } from './admin-defaults';
	import PopupSelect from './popup-select.svelte';
	import { tick, untrack } from 'svelte';
	import type { AnyFieldDef } from './admin-fields';
	import {
		CUSTOM_FORMAT,
		formatDrafts,
		formatExample,
		formatHint,
		invalidFormats
	} from './format-presets';
	import {
		Checkbox,
		Field,
		HelperText,
		Input,
		NumberInput,
		PasswordInput,
		Select,
		Textarea
	} from '@immich/ui';

	interface Props {
		field: AnyFieldDef;
		target: Record<string, unknown>;
		/** What VoiceOver calls the control when the row's title is its only visible label. */
		name?: string;
	}

	let { field, target, name }: Props = $props();

	const guidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

	// Deliberately captures the initial value only; the parent remounts on settings reload.
	// A $derived would re-split on every keystroke and swallow blank lines as you type,
	// so the read is untracked rather than reactive.
	// Guarded with Array.isArray because this line runs for every field type, not just lists.
	let listText = $state(
		untrack(() =>
			Array.isArray(target[field.key]) ? (target[field.key] as string[]).join('\n') : ''
		)
	);

	let invalidGuids: string[] = $state([]);

	let textValue = $derived((target[field.key] as string | null) ?? '');
	let dateValue = $derived(textValue.substring(0, 10));

	function updateList(text: string) {
		listText = text;
		const lines = text
			.split('\n')
			.map((line) => line.trim())
			.filter((line) => line.length > 0);

		if (field.type === 'guid-list') {
			invalidGuids = lines.filter((line) => !guidPattern.test(line));
		}
		target[field.key] = lines;
	}

	// 'format' fields: a list of examples, or a pattern typed by hand. Custom holds its own
	// draft: the settings only receive a pattern date-fns can format, so an invalid draft stays
	// on screen for correcting but can never be saved and break the frame's clock or date.
	const uid = $props.id();
	let presets = $derived(field.presets ?? []);
	let customFormat = $state(false);
	let customDraft = $state('');

	// Re-derive the mode whenever the settings document is replaced (e.g. a reload), but not
	// while typing: a typed pattern that happens to match a preset keeps Custom open.
	// On mount, an unfinished draft (kept while a section was collapsed) comes back as it was.
	let mounted = false;
	$effect.pre(() => {
		const doc = target;
		untrack(() => {
			const draft = formatDrafts.get(field.key);
			if (!mounted && draft !== undefined) {
				customDraft = draft;
				customFormat = true;
			} else {
				const saved = (doc[field.key] as string | null) || field.defaultValue || '';
				customDraft = saved;
				customFormat = field.type === 'format' && !presets.includes(saved);
			}
			mounted = true;
		});
	});

	let formatOptions = $derived([
		...presets.map((pattern) => {
			const example = formatExample(pattern, target.language, field.localized === true) ?? pattern;
			const hint = formatHint(pattern);
			// The phone's button keeps a short hint for times, where "02:30" alone is ambiguous.
			const shortHint = hint === '24-Hour' ? ' · 24h' : hint === '12-Hour' ? ' · 12h' : '';
			return {
				value: pattern,
				label: hint ? `${example} · ${hint}` : example,
				short: example + shortHint
			};
		}),
		{ value: CUSTOM_FORMAT, label: 'Custom…' }
	]);
	// What an empty pattern shows (the frame's default), so clearing the field isn't a mystery.
	let defaultExample = $derived.by(() => {
		const fallback =
			field.defaultValue ||
			((generalDefaults as Record<string, unknown>)[field.key] as string | undefined);
		return fallback ? formatExample(fallback, target.language, field.localized === true) : null;
	});
	let formatPreview = $derived(
		customDraft === '' ? '' : formatExample(customDraft, target.language, field.localized === true)
	);

	// No cleanup on unmount: an invalid draft keeps Save blocked until it's fixed, a preset is
	// picked, or the settings are reloaded (clearFormatDrafts).
	$effect(() => {
		const key = field.key;
		if (field.type !== 'format') return;
		if (customFormat && formatPreview === null) {
			invalidFormats.add(key);
			formatDrafts.set(key, customDraft);
		} else {
			invalidFormats.delete(key);
			formatDrafts.delete(key);
		}
	});

	async function selectFormat(value: string) {
		customFormat = value === CUSTOM_FORMAT;
		if (customFormat) {
			customDraft = textValue;
			// Custom… is chosen to type a pattern: the field opens with the cursor in it.
			await tick();
			document.querySelector<HTMLInputElement>(`[aria-labelledby="${uid}-pattern-name"]`)?.focus();
		} else {
			target[field.key] = value;
		}
	}

	function updateCustom(value: string) {
		customDraft = value;
		// An emptied pattern means the default, as the frame reads it: not a change of its own when
		// the default is what's saved (the server returns its defaults written out).
		if (value === '')
			target[field.key] =
				field.defaultValue ||
				((generalDefaults as Record<string, unknown>)[field.key] as string | undefined) ||
				null;
		else if (formatExample(value, target.language, field.localized === true) !== null) {
			target[field.key] = value;
		}
	}

	// Moves the pattern field to the end of its row (a [data-setting] block), so it spans the row
	// under the title and pop-up instead of growing the control beside the title.
	function belowRow(node: HTMLElement) {
		node.parentElement?.closest('[data-setting]')?.appendChild(node);
		return { destroy: () => node.remove() };
	}

	function updateDate(raw: string) {
		target[field.key] = raw === '' ? null : new Date(raw).toISOString();
	}
</script>

<Field label={field.label || undefined} invalid={invalidGuids.length > 0}>
	{#if field.type === 'checkbox'}
		<Checkbox
			checked={target[field.key] === true}
			onCheckedChange={(checked) => (target[field.key] = checked)}
		/>
	{:else if field.type === 'select'}
		<Select options={field.options ?? []} bind:value={target[field.key] as string} />
	{:else if field.type === 'number'}
		<NumberInput
			bind:value={target[field.key] as number}
			step={field.step ?? '1'}
			min={field.min}
			max={field.max}
		/>
	{:else if field.type === 'password'}
		<PasswordInput
			autocomplete="off"
			value={textValue}
			oninput={(e) => (target[field.key] = e.currentTarget.value)}
		/>
	{:else if field.type === 'date'}
		<Input type="date" value={dateValue} oninput={(e) => updateDate(e.currentTarget.value)} />
	{:else if field.type === 'format'}
		{#if field.label}
			<Select
				options={formatOptions}
				value={customFormat ? CUSTOM_FORMAT : textValue || field.defaultValue || ''}
				onChange={selectFormat}
			/>
		{:else}
			<!-- In a row: the pop-up stays on the title's line, and the pattern field opens as a
			     full-width line under the whole row (belowRow), as iOS shows a field under its choice. -->
			<div class="flex flex-col items-end">
				<PopupSelect
					label={name || field.label || field.key}
					options={formatOptions}
					value={customFormat ? CUSTOM_FORMAT : textValue || field.defaultValue || ''}
					onchange={selectFormat}
				/>
				{#if customFormat}<div use:belowRow class="if-pattern pt-1 pb-0.5 text-left">
						{@render custom('w-full pl-4 split:pl-6')}
					</div>{/if}
			</div>
		{/if}
		{#if customFormat && field.label}{@render custom('mt-2')}{/if}
	{:else if field.type === 'list' || field.type === 'guid-list'}
		<Textarea rows={3} value={listText} oninput={(e) => updateList(e.currentTarget.value)} />
	{:else}
		<Input
			placeholder={field.placeholder ?? ''}
			value={textValue}
			oninput={(e) => (target[field.key] = e.currentTarget.value)}
		/>
	{/if}

	{#if invalidGuids.length}
		<HelperText color="danger">Not a valid ID: {invalidGuids.join(', ')}</HelperText>
	{:else if field.help}
		<HelperText>{field.help}</HelperText>
	{/if}
</Field>

{#snippet custom(cls: string)}
	<!-- Its name at a row title's size and the help at a row note's size. In a row it's indented
	     like a nested row (it belongs to the pop-up above it); under a labelled field it isn't. -->
	<div class={cls}>
		<!-- Named for its row ("Time format: custom pattern"): three of these can be open at once. -->
		<span id="{uid}-pattern-name" class="sr-only"
			>{name || field.label || 'Format'}: custom pattern</span
		>
		<div class="flex flex-col gap-1.5">
			<span aria-hidden="true" class="text-[0.9375rem] mac:text-[13px] split:text-[17px]"
				>Custom pattern</span
			>
			<!-- A Field without a label, for its invalid state: the red ring on a pattern that can't
			     be read. -->
			<Field invalid={formatPreview === null}>
				<Input
					placeholder={presets[0] ?? ''}
					value={customDraft}
					aria-labelledby="{uid}-pattern-name"
					aria-invalid={formatPreview === null}
					aria-describedby="{uid}-format-help"
					oninput={(e) => updateCustom(e.currentTarget.value)}
				/>
			</Field>
			<!-- Plain text, not HelperText: HelperText renders in a Field's slot, outside this live region. -->
			<div id="{uid}-format-help" aria-live="polite">
				{#if formatPreview === null}
					<p
						class="text-[0.8125rem] mac:text-[11px] text-[#d70015] split:text-[15px] dark:text-[#ff6961]"
					>
						That pattern can’t be read: letters must be date codes (like HH:mm), other text in
						'quotes'. It isn’t used until it can be read.
					</p>
				{:else}
					<p class="text-label-2 text-[0.8125rem] mac:text-[11px] split:text-[15px]">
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
					</p>
				{/if}
			</div>
		</div>
	</div>
{/snippet}
