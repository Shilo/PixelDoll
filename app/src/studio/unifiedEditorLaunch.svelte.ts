import { tick } from 'svelte';
import { dollPixels, equipped, hiddenSlots } from '../lib/runtime/paperdoll.js';
import { mirrorFollowsSource } from '../lib/frames/mirror-ownership.ts';
import { bodyEditorFrame } from '../lib/frames/body-editor.ts';
import {
	canEditEquipmentFrame,
	independentEquipmentCel,
	withCarriedEditorArtwork
} from '../lib/frames/editor.ts';
import { animationJointBaseline } from '../lib/frames/unified-joints.ts';
import type { UnifiedEditorIntent } from '../lib/frames/unified-projection.ts';
import type { DirectionName, Item, Preset, Project, RigDirection } from '../lib/store/manifest.ts';
import type { StoredProject } from '../lib/store/project.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { openingTrigger, restoreTrigger } from './experience/focus.ts';
import { bodyEditorEnabled, doc, store } from './state.svelte.ts';

export function canLaunchUnifiedEditor({
	projectId,
	itemId,
	tool
}: Pick<UnifiedEditorIntent, 'projectId' | 'itemId' | 'tool'>) {
	return (
		!workspaceCopy ||
		(bodyEditorEnabled() &&
			projectId === doc.id &&
			itemId === store.project?.manifest.rig.baseItem &&
			tool !== 'joints')
	);
}

let activeIntent = $state.raw<UnifiedEditorIntent>();
export const unifiedEditorLaunch = {
	get intent() {
		return activeIntent;
	}
};
let returnContext:
	| {
			trigger: HTMLElement | null;
			onReturn?: () => void;
	  }
	| undefined;

export function launchUnifiedEditor(
	intent: UnifiedEditorIntent,
	trigger?: HTMLElement,
	onReturn?: () => void
) {
	if (!canLaunchUnifiedEditor(intent) || activeIntent) return false;
	returnContext = { trigger: trigger ?? openingTrigger(), onReturn };
	activeIntent = intent;
	return true;
}

export function closeUnifiedEditor() {
	const context = returnContext;
	returnContext = undefined;
	activeIntent = undefined;
	void tick().then(() => {
		context?.onReturn?.();
		if (context && !activeIntent) restoreTrigger(context.trigger);
	});
}

/** A contextual starting point when the invoking surface has no editable frame selected. */
export function firstUnifiedBodyFrame(
	project: Project,
	facings: readonly RigDirection[],
	preferred?: DirectionName
) {
	const { rig } = project.manifest;
	const itemId = rig.baseItem;
	const choices = [...facings].sort(
		(a, b) => Number(b.id === preferred) - Number(a.id === preferred)
	);
	for (const { id, mirrorOf } of choices) {
		for (const clip of rig.animations) {
			const occurrence = clip.frames.findIndex(({ cell }) =>
				bodyEditorFrame(project, { itemId, clip: clip.id, facing: mirrorOf ?? id, cell })
			);
			if (occurrence >= 0)
				return {
					itemId,
					clip: clip.id,
					facing: id,
					occurrence,
					source: { facing: mirrorOf ?? id, cell: clip.frames[occurrence].cell }
				};
		}
	}
}

/** Resolve the displayed occurrence against stored artwork, leaving linked views selected in the editor. */
export function unifiedFrameLaunchIntent(
	project: Project | null | undefined,
	intent: Omit<UnifiedEditorIntent, 'facing'> & { facing: string },
	record?: StoredProject | null
): UnifiedEditorIntent | undefined {
	if (!canLaunchUnifiedEditor(intent) || !project || !intent.projectId.startsWith('rig-')) return;
	const { rig } = project.manifest;
	const facing = rig.directions.find(({ id }) => id === intent.facing);
	const clip = rig.animations.find(({ id }) => id === intent.clip);
	const cell = clip?.frames[intent.occurrence]?.cell;
	if (!facing || cell === undefined) return;
	const source = facing.mirrorOf ?? facing.id;
	const chosen = { ...intent, facing: facing.id, source: { facing: source, cell } };
	const target = { ...chosen, cell };
	if (intent.itemId !== rig.baseItem)
		return canEditEquipmentFrame(
			withCarriedEditorArtwork(
				project,
				record?.id === intent.projectId ? record.bodyFitting : undefined
			),
			target
		)
			? chosen
			: undefined;
	if (!bodyEditorFrame(project, { ...target, facing: source })) return;
	if (
		intent.tool === 'joints' &&
		(record?.id !== intent.projectId ||
			!animationJointBaseline(record, { clip: intent.clip, direction: source, cell }))
	)
		return;
	return intent.tool === 'joints' ? { ...chosen, facing: source } : chosen;
}

/** Resolve the layer shown in the preview, whether it follows the source or has its own cel. */
export function unifiedPreviewFrameIntent(
	project: Project | null | undefined,
	intent: Omit<UnifiedEditorIntent, 'facing'> & { facing: string; layerId: string },
	record?: StoredProject | null
) {
	const chosen = unifiedFrameLaunchIntent(project, intent, record);
	if (!project || !chosen?.source || chosen.source.facing === chosen.facing) return chosen;
	const layer = project.manifest.items
		.find(({ id }) => id === chosen.itemId)
		?.layers.find(({ id }) => id === intent.layerId);
	if (
		layer &&
		(mirrorFollowsSource(
			layer,
			project.images,
			chosen.clip,
			chosen.source.facing,
			chosen.facing,
			chosen.source.cell
		) ||
			(chosen.itemId !== project.manifest.rig.baseItem &&
				independentEquipmentCel(
					project,
					layer,
					chosen.clip,
					chosen.source.facing,
					chosen.facing,
					chosen.source.cell
				) !== undefined))
	)
		return chosen;
}

/** Find an eligible occurrence in this clip, starting with the visible facing and frame. */
export function firstUnifiedClipFrame(
	project: Project,
	intent: Omit<UnifiedEditorIntent, 'facing'> & { facing?: DirectionName },
	record?: StoredProject
) {
	if (!canLaunchUnifiedEditor(intent) || !intent.projectId.startsWith('rig-')) return;
	const { rig } = project.manifest;
	const clip = rig.animations.find(({ id }) => id === intent.clip);
	if (!clip?.frames.length) return;
	const facings = new Set([intent.facing, ...rig.directions.map(({ id }) => id)]);
	for (const occurrence of new Set([intent.occurrence, ...clip.frames.keys()])) {
		for (const facing of facings) {
			if (!facing) continue;
			const chosen = unifiedFrameLaunchIntent(project, { ...intent, occurrence, facing }, record);
			if (chosen) return chosen;
		}
	}
}

/** A composite preview can open saved artwork that contributes nontransparent pixels to the draw stack. */
export function unifiedCompositeFrameIntent(
	project: Project | null | undefined,
	preview: {
		project: Project;
		items: Preset['items'];
		savedItems?: Preset['items'];
		revealSlot?: string;
		isolatedItem?: Item;
	},
	intent: Omit<UnifiedEditorIntent, 'itemId' | 'facing'> & { facing: string },
	record?: StoredProject,
	preferredItem?: string
): UnifiedEditorIntent | undefined {
	if (!project || !intent.projectId.startsWith('rig-')) return;
	const { manifest } = project;
	const facing = manifest.rig.directions.find(({ id }) => id === intent.facing);
	const cell = manifest.rig.animations.find(({ id }) => id === intent.clip)?.frames[
		intent.occurrence
	]?.cell;
	if (!facing || cell === undefined) return;
	const { isolatedItem } = preview;
	const drawnProject = isolatedItem
		? { ...preview.project, manifest: { ...preview.project.manifest, items: [isolatedItem] } }
		: preview.project;
	const drawnItems = isolatedItem ? { [isolatedItem.slot]: isolatedItem.id } : preview.items;
	const shown = new Map<string, Set<string>>();
	for (const { item, image, layer } of dollPixels(
		drawnProject,
		drawnItems,
		intent.clip,
		facing.id,
		cell
	)) {
		if (!image.data.some((value, index) => index % 4 === 3 && value !== 0)) continue;
		const id = item.variantOf ?? item.id;
		const layers = shown.get(id) ?? new Set<string>();
		layers.add(layer.id);
		shown.set(id, layers);
	}
	// An item viewer can also open an intentionally empty saved cel for painting.
	if (isolatedItem && !shown.size)
		shown.set(
			isolatedItem.variantOf ?? isolatedItem.id,
			new Set(isolatedItem.layers.map(({ id }) => id))
		);
	const preferredSource =
		preview.project.manifest.items.find(({ id }) => id === preferredItem)?.variantOf ??
		preferredItem;
	for (const itemId of new Set([
		preferredSource ?? manifest.rig.baseItem,
		manifest.rig.baseItem,
		...shown.keys()
	])) {
		const item = manifest.items.find(({ id }) => id === itemId);
		const layers = shown.get(itemId);
		if (!item || !layers) continue;
		const visible = item.layers.filter(
			({ id }) => layers.has(id) && (item.id !== manifest.rig.baseItem || id === 'main')
		);
		const preferred = visible.find(({ role }) => role === 'fg');
		for (const layer of preferred
			? [preferred, ...visible.filter((layer) => layer !== preferred)]
			: visible) {
			const target = unifiedPreviewFrameIntent(
				project,
				{ ...intent, itemId: item.id, layerId: layer.id },
				record
			);
			if (target) {
				// Try-on and draft artwork can guide the preview without taking a saved item's spot in Layers.
				const outfit = preview.savedItems ?? preview.items;
				const drawn = preview.savedItems ? manifest : preview.project.manifest;
				const hidden = hiddenSlots(drawn, equipped(drawn, outfit));
				const items = Object.fromEntries(
					Object.entries(outfit).filter(([slot]) => !hidden.has(slot))
				);
				return { ...target, outfit: { items, revealSlot: preview.revealSlot } };
			}
		}
	}
}
