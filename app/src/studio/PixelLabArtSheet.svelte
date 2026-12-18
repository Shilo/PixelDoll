<script module lang="ts">
	// Art from PixelLab for Your art: an object from the Object Creator or an image from the Creator gallery, brought in
	// as pictures that open in Draw already placed, as From file does. Only reads, so nothing is spent.
	let resuming = false;
	// The connection the gallery images read so far belong to.
	let readRevision = -1;
	/** Opens the picker as its sheet next opens: New item, reopened after Connect replaced it. */
	export function resumeArtPicker() {
		resuming = true;
	}
	export function takeArtPickerResume() {
		const resume = resuming;
		resuming = false;
		return resume;
	}
</script>

<script lang="ts">
	import { onDestroy } from 'svelte';
	import { t } from 'whisper-i18n/svelte';
	import Sheet from './Sheet.svelte';
	import LibraryList from './LibraryList.svelte';
	import ApiPreview from './ApiPreview.svelte';
	import ReportButton from './ReportButton.svelte';
	import { TriangleAlert } from './icons.ts';
	import { app, getKeyRevision } from '../lib/app.svelte.ts';
	import { displayMessage, errorMessage } from '../lib/i18n.ts';
	import type { Message } from '../lib/message.ts';
	import { drawnFacings } from '../lib/handmade/item.ts';
	import {
		downloadArt,
		getObject,
		listObjects,
		objectArt,
		type LibraryObject
	} from '../lib/pixellab/library.ts';
	import {
		forgetGalleryFrames,
		galleryFrame,
		listGallery,
		type GalleryImage
	} from '../lib/pixellab/gallery.ts';
	import { doc, store, ui } from './state.svelte.ts';

	let {
		overlay = false,
		onpick,
		onclose
	}: {
		/** Opened over a sheet (New item), which keeps the screen's busy state. */
		overlay?: boolean;
		/** The chosen art's pictures, named after their facing ("east.png") or one unnamed picture. `current` stays true
		 *  while they still belong to the connection they were read with, for the launch that reads them on. */
		onpick: (files: File[], name: string, current: () => boolean) => void;
		onclose: () => void;
	} = $props();

	type Source = 'objects' | 'gallery';
	/** `given`: the art's own name, empty when it has none. */
	type Entry = { id: string; name: string; given: string; detail: string; preview?: string };
	let source = $state<Source>('objects');
	let entries = $state.raw<Entry[]>([]),
		total = $state(0),
		offset = $state(0),
		count = $state(0),
		loading = $state(false),
		listError = $state<Message | string>(''),
		listCause = $state.raw<unknown>(),
		opening = $state(false),
		pickError = $state<Message | string>(''),
		pickCause = $state.raw<unknown>();
	if (readRevision !== getKeyRevision()) {
		forgetGalleryFrames();
		readRevision = getKeyRevision();
	}
	// The list is one account's, and a pick is placed in the facings the open character draws: Forget, another account
	// (here or in another tab, even the same key connected again) or another character closes it.
	const key = app.key,
		revision = getKeyRevision(),
		projectId = doc.id;
	const current = () => getKeyRevision() === revision && app.key === key;
	$effect(() => {
		if (!current() || doc.id !== projectId) onclose();
	});
	// Opened straight from the stage (Try on) it is the open sheet, so browser Back closes it.
	$effect(() => {
		if (overlay) return;
		ui.artPicker = true;
		return () => (ui.artPicker = false);
	});
	const reads = new AbortController();
	onDestroy(() => reads.abort());
	const activityScope = `pixellab-art:${crypto.randomUUID()}`;
	let request = 0;

	// PixelLab lists objects still being made, failed or waiting for review too; only finished ones have pictures to
	// bring in, so a page can show fewer than it read. Without a status, an object is taken as finished.
	const objectEntry = (object: LibraryObject): Entry => {
		const given = object.name?.trim() || object.prompt.trim();
		return {
			id: object.id,
			name: given || t('pixelLabArt.untitledObject'),
			given,
			detail: [
				t('export.count.directions', { count: object.directions }),
				t('moves.bodySize', { w: object.size.width, h: object.size.height })
			].join(' · '),
			...(object.preview_url ? { preview: object.preview_url } : {})
		};
	};
	const galleryEntry = (image: GalleryImage): Entry => {
		const given = image.description.trim();
		return {
			id: image.id,
			name: given || t('pixelLabArt.untitledImage'),
			given,
			detail:
				image.width && image.height ? t('moves.bodySize', { w: image.width, h: image.height }) : ''
		};
	};

	async function load(next: number) {
		const mine = ++request,
			from = source;
		loading = true;
		listError = '';
		try {
			const page =
				from === 'objects'
					? await listObjects(key, next, reads.signal, { activityScope }).then((page) => ({
							entries: page.objects
								.filter(({ status }) => (status ?? 'completed') === 'completed')
								.map(objectEntry),
							read: page.objects.length,
							total: page.total
						}))
					: await listGallery(key, next, reads.signal, { activityScope }).then((page) => ({
							entries: page.images.map(galleryEntry),
							read: page.images.length,
							total: page.total
						}));
			if (mine !== request) return;
			entries = page.entries;
			count = page.read;
			total = page.total;
			offset = next;
		} catch (e) {
			if (mine !== request || reads.signal.aborted) return;
			entries = [];
			count = 0;
			listError = errorMessage(e);
			listCause = e;
		} finally {
			if (mine === request) loading = false;
		}
	}
	function choose(next: Source) {
		source = next;
		entries = [];
		count = total = offset = 0;
		void load(0);
	}
	void load(0);

	async function pick(entry: Entry) {
		const manifest = store.project?.manifest;
		if (!manifest) return;
		opening = true;
		pickError = '';
		try {
			let files: File[];
			if (source === 'objects') {
				const object = await getObject(key, entry.id, reads.signal, { activityScope });
				files = await Promise.all(
					objectArt(object, drawnFacings(manifest)).map(({ name, url }) =>
						downloadArt(url, name, reads.signal, { activityScope })
					)
				);
			} else {
				// A gallery image may be several frames; its first is the picture.
				const frame = await galleryFrame(key, entry.id, reads.signal, { activityScope }, true);
				files = [new File([frame], 'gallery.png', { type: frame.type })];
			}
			// Picked for the character then open, in the facings it draws.
			if (!reads.signal.aborted && current() && doc.id === projectId)
				onpick(files, entry.given, current);
		} catch (e) {
			if (reads.signal.aborted) return;
			pickError = errorMessage(e);
			pickCause = e;
		} finally {
			opening = false;
		}
	}
</script>

<Sheet title={t('pixelLabArt.title')} {overlay} {onclose} className="library-browse">
	<div class="bu-segmented sources" role="radiogroup" aria-label={t('pixelLabArt.source')}>
		{#each [{ value: 'objects', label: t('pixelLabArt.objects') }, { value: 'gallery', label: t('pixelLabArt.gallery') }] as const as option (option.value)}
			<label class="bu-segment">
				<input
					type="radio"
					name="pixellab-art-source"
					value={option.value}
					checked={source === option.value}
					disabled={opening}
					onchange={() => choose(option.value)}
				/>
				<span class="bu-segment-face">{option.label}</span>
			</label>
		{/each}
	</div>
	<p class="muted small">{t('pixelLabArt.hint')}</p>
	<LibraryList
		title={source === 'objects' ? t('pixelLabArt.objectsTitle') : t('pixelLabArt.galleryTitle')}
		label={source === 'objects' ? t('pixelLabArt.objectsLabel') : t('pixelLabArt.galleryLabel')}
		{entries}
		{count}
		{total}
		{offset}
		{loading}
		error={listError}
		cause={listCause}
		loadingText={t('common.loading')}
		emptyText={source === 'objects' ? t('pixelLabArt.noObjects') : t('pixelLabArt.noImages')}
		disabled={opening}
		trail="pixelLabArt.pick"
		onload={load}
		onpick={pick}
	>
		{#snippet preview(entry)}
			{#if entry.preview}<ApiPreview src={entry.preview} label="Object preview" {activityScope} />
			{:else if source === 'gallery'}<ApiPreview
					read={(signal) =>
						galleryFrame(key, entry.id, signal, {
							activityScope,
							label: 'Gallery preview',
							background: true
						})}
				/>{/if}
		{/snippet}
	</LibraryList>
	{#if opening}<p class="muted" role="status">{t('pixelLabArt.opening')}</p>{/if}
	{#if pickError}<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
			<TriangleAlert size={16} /><span>{displayMessage(pickError)}</span><ReportButton
				error={pickCause ?? pickError}
			/>
		</p>{/if}
</Sheet>

<style>
	.sources {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.sources .bu-segment {
		min-width: 0;
	}
	.sources .bu-segment-face {
		min-height: 40px;
	}
</style>
