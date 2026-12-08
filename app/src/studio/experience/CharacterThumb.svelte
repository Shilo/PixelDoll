<script lang="ts">
	import { openSource } from '../../lib/dress/project.ts';
	import { recolor } from '../../lib/dress/dress.ts';
	import Sprite from '../Sprite.svelte';
	import { doc, view, ui, store, lastProject, activeStoredProject } from '../state.svelte.ts';
	import { untrack } from 'svelte';
	import {
		stills,
		newest,
		thumbBacking,
		croppedThumbnail,
		characterStill
	} from './thumbnails.svelte.ts';
	import { castKey, castStill, castVariant } from './castMount.ts';
	let {
		id,
		name,
		size = 64,
		trim = true,
		mounted = false
	}: {
		id: string;
		name: string;
		size?: number;
		trim?: boolean;
		/** The selection cast: rides the test mount while it shows and puts held items away while Stow is on. */
		mounted?: boolean;
	} = $props();
	const selected = $derived(id === doc.id);
	const look = $derived(store.projects.find((p) => p.id === id)?.look ?? '');
	// Before any character is open, the Studio is opening the last one: its thumbnail waits for that live project instead of
	// decoding the same character again alongside it.
	const starting = $derived(!doc.id && doc.loading);
	// The cast's mount and Stow settings for this character; a read draws the cast variant too while either is on.
	const castAs = $derived(castKey(id));
	// The selected character follows live edits, and its last look is what it keeps once another one is selected.
	const live = $derived.by(() => {
		if (!selected) return null;
		const project = view.project;
		if (!project) return null;
		const bodyFitting = activeStoredProject(id)?.bodyFitting;
		return {
			...characterStill(project, doc.items, doc.rev, bodyFitting),
			cast: castAs
				? { key: castAs, ...castVariant(id, project, doc.items, doc.rev, bodyFitting) }
				: undefined
		};
	});
	$effect(() => {
		if (!live) return;
		const at = untrack(() => look);
		newest.set(id, { look: at, reading: false });
		stills.set(id, { ...live, look: at });
	});
	$effect(() => {
		const key = id,
			at = look,
			// Only the cast waits for its variant; other thumbnails show the plain still.
			needs = mounted ? castAs : '';
		// Only the starting character reads starting, so the others do not wait for it.
		if (selected || (key === lastProject() && starting)) return;
		const current = stills.get(key);
		if (current?.look === at && (!needs || current.cast?.key === needs)) return;
		const last = newest.get(key);
		// A read draws with the cast settings current when it finishes, so one running for this look suffices.
		if (last?.reading && last.look === at) return;
		const request = { look: at, reading: true };
		newest.set(key, request);
		void openSource(key)
			.then((r) => {
				if (newest.get(key) !== request) return;
				const outfit = r.current ?? r.project.manifest.presets[0];
				const project = recolor(r.project, outfit?.variants ?? {}),
					items = outfit?.items ?? {},
					// The settings now, not at the request: a change meanwhile must not label older art.
					drawn = castKey(key);
				stills.set(key, {
					...characterStill(project, items, 0, r.record?.bodyFitting),
					look: at,
					cast: drawn
						? { key: drawn, ...castVariant(key, project, items, 0, r.record?.bodyFitting) }
						: undefined
				});
			})
			.catch((error: unknown) => console.warn('Could not load character thumbnail', key, error))
			.finally(() => {
				if (newest.get(key) === request) request.reading = false;
			});
	});
	const entry = $derived(live ?? stills.get(id));
	const shown = $derived((mounted ? castStill(id, entry) : entry) ?? null);
	const image = $derived(
		trim && shown?.image ? croppedThumbnail(shown.image) : (shown?.image ?? null)
	);
	const backing = $derived(trim ? 1 : thumbBacking(size, shown ?? undefined, ui.dpr));
</script>

<span
	class="character-thumbnail"
	aria-hidden="true"
	style:width={trim ? size + 'px' : undefined}
	style:height={trim ? size + 'px' : undefined}
	><Sprite img={image} k={backing} limit={size} fitToBox={trim} label={name} /></span
>
