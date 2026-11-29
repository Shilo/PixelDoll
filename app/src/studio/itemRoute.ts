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
	type Method
} from '../lib/items/items.ts';
import type { Item, Rig } from '../lib/store/manifest.ts';
import { DEFAULT_MOVE, matchesStanding } from '../lib/rig/rig.ts';
import { LocalizedError } from '../lib/message.ts';
import { standingItemJointSources } from './itemJointFit.ts';

export interface NewItemInput {
	reference?: ImageReference;
	name: string;
	slot: string;
	prompt: string;
	key?: Key;
	method?: Method;
	/** The item this one replaces once it is kept (Redraw: an item without a design to pose gets a new one). */
	supersedes?: string;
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

/** Clips the item covers: every animation with base cells in every generated direction (the S2 fixture has punch for S/E only). */
export function coverage(ctx: RigCtx): Pick<ItemSpec, 'anims' | 'dirs' | 'clipDirs'> {
	const m = ctx.rec.manifest,
		base = m.items.find((i) => i.id === m.rig.baseItem)!.layers[0];
	const dirs = m.rig.directions.filter((d) => !d.mirrorOf).map((d) => d.id);
	const clipDirs = Object.fromEntries(
		m.rig.animations.map((a) => [
			a.id,
			dirs.filter(
				(d) => base.cells?.[a.id]?.[d]?.length === a.cells && base.cells[a.id][d]!.every(Boolean)
			)
		])
	);
	const anims = m.rig.animations.filter((a) => clipDirs[a.id].length).map((a) => a.id);
	return { anims, dirs, clipDirs };
}
/** Initial spending covers one still pose, independent of the names or number of animated moves. */
export function standingCoverage(
	ctx: RigCtx
): Pick<ItemSpec, 'anims' | 'dirs' | 'clipDirs' | 'standing'> {
	const m = ctx.rec.manifest,
		rig = m.rig,
		available = coverage(ctx),
		base = m.items.find((i) => i.id === rig.baseItem)!.layers[0];
	const candidates = rig.animations.filter(
		(a) =>
			a.cells === 1 &&
			available.dirs.length &&
			available.clipDirs![a.id].length === available.dirs.length
	);
	const hasRest = available.dirs.every((d) => rig.rest?.[d] && !rig.rest[d]?.registrationOnly);
	const matching = candidates.filter((a) =>
		available.dirs.every((d) => {
			const rest = rig.rest?.[d];
			return (
				!rest || rest.registrationOnly || matchesStanding(rig, a, d, base.cells?.[a.id]?.[d]?.[0])
			);
		})
	);
	const standing =
		candidates.find((a) => a.id === DEFAULT_MOVE) ??
		(hasRest || matching.length === 1 ? matching[0] : undefined);
	if (!standing)
		throw new LocalizedError(
			'No complete standing move was found. Import standing views or set up the character with a one-frame standing reference before making an item. No generations were requested.',
			'itemRoute.errors.noStandingMove'
		);
	const anims = [
		standing.id,
		...(hasRest && matching.includes(standing)
			? matching.filter((a) => a !== standing).map((a) => a.id)
			: [])
	];
	return {
		anims,
		dirs: available.dirs,
		clipDirs: Object.fromEntries(anims.map((id) => [id, available.dirs])),
		standing: standing.id
	};
}
export const newItemSpec = (ctx: RigCtx, i: NewItemInput): Omit<ItemSpec, 'id'> => ({
	name: i.name,
	slot: i.slot,
	slotConfig: structuredClone(requireSlot(ctx.rec.manifest, i.slot)),
	prompt: i.prompt,
	...(i.reference ? { reference: i.reference } : {}),
	key: i.key ?? pickKey(i.prompt),
	...(i.method ? { method: i.method } : {}),
	...standingCoverage(ctx)
});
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
