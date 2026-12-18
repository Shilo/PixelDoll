// Studio's display and pricing helpers for the shared picker options in modelPickerOptions.ts.
import { formatNumber, t, type WhisperKey } from 'whisper-i18n/svelte';
import type { Method } from '../lib/items/items.ts';
import type { ItemFitMethod } from './create.ts';
import { ITEM_FIT_ROUTES } from './itemFitRoutes.ts';
import {
	autoFrame,
	bodyErrors,
	characterReferenceIssue,
	facingOf,
	MODEL_IDS,
	sideFacingAngleOf,
	type CharacterDraft,
	type CharacterModel
} from './characterConfig.ts';
import { estimate } from './movePricing.ts';

import {
	MODEL_NAMES,
	PICKERS,
	pickerOption,
	type Picker,
	type PickerOption
} from './modelPickerOptions.ts';

export {
	MODEL_NAMES,
	PICKERS,
	pickerOption,
	type ModelName,
	type Picker,
	type PickerChoices,
	type PickerOption
} from './modelPickerOptions.ts';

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

/** The short practical name of a choice, for summaries; an unknown saved value shows as stored. */
export const choiceLabel = (picker: Picker, id: string) => {
	const option = pickerOption(picker, id);
	return option ? t(option.label) : id;
};

/** The real model name of a saved choice, for summaries; an unknown saved value shows as stored. */
export const choiceModel = (picker: Picker, id: string) => {
	const option = pickerOption(picker, id);
	return option ? modelName(option) : id;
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

export const standingModelPrice = (gens: number | undefined): OptionPrice =>
	gens === undefined ? { kind: 'unfit' } : { kind: 'priced', min: gens, max: gens };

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

/**
 * Each character model's price for one draft (New character, Settings and the cost estimate share it), in whole
 * generations like the Create button. A model whose limits the draft's size or picture breaks is unfit, unless `clamp`
 * says choosing it fits the draft to the model (the cost estimate does).
 */
export function characterPrices(
	d: Pick<
		CharacterDraft,
		'body' | 'selected' | 'mirrors' | 'reference' | 'auto' | 'frame' | 'view' | 'sideFacingAngle'
	>,
	clamp = false
): Record<CharacterModel, OptionPrice> {
	const directions = facingOf(d);
	const sideFacingAngle = sideFacingAngleOf(d);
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
				sideFacingAngle,
				size: d.body,
				...(id === 'v3' ? { reference: d.reference } : { model: id })
			});
			return [id, { kind: 'priced', min: gens, max: maxGens }];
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
