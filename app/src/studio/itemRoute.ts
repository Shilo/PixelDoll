import { requireSlot, specSlot } from '../lib/items/slots.ts';
// The item-generation route the New item sheet talks to. The Studio only sees this interface (routes keep changing as
// spikes land); swap `itemRoute` to change the backend. Today: B4's runner (lib/items/run.ts): chroma mannequin, dressed
// keyframe posed with skeleton-v3 per clip (or anchor-cell edit-animation-v2 without joints), extraction and QA gates.
import { pickKey, type Key } from '../lib/image/chroma.ts';
import type { ImageReference } from '../lib/image/reference.ts';
import {
	acceptItem,
	defaultMethod,
	gensOf,
	newDraft,
	runItem,
	type Draft,
	type ItemResult,
	type RigCtx,
	type RunHooks
} from '../lib/items/run.ts';
import {
	itemRoute as libRoute,
	padOf,
	planGens,
	itemPlanMinimumTier,
	itemGenerationMinutes,
	planItem,
	poseFitIssues,
	type ItemSpec,
	type Method,
	type StandingItemModel
} from '../lib/items/items.ts';
import type { Item, Rig } from '../lib/store/manifest.ts';
import { standingCoverage } from '../lib/items/coverage.ts';
import { LocalizedError } from '../lib/message.ts';
import { standingItemJointSources } from './itemJointFit.ts';

export interface NewItemInput {
	reference?: ImageReference;
	name: string;
	slot: string;
	prompt: string;
	key?: Key;
	method?: Method;
	model?: StandingItemModel;
	/** The item this one replaces once it is kept (Redraw: an item without a design to pose gets a new one). */
	supersedes?: string;
	/** Saved Move facings included in the same draft as the standing design. */
	poseOn?: NonNullable<ItemSpec['clipDirs']>;
} // key: measured by a previous attempt (Try again); method: chosen in Advanced (absent = automatic)
export interface ItemRoute {
	label: string;
	/** Calls and cost before anything is spent ("Make · N gens"). */
	plan(
		rig: Rig,
		ctx: RigCtx,
		input: NewItemInput
	): {
		calls: number;
		cells: number;
		gens: number;
		method: Method;
		model: 'pro-flash' | 'pro';
		fitRoutes: ('skeleton' | 'grid')[];
		jointViews: NonNullable<ReturnType<typeof standingItemJointSources>>;
		minutes: number;
		minimumTier: number;
		cell?: number;
		/** Suspicious imported joints the paid skeleton fit will follow, disclosed before it is bought. */
		poseIssues: string[];
	};
	/** New persisted job description (not started). */
	draft(ctx: RigCtx, input: NewItemInput, taken: string[]): Draft;
	/** Generate each planned batch once and run QA. Resumable from the ledger without quality retries. */
	run(d: Draft, ctx: RigCtx, hooks: RunHooks): Promise<ItemResult | null>;
	/** Write the accepted item into the project record; `available` keeps a stopped draft's verified frames only. */
	accept(d: Draft, ctx: RigCtx, res?: ItemResult, available?: boolean): Promise<Item>;
	spent(d: Draft): number;
}

export { coverage, standingCoverage } from '../lib/items/coverage.ts';

export const newItemSpec = (ctx: RigCtx, i: NewItemInput): Omit<ItemSpec, 'id'> => {
	const standing = standingCoverage(ctx);
	return {
		name: i.name,
		slot: i.slot,
		slotConfig: structuredClone(requireSlot(ctx.rec.manifest, i.slot)),
		prompt: i.prompt,
		...(i.reference ? { reference: i.reference } : {}),
		key: i.key ?? pickKey(i.prompt),
		...(i.method ? { method: i.method } : {}),
		...(i.model ? { model: i.model } : {}),
		...standing,
		...(i.poseOn && {
			anims: [...standing.anims, ...Object.keys(i.poseOn)],
			clipDirs: { ...standing.clipDirs, ...i.poseOn }
		})
	};
};
/** A chosen skeleton fits to the exact standing source. A held item defaults to the padded route where it can fit. */
export function itemMethod(ctx: RigCtx, s: Omit<ItemSpec, 'id'>): Method {
	const { rig } = ctx.rec.manifest;
	const fit =
		s.key !== 'none' &&
		s.standing &&
		standingItemJointSources(ctx.rec.manifest, s.standing, s.dirs);
	if (s.method === 'skel' && !fit)
		throw new LocalizedError(
			'Skeleton posing is not available for this item on this character. Choose Direct edit.',
			'itemRoute.errors.skeletonUnavailable'
		);
	if (s.method) return s.method;
	if (fit && (padOf(specSlot(s), 'skel', rig.cell) || defaultMethod(ctx, s) === 'skel'))
		return 'skel';
	return 'anchor';
}

export const chromaEdit: ItemRoute = {
	label: `chroma mannequin + ${libRoute.name}`,
	plan(rig, ctx, input) {
		const s = newItemSpec(ctx, input),
			method = itemMethod(ctx, s),
			p = planItem(rig, { ...s, method }),
			pad = padOf(specSlot(s), method, rig.cell);
		// held slots route to S5's 96 px oversize canvas automatically (same price: pose calls bill by frames, not canvas)
		return {
			calls: p.length,
			cells: p.reduce((n, c) => n + c.cells.length, 0),
			gens: planGens(p, { w: rig.cell.w + 2 * pad, h: rig.cell.h + 2 * pad }),
			minutes: itemGenerationMinutes(p.length),
			minimumTier: itemPlanMinimumTier(p, {
				w: rig.cell.w + 2 * pad,
				h: rig.cell.h + 2 * pad
			}),
			method,
			model: p.some((call) => call.flashGens) ? 'pro-flash' : 'pro',
			fitRoutes: [
				...(p.some(({ kind }) => kind === 'pose') ? (['skeleton'] as const) : []),
				...(p.some(({ kind }) => kind === 'grid') ? (['grid'] as const) : [])
			],
			jointViews:
				method === 'skel' ? standingItemJointSources(ctx.rec.manifest, s.standing!, s.dirs)! : [],
			...(pad ? { cell: rig.cell.w + 2 * pad } : {}),
			poseIssues: poseFitIssues(rig, p)
		};
	},
	draft: (ctx, input, taken) => {
		const s = newItemSpec(ctx, input),
			method = itemMethod(ctx, s);
		if (method === 'skel' && defaultMethod(ctx, s) !== 'skel')
			throw new LocalizedError(
				'The standing joints could not be found. Choose Direct edit to make the item.',
				'newItem.jointsUnavailable'
			);
		return newDraft(ctx, { ...s, method }, taken);
	},
	run: (d, ctx, hooks) => runItem(d, ctx, hooks),
	accept: async (d, ctx, res, available) => (await acceptItem(d, ctx, res, available)).item,
	spent: (d) => gensOf(d)
};

export const itemRoute: ItemRoute = chromaEdit;
