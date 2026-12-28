<script lang="ts">
	import { untrack } from 'svelte';
	import type { ServerAccountSettings } from '$lib/immichFrameApi';
	import type { AccountLibrary } from './admin-library.svelte';
	import type { GlyphName } from './glyphs';
	import ItemChecklist from './item-checklist.svelte';
	import { uniqueBy } from './item-ids';
	import Segmented from './segmented.svelte';

	type Noun = 'albums' | 'people' | 'tags';

	interface Props {
		account: ServerAccountSettings;
		library: AccountLibrary;
		loading: boolean;
		accountIndex?: number | null;
		/** What the Include lists already show, so the list can mark it. */
		shown: Record<Noun, Map<string, string>>;
		/** Changes the account (the page that owns the settings applies it). */
		onedit: (patch: Partial<ServerAccountSettings>) => void;
	}

	let { account, library, loading, accountIndex = null, shown, onedit }: Props = $props();

	const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

	const kinds: {
		noun: Noun;
		title: string;
		key: 'excludedAlbums' | 'excludedPeople' | 'excludedTags';
		glyph?: GlyphName;
	}[] = [
		{ noun: 'albums', title: 'Albums', key: 'excludedAlbums', glyph: 'images' },
		{ noun: 'people', title: 'People', key: 'excludedPeople' },
		{ noun: 'tags', title: 'Tags', key: 'excludedTags', glyph: 'tag' }
	];
	const ids = (k: (typeof kinds)[number]) => uniqueBy((account[k.key] ?? []) as string[], String);

	// Opens on the first kind with something hidden.
	let noun: Noun = $state(untrack(() => kinds.find((k) => ids(k).length)?.noun ?? 'albums'));
	let kind = $derived(kinds.find((k) => k.noun === noun)!);
</script>

<!-- One list at a time, as a tab each with how many it hides. -->
<Segmented
	inline
	label="Never show"
	value={noun}
	options={kinds.map((k) => ({
		value: k.noun,
		label: ids(k).length ? `${k.title} (${ids(k).length})` : k.title
	}))}
	onchange={(v) => (noun = v)}
/>
{#key noun}
	<ItemChecklist
		{noun}
		items={library[noun]}
		{loading}
		selected={ids(kind)}
		usedElsewhere={shown[noun]}
		manualPattern={noun === 'tags' ? undefined : guid}
		manualPlaceholder={noun === 'tags' ? 'Tag, like Screenshots' : undefined}
		{accountIndex}
		glyph={kind.glyph}
		onchange={(next) => onedit({ [kind.key]: next })}
	/>
{/key}
