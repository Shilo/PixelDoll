import { tick } from 'svelte';
import { t } from 'svelte-whisper/svelte';
import { dollPixels, equipped, hiddenSlots } from '../lib/runtime/paperdoll.js';
import { mirrorFollowsSource } from '../lib/frames/mirror-ownership.ts';
import { bodyEditorFrame } from '../lib/frames/body-editor.ts';
import {
	canEditEquipmentFrame,
	independentEquipmentCel,
	withCarriedEditorArtwork
} from '../lib/frames/editor.ts';
import { animationJointBaseline } from '../lib/frames/unified-joints.ts';
import { standingMove } from '../lib/equipment/refit.ts';
import { DEFAULT_MOVE } from '../lib/rig/rig.ts';
import { prepareStandingRevision } from '../lib/rig/standing-revision.ts';
import type { UnifiedEditorIntent } from '../lib/frames/unified-projection.ts';
import type { DirectionName, Item, Preset, Project, RigDirection } from '../lib/store/manifest.ts';
import type { StoredProject } from '../lib/store/project.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { displayDirection } from './displayDirection.ts';
import { openingTrigger, restoreTrigger } from './experience/focus.ts';
import { bodyEditorEnabled, doc, framesBlocked, store, ui } from './state.svelte.ts';
import { displayTabError } from './tabGuidance.svelte.ts';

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

export const unifiedEditorLaunch = {
	get intent() {
		return ui.imageEditorIntent;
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
	if (!canLaunchUnifiedEditor(intent) || ui.imageEditorIntent) return false;
	returnContext = { trigger: trigger ?? openingTrigger(), onReturn };
	ui.imageEditorIntent = intent;
	return true;
}

export function closeUnifiedEditor() {
	const context = returnContext;
	returnContext = undefined;
	ui.imageEditorIntent = undefined;
	void tick().then(() => {
		context?.onReturn?.();
		if (context && !ui.imageEditorIntent) restoreTrigger(context.trigger);
	});
}

/** Facings whose standing joints can be edited. Standing pixels are the rest image, which the editor shows read-only. */
export function standingJointTargets(
	project: Project | null | undefined,
	projectId: string,
	record?: StoredProject | null
) {
	const itemId = project?.manifest.rig.baseItem;
	const base = project?.manifest.items.find(({ id }) => id === itemId);
	if (
		!project ||
		!base?.layers.length ||
		!projectId.startsWith('rig-') ||
		!canLaunchUnifiedEditor({ projectId, itemId: base.id, tool: 'joints' })
	)
		return [];
	const { rig } = project.manifest;
	return rig.directions.flatMap(({ id: facing, mirrorOf }) => {
		const source = mirrorOf ?? facing;
		const image = rig.rest?.[source]?.image;
		const artwork = image && project.images.get(image);
		if (!image || !artwork || artwork.w !== rig.cell.w || artwork.h !== rig.cell.h) return [];
		const baseline = prepareStandingRevision({
			rig,
			image,
			target: { projectId, direction: source },
			current: record?.id === projectId ? record.standingRevisions?.[source] : undefined
		});
		return baseline ? [{ facing, source }] : [];
	});
}

export function standingJointIntent(
	projectId: string,
	itemId: string,
	facing: DirectionName
): UnifiedEditorIntent {
	return {
		projectId,
		itemId,
		clip: DEFAULT_MOVE,
		facing,
		occurrence: 0,
		source: { facing, cell: 0 },
		standing: true,
		tool: 'joints'
	};
}

/** Names what Edit opens, so a standing preview does not promise pixel editing. A mirrored facing's standing joints
 *  are edited on the facing it mirrors, which the label names. */
export function editActionLabel(intent: UnifiedEditorIntent, shown?: string) {
	if (!intent.standing) return t('imageEditor.unified.open');
	const label = t('imageEditor.standing.edit');
	return shown && shown !== intent.facing ? `${label} · ${displayDirection(intent.facing)}` : label;
}

/** A Standing preview opens that facing's standing joints when they can be edited. */
export function standingPreviewIntent(
	project: Project | null | undefined,
	projectId: string,
	facing: string,
	record?: StoredProject | null
) {
	const target = standingJointTargets(project, projectId, record).find(
		(candidate) => candidate.facing === facing
	);
	return target && project
		? standingJointIntent(projectId, project.manifest.rig.baseItem, target.source)
		: undefined;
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

/** The open character's first editable frame of one item in one clip. With `view` (what the stage shows), the search
 *  starts at that facing and frame; without it, the answer does not follow playback, so menus can check it cheaply. */
export function clipEditIntent(
	itemId: string,
	clipId: string,
	view?: { facing: DirectionName; frame: number; clip: string },
	tool: 'pencil' | 'joints' = 'pencil'
) {
	const project = store.project;
	const clip = project?.manifest.rig.animations.find(({ id }) => id === clipId);
	if (!project || doc.loading || !clip?.frames.length) return;
	const occurrence = view?.clip === clipId ? view.frame % clip.frames.length : 0;
	return firstUnifiedClipFrame(
		project,
		{ projectId: doc.id, itemId, clip: clipId, facing: view?.facing, occurrence, tool },
		store.exportRecord
	);
}

/** The open character's frame holding a held item's stowed look in one drawn facing (Standing, cell 0), opened on that
 *  look's layer. */
export function stowEditIntent(itemId: string, facing: DirectionName) {
	const project = store.project;
	if (!project || doc.loading) return;
	const m = project.manifest;
	const clip = standingMove(m, facing);
	const item = m.items.find(({ id }) => id === itemId);
	const occurrence =
		m.rig.animations.find(({ id }) => id === clip)?.frames.findIndex(({ cell }) => cell === 0) ??
		-1;
	if (!clip || occurrence < 0 || !item?.stow?.layer.cells?.[clip]?.[facing]?.[0]) return;
	return unifiedFrameLaunchIntent(
		project,
		{ projectId: doc.id, itemId, clip, facing, occurrence, tool: 'pencil', layerId: 'stow' },
		store.exportRecord
	);
}

/** The open character's first editable frame of an item (or the body), preferring the clip the stage shows. */
export function itemEditIntent(
	itemId: string,
	view?: { facing: DirectionName; frame: number; clip: string }
) {
	const clips = store.project?.manifest.rig.animations ?? [];
	for (const clip of new Set([view?.clip ?? '', ...clips.map(({ id }) => id)])) {
		const intent = clip ? clipEditIntent(itemId, clip, view) : undefined;
		if (intent) return intent;
	}
}

/** Why a menu's Open in image editor… row cannot open this character's artwork now; empty when it can try. */
export function editorLock(projectId: string, standing = false): string {
	if (projectId.startsWith('fixture:')) return t('imageEditor.unified.demoLocked');
	if (standing) return t('imageEditor.unified.standingLocked');
	const blocked = framesBlocked(projectId);
	if (blocked) return displayTabError(blocked);
	// A workspace copy edits only the open character (canLaunchUnifiedEditor).
	return workspaceCopy && projectId !== doc.id ? t('imageEditor.unified.unavailable') : '';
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
