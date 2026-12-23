import { categories, slotLabelMessage } from './slots.ts';
import { displayDirection } from './displayDirection.ts';
import { displayMove } from './displayMove.ts';
import { t, formatNumber } from 'whisper-i18n/svelte';
import { MODEL_NAMES } from './modelPickerOptions.ts';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { app, getKeyRevision } from '../lib/app.svelte.ts';
import { displayMessage, errorMessage } from '../lib/i18n.ts';
import { errorTranslation, LocalizedError, message, type Message } from '../lib/message.ts';
import { stableStringify } from '../lib/image/hash.ts';
import type { Img } from '../lib/image/png.ts';
import { cellImg, composeCell } from '../lib/compose/compose.ts';
import { deriveMaterials, randomVariants, recolor } from '../lib/dress/dress.ts';
import { hasStanding, savedLookArtwork } from '../lib/handmade/item.ts';
import { editGens, putItem, type StandingItemModel } from '../lib/items/items.ts';
import { requireSlot, slotLadder, SLOTS } from '../lib/items/slots.ts';
import { fitStandingDirection, standingFitMirrors } from '../lib/rig/directions.ts';
import { keepMirroredFacing } from '../lib/rig/mirror.ts';
import {
	cellHash,
	cellKey,
	DEFAULT_MOVE,
	matchesStanding,
	PORTRAIT_FACINGS
} from '../lib/rig/rig.ts';
import {
	assertItemVariantPlan,
	changedItemVariant,
	defaultItemVariantCount,
	itemVariantVersionInput,
	itemVariantChoices,
	itemVariantCounts,
	itemVariantFlashReason,
	itemVariantHandUnguided,
	planItemVariants,
	type ItemVariantInput,
	type ItemVariantPlan
} from '../lib/items/variations.ts';
import { opaqueBox } from '../lib/rig/normalize.ts';
import { shifted } from '../lib/rig/reframe.ts';
import {
	acceptItem,
	draftItemVariant,
	olderReference,
	oldReferencePlan,
	draftMinimumTier,
	evaluateItem,
	finishItemVariant as planFinish,
	hasStructuralFailure,
	incompleteCoverage,
	isClean,
	itemCallReceipt,
	itemVariantWork,
	runItem,
	standingItemVariantFinish,
	type Draft,
	type ItemResult,
	type RigCtx
} from '../lib/items/run.ts';
import * as db from '../lib/store/db.ts';
import {
	deletedEntry,
	quotaError,
	shopCandidateKey as candidateKey,
	type RecentlyDeleted
} from '../lib/store/recently-deleted.ts';
import {
	loadProject,
	loadProjectRecord,
	pngBlobs,
	type StoredProject
} from '../lib/store/project.ts';
import { newItemExportId } from '../lib/store/identity.ts';
import type {
	CellKey,
	DirectionName,
	Item,
	Material,
	Preset,
	Project
} from '../lib/store/manifest.ts';
import { accountTier } from '../lib/pixellab/plans.ts';
import { live as running, queue, type JobRec } from '../lib/pixellab/queue.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import {
	doc,
	duringCharacterEdit,
	generationPurchase,
	type ConnectionPurchase,
	isDemo,
	notifyLibraryChanged,
	openingProjectId,
	openNewItem,
	openProject,
	prepareArtworkStep,
	recordArtworkStep,
	refreshRecentlyDeleted,
	restoreDeleted,
	store,
	syncStoredProject,
	toast,
	ui,
	withKey
} from './state.svelte.ts';

export type ItemVariationInput = ItemVariantInput;
type Finish = { draft: Draft };
export type StoredVariationBatch = {
	directionSource?: Pick<StoredProject, 'manifest' | 'skeletons' | 'bodyFitting'>;
	/** Only in a Trash entry: the body these looks were on, so a restore can carry them over later edits. */
	trashedBody?: Pick<StoredProject, 'manifest' | 'skeletons' | 'bodyFitting' | 'character'>;
	id: string;
	input: Omit<ItemVariationInput, 'reference'>;
	plan: ItemVariantPlan;
	receiptId: string;
	/** A settled preview brought back from a Library backup. */
	savedSource?: JobRec;
	finishes: Record<string, Finish>;
	accepted: string[];
	acceptedArt?: string[];
	discarded?: string[];
	discardedArt?: string[];
	/** Only from a Library backup: looks whose paid finish was still running or had not been saved when the backup was
	 *  made, so finishing them here buys them again. */
	sentFinishes?: string[];
};
type Candidate = {
	id: string;
	name: string;
	image: Img | null;
	phase: 'preview' | 'finishing' | 'complete' | 'stopped';
	warning: boolean;
	discardable: boolean;
	extractionFacing?: DirectionName;
};
type BatchView = {
	originalPose?: true;
	id: string;
	receiptId: string;
	name: string;
	key: string;
	count: number;
	slot: string;
	status: 'generating' | 'ready' | 'stopped';
	trashable: boolean;
	version?: string;
	/** Why a finished set has no look to show. */
	reason?: Message;
	candidates: Candidate[];
};
export type Quote = {
	model: StandingItemModel;
	endpoint: ItemVariantPlan['endpoint'];
	gens: number;
	tier: number;
	key: string;
	count: number;
	size: { w: number; h: number };
	counts: readonly number[];
	hasReference: boolean;
	version: string;
};
type FinishOffer = {
	name: string;
	gens: number;
	frames: number;
	tier: number;
	signature: string;
	/** StoredVariationBatch.sentFinishes: part of the offer, so a quote made before the warning cannot start it. */
	sentBeforeBackup?: true;
};
type Preview = {
	fitted?: true;
	projectId: string;
	version?: string;
	project: Project;
	slot: string;
	item: string;
	clip: string;
	direction: DirectionName;
	/** The look's own pose, which `direction` may show mirrored. */
	requested: CellKey;
	cell: number;
	colors?: PreviewColors;
};
type PreviewColors = { materials: Material[]; variants: Preset['variants'] };
type Review = { draft: Draft; result: ItemResult };

const finishedScope = (id: string, index: number) => 'item-variation:' + id + ':' + index;
const tag = 'studio-item-variations';
const reviewKey = (projectId: string, id: string) => projectId + '/' + id;
const cache = new SvelteMap<string, BatchView[]>();
const reviews = new Map<string, Review>();
const activeFinishes = new Set<string>();
const admittingPreviews = new Set<string>();
const savingVariations = new SvelteSet<string>();
const draftChanges =
	!workspaceCopy && typeof BroadcastChannel !== 'undefined'
		? new BroadcastChannel('pixeldoll:item-drafts')
		: undefined;
const refreshSequences = new Map<string, number>();
let ledgerVersion = '';
let currentPreview = $state.raw<Preview | undefined>();
let comparisonExit = $state(0);
let emptyPreview = $state.raw<{ projectId: string; slot: string }>();
function previewVersion(ctx: RigCtx, slot: string) {
	if (
		ctx.rec.manifest.slots.some((entry) => entry.id === slot) ||
		SLOTS.some((entry) => entry.id === slot)
	)
		return itemVariantVersionInput(ctx.rec, slot);
}
function previewVersionMatches(ctx: RigCtx, slot: string, version: string) {
	return previewVersion(ctx, slot) === version;
}
export function itemVariationPreview() {
	const preview = currentPreview;
	if (!preview || preview.projectId !== doc.id) return;
	const ctx = currentContext();
	if (ctx && preview.version && previewVersionMatches(ctx, preview.slot, preview.version))
		return preview;
}

function tryingOn() {
	return ui.tab === 'wardrobe' && ui.tryOnCharacter === doc.id;
}

export function activeItemVariationComparison() {
	if (tryingOn()) return itemVariationPreview();
}

export function activeEmptyItemSlot() {
	if (tryingOn() && emptyPreview?.projectId === doc.id) return emptyPreview.slot;
}

export const itemVariationComparisonExit = () => comparisonExit;

export function endItemVariationComparison() {
	clearItemVariationPreview();
	comparisonExit++;
}

function nameCandidate(draft: Draft, batch: StoredVariationBatch, index: number) {
	if (batch.plan.count > 1) draft.spec.name = batch.input.name + ' ' + (index + 1);
	return draft;
}
const folderHasLocalWork = (batch: StoredVariationBatch) =>
	Array.from({ length: batch.plan.count }, (_, index) => candidateKey(batch.id, index)).some(
		(id) =>
			activeFinishes.has(reviewKey(batch.plan.rigId, id)) ||
			savingVariations.has(reviewKey(batch.plan.rigId, id))
	);
const folderReceipts = (batch: StoredVariationBatch) => [
	...(batch.savedSource ? [] : [batch.receiptId]),
	...Object.values(batch.finishes).flatMap(({ draft }) =>
		draft.calls.flatMap((call) => (call.savedResult ? [] : (call.recId ?? [])))
	)
];
const canTrashFolder = (batch: StoredVariationBatch, jobs: ReadonlyMap<string, JobRec>) =>
	!folderHasLocalWork(batch) && !folderReceipts(batch).some((id) => running(jobs.get(id)));
const removedCandidate = (batch: StoredVariationBatch, id: string) =>
	batch.accepted.includes(id) || batch.discarded?.includes(id);
const remainingCount = (batch: StoredVariationBatch) =>
	batch.plan.count - batch.accepted.length - (batch.discarded?.length ?? 0);
const removedArt = (batch: StoredVariationBatch, pixels: string) =>
	batch.acceptedArt?.includes(pixels) || batch.discardedArt?.includes(pixels);
const newSeed = () => (crypto.getRandomValues(new Uint32Array(1))[0] % 2_000_000) + 1;

function currentContext(): RigCtx | null {
	const project = store.project;
	const rec = store.exportRecord;
	return project && rec && rec.id === doc.id && !isDemo() ? { rec, project } : null;
}
function poseFrom(key: string) {
	const [clip, direction, cell] = key.split('/');
	return { clip, direction: direction as DirectionName, cell: Number(cell) };
}
/** Try on keeps the character's facing when it only mirrors the look's own one. */
export function tryOnFacing(direction: DirectionName) {
	const ctx = currentContext();
	return ctx ? keepMirroredFacing(ctx.rec.manifest.rig, direction, ui.dir) : direction;
}
function shownPose(key: CellKey) {
	const pose = poseFrom(key);
	return { ...pose, requested: key, direction: tryOnFacing(pose.direction) };
}

function uncheckedFitPose(project: Project, key: CellKey) {
	const { rig, items } = project.manifest;
	const body = items.find(({ id }) => id === rig.baseItem)?.layers[0];
	if (!body) return;
	const hasFrame = (clip: string, direction: DirectionName, cell: number) =>
		cellImg(project, body, clip, direction, cell)?.data.some((alpha, i) => i % 4 === 3 && alpha);
	const pose = poseFrom(key);
	if (
		rig.directions.some(({ id }) => id === pose.direction) &&
		hasFrame(pose.clip, pose.direction, pose.cell)
	)
		return pose;
	const south =
		rig.animations.find((clip) => clip.id === DEFAULT_MOVE && hasFrame(clip.id, 'south', 0)) ??
		rig.animations.find(
			(clip) =>
				matchesStanding(rig, clip, 'south', body.cells?.[clip.id]?.south?.[0]) &&
				hasFrame(clip.id, 'south', 0)
		);
	if (south) return { clip: south.id, direction: 'south' as const, cell: 0 };
	for (const direction of PORTRAIT_FACINGS) {
		if (!rig.directions.some((dir) => dir.id === direction && !dir.mirrorOf)) continue;
		for (const clip of rig.animations) {
			const frame = clip.frames.find(
				({ cell }) => cell >= 0 && cell < clip.cells && hasFrame(clip.id, direction, cell)
			);
			if (frame) return { clip: clip.id, direction, cell: frame.cell };
		}
	}
}

export function itemVariationEligible(slot: string) {
	const ctx = currentContext();
	if (!slot || !ctx) return false;
	return (['automatic', 'pro'] as const).some(
		(model) => itemVariantCounts(ctx, slot, false, model).length > 0
	);
}

export function itemVariationSlots() {
	const manifest = store.project?.manifest;
	return manifest ? categories(manifest).filter((slot) => itemVariationEligible(slot.key)) : [];
}

export function draftCount(count: number) {
	return t('itemDrafts.count', { count, n: formatNumber(count) });
}

/** The priced preview names the model and look count it resolves to, and the plan's standing view, even when the stage
 *  is turned. */
export function previewScope(quote: Quote) {
	return [
		quotedLooks(quote),
		displayDirection(poseFrom(quote.key).direction),
		t('itemDrafts.finishCost')
	];
}

/** Try on may mirror the look's original facing. */
export function lookPose(key: string, shown = false) {
	const { clip, direction, cell } = poseFrom(key);
	return t('moveSheet.frameLabel', {
		move: displayMove(clip, store.project?.manifest.rig.animations),
		direction: displayDirection(shown ? tryOnFacing(direction) : direction),
		number: formatNumber(cell + 1)
	});
}

export function itemVariationHandUnguided(slot: string) {
	const ctx = currentContext();
	return !!ctx && !!slot && itemVariantHandUnguided(ctx, slot);
}
/** Every look count a model can make in one request. Automatic's may name Pro as the model that runs. */
export function itemVariationChoices(
	slot: string,
	hasReference: boolean,
	model: StandingItemModel = 'automatic'
): Quote[] {
	const ctx = currentContext();
	if (!ctx || !slot) return [];
	const choices = itemVariantChoices(ctx, slot, hasReference, model, accountTier(app.balance));
	if (!choices.length) return [];
	const version = itemVariantVersionInput(ctx.rec, slot);
	return choices.map((quoted) => ({
		model: quoted.model,
		endpoint: quoted.endpoint,
		gens: quoted.gens,
		tier: quoted.minimumTier,
		key: quoted.cell,
		count: quoted.count,
		size: quoted.size,
		counts: quoted.counts,
		hasReference,
		version
	}));
}
/** The wanted look count, else the default for the account. */
export function pickItemVariation(choices: Quote[], count?: number): Quote | undefined {
	const preferred = defaultItemVariantCount(choices, accountTier(app.balance));
	return (
		choices.find((choice) => choice.count === count) ??
		choices.find((choice) => choice.count === preferred) ??
		// No count fits the account tier: keep the cheapest so the slider stays and the upgrade notice explains why.
		choices[0]
	);
}
export function itemVariationFlashReason(slot: string, hasReference: boolean) {
	const ctx = currentContext();
	return ctx && slot ? itemVariantFlashReason(ctx, slot, hasReference) : undefined;
}
export function itemVariationBatches() {
	return cache.get(doc.id) ?? [];
}
/** The activity scope of a look's finish requests, once it was finished. */
export const itemVariationScope = (candidateId: string) =>
	reviews.get(reviewKey(doc.id, candidateId))?.draft.activityScope;
export function itemVariationSaving(candidateId: string) {
	return savingVariations.has(reviewKey(doc.id, candidateId));
}
export function clearItemVariationPreview() {
	currentPreview = undefined;
	emptyPreview = undefined;
}

export function previewEmptyItemSlot(slot: string) {
	emptyPreview = { projectId: doc.id, slot };
}

export function itemVariationReviewPoses(candidateId: string) {
	return reviews.get(reviewKey(doc.id, candidateId))?.result.cells.map(({ key }) => key) ?? [];
}

export function savedLookExtraction(batchId: string, candidateId: string) {
	const ctx = currentContext();
	const batch = ctx && cache.get(doc.id)?.find(({ id }) => id === batchId);
	const candidate = batch?.candidates.find(({ id }) => id === candidateId);
	const facing = candidate?.extractionFacing;
	const review = facing && reviews.get(reviewKey(doc.id, candidateId))?.result.preview;
	if (
		!ctx ||
		!batch?.version ||
		!facing ||
		!review ||
		!previewVersionMatches(ctx, batch.slot, batch.version)
	)
		return;
	const preview = itemVariationPreview();
	const project = preview?.item === candidateId && !preview.fitted ? preview.project : review;
	const item = project.manifest.items.find(({ id }) => id === candidateId);
	if (item) return savedLookArtwork(project, item, facing);
}
export function itemVariationMaterials(candidateId: string): Material[] {
	const source = reviews.get(reviewKey(doc.id, candidateId))?.result.preview;
	const item = source?.manifest.items.find(({ id }) => id === candidateId);
	if (!source || !item) return [];
	const manifest = { ...source.manifest, items: [{ ...item }], materials: [] as Material[] };
	deriveMaterials({ manifest, images: source.images }, manifest.items);
	return manifest.materials;
}

export function randomItemVariationColors(
	candidateId: string,
	previous?: PreviewColors
): PreviewColors | undefined {
	const manifest = store.project?.manifest;
	if (!manifest) return;
	const materials = previous?.materials ?? itemVariationMaterials(candidateId);
	if (!materials.length) return;
	return {
		materials,
		variants: randomVariants(manifest, materials, Math.random, 1, previous?.variants)
	};
}

function colorPreview(project: Project, candidateId: string, colors?: PreviewColors): Project {
	const item = project.manifest.items.find(({ id }) => id === candidateId);
	if (!colors?.materials.length || !item) return project;
	const manifest = {
		...project.manifest,
		items: [{ ...item, materials: colors.materials.map(({ id }) => id) }],
		materials: colors.materials
	};
	// Keep source images by hash and carry the recolor only on the candidate's own layers.
	const { layerImages } = recolor({ manifest, images: project.images }, colors.variants);
	return { ...project, layerImages };
}

export function previewItemVariation(
	batchId: string,
	candidateId: string,
	key?: CellKey,
	colors?: PreviewColors
) {
	const batch = cache.get(doc.id)?.find((x) => x.id === batchId);
	const review = reviews.get(reviewKey(doc.id, candidateId));
	const ctx = currentContext();
	if (
		!ctx ||
		!batch?.version ||
		!batch.candidates.some((item) => item.id === candidateId) ||
		!review?.result.preview ||
		review.draft.rigId !== doc.id ||
		batch.originalPose ||
		!previewVersionMatches(ctx, batch.slot, batch.version)
	)
		return;
	emptyPreview = undefined;
	currentPreview = {
		projectId: doc.id,
		version: batch.version,
		project: colorPreview(review.result.preview, candidateId, colors),
		colors,
		slot: batch.slot,
		item: candidateId,
		...shownPose(
			key && review.result.cells.some((cell) => cell.key === key) ? key : (batch.key as CellKey)
		)
	};
}

type DirectionLookFit = Pick<
	NonNullable<Awaited<ReturnType<typeof fitStandingDirection>>>,
	'images'
> & {
	unchecked?: true;
	item: Item;
	projectId: string;
	version: string;
	cell: number;
	clip: string;
	direction: DirectionName;
	batchId: string;
	sourcePixels: Awaited<ReturnType<typeof cellHash>>;
};
export type { DirectionLookFit };

export async function directionFits(
	batchId: string,
	candidateId: string
): Promise<DirectionLookFit[]> {
	const ctx = currentContext();
	const batch = ctx?.rec.itemVariations?.[batchId];
	const review = ctx && reviews.get(reviewKey(ctx.rec.id, candidateId))?.result;
	const source = review?.preview;
	const item = source?.manifest.items.find(({ id }) => id === candidateId);
	if (!ctx || !batch?.directionSource || !review || !source || !item) return [];
	const { clip, direction, cell } = poseFrom(batch.plan.cell);
	const sourceFrame = sourceCell(review, batch);
	if (cell !== 0 || !sourceFrame) return [];
	const rig = ctx.rec.manifest.rig;
	const version = previewVersion(ctx, item.slot);
	if (!version) return [];
	const sourcePixels = await cellHash(sourceFrame.layer);
	const itemDetails = {
		id: candidateId,
		name: item.name,
		slot: item.slot,
		prompt: item.prompt,
		materials: item.materials,
		status: 'accepted',
		mirror: rig.directions.some(({ mirrorOf }) => mirrorOf) ? 'flip' : 'generate',
		baseHash: rig.baseHash,
		provenance: item.provenance
	} satisfies Omit<Item, 'layers'>;
	const fits = await Promise.all(
		rig.directions.map(async (view) => {
			const fit = await fitStandingDirection(source, item, direction, ctx.project, view, clip);
			if (!fit?.alignedOutline || !standingFitMirrors(ctx.project, clip, fit.authored, fit.layers))
				return;
			const fitted: Item = {
				...itemDetails,
				layers: fit.layers,
				...(fit.cut && { baseCut: { [clip]: { [fit.authored]: [fit.cut] } } }),
				coverage: [`${clip}/${fit.authored}/0`]
			};
			return {
				...fit,
				item: fitted,
				projectId: ctx.rec.id,
				version,
				clip,
				cell: 0,
				direction: view.id,
				batchId,
				sourcePixels
			};
		})
	);
	const mismatch = (fit: NonNullable<(typeof fits)[number]>) =>
		fit.alignment.different / fit.alignment.union;
	const ranked = fits
		.filter((fit) => fit !== undefined)
		.sort(
			(a, b) =>
				mismatch(a) - mismatch(b) ||
				Number(b.direction === direction) - Number(a.direction === direction)
		);
	const groups = new Map<DirectionName, DirectionLookFit>();
	// A mirrored facing and its authored source share the same saved coverage.
	for (const fit of ranked) if (!groups.has(fit.authored)) groups.set(fit.authored, fit);
	if (groups.size) return [...groups.values()];

	// Keep the generated layers at their original offsets when registration cannot be verified.
	const pose = uncheckedFitPose(ctx.project, batch.plan.cell);
	if (!pose) return [];
	const target = rig.animations.find(({ id }) => id === pose.clip);
	if (!target) return [];
	const images: DirectionLookFit['images'] = new Map();
	// Adjust frame may have resized or moved the body since: move the look the same way.
	const from = source.manifest.rig;
	const p = (rig.cell.w - from.cell.w) / 2;
	const dy = rig.pivot.y - from.pivot.y - p;
	const layers = await Promise.all(
		item.layers.map(async (layer) => {
			const original = cellImg(source, layer, clip, direction, cell);
			const artwork = original && (p || dy) ? shifted(original, p, dy).img : original;
			// Art the new frame leaves no pixel of would keep an invisible item.
			const hash = artwork && opaqueBox(artwork) ? await cellHash(artwork) : null;
			if (artwork && hash) images.set(hash, artwork);
			const cells = Array<NonNullable<typeof hash> | null>(target.cells).fill(null);
			cells[pose.cell] = hash;
			return {
				...layer,
				...(layer.cell && { cell: { w: layer.cell.w + 2 * p, h: layer.cell.h + 2 * p } }),
				...(layer.pivot && { pivot: { x: layer.pivot.x + p, y: layer.pivot.y + p + dy } }),
				cells: { [pose.clip]: { [pose.direction]: cells } }
			};
		})
	);
	if (!images.size) return [];
	return [
		{
			unchecked: true,
			projectId: ctx.rec.id,
			version,
			clip: pose.clip,
			direction: pose.direction,
			cell: pose.cell,
			batchId,
			sourcePixels,
			images,
			item: {
				...itemDetails,
				layers,
				coverage: [`${pose.clip}/${pose.direction}/${pose.cell}`]
			}
		}
	];
}

export function directionFitVersion(slot: string) {
	const ctx = currentContext();
	return ctx ? previewVersion(ctx, slot) : undefined;
}

export function currentDirectionFit(fit: DirectionLookFit) {
	return doc.id === fit.projectId && directionFitVersion(fit.item.slot) === fit.version;
}

export function previewDirectionFit(fit: DirectionLookFit, colors?: PreviewColors) {
	const ctx = currentContext();
	if (
		!ctx ||
		ctx.rec.id !== fit.projectId ||
		!previewVersionMatches(ctx, fit.item.slot, fit.version)
	)
		return;
	const manifest = structuredClone(ctx.project.manifest);
	putItem(manifest, fit.item, [...slotLadder(manifest.rig), requireSlot(manifest, fit.item.slot)]);
	emptyPreview = undefined;
	currentPreview = {
		fitted: true,
		projectId: ctx.rec.id,
		version: fit.version,
		slot: fit.item.slot,
		item: fit.item.id,
		...shownPose(cellKey(fit.clip, fit.direction, fit.cell) as CellKey),
		project: colorPreview(
			{ manifest, images: new Map([...ctx.project.images, ...fit.images]) },
			fit.item.id,
			colors
		)
	};
	return true;
}

export async function saveDirectionFit(fit: DirectionLookFit) {
	const ctx = currentContext();
	if (
		!ctx ||
		ctx.rec.id !== fit.projectId ||
		!previewVersionMatches(ctx, fit.item.slot, fit.version)
	)
		throw error();
	const { rec: before } = await loadProject(fit.projectId);
	if (
		!previewVersionMatches({ ...ctx, rec: before }, fit.item.slot, fit.version) ||
		before.manifest.items.some(({ id }) => id === fit.item.id)
	)
		throw error();
	const batch = before.itemVariations?.[fit.batchId];
	if (
		!batch?.directionSource ||
		removedCandidate(batch, fit.item.id) ||
		removedArt(batch, fit.sourcePixels)
	)
		throw error();
	const checked = new Map<string, Review>();
	const jobs = new Map(queue.snapshot().jobs.map((job) => [job.id, job]));
	const remaining = await readBatch({ ...ctx, rec: before }, batch, jobs, checked);
	const review = checked.get(fit.item.id);
	const source = review && sourceCell(review.result, batch);
	if (!source || (await cellHash(source.layer)) !== fit.sourcePixels) throw error();
	const after = structuredClone(before);
	consumeVariation(
		after,
		fit.batchId,
		fit.item.id,
		fit.sourcePixels,
		remaining.candidates.length === 1 ? stableStringify(batch) : undefined
	);
	const item = { ...fit.item, exportId: newItemExportId(after.manifest.items, fit.item) };
	putItem(after.manifest, item, [
		...slotLadder(after.manifest.rig),
		requireSlot(after.manifest, item.slot)
	]);
	after.savedAt = new Date().toISOString();
	const blobs = await pngBlobs(fit.images);
	const step = await prepareArtworkStep(
		{
			projectId: fit.projectId,
			label: message('itemDrafts.add'),
			before,
			after,
			action: 'restore'
		},
		blobs
	);
	await duringCharacterEdit(() => db.saveIdleCharacter(before, after, blobs, 'restore'));
	recordArtworkStep(fit.projectId, step);
	await refreshAfterSaving(fit.projectId);
	await refreshItemVariations(fit.projectId);
}

const error = changedItemVariant;
function assertPurchaseAccount(revision: number) {
	if (revision !== getKeyRevision() || !app.key || app.keyRejected)
		throw new LocalizedError(
			'The connection changed while checking. Try again.',
			'connectSheet.connectionChanged'
		);
}
async function paid(
	name: string,
	gens: number,
	tier: number,
	run: (revision: number) => Promise<void>,
	notes: Pick<ConnectionPurchase, 'includesReference' | 'scope' | 'detail' | 'warning'> = {}
) {
	const approved = app.key && !app.keyRejected ? getKeyRevision() : undefined;
	let pending: Promise<void> | undefined;
	// Run at once, its failure is the caller's to show; run later, after Connect, nobody else would.
	let later = false;
	withKey(
		() => {
			const revision = approved ?? getKeyRevision();
			pending = Promise.resolve().then(() => {
				assertPurchaseAccount(revision);
				return run(revision);
			});
			void pending.catch((cause) => {
				if (later) toast(errorMessage(cause), { tone: 'danger', error: cause });
			});
		},
		tier,
		{ ...generationPurchase(name, gens), ...notes }
	);
	if (!pending) {
		later = true;
		return false;
	}
	await pending;
	return true;
}
function replaceBatch(
	rec: StoredProject | undefined,
	batchId: string,
	fn: (batch: StoredVariationBatch) => void
) {
	const batch = rec?.itemVariations?.[batchId];
	if (!rec || !batch) throw error();
	fn(batch);
	return rec;
}
/** The model a quote resolves to and how many looks it makes, as Create and Connect name them. */
export const quotedLooks = ({ endpoint, count }: Pick<Quote, 'endpoint' | 'count'>) =>
	`${
		endpoint === '/inpaint-v3'
			? MODEL_NAMES.inpaintV3
			: endpoint === '/edit-image-pro-flash'
				? MODEL_NAMES.proFlash
				: MODEL_NAMES.pro
	} (${t('itemDrafts.count', { count, n: formatNumber(count) })})`;
export async function startItemVariations(
	input: ItemVariationInput,
	quote: Quote,
	onAdmitted?: (id: string) => void,
	onPreparing?: (preparing: boolean) => void,
	automation?: { activityScope: string; characterId: string; batchId: string }
) {
	const projectId = doc.id;
	if (automation && (automation.characterId !== projectId || openingProjectId())) throw error();
	const id = automation?.batchId ?? crypto.randomUUID();
	const seed = newSeed();
	const { reference, ...batchInput } = input;
	if (
		!input.name.trim() ||
		!input.prompt.trim() ||
		!itemVariationEligible(input.slot) ||
		input.count !== quote.count ||
		(input.model ?? 'automatic') !== quote.model ||
		!!reference !== quote.hasReference
	)
		throw error();
	return paid(
		input.name,
		quote.gens,
		quote.tier,
		async (revision) => {
			if (doc.id !== projectId || admittingPreviews.has(projectId)) throw error();
			admittingPreviews.add(projectId);
			onPreparing?.(true);
			try {
				const ctx = await loadProject(projectId);
				const { plan, request } = await planItemVariants(ctx, input, seed);
				if (
					plan.gens !== quote.gens ||
					plan.cell !== quote.key ||
					plan.minimumTier !== quote.tier ||
					plan.endpoint !== quote.endpoint
				)
					throw error();
				const version = itemVariantVersionInput(ctx.rec, input.slot);
				if (version !== quote.version) throw error();
				assertPurchaseAccount(revision);
				await queue.enqueue(request, {
					tag,
					label: input.name,
					minimumTier: plan.minimumTier,
					// An approved automation run bills under its receipt's paid scope, which the queue gates.
					activityScope: automation?.activityScope ?? id,
					projectAdmission: {
						projectId,
						admit(rec, _, record) {
							if (automation && (doc.id !== projectId || openingProjectId())) throw error();
							assertPurchaseAccount(revision);
							if (!rec || itemVariantVersionInput(rec, input.slot) !== version) throw error();
							rec.itemVariations ??= {};
							if (rec.itemVariations[id] || record.requestHash !== plan.requestHash) throw error();
							rec.itemVariations[id] = {
								id,
								input: batchInput,
								plan,
								receiptId: record.id,
								finishes: {},
								accepted: []
							};
							return rec;
						}
					}
				});
				await refreshItemVariations(projectId);
				onAdmitted?.(id);
			} finally {
				admittingPreviews.delete(projectId);
				onPreparing?.(false);
			}
		},
		{
			includesReference: !!reference,
			// The model and count are the detail's (quotedLooks), so the scope names only what the looks are of.
			scope: [
				displayMessage(slotLabelMessage(store.project?.manifest, input.slot)),
				displayDirection(poseFrom(quote.key).direction),
				t('itemDrafts.finishCost')
			].join(' · '),
			detail: quotedLooks(quote)
		}
	);
}

async function loadCandidate(ctx: RigCtx, batch: StoredVariationBatch, index: number, id: string) {
	const saved = batch.finishes[id]?.draft;
	const draft =
		saved ??
		(await draftItemVariant(ctx, batch.plan, batch.receiptId, index, id, batch.savedSource));
	return nameCandidate(draft, batch, index);
}

const sourceCell = (result: ItemResult, batch: StoredVariationBatch) =>
	result.cells.find(({ key, area }) => key === batch.plan.cell && area > 0);

/** Saved looks can be extracted on their original independently drawn Standing frame. */
function lookExtractionFacing(batch: StoredVariationBatch, project: Project, id: string) {
	const { clip, direction, cell } = poseFrom(batch.plan.cell);
	const { rig, items } = project.manifest;
	if (
		batch.directionSource ||
		clip !== DEFAULT_MOVE ||
		cell !== 0 ||
		!hasStanding(project.manifest) ||
		!rig.directions.some(({ id, mirrorOf }) => id === direction && !mirrorOf)
	)
		return;
	const item = items.find((item) => item.id === id);
	if (!item || item.baseCut?.[clip]?.[direction]?.[0]?.length) return;
	const front = item.layers.filter(({ role }) => role === 'fg').length;
	const back = item.layers.filter(({ role }) => role === 'bg').length;
	if (front !== 1 || back > 1 || item.layers.length !== front + back) return;
	if (item.layers.some((layer) => layer.cells?.[clip]?.[direction]?.[0])) return direction;
}

async function readBatch(
	ctx: RigCtx,
	batch: StoredVariationBatch,
	jobs: Map<string, JobRec>,
	seen = new Map<string, Review>()
): Promise<BatchView> {
	const originalPose = batch.directionSource ? true : undefined;
	const live = ctx.rec;
	// The live body's denied guides describe its new art, not the pose these looks were made on.
	if (batch.directionSource)
		ctx = await loadProjectRecord({ ...live, bodyFitting: undefined, ...batch.directionSource });
	const job = batch.savedSource ?? jobs.get(batch.receiptId);
	const status =
		!job || !running(job) ? (job?.state === 'done' ? 'ready' : 'stopped') : 'generating';
	const result: BatchView = {
		originalPose,
		id: batch.id,
		receiptId: batch.receiptId,
		name: batch.input.name,
		key: batch.plan.cell,
		count: remainingCount(batch),
		slot: batch.input.slot,
		status,
		trashable: canTrashFolder(batch, jobs),
		candidates: []
	};
	if (status !== 'ready') return result;
	if (oldReferencePlan(batch.plan))
		return { ...result, status: 'stopped', reason: olderReference().translation };
	await assertItemVariantPlan(ctx.rec, batch.plan);
	result.version = itemVariantVersionInput(ctx.rec, batch.input.slot);
	const { clip, direction, cell } = poseFrom(batch.plan.cell);
	const sourceArt = new Set(batch.acceptedArt);
	let reason: Message | undefined;
	for (let index = 0; index < batch.plan.count; index++) {
		const id = candidateKey(batch.id, index);
		if (removedCandidate(batch, id) || live.manifest.items.some((item) => item.id === id)) continue;
		const attempt = batch.finishes[id];
		try {
			const candidate = await loadCandidate(ctx, batch, index, id);
			const finish = standingItemVariantFinish(ctx, candidate);
			const draft = finish ?? candidate;
			const review = await evaluateItem(draft, ctx);
			const source = sourceCell(review, batch);
			if (!review.preview || !source) continue;
			const pixels = await cellHash(source.layer);
			if (batch.discardedArt?.includes(pixels)) continue;
			if (!attempt && sourceArt.has(pixels)) continue;
			sourceArt.add(pixels);
			const finishing =
				activeFinishes.has(reviewKey(ctx.rec.id, id)) ||
				!!attempt?.draft.calls.some((call) =>
					running(call.savedResult ?? jobs.get(call.recId ?? ''))
				);
			const complete =
				!!finish &&
				!finishing &&
				itemVariantWork(draft).every(
					(call) => (call.savedResult ?? jobs.get(call.recId ?? ''))?.state === 'done'
				) &&
				!hasStructuralFailure(review) &&
				!incompleteCoverage(draft, ctx.rec.manifest.rig, review);
			seen.set(id, { draft, result: review });
			result.candidates.push({
				id,
				name: draft.spec.name,
				extractionFacing: lookExtractionFacing(batch, review.preview, id),
				image:
					review.thumbnail ??
					composeCell(review.preview, { [batch.input.slot]: id }, clip, direction, cell),
				phase: originalPose
					? 'stopped'
					: complete
						? 'complete'
						: finishing
							? 'finishing'
							: finish && (!attempt || offerFor(finish, ctx, batch)?.gens)
								? 'preview'
								: 'stopped',
				warning: !isClean(review),
				discardable:
					!originalPose &&
					!activeFinishes.has(reviewKey(ctx.rec.id, id)) &&
					!savingVariations.has(reviewKey(ctx.rec.id, id)) &&
					!attempt?.draft.calls.some((call) =>
						running(call.savedResult ?? jobs.get(call.recId ?? ''))
					)
			});
		} catch (cause) {
			console.error('item draft candidate', cause);
			reason = errorTranslation(cause) ?? reason;
		}
	}
	if (!result.candidates.length) {
		result.status = 'stopped';
		result.reason = reason;
	}
	return result;
}
function publishViews(projectId: string, batches: BatchView[], seen: Map<string, Review>) {
	for (const [id, review] of reviews) if (review.draft.rigId === projectId) reviews.delete(id);
	for (const batch of batches) {
		for (const { id } of batch.candidates) {
			const review = seen.get(id);
			if (review) reviews.set(reviewKey(projectId, id), review);
		}
	}
	if (batches.length) cache.set(projectId, batches);
	else cache.delete(projectId);
	const preview = currentPreview;
	if (preview?.projectId !== projectId || !preview.item || preview.fitted) return;
	const batch = batches.find(({ candidates }) => candidates.some(({ id }) => id === preview.item));
	if (!batch) clearItemVariationPreview();
	else previewItemVariation(batch.id, preview.item, preview.requested, preview.colors);
}
export async function refreshItemVariations(projectId: string, known?: StoredProject) {
	if (!projectId || projectId.startsWith('fixture:')) return;
	// A newly loaded character with no cases already supplied the answer. Paid updates read storage directly.
	if (known && !Object.keys(known.itemVariations ?? {}).length && !cache.has(projectId)) return;
	const sequence = (refreshSequences.get(projectId) ?? 0) + 1;
	refreshSequences.set(projectId, sequence);
	const latest = () => refreshSequences.get(projectId) === sequence;
	try {
		const rec = await db.get<StoredProject>('projects', projectId);
		if (!rec) return;
		const batches = Object.values(rec.itemVariations ?? {});
		if (!batches.length) {
			if (latest()) publishViews(projectId, [], new Map());
			return;
		}
		const ctx = await loadProject(projectId);
		const jobs = new Map(queue.snapshot().jobs.map((job) => [job.id, job]));
		const seen = new Map<string, Review>();
		const results = await Promise.all(
			batches.map((batch) =>
				readBatch(ctx, batch, jobs, seen).catch((cause) => {
					console.error('item draft review', cause);
					return {
						id: batch.id,
						receiptId: batch.receiptId,
						name: batch.input.name,
						key: batch.plan.cell,
						count: remainingCount(batch),
						slot: batch.input.slot,
						status: 'stopped' as const,
						trashable: canTrashFolder(batch, jobs),
						candidates: []
					};
				})
			)
		);
		const published = await savePaidFinishes(ctx, results, seen);
		if (latest() && doc.id === projectId)
			publishViews(
				projectId,
				results.filter((batch) => batch.count),
				seen
			);
		if (published.length) {
			if (await refreshAfterSaving(projectId)) {
				for (const name of published)
					toast(message('itemDrafts.added', { name }), { tone: 'success' });
			}
		}
	} catch (cause) {
		if (doc.id === projectId && latest()) toast(errorMessage(cause), { tone: 'danger' });
	}
}

async function refreshAfterSaving(projectId: string) {
	if (doc.id !== projectId || openingProjectId()) {
		await syncStoredProject(projectId);
		return false;
	}
	await openProject(projectId, { quiet: true });
	return doc.id === projectId;
}

/** Finish approval covers publication. Recovery uses the same settled receipts after a reload. */
async function savePaidFinishes(ctx: RigCtx, results: BatchView[], seen: Map<string, Review>) {
	const published: string[] = [];
	for (const result of results) {
		const batch = ctx.rec.itemVariations?.[result.id];
		for (const candidate of result.candidates) {
			const id = candidate.id;
			const review = seen.get(id);
			if (
				!batch?.finishes[id] ||
				batch.finishes[id].draft.calls.slice(1).every((call) => !call.recId || call.savedResult) ||
				candidate.phase !== 'complete' ||
				activeFinishes.has(reviewKey(ctx.rec.id, id)) ||
				!review
			)
				continue;
			try {
				const saved = await saveVariation(ctx, batch, review, result.candidates.length === 1);
				if (!saved) continue;
				result.candidates = result.candidates.filter((entry) => entry.id !== id);
				result.count = result.candidates.length;
				published.push(candidate.name);
			} catch (cause) {
				// A write failure leaves the finished candidate available for a free manual save.
				console.error('item draft save', cause);
			}
		}
	}
	return published;
}
draftChanges?.addEventListener('message', (event: MessageEvent<unknown>) => {
	if (event.data === doc.id) void refreshItemVariations(doc.id);
});
export async function refreshShopAfterTrash(projectId: string) {
	draftChanges?.postMessage(projectId);
	notifyLibraryChanged();
	if (doc.id === projectId) await refreshItemVariations(projectId);
}
queue.subscribe((snapshot) => {
	const next = snapshot.jobs
		.filter((job) => job.tag === tag || job.activityScope?.startsWith('item-variation:'))
		.map((job) => job.id + '/' + job.state)
		.join('|');
	if (next === ledgerVersion) return;
	ledgerVersion = next;
	queueMicrotask(() => void refreshItemVariations(doc.id));
});

async function currentDraft(batchId: string, candidateId: string, projectId = doc.id) {
	const ctx = await loadProject(projectId);
	const batch = ctx.rec.itemVariations?.[batchId];
	const index = Number(candidateId.split('_').at(-1));
	if (
		!batch ||
		!Number.isInteger(index) ||
		index < 0 ||
		index >= batch.plan.count ||
		candidateId !== candidateKey(batchId, index) ||
		removedCandidate(batch, candidateId) ||
		ctx.rec.manifest.items.some((item) => item.id === candidateId)
	)
		throw error();
	const attempt = batch.finishes[candidateId];
	const draft = await loadCandidate(ctx, batch, index, candidateId);
	return { ctx, batch, draft, attempt };
}

/** The English of itemDrafts.finishSentBeforeBackup, for AI apps. */
export const FINISH_SENT_BEFORE_BACKUP =
	'This look’s finish was requested before its Library backup was made and may already be charged. Finishing it here buys it again.';
function offerFor(full: Draft, ctx: RigCtx, batch: StoredVariationBatch): FinishOffer | null {
	const jobs = new Map(queue.snapshot().jobs.map((job) => [job.id, job]));
	const work = itemVariantWork(full);
	if (
		full.calls.some((call) => running(jobs.get(call.recId ?? ''))) ||
		work.some((call) => call.recId && itemCallReceipt(call)?.state !== 'done')
	)
		return null;
	const missing = work.filter((call) => !call.recId);
	const { cell } = ctx.rec.manifest.rig;
	const pad = 2 * full.variation!.plan.pad;
	const gens = editGens({ w: cell.w + pad, h: cell.h + pad }) * missing.length;
	const frames = missing.reduce((n, call) => n + call.cells.length, 0);
	return {
		name: full.spec.name,
		gens,
		frames,
		tier: draftMinimumTier(full, ctx.rec.manifest.rig),
		...(batch.sentFinishes?.includes(full.spec.id) && { sentBeforeBackup: true as const }),
		signature: stableStringify([
			full.spec.id,
			full.variation,
			full.spec.anims,
			full.spec.clipDirs,
			itemVariantVersionInput(ctx.rec, full.spec.slot),
			full.calls.map((call) => [call.cells, call.seed, call.recId])
		])
	};
}
function evaluateSource(ctx: RigCtx, draft: Draft) {
	const sourceOnly = { ...draft, calls: draft.calls.slice(0, 1) };
	return evaluateItem(sourceOnly, ctx);
}
async function assertUsableSource(ctx: RigCtx, draft: Draft, batch: StoredVariationBatch) {
	const review = await evaluateSource(ctx, draft);
	const source = sourceCell(review, batch);
	if (hasStructuralFailure(review) || !source)
		throw new LocalizedError(
			'This variation has a missing or malformed frame.',
			'itemRoute.errors.variantOutput'
		);
	const pixels = await cellHash(source.layer);
	if (removedArt(batch, pixels)) throw error();
	return pixels;
}
export async function itemVariationFinishQuote(
	batchId: string,
	candidateId: string
): Promise<FinishOffer | null> {
	const { ctx, draft, batch } = await currentDraft(batchId, candidateId);
	if (activeFinishes.has(reviewKey(doc.id, candidateId))) return null;
	await assertUsableSource(ctx, draft, batch);
	const full = await planFinish(ctx, draft);
	return offerFor(full, ctx, batch);
}

export function openItemVariationFinish(batchId: string, candidateId: string, offer: FinishOffer) {
	const batch = cache.get(doc.id)?.find((entry) => entry.id === batchId);
	if (
		!batch?.candidates.some(
			(candidate) => candidate.id === candidateId && candidate.phase === 'preview'
		)
	)
		return;
	openNewItem(batch.slot, { variation: { batchId, candidateId, offer } });
}

export async function finishItemVariation(
	batchId: string,
	candidateId: string,
	offer: FinishOffer,
	onAdmitted?: () => void,
	automation?: { activityScope: string; characterId: string }
) {
	if (activeFinishes.has(reviewKey(doc.id, candidateId))) throw error();
	if (offer.gens === 0) {
		const current = await itemVariationFinishQuote(batchId, candidateId);
		if (stableStringify(current) !== stableStringify(offer)) throw error();
		await acceptItemVariation(batchId, candidateId);
		onAdmitted?.();
		return true;
	}
	const projectId = doc.id;
	if (automation && (automation.characterId !== projectId || openingProjectId())) throw error();
	return paid(
		offer.name,
		offer.gens,
		offer.tier,
		async (revision) => {
			if (doc.id !== projectId || activeFinishes.has(reviewKey(doc.id, candidateId))) throw error();
			activeFinishes.add(reviewKey(projectId, candidateId));
			try {
				const current = await currentDraft(batchId, candidateId);
				const pixels = await assertUsableSource(current.ctx, current.draft, current.batch);
				const planned = await planFinish(current.ctx, current.draft);
				if (
					stableStringify(offerFor(planned, current.ctx, current.batch)) !== stableStringify(offer)
				)
					throw error();
				assertPurchaseAccount(revision);
				const slot = planned.spec.slot;
				const version = itemVariantVersionInput(current.ctx.rec, slot);
				const activityId = current.batch.savedSource
					? reviewKey(projectId, candidateId)
					: candidateId;
				planned.activityScope = automation?.activityScope ?? 'item-variation:' + activityId;
				await db.update<StoredProject>('projects', projectId, (rec) =>
					replaceBatch(rec, batchId, (value) => {
						if (automation && (doc.id !== projectId || openingProjectId())) throw error();
						assertPurchaseAccount(revision);
						if (
							!rec ||
							itemVariantVersionInput(rec, slot) !== version ||
							removedCandidate(value, candidateId) ||
							removedArt(value, pixels)
						)
							throw error();
						if (stableStringify(value.finishes[candidateId]) !== stableStringify(current.attempt))
							throw error();
						value.finishes[candidateId] = { draft: planned };
					})
				);
				onAdmitted?.();
				const persist = () =>
					db
						.update<StoredProject>('projects', projectId, (rec) =>
							replaceBatch(rec, batchId, (value) => {
								const previous = value.finishes[candidateId];
								if (!previous || removedCandidate(value, candidateId)) throw error();
								value.finishes[candidateId] = {
									draft: {
										...planned,
										// A body edit saved after the last request finished may have refreshed its version.
										variation: previous.draft.variation,
										calls: planned.calls.map((call, index) => ({
											...call,
											recId: previous.draft.calls[index]?.recId ?? call.recId
										}))
									}
								};
							})
						)
						.then(() => {});
				await refreshItemVariations(projectId);
				await runItem(planned, current.ctx, {
					persist,
					admission: (index) => ({
						projectId,
						admit(rec, jobs, candidate) {
							return replaceBatch(rec, batchId, (value) => {
								const attempt = value.finishes[candidateId];
								const call = attempt?.draft.calls[index];
								const scope = automation?.activityScope ?? finishedScope(activityId, index);
								assertPurchaseAccount(revision);
								if (
									!rec ||
									itemVariantVersionInput(rec, slot) !== version ||
									removedCandidate(value, candidateId) ||
									removedArt(value, pixels) ||
									!call ||
									call.recId ||
									candidate.activityScope !== scope ||
									jobs.some(
										(job) =>
											job.activityScope === scope &&
											// Every call of an approved finish shares its paid scope, so identity is the request.
											(!automation || job.requestHash === candidate.requestHash)
									)
								)
									throw error();
								call.recId = candidate.id;
							});
						}
					})
				});
				await persist();
			} finally {
				activeFinishes.delete(reviewKey(projectId, candidateId));
				await refreshItemVariations(projectId);
			}
		},
		offer.sentBeforeBackup && { warning: message('itemDrafts.finishSentBeforeBackup') }
	);
}
async function moveShopToTrash(
	entry: RecentlyDeleted,
	change: (record: StoredProject | undefined) => StoredProject
) {
	try {
		await db.update<StoredProject>('projects', entry.projectId, change, [], () => ({
			key: entry.id,
			record: entry
		}));
	} catch (cause) {
		if ((cause as DOMException)?.name === 'QuotaExceededError') throw quotaError();
		throw cause;
	}
	await refreshShopAfterTrash(entry.projectId);
	await refreshRecentlyDeleted();
	toast(message('state.deletedNameFromThisDevice', { name: entry.name }), {
		duration: 10000,
		actionLabel: message('common.undo'),
		action: () => void restoreDeleted(entry.id)
	});
}

export const trashItemVariation = (batchId: string, candidateId: string) =>
	trashItemVariations(batchId, [candidateId]);

async function trashItemVariations(batchId: string, candidateIds: readonly string[]) {
	const prepared = await prepareTrashItemVariations(batchId, candidateIds);
	const entry = deletedEntry({
		kind: 'shop-draft',
		record: prepared.record,
		name: prepared.name,
		context: prepared.record.manifest.name,
		scope: {
			shopBatchId: batchId,
			shopCandidateIds: prepared.looks.ids,
			shopArt: prepared.looks.art
		}
	});
	await moveShopToTrash(entry, prepared.remove);
}

export async function prepareTrashItemVariations(batchId: string, candidateIds: readonly string[]) {
	const [candidateId] = candidateIds;
	const blocked = (id: string) =>
		activeFinishes.has(reviewKey(doc.id, id)) || savingVariations.has(reviewKey(doc.id, id));
	if (!candidateId || !currentContext() || candidateIds.some(blocked)) throw error();
	const { ctx, batch, draft } = await currentDraft(batchId, candidateId);
	const projectId = ctx.rec.id;
	const version = itemVariantVersionInput(ctx.rec, batch.input.slot);
	const snapshot = stableStringify(batch);
	const sourceJob = batch.savedSource ?? (await db.get<JobRec>('jobs', batch.receiptId));
	if (sourceJob?.state !== 'done') throw error();
	await assertItemVariantPlan(ctx.rec, batch.plan);
	const art = new Map<string, string>();
	let allAccountedFor = true;
	for (let index = 0; index < batch.plan.count; index++) {
		const id = candidateKey(batchId, index);
		if (removedCandidate(batch, id) || ctx.rec.manifest.items.some((item) => item.id === id))
			continue;
		try {
			const design = id === candidateId ? draft : await loadCandidate(ctx, batch, index, id);
			const source = sourceCell(await evaluateSource(ctx, design), batch);
			if (source) art.set(id, await cellHash(source.layer));
		} catch (cause) {
			if (candidateIds.includes(id)) throw cause;
			allAccountedFor = false;
			console.error('item draft discard source', cause);
		}
	}
	const pixels = new Set<string>();
	for (const id of candidateIds) {
		const hash = art.get(id);
		if (!hash) throw error();
		pixels.add(hash);
	}
	const discarded = [...art].filter(([, hash]) => pixels.has(hash)).map(([id]) => id);
	const possiblyAffected = Object.keys(batch.finishes).filter(
		(id) => discarded.includes(id) || !art.has(id)
	);
	const finishReceipts = possiblyAffected.flatMap((id) =>
		batch.finishes[id].draft.calls
			.slice(1)
			.flatMap((call) => (call.savedResult ? [] : (call.recId ?? [])))
	);
	const paidJobs = await Promise.all(finishReceipts.map((id) => db.get<JobRec>('jobs', id)));
	if (paidJobs.some((job) => !job || running(job))) throw error();
	return {
		record: ctx.rec,
		name: draft.spec.name,
		looks: { ids: discarded, art: [...pixels] },
		remove: (rec: StoredProject | undefined) =>
			replaceBatch(rec, batchId, (current) => {
				if (
					!rec ||
					doc.id !== projectId ||
					itemVariantVersionInput(rec, current.input.slot) !== version ||
					stableStringify(current) !== snapshot ||
					possiblyAffected.some(
						(id) =>
							activeFinishes.has(reviewKey(projectId, id)) ||
							savingVariations.has(reviewKey(projectId, id))
					) ||
					discarded.some(
						(id) =>
							activeFinishes.has(reviewKey(projectId, id)) ||
							savingVariations.has(reviewKey(projectId, id)) ||
							rec.manifest.items.some((item) => item.id === id)
					)
				)
					throw error();
				(current.discarded ??= []).push(...discarded);
				(current.discardedArt ??= []).push(...pixels);
				for (const id of discarded) delete current.finishes[id];
				// Duplicates of already consumed art can still occupy positions in the original paid grid.
				if (
					!remainingCount(current) ||
					(allAccountedFor &&
						Object.keys(current.finishes).length === 0 &&
						[...art.values()].every((hash) => removedArt(current, hash)))
				)
					delete rec.itemVariations![batchId];
			})
	};
}

export const trashItemVariationBatch = (batchId: string) => trashItemVariationBatches([batchId]);

export async function trashItemVariationBatches(batchIds: readonly string[]) {
	const projectId = doc.id;
	if (!batchIds.length || !currentContext()) throw error();
	const rec = await db.get<StoredProject>('projects', projectId);
	if (!rec) throw error();
	const snapshots = new Map<string, string>();
	for (const batchId of new Set(batchIds)) {
		const batch = rec.itemVariations?.[batchId];
		if (!batch) throw error();
		const jobs = await Promise.all(folderReceipts(batch).map((id) => db.get<JobRec>('jobs', id)));
		if (jobs.some(running) || folderHasLocalWork(batch)) throw error();
		snapshots.set(batchId, stableStringify(batch));
	}
	const entry = deletedEntry({
		kind: 'shop-folder',
		record: rec,
		name:
			snapshots.size === 1
				? rec.itemVariations![batchIds[0]].input.name
				: displayMessage(
						message('bulkEdit.folderCount', {
							count: snapshots.size,
							n: formatNumber(snapshots.size)
						})
					),
		context: rec.manifest.name,
		scope: { shopBatchIds: [...snapshots.keys()] }
	});
	await moveShopToTrash(entry, (current) => {
		for (const [batchId, snapshot] of snapshots)
			replaceBatch(current, batchId, (value) => {
				if (
					!current ||
					doc.id !== projectId ||
					stableStringify(value) !== snapshot ||
					folderHasLocalWork(value)
				)
					throw error();
				(current.shopTrashFolders ??= {})[batchId] = entry.id;
				delete current.itemVariations![batchId];
			});
		if (!current) throw error();
		return current;
	});
}

export async function acceptItemVariation(
	batchId: string,
	candidateId: string,
	beforeCommit?: () => void
) {
	const projectId = doc.id;
	if (!(await keepVariation(projectId, batchId, candidateId, beforeCommit))) return false;
	clearItemVariationPreview();
	await refreshKeptLooks(projectId, true);
	return true;
}

export const canBulkKeepLook = (candidate: BatchView['candidates'][number]) =>
	candidate.phase === 'complete' && !itemVariationSaving(candidate.id);

export async function keepItemVariations(looks: ReadonlyMap<string, string>) {
	const projectId = doc.id;
	const kept: string[] = [];
	const failures: unknown[] = [];
	for (const [candidateId, batchId] of looks) {
		try {
			if (!(await keepVariation(projectId, batchId, candidateId))) throw error();
			kept.push(candidateId);
		} catch (cause) {
			failures.push(
				cause instanceof LocalizedError &&
					cause.translation.key === 'itemRoute.errors.variantChanged'
					? new LocalizedError(
							'The selection changed. Review it and try again.',
							'bulkEdit.changed'
						)
					: cause
			);
		}
	}
	await refreshKeptLooks(projectId, kept.length > 0);
	return { kept, failures };
}

async function refreshKeptLooks(projectId: string, saved: boolean) {
	await refreshAfterSaving(projectId);
	await refreshItemVariations(projectId);
	if (saved) {
		draftChanges?.postMessage(projectId);
		notifyLibraryChanged(projectId);
	}
}

async function keepVariation(
	projectId: string,
	batchId: string,
	candidateId: string,
	beforeCommit?: () => void
) {
	const { ctx, batch, draft } = await currentDraft(batchId, candidateId, projectId);
	if (batch.directionSource || activeFinishes.has(reviewKey(projectId, candidateId))) throw error();
	const full = await planFinish(ctx, draft);
	// Re-price the candidate from storage. Bulk Keep must never admit a paid request.
	if (offerFor(full, ctx, batch)?.gens !== 0) throw error();
	const jobs = new Map(queue.snapshot().jobs.map((job) => [job.id, job]));
	const remaining = await readBatch(ctx, batch, jobs);
	const onlyCandidate =
		remaining.candidates.length === 1 && remaining.candidates[0].id === candidateId;
	const result = await evaluateItem(full, ctx);
	return saveVariation(ctx, batch, { draft: full, result }, onlyCandidate, beforeCommit);
}

function consumeVariation(
	rec: StoredProject | undefined,
	batchId: string,
	candidateId: string,
	pixels: string,
	lastCandidateSnapshot?: string
) {
	replaceBatch(rec, batchId, (current) => {
		if (removedCandidate(current, candidateId) || removedArt(current, pixels)) throw error();
		// A Restore may have brought back a sibling while this candidate was being saved.
		const stillLast =
			lastCandidateSnapshot !== undefined && lastCandidateSnapshot === stableStringify(current);
		current.accepted.push(candidateId);
		(current.acceptedArt ??= []).push(pixels);
		delete current.finishes[candidateId];
		if (!remainingCount(current) || (stillLast && Object.keys(current.finishes).length === 0))
			delete rec!.itemVariations![batchId];
	});
}

async function saveVariation(
	ctx: RigCtx,
	batch: StoredVariationBatch,
	{ draft, result }: Review,
	onlyCandidate: boolean,
	beforeCommit?: () => void
) {
	const candidateId = draft.spec.id;
	if (savingVariations.has(reviewKey(ctx.rec.id, candidateId))) return false;
	savingVariations.add(reviewKey(ctx.rec.id, candidateId));
	try {
		const pixels = await assertUsableSource(ctx, draft, batch);
		const lastCandidateSnapshot = onlyCandidate ? stableStringify(batch) : undefined;
		await acceptItem(draft, ctx, result, false, (rec) => {
			beforeCommit?.();
			consumeVariation(rec, batch.id, candidateId, pixels, lastCandidateSnapshot);
		});
		if (currentPreview?.projectId === ctx.rec.id && currentPreview.item === candidateId)
			clearItemVariationPreview();
		return true;
	} finally {
		savingVariations.delete(reviewKey(ctx.rec.id, candidateId));
	}
}
