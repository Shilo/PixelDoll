// Kept free of runtime imports so pricing code can read it without loading the locale runtime.
import type { WhisperKey } from 'svelte-whisper/svelte';
import type { ItemDrawing } from '../lib/rig/rig.ts';
import type { ItemFitMethod } from './create.ts';
import type { ModelName } from './modelPickers.ts';

/** What each planned item fitting route really runs, and the upside and downside the user gets from it. */
export const ITEM_FIT_ROUTES: Record<
	ItemFitMethod,
	{ model: ModelName; detail: WhisperKey; con: WhisperKey; does: ItemDrawing }
> = {
	skeleton: {
		model: 'skeletonV3',
		detail: 'modelPicker.itemMove.skeleton.detail',
		con: 'modelPicker.itemMove.skeleton.con',
		does: 'skeleton'
	},
	'measure-and-reuse': {
		model: 'skeletonV3',
		detail: 'modelPicker.itemMove.skeleton.detail',
		con: 'modelPicker.itemMove.skeleton.con',
		does: 'skeleton'
	},
	anchor: {
		model: 'pro',
		detail: 'modelPicker.itemMove.anchor.detail',
		con: 'modelPicker.itemMove.anchor.con',
		does: 'anchor'
	},
	grid: {
		model: 'inpaintV3',
		detail: 'modelPicker.itemMove.anchor.detail',
		con: 'modelPicker.itemMove.anchor.con',
		does: 'anchor'
	},
	masked: {
		model: 'inpaintV3',
		detail: 'modelPicker.itemMove.masked.detail',
		con: 'modelPicker.itemMove.masked.con',
		does: 'anchor'
	},
	'measure-and-redraw': {
		model: 'inpaintV3',
		detail: 'modelPicker.itemMove.masked.detail',
		con: 'modelPicker.itemMove.masked.con',
		does: 'anchor'
	},
	sheet: {
		model: 'pro',
		detail: 'modelPicker.itemMove.sheet.detail',
		con: 'modelPicker.itemMove.sheet.con',
		does: 'sheet'
	}
};
