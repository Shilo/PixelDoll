import { DEFAULT_MOVE, type ItemDrawing } from '../lib/rig/rig.ts';
import { setupRedoMoves } from '../lib/rig/setup.ts';
import { message } from '../lib/message.ts';
import type { StoredProject } from '../lib/store/project.ts';
import type { Project } from '../lib/store/manifest.ts';
import { unposedItemMoves } from './create.ts';
import { clipMissingItems } from './itemGeneration.ts';
import { clipFitOffers, hasOtherWays } from './itemFitLabels.ts';
import { currentItemDrawing } from './settingsDefaults.svelte.ts';
import { activeStoredProject, isDemo, pendingMoves } from './state.svelte.ts';

const emptyGeneration = {
	rows: [],
	available: false,
	unposedNote: undefined,
	unavailableReason: undefined
};

/** Move rows expose their lazy eligibility to the tip host. */
export const gearTipCandidates = new WeakMap<HTMLElement, () => boolean>();

export function pendingClipItems(projectId: string, clipId: string) {
	return new Set(
		pendingMoves(projectId)
			.filter((spec) => spec.id === clipId)
			.flatMap((spec) => spec.items)
	);
}

/** The tip only needs one actionable item. Build the full offer list when the picker opens. */
export function hasSavedClipItemGeneration(
	project: Project | null,
	projectId: string,
	clipId: string
) {
	if (isDemo() || !project || clipId === DEFAULT_MOVE) return false;
	const { manifest, images } = project;
	const pending = pendingClipItems(projectId, clipId);
	const candidates = clipMissingItems(manifest, clipId)
		.filter(({ id }) => !pending.has(id))
		.map(({ id }) => id);
	const record = activeStoredProject(projectId);
	return hasOtherWays(manifest, candidates, clipId, {
		images,
		record,
		redo: setupRedoMoves(record)
	});
}

/** Missing artwork and priced offers answer different questions. A missing item may be pending or have no usable route. */
export function savedClipItemGeneration(
	project: Project | null,
	projectId: string,
	clipId: string,
	options: {
		choice?: ItemDrawing;
		overrides?: Partial<Record<string, ItemDrawing>>;
		refitItems?: readonly string[];
	} = {},
	record: StoredProject | undefined = activeStoredProject(projectId)
) {
	if (isDemo()) return { ...emptyGeneration, unavailableReason: message('itemPane.demoMissing') };
	if (!project || clipId === DEFAULT_MOVE) return emptyGeneration;
	const { manifest, images } = project;
	const { refitItems } = options;
	const missing = refitItems
		? manifest.items.filter((item) => refitItems.includes(item.id))
		: clipMissingItems(manifest, clipId);
	if (!missing.length) return emptyGeneration;
	const pending = pendingClipItems(projectId, clipId);
	const drawing = options.choice ?? currentItemDrawing();
	const matchingRecord = record?.id === projectId ? record : undefined;
	const redo = setupRedoMoves(matchingRecord);
	const rows = missing.map((item) => {
		const inProgress = pending.has(item.id);
		const fits = inProgress
			? undefined
			: clipFitOffers(manifest, item.id, clipId, {
					redo,
					images,
					record: matchingRecord,
					replaceItemFrames: refitItems ? true : undefined
				});
		return {
			item,
			pending: inProgress,
			fits,
			offer: fits?.[options.overrides?.[item.id] ?? drawing] ?? null
		};
	});
	const available = rows.some(
		({ fits }) => fits && Object.values(fits).some((fit) => fit?.specs.length)
	);
	return {
		rows,
		available,
		get unposedNote() {
			const offered = rows.find(({ offer }) => offer?.unposed.length)?.offer?.unposed[0];
			return (
				offered ??
				rows
					.filter((row) => !row.pending)
					.flatMap(({ item }) => unposedItemMoves(manifest, item.id, drawing, redo))
					.find((entry) => entry.move === clipId)?.note
			);
		},
		get unavailableReason() {
			if (rows.every((row) => row.pending)) return message('itemGeneration.allPending');
			if (
				rows.every(
					({ item, pending }) => !pending && !Object.values(item.dressed ?? {}).some(Boolean)
				)
			)
				return message('itemGeneration.standingDesignsNeeded');
			if (!available) return rows.find(({ offer }) => offer?.error)?.offer?.error || undefined;
			return undefined;
		}
	};
}
