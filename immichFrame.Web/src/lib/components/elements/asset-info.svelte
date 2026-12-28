<script lang="ts">
	import { safeFormat } from '$lib/utils/safe-format';
	import { type AlbumResponseDto, type AssetResponseDto } from '$lib/immichFrameApi';
	import { peopleText } from '$lib/utils/people-text';
	import { placeText } from '$lib/utils/place-text';
	import { frameLocale } from '$lib/utils/frame-locale';
	import { configStore } from '$lib/stores/config.store';
	import Icon from './icon.svelte';
	import { mdiCalendar, mdiMapMarker, mdiAccount, mdiText, mdiImageAlbum, mdiTag } from '@mdi/js';

	interface Props {
		asset: AssetResponseDto;
		albums: AlbumResponseDto[];
		showLocation: boolean;
		showPhotoDate: boolean;
		showImageDesc: boolean;
		showPeopleDesc: boolean;
		showTagsDesc: boolean;
		showAlbumName: boolean;
		split: boolean;
	}

	let {
		asset,
		albums,
		showLocation,
		showPhotoDate,
		showImageDesc,
		showPeopleDesc,
		showTagsDesc,
		showAlbumName,
		split
	}: Props = $props();

	let assetDate = $derived(asset.exifInfo?.dateTimeOriginal);
	let desc = $derived(asset.exifInfo?.description ?? '');
	let time = $derived(assetDate ? new Date(assetDate) : null);
	const selectedLocale = $configStore.language;

	const localeToUse = frameLocale(selectedLocale);
	let formattedDate = $derived(
		time
			? safeFormat(time, $configStore.photoDateFormat, 'dd.MM.yyyy', { locale: localeToUse })
			: null
	);
	let location = $derived(
		placeText(
			$configStore.imageLocationFormat ?? 'City,State,Country',
			asset.exifInfo?.city,
			asset.exifInfo?.state,
			asset.exifInfo?.country
		)
	);
	let availablePeople = $derived(asset.people?.filter((x) => x.name));
	let availableTags = $derived(asset.tags?.filter((x) => x.name));
</script>

{#if showPhotoDate || showLocation || showImageDesc || showPeopleDesc || showTagsDesc || showAlbumName}
	<div
		id="imageinfo"
		class="immichframe_image_metadata absolute bottom-0 right-0 z-100 text-frame-primary text-shadow-sm p-1 text-right
		{$configStore.style == 'solid' ? 'bg-frame-secondary rounded-tl-2xl' : ''}
		{$configStore.style == 'transition' ? 'bg-linear-to-l from-frame-secondary from-0% pl-10' : ''}
		{$configStore.style == 'blur' ? 'backdrop-blur-lg rounded-tl-2xl' : ''}	"
	>
		{#if showPhotoDate && formattedDate}
			<p id="photodate" class="info-item">
				<Icon path={mdiCalendar} class="info-icon" />
				<span class="info-text" class:short-text={split}>{formattedDate}</span>
			</p>
		{/if}
		{#if showImageDesc && desc}
			<p id="imagedescription" class="info-item">
				<Icon path={mdiText} class="info-icon" />
				<span class="info-text" class:short-text={split}>{desc}</span>
			</p>
		{/if}
		{#if showAlbumName && albums && albums.length > 0}
			<p id="imagealbums" class="info-item">
				<Icon path={mdiImageAlbum} />
				<span class="info-text" class:short-text={split}
					>{albums.map((x) => x.albumName).join(', ')}</span
				>
			</p>
		{/if}
		{#if showPeopleDesc && availablePeople && availablePeople.length > 0}
			<p id="peopledescription" class="info-item">
				<Icon path={mdiAccount} />
				<span class="info-text" class:short-text={split}
					>{peopleText(availablePeople, time, $configStore.showPeopleAge)}</span
				>
			</p>
		{/if}
		{#if showTagsDesc && availableTags && availableTags.length > 0}
			<p id="tagsdescription" class="info-item">
				<Icon path={mdiTag} />
				<span class="info-text" class:short-text={split}
					>{availableTags.map((x) => x.name).join(', ')}</span
				>
			</p>
		{/if}
		{#if showLocation && location}
			<p id="imagelocation" class="info-item">
				<Icon path={mdiMapMarker} />
				<span class="info-text" class:short-text={split}>{location}</span>
			</p>
		{/if}
	</div>
{/if}

<style>
	.info-item {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0.2rem 0.5rem;
	}
	.info-text {
		max-width: 40vw;
		overflow: hidden;
		text-wrap: nowrap;
		text-overflow: ellipsis;
		/* Room for the shadow, which overflow would cut off after the last letter. */
		padding: 0 6px 6px 0;
		margin: 0 -6px -6px 0;
	}
	/* A text shadow leaves out the icons. */
	.info-item :global(svg) {
		filter: drop-shadow(var(--text-shadow-sm));
	}
	.short-text {
		max-width: 22vw;
	}
</style>
