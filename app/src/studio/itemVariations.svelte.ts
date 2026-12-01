import { SvelteMap } from 'svelte/reactivity';
import { app } from '../lib/app.svelte.ts';
import { errorMessage } from '../lib/i18n.ts';
import { matchesSearch } from '../lib/search/match.ts';
import { LocalizedError } from '../lib/message.ts';
import { sha256, stableStringify } from '../lib/image/hash.ts';
import type { Img } from '../lib/image/png.ts';
import { composeCell } from '../lib/compose/compose.ts';
import {
	changedItemVariant,
	itemVariantVersionInput,
	quoteItemVariants,
	planItemVariants,
	type ItemVariantPlan
} from '../lib/items/variations.ts';
import {
	acceptItem,
	draftItemVariant,
	draftMinimumTier,
	evaluateItem,
	finishItemVariant as planFinish,
	hasStructuralFailure,
	incompleteCoverage,
	isClean,
	runItem,
	type Draft,
	type ItemResult,
	type RigCtx
} from '../lib/items/run.ts';
import * as db from '../lib/store/db.ts';
import { loadProject, type StoredProject } from '../lib/store/project.ts';
import type { CellKey, DirectionName, Project } from '../lib/store/manifest.ts';
import { queue, type JobRec } from '../lib/pixellab/queue.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { displayMove } from './displayMove.ts';
import {
	doc,
	generationPurchase,
	isDemo,
	openProject,
	store,
	toast,
	withKey
} from './state.svelte.ts';

export type ItemVariationInput = { name: string; slot: string; prompt: string; count: number };
type Finish = { draft: Draft; active: boolean };
export type StoredVariationBatch = {
	id: string;
	input: ItemVariationInput;
	plan: ItemVariantPlan;
	receiptId: string;
	finishes: Record<string, Finish>;
	accepted: string[];
};
type Candidate = {
	id: string;
	name: string;
	image: Img | null;
	phase: 'preview' | 'finishing' | 'complete' | 'stopped';
	warning: boolean;
};
type BatchView = {
	id: string;
	name: string;
	key: string;
	count: number;
	slot: string;
	status: 'generating' | 'ready' | 'stopped';
	candidates: Candidate[];
};
type Quote = {
	gens: number;
	tier: number;
	key: string;
	counts: readonly number[];
	version: string;
};
type FinishOffer = { gens: number; frames: number; signature: string };
type Preview = {
	projectId: string;
	project: Project;
	slot: string;
	item?: string;
	clip: string;
	direction: DirectionName;
	cell: number;
};
type Review = { draft: Draft; result: ItemResult };

const finishedScope = (id: string, index: number) => 'item-variation:' + id + ':' + index;
const tag = 'studio-item-variations';
const cache = new SvelteMap<string, BatchView[]>();
const reviews = new Map<string, Review>();
const activeFinishes = new Set<string>();
let refreshSequence = 0;
let ledgerVersion = '';
let currentPreview = $state.raw<Preview | undefined>();
export const itemVariationPreview = () => currentPreview;

function nameCandidate(draft: Draft, batch: StoredVariationBatch, index: number) {
	if (batch.plan.count > 1) draft.spec.name = batch.input.name + ' ' + (index + 1);
	return draft;
}
const candidateKey = (batchId: string, index: number) =>
	'draft_' + batchId.replaceAll('-', '') + '_' + index;
const running = (record?: JobRec) =>
	!!record && ['queued', 'submitting', 'running'].includes(record.state);
const newSeed = () => (crypto.getRandomValues(new Uint32Array(1))[0] % 2_000_000) + 1;

function currentContext(): RigCtx | null {
	const project = store.project;
	const rec = store.exportRecord;
	return project && rec && rec.id === doc.id && !isDemo() && !workspaceCopy
		? { rec, project }
		: null;
}
function poseFrom(key: CellKey) {
	const [clip, direction, cell] = key.split('/');
	return { clip, direction: direction as DirectionName, cell: Number(cell) };
}
export function itemVariationEligible(slot: string) {
	const ctx = currentContext();
	return !!ctx && !!quoteItemVariants(ctx, slot);
}
export function itemVariationQuote(input: ItemVariationInput): Quote | null {
	const ctx = currentContext();
	const quoted = ctx && quoteItemVariants(ctx, input.slot, input.count);
	if (!quoted?.counts.includes(input.count)) return null;
	return {
		gens: quoted.gens,
		tier: quoted.minimumTier,
		key: quoted.cell,
		counts: quoted.counts,
		version: itemVariantVersionInput(ctx!.rec, input.slot)
	};
}
export function itemVariationBatches(slot: string, query = '', category = '') {
	return (cache.get(doc.id) ?? []).filter(
		(batch) =>
			batch.slot === slot &&
			(!query.trim() ||
				matchesSearch([category, batch.name, ...batch.candidates.map((item) => item.name)], query))
	);
}
export function clearItemVariationPreview() {
	currentPreview = undefined;
}
export function compareItemVariationOutfit() {
	if (currentPreview) currentPreview = { ...currentPreview, item: undefined };
}
export function itemVariationReviewPoses(candidateId: string) {
	return reviews.get(candidateId)?.result.cells.map(({ key }) => key) ?? [];
}
export function previewItemVariation(batchId: string, candidateId: string, key?: CellKey) {
	const batch = cache.get(doc.id)?.find((x) => x.id === batchId);
	const review = reviews.get(candidateId);
	if (!batch || !review?.result.preview || review.draft.rigId !== doc.id) return;
	currentPreview = {
		projectId: doc.id,
		project: review.result.preview,
		slot: batch.slot,
		item: candidateId,
		...poseFrom(
			key && review.result.cells.some((cell) => cell.key === key) ? key : (batch.key as CellKey)
		)
	};
}
export function itemVariationPoseLabel(key: string) {
	const { clip } = poseFrom(key as CellKey);
	return displayMove(clip, store.project?.manifest.rig.animations ?? []);
}

const error = changedItemVariant;
async function paid(name: string, gens: number, tier: number, run: () => Promise<void>) {
	let pending: Promise<void> | undefined;
	withKey(
		() => {
			pending = run();
			void pending.catch((cause) => toast(errorMessage(cause), { tone: 'danger' }));
		},
		tier,
		generationPurchase(name, gens)
	);
	if (!pending) return false;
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
export async function startItemVariations(input: ItemVariationInput, quote: Quote) {
	const projectId = doc.id;
	const id = crypto.randomUUID();
	const seed = newSeed();
	if (!input.name.trim() || !input.prompt.trim() || !itemVariationEligible(input.slot))
		throw error();
	return paid(input.name, quote.gens, quote.tier, async () => {
		if (doc.id !== projectId) throw error();
		const ctx = await loadProject(projectId);
		const { plan, request } = await planItemVariants(ctx, input, seed);
		if (plan.gens !== quote.gens || plan.cell !== quote.key || plan.minimumTier !== quote.tier)
			throw error();
		const version = itemVariantVersionInput(ctx.rec, input.slot);
		if (version !== quote.version) throw error();
		await queue.enqueue(request, {
			tag,
			label: input.name,
			minimumTier: plan.minimumTier,
			activityScope: id,
			projectAdmission: {
				projectId,
				admit(rec, _, record) {
					if (!rec || itemVariantVersionInput(rec, input.slot) !== version) throw error();
					rec.itemVariations ??= {};
					if (rec.itemVariations[id] || record.requestHash !== plan.requestHash) throw error();
					rec.itemVariations[id] = {
						id,
						input,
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
	});
}

async function readBatch(
	ctx: RigCtx,
	batch: StoredVariationBatch,
	jobs: Map<string, JobRec>
): Promise<BatchView> {
	const job = jobs.get(batch.receiptId);
	const status =
		!job || !running(job) ? (job?.state === 'done' ? 'ready' : 'stopped') : 'generating';
	const result: BatchView = {
		id: batch.id,
		name: batch.input.name,
		key: batch.plan.cell,
		count: batch.plan.count - batch.accepted.length,
		slot: batch.input.slot,
		status,
		candidates: []
	};
	if (status !== 'ready') return result;
	const { clip, direction, cell } = poseFrom(batch.plan.cell);
	const sourceArt = new Set<string>();
	for (let index = 0; index < batch.plan.count; index++) {
		const id = candidateKey(batch.id, index);
		if (batch.accepted.includes(id) || ctx.rec.manifest.items.some((item) => item.id === id))
			continue;
		const attempt = batch.finishes[id];
		try {
			const draft =
				attempt?.draft ?? (await draftItemVariant(ctx, batch.plan, batch.receiptId, index, id));
			nameCandidate(draft, batch, index);
			const review = await evaluateItem(draft, ctx);
			const source = review.cells.find(({ key, area }) => key === batch.plan.cell && area > 0);
			if (!review.preview || !source) continue;
			const pixels = await sha256(new Uint8Array(source.layer.data));
			if (!attempt && sourceArt.has(pixels)) continue;
			sourceArt.add(pixels);
			const complete =
				draft.calls.every((call) => call.recId && jobs.get(call.recId)?.state === 'done') &&
				!hasStructuralFailure(review) &&
				!incompleteCoverage(draft, ctx.rec.manifest.rig, review) &&
				(!attempt ? batch.plan.finishGens === 0 : true);
			reviews.set(id, { draft, result: review });
			result.candidates.push({
				id,
				name: draft.spec.name,
				image:
					review.thumbnail ??
					composeCell(review.preview, { [batch.input.slot]: id }, clip, direction, cell),
				phase: complete
					? 'complete'
					: attempt
						? activeFinishes.has(id) ||
							attempt.draft.calls.some((call) => running(jobs.get(call.recId ?? '')))
							? 'finishing'
							: offerFor(draft, ctx)?.gens
								? 'preview'
								: 'stopped'
						: 'preview',
				warning: !isClean(review)
			});
		} catch (cause) {
			console.error('item draft candidate', cause);
		}
	}
	if (!result.candidates.length) result.status = 'stopped';
	return result;
}
export async function refreshItemVariations(projectId: string) {
	const sequence = ++refreshSequence;
	if (!projectId || projectId.startsWith('fixture:') || workspaceCopy) return;
	try {
		const rec = await db.get<StoredProject>('projects', projectId);
		if (!rec) return;
		const batches = Object.values(rec.itemVariations ?? {});
		if (!batches.length) {
			if (sequence === refreshSequence) cache.delete(projectId);
			return;
		}
		const ctx = await loadProject(projectId);
		const jobs = new Map(queue.snapshot().jobs.map((job) => [job.id, job]));
		const results = await Promise.all(
			batches.map((batch) =>
				readBatch(ctx, batch, jobs).catch((cause) => {
					console.error('item draft review', cause);
					return {
						id: batch.id,
						name: batch.input.name,
						key: batch.plan.cell,
						count: batch.plan.count - batch.accepted.length,
						slot: batch.input.slot,
						status: 'stopped' as const,
						candidates: []
					};
				})
			)
		);
		if (sequence === refreshSequence && doc.id === projectId)
			cache.set(
				projectId,
				results.filter((batch) => batch.count)
			);
	} catch (cause) {
		if (doc.id === projectId && sequence === refreshSequence)
			toast(errorMessage(cause), { tone: 'danger' });
	}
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

async function currentDraft(batchId: string, candidateId: string) {
	const ctx = await loadProject(doc.id);
	const batch = ctx.rec.itemVariations?.[batchId];
	const index = Number(candidateId.split('_').at(-1));
	if (
		!batch ||
		candidateId !== candidateKey(batchId, index) ||
		batch.accepted.includes(candidateId) ||
		ctx.rec.manifest.items.some((item) => item.id === candidateId)
	)
		throw error();
	const attempt = batch.finishes[candidateId];
	const draft =
		attempt?.draft ??
		(await draftItemVariant(ctx, batch.plan, batch.receiptId, index, candidateId));
	return { ctx, batch, draft: nameCandidate(draft, batch, index), attempt };
}

function offerFor(full: Draft, ctx: RigCtx): FinishOffer | null {
	const jobs = new Map(queue.snapshot().jobs.map((job) => [job.id, job.state]));
	const work = full.calls.slice(1);
	if (work.some((call) => call.recId && jobs.get(call.recId) !== 'done')) return null;
	const missing = work.filter((call) => !call.recId);
	const plan = full.variation!.plan;
	const gens = missing.length
		? Math.round(plan.finishGens / plan.batches.length) * missing.length
		: 0;
	const frames = missing.reduce((n, call) => n + call.cells.length, 0);
	return {
		gens,
		frames,
		signature: stableStringify([
			full.spec.id,
			full.variation,
			itemVariantVersionInput(ctx.rec, full.spec.slot),
			work.map((call) => [call.cells, call.recId])
		])
	};
}
async function assertUsableSource(ctx: RigCtx, draft: Draft) {
	const sourceOnly = { ...draft, calls: draft.calls.slice(0, 1) };
	const review = await evaluateItem(sourceOnly, ctx);
	if (
		hasStructuralFailure(review) ||
		!review.cells.some(({ key, area }) => key === draft.variation?.plan.cell && area > 0)
	)
		throw new LocalizedError(
			'This variation has a missing or malformed frame.',
			'itemRoute.errors.variantOutput'
		);
}
export async function itemVariationFinishQuote(
	batchId: string,
	candidateId: string
): Promise<FinishOffer | null> {
	const { ctx, draft } = await currentDraft(batchId, candidateId);
	if (activeFinishes.has(candidateId)) return null;
	await assertUsableSource(ctx, draft);
	const full = await planFinish(ctx, draft);
	return offerFor(full, ctx);
}
export async function finishItemVariation(
	batchId: string,
	candidateId: string,
	offer: FinishOffer
) {
	const { ctx, draft } = await currentDraft(batchId, candidateId);
	if (!offer.gens || activeFinishes.has(candidateId)) throw error();
	const quoted = await planFinish(ctx, draft);
	if (stableStringify(offerFor(quoted, ctx)) !== stableStringify(offer)) throw error();
	const projectId = ctx.rec.id;
	return paid(
		draft.spec.name,
		offer.gens,
		draftMinimumTier(quoted, ctx.rec.manifest.rig),
		async () => {
			if (doc.id !== projectId || activeFinishes.has(candidateId)) throw error();
			const credential = app.key;
			const current = await currentDraft(batchId, candidateId);
			await assertUsableSource(current.ctx, current.draft);
			const planned = await planFinish(current.ctx, current.draft);
			if (stableStringify(offerFor(planned, current.ctx)) !== stableStringify(offer)) throw error();
			const version = itemVariantVersionInput(current.ctx.rec, draft.spec.slot);
			planned.activityScope = 'item-variation:' + candidateId;
			activeFinishes.add(candidateId);
			try {
				await db.update<StoredProject>('projects', projectId, (rec) =>
					replaceBatch(rec, batchId, (value) => {
						if (
							!rec ||
							itemVariantVersionInput(rec, draft.spec.slot) !== version ||
							value.accepted.includes(candidateId)
						)
							throw error();
						const priorCalls = value.finishes[candidateId]?.draft.calls;
						if (priorCalls && priorCalls.some((call, i) => call.recId !== planned.calls[i]?.recId))
							throw error();
						value.finishes[candidateId] = { draft: planned, active: true };
					})
				);
				const persist = () =>
					db
						.update<StoredProject>('projects', projectId, (rec) =>
							replaceBatch(rec, batchId, (value) => {
								const previous = value.finishes[candidateId];
								if (!previous) throw error();
								value.finishes[candidateId] = {
									active: activeFinishes.has(candidateId),
									draft: {
										...planned,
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
								const scope = finishedScope(candidateId, index);
								if (
									!rec ||
									itemVariantVersionInput(rec, draft.spec.slot) !== version ||
									credential !== app.key ||
									!credential ||
									!call ||
									call.recId ||
									candidate.activityScope !== scope ||
									jobs.some((job) => job.activityScope === scope)
								)
									throw error();
								call.recId = candidate.id;
							});
						}
					})
				});
				activeFinishes.delete(candidateId);
				await persist();
			} finally {
				activeFinishes.delete(candidateId);
				await refreshItemVariations(projectId);
			}
		}
	);
}
export async function acceptItemVariation(batchId: string, candidateId: string) {
	const { ctx, batch, draft, attempt } = await currentDraft(batchId, candidateId);
	if (activeFinishes.has(candidateId)) throw error();
	const full = await planFinish(ctx, draft);
	if (
		(!attempt && full.calls.length !== draft.calls.length) ||
		full.calls.some((call) => !call.recId)
	)
		throw error();
	const jobs = new Map(queue.snapshot().jobs.map((job) => [job.id, job]));
	const remaining = await readBatch(ctx, batch, jobs);
	const onlyCandidate =
		remaining.candidates.length === 1 && remaining.candidates[0].id === candidateId;
	const result = await evaluateItem(full, ctx);
	await acceptItem(full, ctx, result, false, (rec) => {
		replaceBatch(rec, batchId, (current) => {
			if (current.accepted.includes(candidateId)) throw error();
			current.accepted.push(candidateId);
			delete current.finishes[candidateId];
			if (
				current.accepted.length >= current.plan.count ||
				(onlyCandidate && Object.keys(current.finishes).length === 0)
			)
				delete rec.itemVariations![batchId];
		});
	});
	clearItemVariationPreview();
	if (doc.id === ctx.rec.id) await openProject(ctx.rec.id, { quiet: true });
	await refreshItemVariations(ctx.rec.id);
}
