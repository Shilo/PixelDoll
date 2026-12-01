import { tick } from 'svelte';
import { bodyEditorFrame } from '../lib/frames/body-editor.ts';
import { canEditEquipmentFrame, withCarriedEditorArtwork } from '../lib/frames/editor.ts';
import { animationJointBaseline } from '../lib/frames/unified-joints.ts';
import type { UnifiedEditorIntent } from '../lib/frames/unified-projection.ts';
import type { DirectionName, Project, RigDirection } from '../lib/store/manifest.ts';
import type { StoredProject } from '../lib/store/project.ts';
import { localDeveloperToolsEnabled } from './developerMode.svelte.ts';
import { openingTrigger, restoreTrigger } from './experience/focus.ts';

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
			onProjectionBudgetExceeded?: () => boolean;
	  }
	| undefined;

export function launchUnifiedEditor(
	intent: UnifiedEditorIntent,
	trigger?: HTMLElement,
	onReturn?: () => void,
	onProjectionBudgetExceeded?: () => boolean
) {
	if (!localDeveloperToolsEnabled() || activeIntent) return false;
	returnContext = { trigger: trigger ?? openingTrigger(), onReturn, onProjectionBudgetExceeded };
	activeIntent = intent;
	return true;
}

export function handleUnifiedEditorProjectionBudgetExceeded(intent: UnifiedEditorIntent): boolean {
	if (activeIntent !== intent || !returnContext?.onProjectionBudgetExceeded?.()) return false;
	// The editor accepting the handoff now owns returning focus to the action.
	returnContext = undefined;
	activeIntent = undefined;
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
	if (!localDeveloperToolsEnabled() || !project || !intent.projectId.startsWith('rig-')) return;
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
	return chosen;
}
