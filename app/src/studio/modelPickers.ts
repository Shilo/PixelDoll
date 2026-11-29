// Every AI model picker in one place: what each option is called, what it is good and bad at, which one we recommend and
// in which order they are listed. The English words live under "modelPicker" in locales/en.json; edit both here to
// reword, reorder or re-recommend a choice everywhere it is offered (each window, Settings and the cost estimate).
import { formatNumber, t, type WhisperKey } from 'svelte-whisper';
import type { Method } from '../lib/items/items.ts';
import type { ItemDrawing } from '../lib/rig/rig.ts';
import type { ItemFitMethod } from './create.ts';
import {
	autoFrame,
	bodyErrors,
	characterReferenceIssue,
	facingOf,
	MODEL_IDS,
	type CharacterDraft,
	type CharacterModel
} from './characterConfig.ts';
import { estimate } from './movePricing.ts';
import type { MoveAnimationModel } from './moveAnimationOptions.ts';
import type { StateGenerationModel } from './stateGenerationPlan.ts';

/** The option IDs each picker stores, unchanged from saved settings and drafts. */
export type PickerChoices = {
	character: CharacterModel;
	move: MoveAnimationModel;
	state: StateGenerationModel;
	look: StateGenerationModel;
	itemMove: ItemDrawing;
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

/** What a fitting choice shows for the routes its plans run: every real model, and the upside and downside when all of
 *  them share one (a held redraw is Inpaint V3, not Pro). */
export function plannedFit(methods: readonly ItemFitMethod[]) {
	if (!methods.length) return undefined;
	const info = methods.map((method) => ITEM_FIT_ROUTES[method]);
	const model = [...new Set(info.map((route) => MODEL_NAMES[route.model]))].join(' + ');
	const [first] = info;
	return info.every((route) => route.detail === first.detail && route.con === first.con)
		? { model, detail: first.detail, con: first.con }
		: { model };
}

/** The picker's option for a stored ID; undefined for an unknown saved value. */
export function pickerOption<K extends Picker>(picker: K, id: string): PickerOption<K> | undefined {
	return (PICKERS[picker].options as readonly PickerOption<K>[]).find((option) => option.id === id);
}

/** The short practical name of a choice, for summaries; an unknown saved value shows as stored. */
export const choiceLabel = (picker: Picker, id: string) => {
	const option = pickerOption(picker, id);
	return option ? t(option.label) : id;
};

/** The real model name of a choice: Automatic resolves to the method its plan will use when known. */
export function modelName(option: PickerOption, resolved?: Method): string {
	if (option.model !== 'automatic') return MODEL_NAMES[option.model];
	if (resolved === 'skel') return MODEL_NAMES.proAndSkeletonV3;
	if (resolved === 'anchor') return MODEL_NAMES.pro;
	return t('modelPicker.automatic');
}

/** A choice's price for the current job: a generation range, or why there is none to show. "unfit" is a choice this draft
 *  cannot take as it stands (its size or picture is outside the model's limits); it is left out of the comparison. */
export type OptionPrice =
	| { kind: 'priced'; min: number; max: number; fixed?: boolean }
	| { kind: 'pending' | 'unavailable' | 'unfit' | 'connect' | 'varies' | 'none' };

const PRICE_TEXT = {
	pending: 'modelPicker.price.pending',
	unavailable: 'modelPicker.price.unavailable',
	unfit: 'modelPicker.price.unfit',
	connect: 'modelPicker.price.connect',
	varies: 'modelPicker.price.varies',
	none: 'modelPicker.price.none'
} as const satisfies Record<Exclude<OptionPrice['kind'], 'priced'>, WhisperKey>;

/** A price as its window states it elsewhere: callers round the numbers the way their own footer or button does. */
export function priceText(price: OptionPrice): string {
	if (price.kind !== 'priced') return t(PRICE_TEXT[price.kind]);
	const { min, max } = price;
	if (price.fixed && min === max)
		return max === 1
			? t('stateGeneration.fixedCostOne')
			: t('stateGeneration.fixedCost', { generations: formatNumber(max) });
	return t('moves.estimate', {
		gens: min === max ? formatNumber(max) : `${formatNumber(min)}–${formatNumber(max)}`
	});
}

/** A character estimate in whole generations as New character's Create button shows it, the top rounded up to 5 for
 * the extras a run may need; every character price uses it so the list and the button agree. */
export function characterRange(gens: number, maxGens: number): { min: number; max: number } {
	return { min: Math.round(gens), max: Math.ceil(maxGens / 5) * 5 };
}

/**
 * Each character model's price for one draft (New character, Settings and the cost estimate share it), in whole
 * generations like the Create button. A model whose limits the draft's size or picture breaks is unfit, unless `clamp`
 * says choosing it fits the draft to the model (the cost estimate does).
 */
export function characterPrices(
	d: Pick<CharacterDraft, 'body' | 'selected' | 'mirrors' | 'reference' | 'auto' | 'frame'>,
	clamp = false
): Record<CharacterModel, OptionPrice> {
	const directions = facingOf(d);
	const frame = d.auto && Number.isFinite(d.body) ? autoFrame(d.body!) : d.frame;
	return Object.fromEntries(
		MODEL_IDS.map((id): [CharacterModel, OptionPrice] => {
			if (!Number.isFinite(d.body) || !d.body || !directions.length)
				return [id, { kind: 'unavailable' }];
			if (
				!clamp &&
				(bodyErrors(d.body, id).length || characterReferenceIssue(d.reference, id, frame, d.body))
			)
				return [id, { kind: 'unfit' }];
			// V3 alone turns a reference into views; the other models draw their own.
			const { gens, maxGens } = estimate({
				directions,
				size: d.body,
				...(id === 'v3' ? { reference: d.reference } : { model: id })
			});
			return [id, { kind: 'priced', ...characterRange(gens, maxGens) }];
		})
	) as Record<CharacterModel, OptionPrice>;
}

/**
 * The options to badge as Lowest cost: the cheapest choice, or every choice tied at that exact price, and none whenever
 * that would be a guess (a price still missing, all choices tied, or an overlap). Ranges normally overlap unless the
 * cheapest costs at most what every other costs at least. When every range widens for the same possible extras
 * (`alike`, such as a character's joint checks), their ends are compared pairwise instead, and rounded tops may tie.
 * Choices the job cannot take, or this draft does not fit, are left out.
 */
export function lowestCost<T extends string>(
	prices: Partial<Record<T, OptionPrice>>,
	eligible: readonly T[],
	alike = false
): T[] {
	const ranges: { id: T; min: number; max: number }[] = [];
	for (const id of eligible) {
		const price = prices[id];
		if (price?.kind === 'unfit') continue;
		if (price?.kind !== 'priced') return [];
		ranges.push({ id, min: price.min, max: price.max });
	}
	if (ranges.length < 2) return [];
	const [first] = [...ranges].sort((a, b) => a.min - b.min || a.max - b.max);
	const tied = ranges.filter((range) => range.min === first.min && range.max === first.max);
	const rest = ranges.filter((range) => !tied.includes(range));
	return rest.length &&
		rest.every((other) =>
			alike ? first.min < other.min && first.max <= other.max : first.max < other.min
		)
		? tied.map((range) => range.id)
		: [];
}

/** Settings search finds a picker by any choice's practical name or real model name. */
export const pickerSearch = (picker: Picker) => ({
	terms: PICKERS[picker].options.map((option) => option.label),
	names: PICKERS[picker].options.flatMap((option) =>
		option.model === 'automatic' ? [] : [MODEL_NAMES[option.model]]
	)
});
