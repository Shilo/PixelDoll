// The cost estimate's model: a character's moves, items, States and directions priced with the same planners the Studio
// quotes before each paid request (movePricing, items, stateGenerationPlan), then turned into dollars at a plan's published
// price. Pure: no Svelte, queue or storage. Hypothetical moves and items are priced on a cloned rig; nothing is saved.
import { DEFAULT_MOVE, DIRECTIONS, type ItemDrawing } from '../lib/rig/rig.ts';
import type {
	DirectionName,
	Item,
	Keypoint,
	Manifest,
	Rig,
	RigAnimation,
	RigDirection
} from '../lib/store/manifest.ts';
import { hasAll, LABELS } from '../lib/rig/poses.ts';
import { mirrorPartner } from '../lib/rig/mirror.ts';
import {
	canPose,
	canAnchor,
	canPoseItem,
	clipKeypoints,
	itemPoseGens,
	itemDrawingFor,
	itemSheetLayout,
	padOf,
	planAnchoredMove,
	planGens,
	planItem,
	repairGridPlan,
	type Method,
	type StandingItemModel
} from '../lib/items/items.ts';
import { itemAnimationSlot, requireSlot } from '../lib/items/slots.ts';
import { itemMoveFrame } from '../lib/items/move-frame.ts';
import { hasCompleteCells } from '../lib/dress/dress.ts';
import { errorKey } from '../lib/message.ts';
import {
	characterRecordedCost,
	creationCall,
	hasBundledArtwork,
	paidRequest,
	recordedCost,
	type RecordedCost
} from '../lib/store/generation.ts';
import { spentUsd, usdOf, type Rate } from '../lib/pixellab/plans.ts';
import {
	proFlashImageGens,
	savedCharacterActionTemplate,
	type Balance
} from '../lib/pixellab/routes.ts';
import { savedPresetBody, skeletonPreset } from './moveActions.ts';
import {
	automaticMoveModel,
	EST,
	estimate,
	extendable,
	IMPORTED_MOTION,
	isAuthoredAction,
	itemJointHashes,
	moveEstimate,
	moveFrames,
	moveTemplate,
	registrableRig,
	STANDING_REGISTRATION_GENS
} from './movePricing.ts';
import { moveFrameCounts, type MoveAnimationModel } from './moveAnimationOptions.ts';
import { moveReferenceView, resolveMoveSource } from './moveSource.ts';
import {
	customShapes,
	DRAWN_ART_RATIO,
	managedStateCost,
	planStateGeneration,
	ridingStateCost,
	type StateGenerationModel
} from './stateGenerationPlan.ts';
import { promptSuggestionDefaults } from './promptSuggestionDefaults.ts';
import type { CharacterModel } from './characterConfig.ts';

type BodySpec = Omit<Parameters<typeof moveEstimate>[1], 'items'>;
interface CostDefaults {
	moveModel: MoveAnimationModel;
	stateModel: StateGenerationModel;
	itemDrawing: ItemDrawing;
	itemModel: StandingItemModel;
	/** Null or absent while no account is known. */
	balance?: Balance | null;
}

/** Drawn facings of a saved move made the same way. `free` marks imported or bundled art that cost nothing here. */
export interface MovePart {
	dirs: DirectionName[];
	model: MoveAnimationModel | 'import';
	spec: BodySpec;
	free: boolean;
}
/** A saved move, priced facing by facing from how each was made. */
export interface CostMove {
	id: string;
	/** The first facing's route: the default for facings the move does not have yet. */
	model: MoveAnimationModel | 'import';
	spec: BodySpec;
	free: boolean;
	parts: MovePart[];
	/** Drawn directions that already have this move's frames. */
	done: DirectionName[];
}
export interface CostItem {
	id: string;
	item: Item;
	held: boolean;
	/** Copied from another character or bundled with the demo: its saved art cost this character nothing. */
	inherited: boolean;
}
/** A State's route as saved: a local capture is free; a riding State poses each facing with skeleton-v3. */
export type StateRoute = StateGenerationModel | 'managed' | 'riding' | 'capture';
/** The route added States take: the latest generated one (riding States need a mount), or the State settings. */
export type AddedStateRoute = {
	route: Exclude<StateRoute, 'capture' | 'riding'>;
	assumed: boolean;
};
export interface CostCharacter {
	id: string;
	kind: 'character' | 'demo' | 'copy' | 'new';
	manifest: Manifest;
	setup:
		| { kind: 'draw'; size: number; model?: Exclude<CharacterModel, 'v3'> }
		| { kind: 'import'; gens: number };
	moves: CostMove[];
	items: CostItem[];
	states: StateRoute[];
	addedState: AddedStateRoute;
	/** PixelLab holds the character's Standing views, so managed States and template moves can use them. A character
	 *  drawn here is registered by its first template move. */
	registered: boolean;
	moveModel: MoveAnimationModel;
	/** Settings > Creation > Moves: the fitting choice used to price new work. */
	itemDrawing: ItemDrawing;
	itemModel: StandingItemModel;
	spent: RecordedCost;
}
export interface Coverage {
	/** Covers every move except those listed, or (false) only those listed. */
	all: boolean;
	except: number[];
}
export interface CostInputs {
	/** How many characters like this one a plan budgets (only the planner changes it). Each gets its own fitted items:
	 *  copied items cannot be fitted to new moves. */
	characters: number;
	directions: RigDirection[];
	moves: number;
	items: number;
	/** States beyond the Standing artwork included in character creation. */
	states: number;
	retries: number;
	/** Frame count by move index, where it differs from the move's own. */
	frames: Record<number, number>;
	/** Move coverage by item index, where the user narrowed it. */
	coverage: Record<number, Coverage>;
}
export const DEFAULT_RETRIES = 1;

// ---------- reading a character ----------
const CREATORS: Record<string, Exclude<CharacterModel, 'v3'> | undefined> = {
	'/create-character-v3': undefined,
	'/create-character-with-8-directions': 'standard',
	'/create-character-pro': 'pro',
	'/create-character-pro-flash': 'pro-flash'
};
const STATE_ROUTES: Record<string, StateRoute> = {
	local: 'capture',
	'/create-character-state': 'managed',
	'/edit-images-v2': 'pro',
	'/edit-animation-v2': 'pro',
	'/transfer-outfit-v2': 'pro',
	'/edit-image-pixen': 'pixen',
	'/edit-image-pro-flash': 'pro-flash',
	'/animate-with-skeleton-v3': 'riding'
};
/** Pro Flash's edit canvases as PixelLab offers them (GET /pro-flash/capabilities, 2026-12-04): custom sizes from 32 to
 *  256 px in 4 px steps, which include every native preset. The live State flow reads them before it quotes. */
const FLASH_EDIT_SHAPES = customShapes({ width: 32, height: 32 }, { width: 256, height: 256 }, 4);
const drawnOf = (directions: readonly RigDirection[]) =>
	directions.filter((d) => !d.mirrorOf).map((d) => d.id);
export const isMove = (a: RigAnimation) => a.kind !== 'state' && a.id !== DEFAULT_MOVE;

/** How each facing of a saved move was made, as the spec the Moves sheet would send to make it again. */
function savedMove(m: Manifest, a: RigAnimation): CostMove {
	const body = m.items.find((i) => i.id === m.rig.baseItem)!;
	const drawn = drawnOf(m.rig.directions);
	const done = drawn.filter((d) => body.layers[0]?.cells?.[a.id]?.[d]?.some(Boolean));
	const frames = a.cells;
	const part = (dir: DirectionName): MovePart => {
		const source = a.sources?.[dir];
		const motion = source?.motion ?? '';
		const authored = /^authored:(.+)$/.exec(motion)?.[1];
		const managed = /^managed-(skeleton-v3|template):(.+)$/.exec(motion);
		const preset = managed && savedPresetBody(managed[1], managed[2], frames, m.rig.template);
		const model = source?.route ?? 'import';
		const described = (model: MoveAnimationModel): BodySpec => ({
			id: a.id,
			frames,
			animation: { model, frameCount: frames },
			...(model === 'skeleton-v3' ? { motionSource: 'standalone' as const } : {})
		});
		const spec: BodySpec =
			model === 'import'
				? described('skeleton-v3')
				: model !== 'skeleton-v3'
					? {
							...described(model),
							animation: {
								model,
								frameCount: frames,
								templateAction: savedCharacterActionTemplate(motion, model)
							}
						}
					: preset && skeletonPreset(preset)
						? {
								id: a.id,
								frames,
								motionSource: 'managed',
								animation: { model, frameCount: frames, skeletonPreset: preset }
							}
						: motion === IMPORTED_MOTION && source?.keypoints?.length
							? {
									id: a.id,
									poses: { [dir]: source.keypoints },
									frames,
									animation: { model, frameCount: frames }
								}
							: authored
								? {
										id: a.id,
										action: authored,
										frames,
										// An authored move stays authored even where a template now animates that action.
										motionSource: 'standalone' as const,
										animation: { model, frameCount: frames }
									}
								: described(model);
		// Imported art, and the demo's moves, whose records carry no request hash, cost this character nothing.
		const paid = !!source?.provenance.some((i) => !!body.provenance?.[i]?.requestHash);
		return { dirs: [dir], model, spec, free: model === 'import' || !paid };
	};
	const parts: MovePart[] = [];
	for (const dir of drawn.filter((d) => a.sources?.[d])) {
		const next = part(dir);
		const same = parts.find(
			(p) => p.free === next.free && JSON.stringify(p.spec) === JSON.stringify(next.spec)
		);
		if (same) same.dirs.push(dir);
		else parts.push(next);
	}
	const first = parts[0] ?? part(drawn[0]);
	return {
		id: a.id,
		model: first.model,
		spec: first.spec,
		free: parts.every((p) => p.free),
		parts,
		done
	};
}

function stateRoute(a: RigAnimation): StateRoute {
	return STATE_ROUTES[a.source?.endpoint ?? 'local'] ?? 'capture';
}

export function characterOf(
	id: string,
	m: Manifest,
	defaults: CostDefaults,
	registered = false
): CostCharacter {
	const base = m.items.find((i) => i.id === m.rig.baseItem);
	const created = base && creationCall(base);
	const size = created?.params?.image_size;
	const states = m.rig.animations.filter((a) => a.kind === 'state' && a.id !== DEFAULT_MOVE);
	const routes = states.map(stateRoute);
	const generated = routes.filter(
		(r): r is AddedStateRoute['route'] => r !== 'capture' && r !== 'riding'
	);
	const kind = id.startsWith('fixture:') ? 'demo' : hasBundledArtwork(base) ? 'copy' : 'character';
	const drawn = !!created && kind === 'character';
	// A drawn character becomes registered with its first template move; characterCost prices it as unregistered otherwise.
	const defaultState =
		(registered || drawn) &&
		!m.rig.sideFacingAngle &&
		defaults.stateModel === 'pro' &&
		m.rig.animations.some((a) => a.id === DEFAULT_MOVE)
			? 'managed'
			: defaults.stateModel;
	return {
		id,
		kind,
		manifest: m,
		setup:
			created && kind === 'character'
				? {
						kind: 'draw',
						size:
							typeof size === 'number'
								? size
								: ((size as { width?: number } | undefined)?.width ?? m.rig.cell.w),
						model: CREATORS[created.endpoint]
					}
				: {
						kind: 'import',
						gens: characterRecordedCost(m, 'setup').generations
					},
		moves: m.rig.animations.filter(isMove).map((a) => savedMove(m, a)),
		items: m.items
			.filter((i) => i.id !== m.rig.baseItem && !i.variantOf)
			.map((item) => ({
				id: item.id,
				item,
				held: itemAnimationSlot(m, item).class === 'held',
				inherited: !!item.copiedFrom || hasBundledArtwork(item)
			})),
		states: routes,
		addedState: generated.length
			? { route: generated.at(-1)!, assumed: false }
			: { route: defaultState, assumed: true },
		registered,
		moveModel: automaticMoveModel(defaults.moveModel, m.rig, defaults.balance ?? null),
		itemDrawing: defaults.itemDrawing,
		itemModel: defaults.itemModel,
		spent: characterRecordedCost(m)
	};
}

/** Neutral standing joints for a character that does not exist yet: only the authored moves' frame counts read them. */
const restJoints = (): Keypoint[] =>
	LABELS.map((label, index) => ({ label, x: 0.5, y: (index + 1) / (LABELS.length + 1) }));

/** A character the creator would make with these defaults, with no moves, items or States yet. */
export function newCharacter(
	draft: { body: number; frame: number; model?: CharacterModel; directions: RigDirection[] },
	defaults: CostDefaults
): CostCharacter {
	const cell = { w: draft.frame, h: draft.frame };
	const m: Manifest = {
		format: 'pixeldoll/3',
		name: '',
		app: '',
		rig: {
			cell,
			pivot: { x: cell.w / 2, y: cell.h },
			directions: draft.directions,
			animations: [{ id: DEFAULT_MOVE, cells: 1, loop: true, frames: [{ cell: 0, ms: 100 }] }],
			baseItem: 'base',
			baseHash: 'sha256:new',
			rest: Object.fromEntries(
				DIRECTIONS.map((d) => [d, { image: 'sha256:new', keypoints: restJoints() }])
			)
		},
		materials: [],
		slots: [],
		items: [],
		presets: []
	};
	return {
		id: 'new',
		kind: 'new',
		manifest: m,
		setup: {
			kind: 'draw',
			size: draft.body,
			model: draft.model === 'v3' ? undefined : draft.model
		},
		moves: [],
		items: [],
		states: [],
		addedState: {
			route: defaults.stateModel === 'pro' ? 'managed' : defaults.stateModel,
			assumed: true
		},
		registered: false,
		moveModel: defaults.moveModel,
		itemDrawing: defaults.itemDrawing,
		itemModel: defaults.itemModel,
		spent: recordedCost([])
	};
}

export function seedInputs(c: CostCharacter): CostInputs {
	return {
		characters: 1,
		directions: c.manifest.rig.directions.map((d) => ({ ...d })),
		moves: c.moves.length,
		items: c.items.length,
		states: c.states.length,
		retries: DEFAULT_RETRIES,
		frames: {},
		coverage: {}
	};
}

// ---------- added moves ----------
const SUGGESTED = promptSuggestionDefaults.move.flatMap((s) => (s.action ? [s.action] : []));

/** The moves added after the saved ones: the Moves sheet's suggestions it has not made yet, in the sheet's order, then
 *  copies of its most common move (an eight-frame described move when it has none). */
export function addedMoves(
	c: CostCharacter,
	drawn: readonly DirectionName[] = drawnOf(c.manifest.rig.directions)
): { suggested: BodySpec[]; typical: BodySpec } {
	const model = c.moveModel;
	const taken = new Set(c.manifest.rig.animations.map((a) => a.id));
	// A character drawn here takes its suggestions' templates where PixelLab holds it or Studio can register it for these
	// facings; an imported one may not be registered, so it is priced on the standalone route.
	const managed =
		c.setup.kind === 'draw' && (c.registered || registrableRig(c.manifest.rig, drawn));
	const suggested = SUGGESTED.filter((action) => !taken.has(action)).map((action): BodySpec => ({
		id: action,
		action,
		frames: 8,
		animation: { model },
		...(model === 'skeleton-v3' && !isAuthoredAction(action)
			? { motionSource: managed ? ('managed' as const) : ('standalone' as const) }
			: {})
	}));
	const counts = new Map<string, { spec: BodySpec; n: number }>();
	for (const move of c.moves.filter((move) => !move.free)) {
		const key = JSON.stringify({ ...move.spec, id: '' });
		counts.set(key, { spec: move.spec, n: (counts.get(key)?.n ?? 0) + 1 });
	}
	const common = [...counts.values()].sort((a, b) => b.n - a.n)[0]?.spec;
	return {
		suggested,
		typical: common
			? { ...common, id: 'cost-move' }
			: {
					id: 'cost-move',
					frames: 8,
					animation: { model },
					...(model === 'skeleton-v3' ? { motionSource: 'standalone' as const } : {})
				}
	};
}

// ---------- pricing ----------
export interface CostLine {
	/** Generations for this work priced from scratch, including retries. Art the character inherited is free. */
	gens: number;
	/** The part still to make. */
	toGo: number;
}
export interface MoveRow extends CostLine {
	id: string;
	frames: number;
	model: MoveAnimationModel | 'import';
	added: boolean;
}
export interface ItemRow extends CostLine {
	id?: string;
	name?: string;
	held: boolean;
	covered: number;
	/** Saved art that cannot be fitted to more moves, so a move it lacks needs a new design. */
	remake: boolean;
	inherited: boolean;
}
export interface CostResult {
	attempts: number;
	drawn: DirectionName[];
	setup: CostLine;
	moves: CostLine;
	items: CostLine;
	/** Joint checks on existing body frames can be reused by every item and fitting retry. */
	itemJointGens: number;
	states: CostLine & AddedStateRoute;
	total: number;
	toGo: number;
	move: (index: number) => MoveRow;
	item: (index: number) => ItemRow;
	frameChoices: (index: number) => number[];
}

const sumLines = (lines: CostLine[]): CostLine => ({
	gens: lines.reduce((s, l) => s + l.gens, 0),
	toGo: lines.reduce((s, l) => s + l.toGo, 0)
});
export const covers = (coverage: Coverage | undefined, move: number) =>
	!coverage || coverage.all !== coverage.except.includes(move);
const coveredIn = (coverage: Coverage | undefined, start: number, end: number) => {
	if (end <= start) return 0;
	if (!coverage) return end - start;
	const listed = coverage.except.filter((i) => i >= start && i < end).length;
	return coverage.all ? end - start - listed : listed;
};
export const coveredCount = (coverage: Coverage | undefined, moves: number) =>
	coveredIn(coverage, 0, moves);

export function characterCost(
	c: CostCharacter,
	inputs: CostInputs,
	preferTierOneRepair = false
): CostResult {
	const attempts = 1 + inputs.retries;
	const drawn = drawnOf(inputs.directions);
	const free = !drawn.length;
	// Demo art is the starting point, not work to finish: only changes from the saved character are priced.
	const bundledArt = c.kind === 'demo' || c.kind === 'copy';
	const seeded = drawnOf(c.manifest.rig.directions);
	const original = c.manifest;
	const added = addedMoves(c, drawn);
	const savedMoves = Math.min(inputs.moves, c.moves.length);
	const suggestedEnd = Math.min(inputs.moves, c.moves.length + added.suggested.length);
	const editedFrames = (index: number) => inputs.frames[index] !== undefined;
	// Saved and suggested moves and any move with its own frame count are priced one by one; the rest are copies of the
	// typical move, priced once.
	const listed = [
		...Array.from({ length: Math.max(savedMoves, suggestedEnd) }, (_, i) => i),
		...Object.keys(inputs.frames)
			.map(Number)
			.filter((i) => i >= suggestedEnd && i < inputs.moves)
	];
	const typicalCount = inputs.moves - listed.length;
	const typicalIndex = (() => {
		let i = suggestedEnd;
		while (editedFrames(i)) i++;
		return i;
	})();
	const specAt = (index: number): BodySpec => {
		const spec =
			index < c.moves.length
				? c.moves[index].spec
				: index < c.moves.length + added.suggested.length
					? added.suggested[index - c.moves.length]
					: {
							...added.typical,
							id: editedFrames(index) ? `cost-move-${index}` : added.typical.id
						};
		const frames = inputs.frames[index];
		return frames === undefined
			? spec
			: { ...spec, animation: { ...spec.animation!, frameCount: frames } };
	};
	const plain: Manifest = { ...original, rig: { ...original.rig, directions: inputs.directions } };
	const framesOf = (index: number) => moveFrames(plain, specAt(index));
	const synthetic = (index: number): RigAnimation => {
		const cells = framesOf(index);
		return {
			id: specAt(index).id,
			cells,
			loop: true,
			frames: Array.from({ length: cells }, (_, cell) => ({ cell, ms: 100 }))
		};
	};
	// Added moves exist on the working rig, without frames, so anchored items can be planned on them.
	const savedStanding =
		original.rig.animations.find((a) => a.id === DEFAULT_MOVE)?.id ??
		original.rig.animations.find((a) => a.cells === 1)?.id;
	// A character without standing views (the bundled demo) still gets a one-frame pose to plan new item designs on.
	const standing = savedStanding ?? 'cost-standing';
	const rig: Rig = {
		...original.rig,
		directions: inputs.directions,
		animations: [
			...original.rig.animations.flatMap((a) => {
				if (!isMove(a)) return [a];
				const index = c.moves.findIndex((move) => move.id === a.id);
				return index >= savedMoves ? [] : [editedFrames(index) ? synthetic(index) : a];
			}),
			...listed.filter((i) => i >= c.moves.length).map(synthetic),
			...(typicalCount > 0 ? [synthetic(typicalIndex)] : []),
			...(savedStanding
				? []
				: [
						{
							id: standing,
							kind: 'state' as const,
							cells: 1,
							loop: false,
							frames: [{ cell: 0, ms: 100 }]
						}
					])
		]
	};
	const m: Manifest = { ...original, rig };
	const missing = (done: readonly DirectionName[]) => drawn.filter((d) => !done.includes(d));
	const savedMoveAt = (index: number) =>
		index < savedMoves && !editedFrames(index) ? c.moves[index] : undefined;
	const estimateBody = (spec: BodySpec, dirs: DirectionName[], added = false) => {
		if (!dirs.length) return 0;
		const startFrom =
			added && dirs.some((dir) => !moveReferenceView(m, spec, dir))
				? original.rig.animations
						.map(({ id }) => resolveMoveSource(m, { clip: id, cell: 0 }, dirs, false))
						.find(Boolean)
				: spec.startFrom;
		return moveEstimate(m, { ...spec, startFrom, items: [], dirs }).body;
	};
	/** A kept saved move re-prices each facing by its own route; a new or re-timed one uses its single spec. */
	const body = (index: number, dirs: DirectionName[], paidOnly = false) => {
		const kept = savedMoveAt(index);
		if (!kept) return estimateBody(specAt(index), dirs, true);
		const known = kept.parts.flatMap((part) => part.dirs);
		const byPart = kept.parts.reduce(
			(sum, part) =>
				sum +
				(paidOnly && part.free
					? 0
					: estimateBody(
							part.spec,
							dirs.filter((d) => part.dirs.includes(d))
						)),
			0
		);
		return (
			byPart +
			(paidOnly
				? 0
				: estimateBody(
						kept.spec,
						dirs.filter((d) => !known.includes(d))
					))
		);
	};

	const moveRow = (index: number): MoveRow => {
		const saved = index < c.moves.length ? c.moves[index] : undefined;
		const row = {
			id: specAt(index).id,
			frames: framesOf(index),
			model: saved?.model ?? c.moveModel,
			added: !saved
		};
		if (free) return { ...row, gens: 0, toGo: 0 };
		const kept = savedMoveAt(index);
		if (!kept) {
			const gens = body(index, drawn);
			return { ...row, gens, toGo: gens };
		}
		const toGo = body(index, missing(bundledArt ? seeded : kept.done));
		const done = drawn.filter((d) => (bundledArt ? seeded : kept.done).includes(d));
		return { ...row, gens: body(index, done, true) + toGo, toGo };
	};
	const typicalRow = typicalCount > 0 ? moveRow(typicalIndex) : undefined;
	const movesLine = sumLines([
		...listed.map(moveRow),
		...(typicalRow
			? [{ gens: typicalRow.gens * typicalCount, toGo: typicalRow.toGo * typicalCount }]
			: [])
	]);

	// Items.
	const genericSlot =
		original.slots.find((slot) => slot.class === 'worn')?.id ?? requireSlot([], 'torso_inner').id;
	const posable = canPose(rig, { anims: [standing], dirs: drawn, standing });
	const methodOf = (item: Pick<Item, 'route'>): Method =>
		item.route === 'ea2-anchor' || !posable ? 'anchor' : 'skel';
	const genericItem: Item = {
		id: '#item',
		name: '',
		slot: genericSlot,
		status: 'accepted',
		mirror: 'flip',
		materials: [],
		prompt: '',
		layers: [],
		baseHash: rig.baseHash,
		key: 'green',
		standing,
		provenance: []
	};
	// Try on looks share one charge per request. Apportion it across the saved items from that request.
	const standingBatches = new Map<string, { gens: number; jobId: string; whole: boolean }>();
	const itemsPerJob = new Map<string, number>();
	for (const { item, inherited } of c.items) {
		if (inherited || item.route !== 'ea2-anchor') continue;
		const clip = item.standing ?? standing;
		const receipt = item.provenance?.find(
			(p) =>
				!p.replaced &&
				(p.endpoint === '/edit-animation-v2' ||
					p.endpoint === '/edit-image-pro-flash' ||
					(p.endpoint === '/inpaint-v3' &&
						p.produced.some((key) => key.startsWith(`${clip}/`) && key.endsWith('/0'))))
		);
		const gens = receipt?.usage?.generations;
		// A receipt billed in USD reports no generations; price that design from its estimate instead.
		if (!receipt || typeof gens !== 'number' || !Number.isFinite(gens) || gens <= 0) continue;
		const jobId = paidRequest(receipt) ?? item.id;
		// One Pro Flash call draws exactly one image, so its receipt is the design's cost even for one saved look.
		standingBatches.set(item.id, { gens, jobId, whole: receipt.endpoint !== '/edit-animation-v2' });
		itemsPerJob.set(jobId, (itemsPerJob.get(jobId) ?? 0) + 1);
	}
	const design = (item: Item, saved = false) => {
		if (saved && !item.provenance?.length) return 0;
		const batch = saved ? standingBatches.get(item.id) : undefined;
		const sharing = batch ? itemsPerJob.get(batch.jobId)! : 1;
		if (batch && (batch.whole || sharing > 1)) return batch.gens / sharing;
		const slot = requireSlot(original, item.slot);
		const method = methodOf(item);
		const pad = padOf(slot, method, rig.cell);
		const standingEdit = saved
			? item.provenance?.find(
					(call) =>
						!call.replaced &&
						['/edit-animation-v2', '/edit-image-pro-flash'].includes(call.endpoint)
				)
			: undefined;
		// New Item falls back to Automatic when the saved Pro Flash preference cannot run in this scope.
		const model = standingEdit
			? standingEdit.endpoint === '/edit-animation-v2'
				? 'pro'
				: 'automatic'
			: c.itemModel === 'pro'
				? 'pro'
				: 'automatic';
		const plan = planItem(rig, {
			anims: [standing],
			dirs: drawn,
			method,
			model,
			key: item.key ?? 'green',
			standing,
			slot: item.slot,
			slotConfig: slot
		});
		return planGens(plan, { w: rig.cell.w + 2 * pad, h: rig.cell.h + 2 * pad });
	};
	// Forecast grouped redraw on whole frames. The actual offer can measure a smaller crop.
	const sheetCell = rig.cell;
	const noFit = { gens: 0, keptGens: 0, checks: [] as string[] };
	const fitCost = (item: Item, index: number, dirs: DirectionName[]) => {
		const method = methodOf(item),
			slot = item.route ? itemAnimationSlot(original, item) : requireSlot(original, item.slot),
			pad = padOf(slot, method, rig.cell);
		const made: Item = item.route
			? item
			: {
					...item,
					route: method === 'anchor' ? 'ea2-anchor' : 'skeleton-pose',
					standing,
					baseHash: rig.baseHash,
					dressed: Object.fromEntries(drawn.map((d) => [d, 'sha256:cost' as const])),
					layers: [
						{
							id: 'main',
							role: 'fg',
							z: 0,
							cell: { w: rig.cell.w + 2 * pad, h: rig.cell.h + 2 * pad },
							pivot: { x: rig.pivot.x + pad, y: rig.pivot.y + pad }
						}
					]
				};
		const frames = framesOf(index);
		const sheet = { anim: specAt(index).id, cell: sheetCell, frames };
		if (itemDrawingFor(m, made, c.itemDrawing, dirs, sheet) === 'sheet')
			return { ...noFit, gens: itemSheetLayout(sheetCell, dirs.length, frames)!.gens };
		const saved = savedMoveAt(index),
			anim = sheet.anim;
		const checks: string[] = [];
		const savedBatches =
			original.items.includes(item) && item.provenance.some((receipt) => receipt.itemPoseInputs);
		let keptGens = 0;
		const gens = dirs.reduce((sum, dir) => {
			const missing = saved?.done.includes(dir) && !clipKeypoints(original.rig, saved.id, dir);
			const anchored = canAnchor(m, made, [dir]);
			const held = slot.class === 'held';
			const reuse =
				hasAll(rig.rest?.[dir]?.keypoints) &&
				(itemDrawingFor(m, made, c.itemDrawing, [dir]) === 'skeleton' ||
					(!held && !missing && !anchored && canPoseItem(m, made, [dir])));
			if (saved && missing && (reuse || held))
				checks.push(...itemJointHashes(original, { id: saved.id, dirs: [dir] }));
			if (reuse) {
				const full = itemPoseGens(rig, item, anim, frames, [dir], original);
				if (
					saved?.done.includes(dir) &&
					!missing &&
					savedBatches &&
					!hasCompleteCells(original, item, anim, dir)
				) {
					try {
						keptGens +=
							full - itemPoseGens(rig, item, anim, frames, [dir], { savedMove: original });
					} catch (error) {
						// Unverified prior batches may require a redraw, so budget the full fit.
						if (errorKey(error) !== 'itemRoute.errors.unverifiedSavedBatch') throw error;
					}
				}
				return sum + full;
			}
			if (held)
				return (
					sum +
					repairGridPlan(itemMoveFrame(rig, made), frames, preferTierOneRepair).reduce(
						(total, batch) => total + batch.gens,
						0
					)
				);
			return (
				sum +
				planGens(
					planAnchoredMove(rig, { ...made, standing, dressed: { [dir]: 'sha256:cost' } }, anim, [
						dir
					]),
					itemMoveFrame(rig, made)
				)
			);
		}, 0);
		return { gens, keptGens, checks };
	};
	const fitCache = new Map<string, ReturnType<typeof fitCost>>();
	const fit = (item: Item, index: number, dirs: DirectionName[]) => {
		if (!dirs.length) return noFit;
		const move = listed.includes(index) ? index : 'typical';
		const key = `${item.id}|${move}|${dirs.join()}`;
		let price = fitCache.get(key);
		if (!price) {
			price = fitCost(item, index, dirs);
			fitCache.set(key, price);
		}
		return price;
	};

	const itemRow = (index: number, sharedChecks?: Set<string>): ItemRow => {
		const saved = index < c.items.length ? c.items[index] : undefined;
		const item = saved?.item ?? genericItem;
		const coverage = inputs.coverage[index];
		const base = {
			id: saved?.id,
			name: saved?.item.name,
			held: saved?.held ?? false,
			covered: coveredCount(coverage, inputs.moves),
			inherited: saved?.inherited ?? false
		};
		if (free) return { ...base, remake: false, gens: 0, toGo: 0 };
		// Fitting a saved item to more moves needs its own standing design in every drawn direction.
		const canExtend =
			!saved || (!!extendable(original, item.id) && drawn.every((d) => !!item.dressed?.[d]));
		const typicalCovered =
			coveredIn(coverage, suggestedEnd, inputs.moves) -
			listed.filter((i) => i >= suggestedEnd && covers(coverage, i)).length;
		let gens = 0,
			toGo = 0;
		const checks = new Set<string>();
		const pendingFit = (item: Item, index: number, dirs: DirectionName[]) => {
			const price = fit(item, index, dirs);
			for (const hash of price.checks) checks.add(hash);
			return price;
		};
		for (const i of listed) {
			if (!covers(coverage, i)) continue;
			const move = saved && savedMoveAt(i);
			const done = !move
				? []
				: bundledArt && saved.inherited
					? drawn.filter((d) => seeded.includes(d))
					: drawn.filter((d) => seeded.includes(d) && hasCompleteCells(original, item, move.id, d));
			const rest = pendingFit(item, i, missing(done));
			gens += (done.length && !saved?.inherited ? fit(item, i, done).gens : 0) + rest.gens;
			toGo += rest.gens - rest.keptGens;
		}
		if (typicalCount > 0) {
			const each = fit(item, typicalIndex, drawn).gens * typicalCovered;
			gens += each;
			toGo += each;
		}
		const needsNewStandingView = drawn.some((dir) => !seeded.includes(dir) && !item.dressed?.[dir]);
		if (saved && !canExtend && (toGo > 0 || needsNewStandingView)) {
			checks.clear();
			// A new design gets the chroma key design() prices it with, so its fits can be skeleton posed like any new item.
			const fresh = {
				...item,
				id: `${item.id}#remake`,
				key: item.key ?? 'green',
				route: undefined,
				dressed: undefined
			};
			const remade =
				design(fresh) +
				listed
					.filter((i) => covers(coverage, i))
					.reduce((sum, i) => sum + pendingFit(fresh, i, drawn).gens, 0) +
				(typicalCount > 0 ? fit(fresh, typicalIndex, drawn).gens * typicalCovered : 0);
			// The old frames belong to the old design: the finished item is the remake alone.
			for (const hash of checks) sharedChecks?.add(hash);
			return { ...base, remake: true, gens: remade, toGo: remade };
		}
		const designGens = saved?.inherited ? 0 : design(item, !!saved);
		gens += designGens;
		if (!saved) toGo += designGens;
		for (const hash of checks) sharedChecks?.add(hash);
		return { ...base, remake: false, gens, toGo };
	};
	const addedItems = Math.max(0, inputs.items - c.items.length);
	const narrowed = Object.keys(inputs.coverage)
		.map(Number)
		.filter((i) => i >= c.items.length && i < inputs.items);
	const genericCount = addedItems - narrowed.length;
	const genericIndex = (() => {
		let i = c.items.length;
		while (inputs.coverage[i]) i++;
		return i;
	})();
	const sharedChecks = new Set<string>();
	const generic = genericCount > 0 ? itemRow(genericIndex, sharedChecks) : undefined;
	const itemsLine = sumLines([
		...Array.from({ length: Math.min(inputs.items, c.items.length) }, (_, i) =>
			itemRow(i, sharedChecks)
		),
		...narrowed.map((i) => itemRow(i, sharedChecks)),
		...(generic ? [{ gens: generic.gens * genericCount, toGo: generic.toGo * genericCount }] : [])
	]);

	// A drawn character PixelLab does not hold yet is registered once, by its first new template move.
	const registers =
		!free &&
		!c.registered &&
		c.setup.kind === 'draw' &&
		[...listed, ...(typicalCount > 0 ? [typicalIndex] : [])].some(
			(index) => !savedMoveAt(index) && !!moveTemplate(specAt(index))
		);
	const registration = registers ? STANDING_REGISTRATION_GENS : 0;
	// States: saved ones at their own route, added ones at the character's latest route. Managed States need the
	// registered Standing views (a saved managed State proves them); without them Pro edits the images instead.
	const addedRoute =
		c.addedState.route === 'managed' && c.addedState.assumed && !c.registered && !registers
			? 'pro'
			: c.addedState.route;
	const cellSize = { width: rig.cell.w, height: rig.cell.h };
	const stateGens = (route: StateRoute): number => {
		if (route === 'capture') return 0;
		if (route === 'riding') return ridingStateCost(drawn.length).maxGenerations;
		// The State sheet measures the parent's artwork; a drawn character's body size forecasts it.
		if (route === 'managed')
			return managedStateCost(
				cellSize,
				c.setup.kind === 'draw' ? c.setup.size * DRAWN_ART_RATIO : undefined
			).maxGenerations;
		const plan = planStateGeneration({
			model: route,
			cellSize,
			facingIds: drawn,
			...(route === 'pro-flash' ? { flashNativeShapes: FLASH_EDIT_SHAPES } : {})
		});
		if (plan.kind === 'ready' && plan.cost) return plan.cost.maxGenerations;
		// The live flow quotes each Pro Flash canvas before it generates; offline, the quote's size bands price it.
		if (plan.kind === 'ready' && plan.endpoint === '/edit-image-pro-flash')
			return plan.batches.reduce(
				(sum, batch) =>
					sum +
					proFlashImageGens(
						batch.transport === 'sheet'
							? Math.max(batch.canvas.width, batch.canvas.height)
							: Math.max(rig.cell.w, rig.cell.h)
					),
				0
			);
		return route === 'pro' ? 0 : stateGens('pro');
	};
	const addedStates = Math.max(0, inputs.states - c.states.length);
	const addedEach = free ? 0 : stateGens(addedRoute);
	const statesLine = sumLines([
		...c.states
			.slice(0, inputs.states)
			.map((route) => ({ gens: free ? 0 : stateGens(route), toGo: 0 })),
		{ gens: addedEach * addedStates, toGo: addedEach * addedStates }
	]);

	// Imported art has no planned setup expense. The Setup sheet prices that optional action from its exact inputs.
	const fromScratch =
		c.setup.kind === 'draw'
			? estimate({
					directions: inputs.directions,
					size: c.setup.size,
					model: c.setup.model,
					sideFacingAngle: rig.sideFacingAngle,
					reference: undefined
				}).maxGens
			: 0;
	const setupLine = free
		? { gens: 0, toGo: 0 }
		: c.kind === 'new'
			? { gens: fromScratch, toGo: fromScratch }
			: bundledArt
				? { gens: 0, toGo: 0 }
				: { gens: fromScratch, toGo: 0 };

	const times = (line: CostLine): CostLine => ({
		gens: line.gens * attempts,
		toGo: line.toGo * attempts
	});
	const [setup, moves, items, states] = [setupLine, movesLine, itemsLine, statesLine].map(times);
	const jointGens = sharedChecks.size * EST;
	items.gens += jointGens;
	items.toGo += jointGens;
	// A generated State gets its drawn facings' joints measured once it is saved, so gear can follow it (joint-follow.md);
	// riding States are posed on known joints. Measured once per saved State, so outside retries.
	const measured = (route: StateRoute) => !free && route !== 'capture' && route !== 'riding';
	const measuring = +(drawn.length * EST).toFixed(2);
	const addedMeasuring = measured(addedRoute) ? measuring * addedStates : 0;
	states.gens +=
		c.states.slice(0, inputs.states).filter(measured).length * measuring + addedMeasuring;
	states.toGo += addedMeasuring;
	// Registration is bought once; a retried move reuses it.
	moves.gens += registration;
	moves.toGo += registration;
	return {
		attempts,
		drawn,
		setup,
		moves,
		items,
		itemJointGens: jointGens,
		states: {
			...states,
			route: addedRoute,
			assumed: c.addedState.assumed
		},
		total: setup.gens + moves.gens + items.gens + states.gens,
		toGo: setup.toGo + moves.toGo + items.toGo + states.toGo,
		move: (index) => {
			const row = typicalRow && !listed.includes(index) ? typicalRow : moveRow(index);
			return { ...row, ...times(row) };
		},
		item: (index) => {
			const row =
				generic && index >= c.items.length && !inputs.coverage[index] ? generic : itemRow(index);
			return { ...row, ...times(row) };
		},
		frameChoices: (index) =>
			moveFrameCounts(specAt(index).animation?.model ?? 'skeleton-v3', rig.cell.w)
	};
}

// ---------- dollars ----------
/** The end cost: what was really spent plus the estimate of the work still to go. */
export const projectedUsd = (
	spent: RecordedCost,
	toGo: number,
	rate: Rate,
	price: 'low' | 'list' = 'list'
) => spentUsd(spent, rate) + usdOf(toGo, rate, price);

/** Full monthly allowances needed, at the same generation precision shown in Details. */
export const billingCyclesNeeded = (toGo: number, rate: Rate) =>
	Math.ceil(Math.round(toGo * 100) / (rate.generations * 100));

/** A first-attempt price of the work the character already has; what it really cost, retries included, is in Spent. */
export const currentGens = (r: Pick<CostResult, 'total' | 'toGo' | 'attempts'>) =>
	(r.total - r.toGo) / r.attempts;

// ---------- savings tips ----------
export type Tip =
	| { kind: 'mirror'; saving: number; inputs: CostInputs }
	| { kind: 'held'; item: number; moves: number[]; saving: number; inputs: CostInputs }
	| { kind: 'trim'; move: number; frames: number; saving: number; inputs: CostInputs };

/** Up to two quality-safe changes with a real saving in cents at this tier, largest first. Only work still to go can
 *  get cheaper: money already spent stays spent. */
export function savingTips(c: CostCharacter, inputs: CostInputs, rate: Rate): Tip[] {
	// Priced for every planned character before rounding, so a saving too small to show on one still counts on many.
	const cents = (next: CostInputs) =>
		Math.round(usdOf(characterCost(c, next, rate.tier === 1).toGo * next.characters, rate) * 100);
	const now = cents(inputs);
	const tips: Tip[] = [];
	const saving = (next: CostInputs) => (now - cents(next)) / 100;

	// Mirror each drawn western view whose eastern partner is drawn too.
	const mirrorable = inputs.directions.filter((d) => {
		const partner = mirrorPartner(d.id);
		return (
			d.id.includes('west') &&
			!d.mirrorOf &&
			!!partner &&
			inputs.directions.some((e) => e.id === partner && !e.mirrorOf)
		);
	});
	if (mirrorable.length) {
		const next = {
			...inputs,
			directions: inputs.directions.map((d) =>
				mirrorable.includes(d) ? { id: d.id, mirrorOf: mirrorPartner(d.id)! } : d
			)
		};
		tips.push({ kind: 'mirror', saving: saving(next), inputs: next });
	}

	// A held item back on the moves it was made for.
	c.items.slice(0, inputs.items).forEach((entry, index) => {
		if (!entry.held) return;
		const usual = c.moves
			.slice(0, inputs.moves)
			.flatMap((move, i) =>
				drawnOf(inputs.directions).some((d) => hasCompleteCells(c.manifest, entry.item, move.id, d))
					? [i]
					: []
			);
		const coverage = inputs.coverage[index];
		if (!usual.length || coveredCount(coverage, inputs.moves) <= usual.length) return;
		const next = {
			...inputs,
			coverage: { ...inputs.coverage, [index]: { all: false, except: usual } }
		};
		tips.push({ kind: 'held', item: index, moves: usual, saving: saving(next), inputs: next });
	});

	// Fewer frames on a move, kept at eight or more, where that crosses a price step.
	const result = characterCost(c, inputs, rate.tier === 1);
	for (let index = 0; index < Math.min(inputs.moves, c.moves.length + 7); index++) {
		const row = result.move(index);
		const shorter = result
			.frameChoices(index)
			.filter((frames) => frames >= 8 && frames < row.frames)
			.reverse();
		for (const frames of shorter) {
			const next = { ...inputs, frames: { ...inputs.frames, [index]: frames } };
			const s = saving(next);
			if (s > 0) {
				tips.push({ kind: 'trim', move: index, frames, saving: s, inputs: next });
				break;
			}
		}
	}
	return tips
		.filter((tip) => tip.saving > 0)
		.sort((a, b) => b.saving - a.saving)
		.slice(0, 2);
}
