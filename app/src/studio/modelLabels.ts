import { t, type WhisperKey } from 'svelte-whisper';
import type { CharacterModel } from './characterConfig.ts';
import type { MoveAnimationModel } from './moveAnimationOptions.ts';
import type { StateGenerationModel } from './stateGenerationPlan.ts';

const pro = 'create.form.models.pro.label';
const proFlash = 'create.form.models.proFlash.label';

export const characterModelLabels = {
	v3: 'create.form.models.v3.label',
	pro,
	'pro-flash': proFlash,
	standard: 'create.form.models.standard.label'
} as const satisfies Record<CharacterModel, WhisperKey>;

export const characterModelHelp = {
	v3: 'create.form.models.v3.help',
	pro: 'create.form.models.pro.help',
	'pro-flash': 'create.form.models.proFlash.help',
	standard: 'create.form.models.standard.help'
} as const satisfies Record<CharacterModel, WhisperKey>;

export const moveModelLabels = {
	pixminimax: 'moveSheet.models.pixminimax',
	'skeleton-v3': 'moveSheet.models.skeletonV3',
	v3: 'moveSheet.models.v3'
} as const satisfies Record<MoveAnimationModel, WhisperKey>;

export const stateModelLabels = {
	pro,
	'pro-flash': proFlash,
	pixen: 'stateGeneration.pixenModel'
} as const satisfies Record<StateGenerationModel, WhisperKey>;

export function modelLabel(labels: Record<string, WhisperKey>, model: string): string {
	return Object.hasOwn(labels, model) ? t(labels[model]) : model;
}
