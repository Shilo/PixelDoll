import type { ImageReference } from '../lib/image/reference.ts';
import { actionOf } from '../lib/rig/clips.ts';
import {
	CHARACTER_ACTION_TEMPLATES,
	MOVE_TEMPLATES,
	type CharacterActionTemplate
} from '../lib/pixellab/routes.ts';
import type { DirectionName } from '../lib/store/manifest.ts';
import type { SkeletonPreset } from './moveActions.ts';

export type MoveAnimationModel = 'skeleton-v3' | 'v3' | 'pixminimax';

export type MoveFrameReferences<Image = ImageReference> = Partial<
	Record<DirectionName, { start?: Image; end?: Image | null }>
>;

export type MoveAnimationOptions = {
	model: MoveAnimationModel;
	templateAction?: CharacterActionTemplate;
	skeletonPreset?: SkeletonPreset;
	templatePrompt?: string;
	templateCell?: { w: number; h: number };
	frameCount?: number;
	loop?: boolean;
	references?: MoveFrameReferences;
};

export function characterActionTemplate(model: MoveAnimationModel, id?: string) {
	if (!id || !Object.hasOwn(CHARACTER_ACTION_TEMPLATES, id)) return;
	const template = CHARACTER_ACTION_TEMPLATES[id as CharacterActionTemplate];
	if (model === 'pixminimax' || (model === 'v3' && template.v3)) return template;
}

export const gaitTemplate = (action?: string) => action === 'walk' || action === 'run';
/** A qualified template's own loop setting, else the rule for moves without a template. */
export const templateLoops = (action?: string) =>
	action && Object.hasOwn(MOVE_TEMPLATES, action)
		? MOVE_TEMPLATES[action].loop
		: action === 'idle' || gaitTemplate(action);

export function moveTemplatePrompt(action: string, loop = templateLoops(action)): string {
	// A template that is not a gait needs its own prompt: `actionOf` would name its Walk-like id "walking".
	const own = MOVE_TEMPLATES[action]?.prompt;
	if (own) return own;
	const prompt = characterActionTemplate('pixminimax', action)?.action ?? actionOf(action);
	return gaitTemplate(action) && loop
		? `${prompt}, continuous even strides, no stopping or settling into a standing pose`
		: prompt;
}

/** Whether a prompt still names the template's move ("slash" in "slash downward"), the word being typed included. */
export function describesMove(text: string, action: string): boolean {
	const words = (value: string) => value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
	const names = words(`${action} ${moveTemplatePrompt(action).split(',')[0]}`).filter(
		(word) => word.length > 2 && word !== 'the' && word !== 'from'
	);
	const typed = words(text);
	return names.some(
		(name) => typed.some((word) => word.startsWith(name)) || name.startsWith(typed.at(-1) ?? '')
	);
}

export function automaticMoveEnd(loop: boolean | undefined): boolean {
	return !!loop;
}

export function moveReferenceEnd<Image>(
	references: { end?: Image | null } | undefined,
	loop: boolean | undefined,
	start: Image
): Image | undefined {
	return references?.end === undefined
		? automaticMoveEnd(loop)
			? start
			: undefined
		: (references.end ?? undefined);
}

export function moveFrameCounts(model: MoveAnimationModel, canvasSize: number): number[] {
	if (!Number.isInteger(canvasSize) || canvasSize < 1 || canvasSize > 256) return [];
	if (model === 'skeleton-v3') return Array.from({ length: 13 }, (_, index) => index + 3);
	if (model === 'pixminimax') return Array.from({ length: 10 }, (_, index) => (index + 1) * 4);
	if (model !== 'v3') return [];
	return [4, 6, 8, 10, 12, 14, 16].filter((count) => canvasSize * canvasSize * count <= 524_288);
}

export function defaultMoveFrameCount(
	model: MoveAnimationModel,
	canvasSize: number,
	preferred: number
): number {
	const counts = moveFrameCounts(model, canvasSize);
	return counts.reduce(
		(best, count) => (Math.abs(count - preferred) < Math.abs(best - preferred) ? count : best),
		counts[0] ?? preferred
	);
}
