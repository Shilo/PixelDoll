// Shared model picker descriptions for Studio and agent dry runs.
import type { WhisperKey } from 'svelte-whisper/svelte';
import type { StandingItemModel } from '../lib/items/items.ts';
import type { ItemDrawing } from '../lib/rig/rig.ts';
import type { CharacterModel } from './characterConfig.ts';
import type { MoveAnimationModel } from './moveAnimationOptions.ts';
import type { StateGenerationModel } from './stateGenerationPlan.ts';

/** The option IDs each picker stores, unchanged from saved settings and drafts. */
export type PickerChoices = {
	character: CharacterModel;
	move: MoveAnimationModel;
	state: StateGenerationModel;
	look: StateGenerationModel;
	itemMove: ItemDrawing;
	itemStanding: StandingItemModel;
};
export type Picker = keyof PickerChoices;

/** Real model names, shown muted beside each choice. Product names stay untranslated. */
export const MODEL_NAMES = {
	v3: 'V3',
	pro: 'Pro',
	proFlash: 'Pro Flash',
	standard: 'Standard',
	pixminimax: 'PixMiniMax',
	skeletonV3: 'Skeleton V3',
	pixen: 'Pixen',
	inpaintV3: 'Inpaint V3',
	proAndSkeletonV3: 'Pro + Skeleton V3'
} as const;
export type ModelName = keyof typeof MODEL_NAMES;

export interface PickerOption<K extends Picker = Picker> {
	id: PickerChoices[K];
	/** The model doing the work; 'automatic' shows the method the plan resolves to, or Automatic before it is known. */
	model: ModelName | 'automatic';
	label: WhisperKey;
	/** Why to choose it. */
	detail: WhisperKey;
	/** Its main downside, shown muted. Two points are joined with "and". */
	con: WhisperKey;
	/** Our editorial pick, shown with a badge whatever the user's own default is. One per picker. */
	recommended?: true;
}

export const PICKERS: {
	[K in Picker]: { title: WhisperKey; options: readonly PickerOption<K>[] };
} = {
	character: {
		title: 'modelPicker.title',
		options: [
			{
				id: 'v3',
				model: 'v3',
				label: 'modelPicker.character.v3.label',
				detail: 'modelPicker.character.v3.detail',
				con: 'modelPicker.character.v3.con',
				recommended: true
			},
			{
				id: 'pro',
				model: 'pro',
				label: 'modelPicker.character.pro.label',
				detail: 'modelPicker.character.pro.detail',
				con: 'modelPicker.character.pro.con'
			},
			{
				id: 'pro-flash',
				model: 'proFlash',
				label: 'modelPicker.character.proFlash.label',
				detail: 'modelPicker.character.proFlash.detail',
				con: 'modelPicker.character.proFlash.con'
			},
			{
				id: 'standard',
				model: 'standard',
				label: 'modelPicker.character.standard.label',
				detail: 'modelPicker.character.standard.detail',
				con: 'modelPicker.character.standard.con'
			}
		]
	},
	move: {
		title: 'modelPicker.title',
		options: [
			{
				id: 'skeleton-v3',
				model: 'skeletonV3',
				label: 'modelPicker.move.skeletonV3.label',
				detail: 'modelPicker.move.skeletonV3.detail',
				con: 'modelPicker.move.skeletonV3.con',
				recommended: true
			},
			{
				id: 'pixminimax',
				model: 'pixminimax',
				label: 'modelPicker.move.pixminimax.label',
				detail: 'modelPicker.move.pixminimax.detail',
				con: 'modelPicker.move.pixminimax.con'
			},
			{
				id: 'v3',
				model: 'v3',
				label: 'modelPicker.move.v3.label',
				detail: 'modelPicker.move.v3.detail',
				con: 'modelPicker.move.v3.con'
			}
		]
	},
	state: {
		title: 'modelPicker.title',
		options: [
			{
				id: 'pro',
				model: 'pro',
				label: 'modelPicker.state.pro.label',
				detail: 'modelPicker.state.pro.detail',
				con: 'modelPicker.state.pro.con',
				recommended: true
			},
			{
				id: 'pro-flash',
				model: 'proFlash',
				label: 'modelPicker.state.proFlash.label',
				detail: 'modelPicker.state.proFlash.detail',
				con: 'modelPicker.state.proFlash.con'
			},
			{
				id: 'pixen',
				model: 'pixen',
				label: 'modelPicker.state.pixen.label',
				detail: 'modelPicker.state.pixen.detail',
				con: 'modelPicker.state.pixen.con'
			}
		]
	},
	look: {
		title: 'modelPicker.title',
		options: [
			{
				id: 'pro',
				model: 'pro',
				label: 'modelPicker.look.pro.label',
				detail: 'modelPicker.look.pro.detail',
				con: 'modelPicker.look.pro.con',
				recommended: true
			},
			{
				id: 'pro-flash',
				model: 'proFlash',
				label: 'modelPicker.look.proFlash.label',
				detail: 'modelPicker.look.proFlash.detail',
				con: 'modelPicker.look.proFlash.con'
			},
			{
				id: 'pixen',
				model: 'pixen',
				label: 'modelPicker.look.pixen.label',
				detail: 'modelPicker.look.pixen.detail',
				con: 'modelPicker.look.pixen.con'
			}
		]
	},
	itemStanding: {
		title: 'modelPicker.title',
		options: [
			{
				id: 'automatic',
				model: 'automatic',
				label: 'modelPicker.itemStanding.automatic',
				detail: 'modelPicker.itemStanding.autoDetail',
				con: 'modelPicker.itemStanding.autoLimit',
				recommended: true
			},
			{
				id: 'pro-flash',
				model: 'proFlash',
				label: 'modelPicker.itemStanding.flash',
				detail: 'modelPicker.itemStanding.flashDetail',
				con: 'modelPicker.itemStanding.flashLimit'
			},
			{
				id: 'pro',
				model: 'pro',
				label: 'modelPicker.itemStanding.pro',
				detail: 'modelPicker.itemStanding.proDetail',
				con: 'modelPicker.itemStanding.proLimit'
			}
		]
	},
	itemMove: {
		title: 'modelPicker.itemMoveTitle',
		options: [
			{
				id: 'skeleton',
				model: 'skeletonV3',
				label: 'modelPicker.itemMove.skeleton.label',
				detail: 'modelPicker.itemMove.skeleton.detail',
				con: 'modelPicker.itemMove.skeleton.con',
				recommended: true
			},
			{
				id: 'anchor',
				model: 'pro',
				label: 'modelPicker.itemMove.anchor.label',
				detail: 'modelPicker.itemMove.anchor.detail',
				con: 'modelPicker.itemMove.anchor.con'
			},
			{
				id: 'sheet',
				model: 'pro',
				label: 'modelPicker.itemMove.sheet.label',
				detail: 'modelPicker.itemMove.sheet.detail',
				con: 'modelPicker.itemMove.sheet.con'
			}
		]
	}
};

/** The picker's option for a stored ID; undefined for an unknown saved value. */
export function pickerOption<K extends Picker>(picker: K, id: string): PickerOption<K> | undefined {
	return (PICKERS[picker].options as readonly PickerOption<K>[]).find((option) => option.id === id);
}
