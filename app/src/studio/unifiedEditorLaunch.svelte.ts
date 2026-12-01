import { tick } from 'svelte';
import { drawList } from '../lib/compose/compose.ts';
import { bodyEditorFrame } from '../lib/frames/body-editor.ts';
import { canEditEquipmentFrame, withCarriedEditorArtwork } from '../lib/frames/editor.ts';
import { animationJointBaseline } from '../lib/frames/unified-joints.ts';
import type { UnifiedEditorIntent } from '../lib/frames/unified-projection.ts';
import type {
	DirectionName,
	Manifest,
	Preset,
	Project,
	RigDirection
} from '../lib/store/manifest.ts';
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

/** A composite preview can open any displayed item with editable source artwork. */
export function unifiedCompositeFrameIntents(
	project: Project | null | undefined,
	preview: { manifest: Manifest; items: Preset['items'] },
	intent: Omit<UnifiedEditorIntent, 'itemId' | 'facing'> & { facing: string },
	record?: StoredProject
) {
	if (!project || !intent.projectId.startsWith('rig-')) return [];
	const { manifest } = project;
	const facing = manifest.rig.directions.find(({ id }) => id === intent.facing);
	const cell = manifest.rig.animations.find(({ id }) => id === intent.clip)?.frames[
		intent.occurrence
	]?.cell;
	if (!facing || cell === undefined) return [];
	const shown = new Set(
		drawList(preview.manifest, preview.items, intent.clip, facing.id, cell).map(
			({ item }) => item.id
		)
	);
	return manifest.items.flatMap((item) => {
		if (!shown.has(item.id)) return [];
		const target = unifiedFrameLaunchIntent(project, { ...intent, itemId: item.id }, record);
		return target ? [{ item, intent: target }] : [];
	});
}
