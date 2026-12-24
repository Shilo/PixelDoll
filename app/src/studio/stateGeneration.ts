import { flipSkeleton } from '../lib/rig/skeleton.ts';
import { ridingStateJoints, ridingStatePlan } from './ridingStatePlan.ts';
import { app, getKeyRevision, refreshBalance } from '../lib/app.svelte.ts';
import { sha256, stableStringify } from '../lib/image/hash.ts';
import { base64ToBytes, bytesToBase64, decodePng, type Img } from '../lib/image/png.ts';
import type { ImageReference } from '../lib/image/reference.ts';
import { LocalizedError, message, type Message } from '../lib/message.ts';
import { api, API_BASE, ApiError } from '../lib/pixellab/client.ts';
import { planRestriction, localizedPlanRestriction } from '../lib/pixellab/plans.ts';
import {
	managedStateSubmitChildId,
	queue,
	requestIdentity,
	type JobRec
} from '../lib/pixellab/queue.ts';
import { stateBatchScope } from '../lib/pixellab/activity.ts';
import { routes, type Req, type Size } from '../lib/pixellab/routes.ts';
import { regionMarker } from '../lib/dress/regions.ts';
import { stateColorMatcher } from '../lib/dress/stateColors.ts';
import { opaqueBox } from '../lib/rig/normalize.ts';
import {
	DEFAULT_MOVE,
	baseHashOf,
	cellHash,
	humanoidBody,
	storedCellHashes,
	type DirectionName,
	type Rig,
	type RigAnimation
} from '../lib/rig/rig.ts';
import * as db from '../lib/store/db.ts';
import { assignNewClipExportId } from '../lib/store/identity.ts';
import { withoutPlay } from '../lib/store/playChoices.ts';
import {
	keptStateReceiptKey,
	loadProject,
	type KeptStateReceipt,
	type StoredProject
} from '../lib/store/project.ts';
import { workspaceCopy } from '../lib/store/workspace-mode.ts';
import { cellBlob, imagesOf, provOf, run } from './create.ts';
import { characterLooks } from './appearanceDescription.ts';
import { pendingStateName, stateCaptureNameIssue } from './moveActions.svelte.ts';
import { fromApi, stateClipName } from '../lib/rig/poses.ts';
import { moveLabel } from './model.ts';
import { withClipWriteLock } from './clipName.ts';
import { applyStandingItemJoints, measureItemJoints, quoteItemJoints } from './itemJointFit.ts';
import {
	assertSetupIdle,
	doc,
	flushSave,
	openProject,
	syncStoredProject,
	toast,
	ui,
	withPaidStateOwnership
} from './state.svelte.ts';
import {
	attemptBatchScope,
	attemptLive,
	claimStateBatch,
	stateAttempts,
	stateContinuationBatches,
	stateRecoveryRecords,
	stateReviewBatches,
	stateReviewReceipts
} from './stateRecovery.ts';
import { groundToSource } from './stateGrounding.ts';
import { measureNewStateJoints } from './stateJointFit.ts';
import { EST } from './movePricing.ts';
import {
	artworkSide,
	customShapes,
	localStateCost,
	managedStateCost,
	planStateGeneration,
	ridingStateCost,
	type StateGenerationCost,
	type StateGenerationModel
} from './stateGenerationPlan.ts';
import {
	managedStateInventory,
	stateGenerationSource,
	stateSourceFits,
	verifyManagedStateParent,
	type ManagedStateDetail,
	type StateSourceFrame
} from './stateGenerationSource.ts';
import {
	decodeStateBatch,
	stateRequests,
	type ReadyStatePlan
} from './stateGenerationTransport.ts';

export interface StateAttempt {
	token: string;
	id: string;
	/** The instructions sent, shown again while the result is reviewed. */
	description?: string;
	source: StateSourceFrame;
	sourceVersion: string;
	/** Made from the Riding pose idea, so the review checks it as a riding stance. */
	riding?: boolean;
	plan: ReadyStatePlan & { cost: StateGenerationCost };
	/** Approved in the shown price: measuring the saved State's joints so gear can follow it, with the approving account. */
	measureJoints?: ApprovedMeasuring;
	/** The AI app's paid activity its requests are billed to, so the app's approval fences the purchase. */
	scope?: string;
	/** Each batch's request hash when an AI app bought the attempt in several requests: they share its paid scope, and a
	 *  continuation sends under its own, so recovery knows each batch by its request (attemptBatchRecords). */
	batchHashes?: string[];
	continuation?: {
		model: StateGenerationModel;
		description: string;
		seed: number;
		credential: string;
		unqueued: number[];
		parentId?: string;
		parentLooks?: string;
		reference?: { hash: string; width: number; height: number };
	};
}

export interface StateContinuationQuote {
	projectId: string;
	token: string;
	keyRevision: number;
	missing: number[];
	keptViews: number;
	remainingViews: number;
	/** Views whose request ended without artwork that can be used here. They are never bought again. */
	lostViews: DirectionName[];
	cost: StateGenerationCost;
}

export interface PreparedState {
	projectId: string;
	id: string;
	source: StateSourceFrame;
	description: string;
	model: StateGenerationModel;
	guided?: boolean;
	guideBinding?: string;
	reference?: ImageReference;
	sourceVersion: string;
	keyRevision: number;
	plan?: StateAttempt['plan'];
	cost: StateGenerationCost;
	jointFit?: { quote: Awaited<ReturnType<typeof quoteItemJoints>>; directions: DirectionName[] };
	/** Generations included in `cost` to measure the new State's joints once it is saved (joint-follow.md). */
	measureJoints?: number;
	/** Priced without measuring the saved State's joints: an AI app buys that as its own priced step. */
	unmeasured?: true;
	/** See StateAttempt.scope. */
	scope?: string;
	parentName?: string;
}

export interface StateReview {
	projectId: string;
	id: string;
	description?: string;
	riding?: boolean;
	source: StateSourceFrame;
	token: string;
	sourceVersion: string;
	endpoint: ReadyStatePlan['endpoint'];
	views: { direction: DirectionName; image: Img }[];
	/** Drawn facings PixelLab returned blank, failed or unreadable: the State is saved without them and their mirrors. */
	missing: DirectionName[];
	/** Of `missing`: facings whose download failed, which may still come back on Try again. */
	unfetched: DirectionName[];
	/** Of `missing`: facings of a batch canceled before it was made. */
	canceled: DirectionName[];
	/** Of `missing`: facings of batches never sent because an earlier batch stopped the run; a continuation can buy them. */
	unmade: DirectionName[];
	/** The batch receipts this review was read from (stateReviewReceipts), checked again before saving without `unmade`. */
	receipts?: string;
	/** As returned, for facings that came back off the source's ground and were moved onto it in `views`. */
	ungrounded: Partial<Record<DirectionName, Img>>;
	provenance: ReturnType<typeof provOf>[];
	childId?: string;
	measureJoints?: ApprovedMeasuring;
}

/** The review with each regrounded facing placed as PixelLab drew it, e.g. for a jump. */
export function asDrawn(review: StateReview): StateReview {
	return {
		...review,
		views: review.views.map((view) => ({
			...view,
			image: review.ungrounded[view.direction] ?? view.image
		}))
	};
}

/** Whether saving now gives up views that could still be fetched or made. */
export const savesWithoutViews = (review: StateReview) =>
	review.unfetched.length > 0 || review.canceled.length > 0 || review.unmade.length > 0;

type StateErrorKey =
	Extract<Message['key'], `stateGeneration.${string}`> extends `stateGeneration.${infer Key}`
		? Key
		: never;
const error = (text: string, key: StateErrorKey) =>
	new LocalizedError(text, `stateGeneration.${key}`);
const changed = () =>
	error('The source or quote changed. Review a new quote before generating.', 'changed');
const missing = () =>
	error('The source frame needs saved artwork in every drawn direction.', 'sourceUnavailable');
const invalidResult = () =>
	error('PixelLab did not return all expected views at the planned size.', 'invalidResult');
/** The views exist at PixelLab, so unlike an invalid result they may still arrive. */
const undownloaded = () =>
	error(
		'The finished views could not be downloaded. Check your connection, then try again.',
		'undownloaded'
	);
// Attempts saved before States recorded their source frame can only be discarded.
const outdated = () =>
	error(
		'This unfinished State was started by an older version of PixelDoll. Discard it to start again.',
		'outdated'
	);
const unfinished = () =>
	error(
		'This attempt has unfinished or unavailable results. Check Activity. No request was resent.',
		'unfinished'
	);

// One lock per attempt, held while it sends or reads its requests, so no tab resends or discards it meanwhile.
const stateLockName = (token: string) => `pixeldoll-state:${token}`;

/** Whether no tab holds this attempt's lock right now (it is not sending or reading its requests). */
function stateLockFree(token: string): Promise<boolean> {
	if (!navigator.locks) return Promise.resolve(false);
	return navigator.locks.request(stateLockName(token), { ifAvailable: true }, (lock) => !!lock);
}

export function withStateLock<T>(token: string, work: () => Promise<T>): Promise<T> {
	if (!navigator.locks)
		return Promise.reject(
			error('This browser cannot lock paid State attempts.', 'locksUnavailable')
		);
	return navigator.locks.request(stateLockName(token), { ifAvailable: true }, (lock) => {
		if (!lock) throw unfinished();
		return work();
	});
}

function assertSelected(projectId: string) {
	if (doc.id !== projectId || !projectId.startsWith('rig-')) throw changed();
}

function paidAccountCurrent(keyRevision: number) {
	return (
		queue.role !== 'follower' && !!app.key && !app.keyRejected && getKeyRevision() === keyRevision
	);
}

async function readRotation(url: string) {
	const target = new URL(url);
	const provider = new URL(API_BASE);
	const local = provider.hostname === 'localhost' && target.origin === provider.origin;
	if ((!local && target.protocol !== 'https:') || target.username || target.password)
		throw invalidResult();
	const response = await fetch(target, {
		credentials: 'omit',
		cache: 'no-store',
		redirect: 'error',
		signal: AbortSignal.timeout(30_000)
	});
	if (!response.ok) throw invalidResult();
	return decodePng(await response.blob());
}

const readManaged = (id: string) =>
	api<ManagedStateDetail>(app.key, 'GET', routes.getCharacter(id).path);

function validShape(value: unknown): value is Size {
	if (!value || typeof value !== 'object') return false;
	const shape = value as Size;
	return (
		Number.isSafeInteger(shape.width) &&
		Number.isSafeInteger(shape.height) &&
		shape.width > 0 &&
		shape.height > 0
	);
}

export async function flashShapes(reference: boolean) {
	type EditCapabilities = {
		sizes?: unknown;
		edit_methods?: unknown;
		max_reference_images?: number;
		custom_sizes?: {
			enabled?: boolean;
			min_width?: number;
			min_height?: number;
			max_width?: number;
			max_height?: number;
			step?: number;
		};
	};
	const capabilities = await api<{ operations?: { edit?: EditCapabilities } }>(
		app.key,
		'GET',
		routes.proFlashCapabilities().path
	);
	const edit = capabilities?.operations?.edit;
	if (
		!Array.isArray(edit?.edit_methods) ||
		!edit.edit_methods.includes(reference ? 'reference' : 'text') ||
		(reference && !edit.max_reference_images)
	)
		return [];
	const shapes = Array.isArray(edit.sizes) ? edit.sizes.filter(validShape) : [];
	const { enabled, min_width, min_height, max_width, max_height, step } = edit.custom_sizes ?? {};
	const minimum = { width: min_width, height: min_height };
	const maximum = { width: max_width, height: max_height };
	if (
		enabled &&
		validShape(minimum) &&
		validShape(maximum) &&
		maximum.width <= 256 &&
		maximum.height <= 256 &&
		typeof step === 'number' &&
		Number.isSafeInteger(step) &&
		step >= 4
	)
		shapes.push(...customShapes(minimum, maximum, step));
	return shapes;
}

export async function flashCost(plan: ReadyStatePlan): Promise<StateGenerationCost> {
	const canvases = plan.batches.map((batch) =>
		batch.transport === 'sheet' ? batch.canvas : plan.cellSize
	);
	const quotes = new Map<string, number>();
	let total = 0;
	for (const { width, height } of canvases) {
		const shape = `${width}x${height}`;
		if (!quotes.has(shape)) {
			const quote = await api<{ total?: number }>(
				app.key,
				'GET',
				`/pro-flash/cost?operation=edit&width=${width}&height=${height}&n_directions=1`
			);
			const units = quote?.total;
			if (typeof units !== 'number' || !Number.isFinite(units) || units <= 0)
				throw error('PixelLab did not provide a usable Pro Flash quote.', 'quoteUnavailable');
			quotes.set(shape, units);
		}
		total += quotes.get(shape)!;
	}
	return { kind: 'estimate', minGenerations: total, maxGenerations: total };
}

type LoadedProject = Awaited<ReturnType<typeof loadProject>>;

function costWithJoints(cost: StateGenerationCost, jointFit: PreparedState['jointFit']) {
	const generations = jointFit?.quote.generations;
	return generations
		? {
				kind: 'estimate' as const,
				minGenerations: cost.minGenerations + generations,
				maxGenerations: cost.maxGenerations + generations
			}
		: cost;
}

interface ApprovedMeasuring {
	generations: number;
	/** continuationCredential of the account that approved it: another account never pays for it. */
	credential: string;
}

/** A State drawn without a skeleton gets its joints measured once saved, so gear can follow it: one check per drawn facing.
 *  Never on a four-legged body: the check fits only a humanoid, and its Standing has no joints to follow from. */
const measuringOf = (
	rig: Pick<Rig, 'template'>,
	{ endpoint, source }: { endpoint: string; source: { views: unknown[] } }
) =>
	endpoint === '/animate-with-skeleton-v3' || !humanoidBody(rig)
		? undefined
		: +(source.views.length * EST).toFixed(2);

const withMeasuring = (cost: StateGenerationCost, generations: number | undefined) =>
	generations
		? {
				kind: 'estimate' as const,
				minGenerations: +(cost.minGenerations + generations).toFixed(2),
				maxGenerations: +(cost.maxGenerations + generations).toFixed(2)
			}
		: cost;

async function routeRidingState(
	rec: StoredProject,
	project: LoadedProject['project'],
	frame: StateSourceFrame
) {
	const source = stateGenerationSource(project, frame);
	if (!source) throw missing();
	const joints = ridingStateJoints(rec, frame, source);
	if (!joints) throw changed();
	const candidate = joints.missing.length ? undefined : ridingStatePlan(rec, frame, source);
	if (!joints.missing.length && !candidate) throw changed();
	const cost = ridingStateCost(source.views.length);
	const quote = joints.missing.length
		? await quoteItemJoints(
				project,
				joints.missing.map(({ measure }) => measure)
			)
		: undefined;
	if (quote?.checks.some(({ status }) => status === 'stopped')) throw unfinished();
	const paid = new Set(
		quote?.checks
			.filter(({ status }) => status === 'new' || status === 'queued')
			.map(({ hash }) => hash)
	);
	return {
		source,
		candidate,
		cost,
		endpoint: '/animate-with-skeleton-v3' as const,
		guideBinding: joints.binding,
		parentName: undefined,
		jointFit: quote && {
			quote,
			directions: joints.missing
				.filter(({ measure }) => paid.has(measure))
				.map(({ direction }) => direction)
		}
	};
}

/** Picks the route one model takes for this source and prices it; PixelLab is only read, never charged. */
async function routeState(
	rec: LoadedProject['rec'],
	project: LoadedProject['project'],
	sourceFrame: StateSourceFrame,
	description: string,
	model: StateGenerationModel,
	reference?: ImageReference
) {
	const source = stateGenerationSource(project, sourceFrame);
	if (!source) throw missing();
	let managedParent;
	// Only Standing matches the character's own PixelLab rotations; other frames use image edits.
	if (
		sourceFrame.clip === DEFAULT_MOVE &&
		sourceFrame.frame === 0 &&
		!project.manifest.rig.sideFacingAngle &&
		model === 'pro' &&
		!reference &&
		rec.character?.id &&
		Array.from(description).length <= 1000
	) {
		const id = rec.character.id;
		try {
			const detail = await readManaged(id);
			managedParent = await verifyManagedStateParent(source, id, detail, (url) =>
				readRotation(url).catch(() => null)
			);
		} catch (cause) {
			if (!(cause instanceof ApiError) || (cause.status !== 403 && cause.status !== 404))
				throw cause;
		}
	}
	const candidate = planStateGeneration({
		model,
		cellSize: source.size,
		facingIds: source.views.map(({ direction }) => direction),
		referenceSize: reference ? { width: reference.width, height: reference.height } : undefined,
		managedParent: managedParent ?? undefined,
		flashNativeShapes: model === 'pro-flash' ? await flashShapes(!!reference) : undefined
	});
	if (candidate.kind === 'rejected') {
		if (candidate.reason === 'flash-shapes-unconfirmed')
			throw error('PixelLab did not confirm Pro Flash edit sizes.', 'flashSizesUnavailable');
		throw error(
			'This model cannot edit this canvas with the selected reference. Choose another model or reference.',
			'unsupported'
		);
	}
	const cost =
		candidate.cost ??
		(candidate.endpoint === '/create-character-state'
			? managedStateCost(source.size, artworkSide(source.views.map(({ image }) => image)))
			: await flashCost(candidate));
	return {
		source,
		candidate,
		cost,
		endpoint: candidate.endpoint,
		guideBinding: undefined,
		parentName: managedParent?.name ?? undefined,
		jointFit: undefined
	};
}

/** What each model is sent: Pro Flash with a reference ignores the instructions and Pixen takes no reference. */
export function stateModelInput(
	model: StateGenerationModel,
	description: string,
	reference?: ImageReference
) {
	return {
		description: model === 'pro-flash' && reference ? '' : description.trim(),
		reference: model === 'pixen' ? undefined : reference
	};
}

/**
 * Prices several models for one draft, for the Model list. A model that cannot take this draft, or whose quote
 * PixelLab does not confirm, is priced as null: choosing it shows the full reason through the usual quote.
 */
export async function quoteStateModels(
	projectId: string,
	sourceFrame: StateSourceFrame,
	description: string,
	reference: ImageReference | undefined,
	models: readonly StateGenerationModel[],
	riding = false
): Promise<Partial<Record<StateGenerationModel, StateGenerationCost | null>>> {
	assertSelected(projectId);
	if (!app.key) throw error('Connect to PixelLab to check the route and price.', 'connect');
	await flushSave();
	const { rec, project } = await loadProject(projectId);
	const costs = await Promise.all(
		models.map(async (model) => {
			const input = stateModelInput(model, description, reference);
			try {
				const routed =
					riding && model === 'pro' && !input.reference
						? await routeRidingState(rec, project, sourceFrame)
						: await routeState(
								rec,
								project,
								sourceFrame,
								input.description,
								model,
								input.reference
							);
				return [
					model,
					withMeasuring(
						costWithJoints(routed.cost, routed.jointFit),
						measuringOf(project.manifest.rig, routed)
					)
				] as const;
			} catch {
				return [model, null] as const;
			}
		})
	);
	return Object.fromEntries(costs);
}

export async function prepareState(
	projectId: string,
	source: StateSourceFrame,
	id: string,
	description: string,
	model: StateGenerationModel,
	reference?: ImageReference,
	guided = false,
	measure = true
): Promise<PreparedState> {
	return prepareStatePlan(
		projectId,
		source,
		id,
		description,
		model,
		reference,
		undefined,
		guided,
		measure
	);
}

async function prepareStatePlan(
	projectId: string,
	sourceFrame: StateSourceFrame,
	id: string,
	description: string,
	model: StateGenerationModel,
	reference?: ImageReference,
	continuationToken?: string,
	guided = false,
	measure = true
): Promise<PreparedState> {
	assertSelected(projectId);
	if (!app.key) throw error('Connect to PixelLab to check the route and price.', 'connect');
	const keyRevision = getKeyRevision();
	description = description.trim();
	const limit = model === 'pixen' && !guided ? 500 : 2000;
	if (
		(!description && !reference) ||
		Array.from(description).length > limit ||
		!id ||
		id.length > 100
	)
		throw error('Check the State name and pose description.', 'invalidInput');
	await flushSave();
	const { rec, project } = await loadProject(projectId);
	const others = stateAttempts(rec).filter(({ token }) => token !== continuationToken);
	const issue = stateCaptureNameIssue(rec.manifest, id, [
		...Object.keys(rec.moveReviews ?? {}),
		...others.map((attempt) => attempt.id)
	]);
	if (issue || (!continuationToken && (await pendingStateName(projectId, id))))
		throw new LocalizedError('That State name is unavailable.', issue ?? 'stateCapture.takenName');
	if (continuationToken && !rec.stateGenerations?.[continuationToken]) throw unfinished();
	if (guided && (reference || (!continuationToken && model !== 'pro'))) throw changed();
	const { source, candidate, cost, endpoint, parentName, jointFit, guideBinding } = guided
		? await routeRidingState(rec, project, sourceFrame)
		: await routeState(rec, project, sourceFrame, description, model, reference);
	await refreshBalance();
	if (app.keyRejected || app.balanceError)
		throw error(
			'PixelLab could not confirm this account. Check your connection and try again.',
			'connect'
		);
	const measureJoints = measure
		? measuringOf(project.manifest.rig, { endpoint, source })
		: undefined;
	for (const route of [
		endpoint,
		...(jointFit?.quote.generations || measureJoints ? ['/estimate-skeleton'] : [])
	]) {
		const restriction = planRestriction(app.balance, {
			method: 'POST',
			endpoint: route,
			params: undefined
		});
		if (restriction) throw localizedPlanRestriction(restriction) ?? new Error(restriction);
	}
	assertSelected(projectId);
	if (keyRevision !== getKeyRevision()) throw changed();
	return {
		projectId,
		id,
		source: { ...sourceFrame },
		description,
		model,
		...(guided && { guided, guideBinding }),
		reference,
		sourceVersion: source.version,
		keyRevision,
		plan: candidate && { ...candidate, cost },
		cost: withMeasuring(costWithJoints(cost, jointFit), measureJoints),
		jointFit,
		...(measureJoints && { measureJoints }),
		...(!measure && { unmeasured: true as const }),
		parentName
	};
}

/** `known`: views this review already read from the same child; a retry keeps them and fetches only the rest. */
async function childViews(attempt: StateAttempt, record: JobRec, known?: StateReview) {
	const childId = managedStateSubmitChildId(record);
	if (
		!childId ||
		attempt.plan.endpoint !== '/create-character-state' ||
		childId === attempt.plan.parentId
	)
		throw invalidResult();
	if (!app.key || app.keyRejected)
		throw error('Connect to PixelLab to recover the saved State views.', 'connect');
	const detail = await readManaged(childId).catch((cause: unknown) => {
		// Deleted on PixelLab: no retry brings its views back, so the State can be discarded.
		if (cause instanceof ApiError && cause.kind === 'notfound') throw invalidResult();
		throw cause;
	});
	if (detail.id !== childId) throw invalidResult();
	const status = detail.status ?? 'completed';
	// A lost poll can settle while PixelLab still draws the child: it is not done yet, not a bad result.
	if (status !== 'completed' && status !== 'failed') throw unfinished();
	const inventory = managedStateInventory(detail);
	const { width, height } = attempt.plan.cellSize;
	if (
		status !== 'completed' ||
		detail.size?.width !== width ||
		detail.size?.height !== height ||
		inventory?.count !== attempt.plan.remoteFacingCount
	)
		throw invalidResult();
	// Each facing on its own: a missing, unreadable or blank one is named in review instead of costing the rest. One that
	// could not be downloaded is named apart: it may still download on Try again, and is lost once the State is saved.
	const unfetched: DirectionName[] = [];
	const read = await Promise.all(
		attempt.plan.batches[0].facingIds.map(async (direction) => {
			const kept =
				known?.token === attempt.token && known.childId === childId
					? known.views.find((view) => view.direction === direction)
					: undefined;
			if (kept) return kept;
			const url = inventory.rotations[direction];
			if (typeof url !== 'string' || !url.trim()) return null;
			const image = await readRotation(url).then(
				(image) => image,
				(cause: unknown) => {
					console.warn(`The ${direction} State view could not be downloaded.`, cause);
					unfetched.push(direction);
					return null;
				}
			);
			return image?.w === width && image.h === height && opaqueBox(image)
				? { direction, image }
				: null;
		})
	);
	return { childId, views: read.filter((view) => view !== null), unfetched };
}

/** The views local batches drew. A batch that failed or cannot be read loses only its own facings, which review names. */
async function batchViews(
	plan: StateAttempt['plan'],
	finished: readonly { index: number; record: JobRec }[]
): Promise<StateReview['views']> {
	const views = await Promise.all(
		finished.map(async ({ index, record }) => {
			if (record.state !== 'done') return [];
			try {
				const images = await imagesOf(record);
				return decodeStateBatch(
					plan,
					plan.batches[index],
					images.map(({ img }) => img)
				);
			} catch (cause) {
				console.warn('A State batch could not be read.', cause);
				return [];
			}
		})
	);
	return views.flat();
}

async function readReview(
	projectId: string,
	attempt: StateAttempt,
	records: JobRec[],
	known?: StateReview
): Promise<StateReview> {
	const plan = attempt.plan;
	const result: {
		childId?: string;
		views: StateReview['views'];
		unfetched?: DirectionName[];
	} =
		plan.endpoint === '/create-character-state'
			? await childViews(attempt, records[0], known)
			: {
					views: await batchViews(
						plan,
						records.map((record, index) => ({ record, index }))
					)
				};
	if (!result.views.length) throw result.unfetched?.length ? undownloaded() : invalidResult();
	const drawn = new Set(result.views.map(({ direction }) => direction));
	const missing = plan.batches
		.flatMap(({ facingIds }) => facingIds)
		.filter((direction) => !drawn.has(direction));
	const unfetched = missing.filter((direction) => result.unfetched?.includes(direction));
	// Canceled batches were never made; saving says so rather than dropping them unnoticed.
	const canceled = records.flatMap((record, index) =>
		plan.endpoint !== '/create-character-state' && record.state === 'canceled'
			? plan.batches[index].facingIds
			: []
	);
	const ungrounded: StateReview['ungrounded'] = {};
	// Managed results stay exactly as PixelLab stored them; local edits are offered back on the source's ground.
	if (
		plan.endpoint !== '/create-character-state' &&
		plan.endpoint !== '/animate-with-skeleton-v3'
	) {
		const { project } = await loadProject(projectId);
		const source = stateGenerationSource(project, attempt.source);
		if (source?.version === attempt.sourceVersion)
			result.views = result.views.map((view) => {
				const original = source.views.find(({ direction }) => direction === view.direction);
				if (!original) return view;
				const { image, shift } = groundToSource(view.image, original.image);
				if (shift) ungrounded[view.direction] = view.image;
				return { ...view, image };
			});
	}
	return {
		childId: result.childId,
		views: result.views,
		missing,
		unfetched,
		canceled,
		unmade: [],
		ungrounded,
		projectId,
		id: attempt.id,
		description: attempt.description,
		...(attempt.riding && { riding: true }),
		source: attempt.source,
		token: attempt.token,
		sourceVersion: attempt.sourceVersion,
		endpoint: plan.endpoint,
		provenance: records.map((record) => provOf(record)),
		...(attempt.measureJoints && { measureJoints: attempt.measureJoints })
	};
}

/** Resolves once the drawing attempt is saved; `finished` settles when its views are back. If preparation stops before
 *  that, the form gets the error and any joint check receipts remain available for the next quote. */
export async function startState(
	prepared: PreparedState,
	riding = false
): Promise<{ token: string; finished: Promise<StateReview> }> {
	const token = crypto.randomUUID();
	let started!: () => void;
	const saved = new Promise<void>((resolve) => (started = resolve));
	const finished = withPaidStateOwnership(() =>
		withStateLock(token, async () => {
			// The saved attempt reserves its name, so the clip lock is only needed until it is written.
			const { attempt, requests } = await withClipWriteLock(prepared.projectId, prepared.id, () =>
				beginState(prepared, token, riding)
			);
			started();
			return submitStateBatches(prepared.projectId, attempt, prepared.keyRevision, requests);
		})
	);
	await Promise.race([saved, finished]);
	return { token, finished };
}

async function beginState(prepared: PreparedState, token: string, riding: boolean) {
	const { projectId, source: sourceFrame, id, description, model, reference } = prepared;
	const assertCurrent = () => {
		assertSelected(projectId);
		assertSetupIdle(projectId);
		if (!paidAccountCurrent(prepared.keyRevision)) throw changed();
	};
	assertCurrent();
	const fresh = await prepareState(
		projectId,
		sourceFrame,
		id,
		description,
		model,
		reference,
		prepared.guided,
		!prepared.unmeasured
	);
	if (
		fresh.sourceVersion !== prepared.sourceVersion ||
		fresh.guideBinding !== prepared.guideBinding ||
		fresh.cost.maxGenerations > prepared.cost.maxGenerations ||
		(!prepared.jointFit &&
			(fresh.jointFit || stableStringify(fresh.plan) !== stableStringify(prepared.plan)))
	)
		throw changed();
	const { rec, project } = await loadProject(projectId);
	const source = stateGenerationSource(project, sourceFrame);
	if (source?.version !== fresh.sourceVersion) throw changed();
	assertCurrent();
	const assertReviewedGuide = (current: StoredProject | undefined) => {
		if (!current?.manifest) throw changed();
		const activeSource = stateGenerationSource(
			{ ...project, manifest: current.manifest },
			sourceFrame
		);
		const joints =
			activeSource?.version === prepared.sourceVersion &&
			ridingStateJoints(current, sourceFrame, activeSource);
		if (!joints || joints.binding !== prepared.guideBinding) throw changed();
		return joints;
	};
	let plan = fresh.plan;
	let fits: (Parameters<typeof applyStandingItemJoints>[2][number] & {
		source: 'rest' | 'active';
	})[] = [];
	const applyFits = (record: StoredProject) => {
		for (const fit of fits) applyStandingItemJoints(record, sourceFrame.clip, [fit], fit.source);
		return record;
	};
	if (prepared.guided) {
		const joints = assertReviewedGuide(rec);
		if (joints.missing.length) {
			const approved = prepared.jointFit?.quote;
			if (!approved) throw changed();
			const wanted = new Set(joints.missing.map(({ measure }) => measure));
			const measurements = await measureItemJoints(
				project,
				[...wanted],
				{ ...approved, checks: approved.checks.filter(({ hash }) => wanted.has(hash)) },
				`state-fit:${projectId}:${sourceFrame.clip}`,
				assertCurrent,
				undefined,
				true,
				{
					projectId,
					admit: (current) => {
						assertCurrent();
						assertReviewedGuide(current);
					}
				}
			);
			fits = joints.missing.map(({ direction, hash, measure }) => {
				const measurement = measurements.get(measure);
				if (!measurement) throw unfinished();
				return {
					direction,
					hash: measure,
					...measurement,
					source: measure === hash ? 'active' : 'rest'
				};
			});
		}
		const fitted = fits.length
			? applyFits({
					...rec,
					manifest: structuredClone(rec.manifest),
					skeletons: { ...rec.skeletons }
				})
			: rec;
		const guidedPlan = ridingStatePlan(fitted, sourceFrame, source);
		if (!guidedPlan?.cost) throw unfinished();
		plan = { ...guidedPlan, cost: guidedPlan.cost };
		if (!prepared.jointFit && stableStringify(plan) !== stableStringify(prepared.plan))
			throw changed();
	}
	if (!plan) throw changed();
	const attempt: StateAttempt = {
		token,
		id,
		description,
		...(riding && { riding }),
		source: { ...sourceFrame },
		sourceVersion: source.version,
		plan,
		...(prepared.scope && { scope: prepared.scope }),
		...(prepared.measureJoints && {
			measureJoints: {
				generations: prepared.measureJoints,
				credential: await continuationCredential(token)
			}
		})
	};
	const seed = crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
	const parentLooks = characterLooks(rec);
	const requests = await stateRequests(plan, source, id, description, seed, reference, parentLooks);
	const blobs = new Map<string, Blob>();
	if (requests.length > 1 && prepared.scope)
		attempt.batchHashes = await Promise.all(
			requests.map(async (request) => (await requestIdentity(request)).requestHash)
		);
	if (requests.length > 1) {
		const savedReference = reference ? base64ToBytes(reference.base64) : undefined;
		const hash = savedReference && (await sha256(savedReference));
		if (hash && savedReference)
			blobs.set(hash, new Blob([Uint8Array.from(savedReference)], { type: 'image/png' }));
		attempt.continuation = {
			model,
			description,
			seed,
			credential: await continuationCredential(attempt.token),
			unqueued: requests.map((_, index) => index),
			parentId: rec.character?.id || undefined,
			parentLooks,
			reference:
				hash && reference ? { hash, width: reference.width, height: reference.height } : undefined
		};
	}
	await flushSave();
	assertCurrent();
	await db.updateCharacter<StoredProject>(projectId, blobs, (current) => {
		assertCurrent();
		if (
			!current ||
			(!prepared.guided &&
				stableStringify(withoutPlay(db.asLoaded(current)?.manifest)) !==
					stableStringify(withoutPlay(rec.manifest))) ||
			(current.character?.id || undefined) !== (rec.character?.id || undefined) ||
			Object.hasOwn(current.moveReviews ?? {}, id)
		)
			throw changed();
		if (prepared.guided) assertReviewedGuide(current);
		// Another State started meanwhile, in this tab or another, may have taken the name.
		if (
			stateCaptureNameIssue(
				current.manifest,
				id,
				stateAttempts(current).map(({ id }) => id)
			)
		)
			throw new LocalizedError('That State name is unavailable.', 'stateCapture.takenName');
		const fitted = applyFits(current);
		if (
			prepared.guided &&
			stableStringify(ridingStatePlan(fitted, sourceFrame, source)) !== stableStringify(plan)
		)
			throw changed();
		return { ...fitted, stateGenerations: { ...current.stateGenerations, [token]: attempt } };
	});
	return { attempt, requests };
}

async function continuationCredential(token: string) {
	if (!app.key || app.keyRejected) throw originalAccount();
	return sha256(`${token}:${app.key}`);
}

const originalAccount = () =>
	error('Reconnect the original PixelLab key to continue this State.', 'continueAccount');

export async function hasStateContinuation(projectId: string, token: string) {
	if (workspaceCopy || !navigator.locks) return false;
	return navigator.locks.request(stateLockName(token), { ifAvailable: true }, async (lock) => {
		if (!lock) return false;
		const attempt = (await db.get<StoredProject>('projects', projectId))?.stateGenerations?.[token];
		return !!(attempt?.source && stateContinuationBatches(attempt, await db.all<JobRec>('jobs')));
	});
}

function withoutCost({ cost: _cost, ...plan }: StateAttempt['plan']) {
	return stableStringify(plan);
}

async function prepareContinuation(projectId: string, token: string) {
	if (workspaceCopy) throw unfinished();
	assertSelected(projectId);
	const { rec, project } = await loadProject(projectId);
	const attempt = rec.stateGenerations?.[token];
	const saved = attempt?.continuation;
	if (!attempt?.source || !saved || attempt.plan.endpoint === '/create-character-state')
		throw unfinished();
	const keyRevision = getKeyRevision();
	if ((await continuationCredential(attempt.token)) !== saved.credential) throw originalAccount();
	const source = stateGenerationSource(project, attempt.source);
	if (
		source?.version !== attempt.sourceVersion ||
		(rec.character?.id || undefined) !== saved.parentId
	)
		throw changed();
	const batches = stateContinuationBatches(attempt, await db.all<JobRec>('jobs'));
	if (!batches) throw unfinished();
	// A batch that ended without readable views is excluded from the purchase and named in the quote. It never keeps the
	// views that were not sent from being bought.
	const kept = new Set(
		(await batchViews(attempt.plan, batches.records)).map(({ direction }) => direction)
	);
	const lostViews = batches.records
		.flatMap(({ index }) => attempt.plan.batches[index].facingIds)
		.filter((direction) => !kept.has(direction));
	let reference: ImageReference | undefined;
	if (saved.reference) {
		const blob = await db.getBlob(saved.reference.hash);
		if (!blob) throw invalidResult();
		const bytes = new Uint8Array(await blob.arrayBuffer());
		if ((await sha256(bytes)) !== saved.reference.hash) throw invalidResult();
		reference = {
			width: saved.reference.width,
			height: saved.reference.height,
			base64: bytesToBase64(bytes)
		};
	}
	const fresh = await prepareStatePlan(
		projectId,
		attempt.source,
		attempt.id,
		saved.description,
		saved.model,
		reference,
		attempt.token,
		attempt.plan.endpoint === '/animate-with-skeleton-v3'
	);
	if (
		fresh.sourceVersion !== source.version ||
		!fresh.plan ||
		withoutCost(fresh.plan) !== withoutCost(attempt.plan)
	)
		throw changed();
	const remainingPlan = {
		...attempt.plan,
		batches: batches.missing.map((index) => attempt.plan.batches[index])
	};
	const cost =
		localStateCost(attempt.plan.endpoint, remainingPlan.cellSize, remainingPlan.batches) ??
		(await flashCost(remainingPlan));
	assertSelected(projectId);
	if (getKeyRevision() !== keyRevision) throw changed();
	const quote: StateContinuationQuote = {
		projectId,
		token: attempt.token,
		keyRevision,
		missing: batches.missing,
		keptViews: kept.size,
		remainingViews: remainingPlan.batches.reduce(
			(count, batch) => count + batch.facingIds.length,
			0
		),
		lostViews,
		cost
	};
	return { quote, rec, source, reference, attempt, saved };
}

export function quoteStateContinuation(projectId: string, token: string) {
	return withStateLock(token, async () => (await prepareContinuation(projectId, token)).quote);
}

/** `scope`: the AI app's paid activity that bought this continuation; Studio's own sends under the attempt's scopes. */
export function continueState(
	approved: StateContinuationQuote,
	scope?: string,
	checkOwner?: () => Promise<void>
): Promise<StateReview> {
	return withPaidStateOwnership(() =>
		withStateLock(approved.token, async () => {
			await checkOwner?.();
			const { projectId, token, keyRevision } = approved;
			if (!paidAccountCurrent(keyRevision)) throw changed();
			const { quote, source, reference, attempt, saved } = await prepareContinuation(
				projectId,
				token
			);
			if (stableStringify(approved) !== stableStringify(quote)) throw changed();
			const requests = await stateRequests(
				attempt.plan,
				source,
				attempt.id,
				saved.description,
				saved.seed,
				reference,
				saved.parentLooks
			);
			return submitStateBatches(projectId, attempt, keyRevision, requests, quote.missing, scope);
		})
	);
}

async function submitStateBatches(
	projectId: string,
	attempt: StateAttempt,
	keyRevision: number,
	requests: Req[],
	remaining?: number[],
	paidScope?: string
) {
	const controller = new AbortController();
	const stop = queue.subscribe(() => {
		if (!paidAccountCurrent(keyRevision)) controller.abort(changed());
	});
	try {
		const submitted: JobRec[] = [];
		for (const [index, request] of requests.entries()) {
			if (remaining && !remaining.includes(index)) continue;
			// A continuation's batches go under the activity that bought it, or the State's own scopes: an AI app's earlier
			// approval does not cover them.
			const scope =
				paidScope ??
				(remaining ? stateBatchScope(attempt.token, index) : attemptBatchScope(attempt, index));
			// States run in the background, so the character may be edited or closed meanwhile. Other edits are fine, but
			// no further view is paid for once its source frame changed: it would be drawn from another look than the views
			// already bought and was not what the quote approved. A State whose views all finished is still saved while it fits
			// (stateSourceFits).
			const { project } = await loadProject(projectId);
			if (stateGenerationSource(project, attempt.source)?.version !== attempt.sourceVersion)
				throw changed();
			const checked = (current: StoredProject | undefined) => {
				controller.signal.throwIfAborted();
				if (
					!paidAccountCurrent(keyRevision) ||
					!current?.stateGenerations?.[attempt.token] ||
					Object.hasOwn(current.moveReviews ?? {}, attempt.id) ||
					stateGenerationSource({ ...project, manifest: current.manifest }, attempt.source)
						?.version !== attempt.sourceVersion
				)
					throw changed();
				return current;
			};
			const projectAdmission: db.JobProjectAdmission<JobRec> = {
				projectId,
				admit: (stored, records, candidate) => {
					const current = checked(stored);
					if (attempt.continuation)
						return claimStateBatch(
							current,
							attempt,
							index,
							records,
							candidate,
							!!remaining,
							changed,
							scope
						);
					if (records.some((record) => record.activityScope === candidate.activityScope))
						throw changed();
				}
			};
			if (!paidAccountCurrent(keyRevision)) throw changed();
			submitted.push(
				await run(
					request,
					// Job labels reach Activity and failure notices, so they read as the State's name, not its id.
					moveLabel(attempt.id),
					'studio-state',
					false,
					true,
					controller.signal,
					scope,
					undefined,
					projectAdmission
				)
			);
		}
		const records = remaining
			? stateRecoveryRecords(attempt, await db.all<JobRec>('jobs'))
			: submitted;
		if (!records) throw unfinished();
		return await readReview(projectId, attempt, records);
	} finally {
		stop();
	}
}

/** `known`: the review shown before Try again, whose downloaded views are kept. */
export async function pendingState(
	projectId: string,
	token: string,
	known?: StateReview
): Promise<StateReview | null> {
	const attempt = (await db.get<StoredProject>('projects', projectId))?.stateGenerations?.[token];
	if (!attempt) return null;
	if (!attempt.source) throw outdated();
	const ledger = await db.all<JobRec>('jobs');
	const ready = stateReviewBatches(attempt, ledger);
	if (!ready) throw unfinished();
	// Batches never sent are reviewed without only once no tab is still sending them.
	if (ready.unmade.length && !(await stateLockFree(token))) throw unfinished();
	try {
		const review = await readReview(
			projectId,
			{
				...attempt,
				plan: {
					...attempt.plan,
					batches: ready.records.map(({ index }) => attempt.plan.batches[index])
				}
			},
			ready.records.map(({ record }) => record),
			known
		);
		const unmade = ready.unmade.flatMap((index) => attempt.plan.batches[index].facingIds);
		return {
			...review,
			missing: [...review.missing, ...unmade],
			unmade,
			receipts: stateReviewReceipts(attempt, ledger)
		};
	} catch (cause) {
		// Known causes (no key to recover the views, a PixelLab error) say what to do; only unreadable results are invalid.
		if (cause instanceof LocalizedError || cause instanceof ApiError) throw cause;
		throw Object.assign(invalidResult(), { cause });
	}
}

export function discardState(
	projectId: string,
	token: string,
	checkOwner?: () => Promise<void>
): Promise<void> {
	return withStateLock(token, async () => {
		await checkOwner?.();
		return clearStateAttempt(projectId, token);
	});
}

async function clearStateAttempt(projectId: string, token: string): Promise<void> {
	assertSelected(projectId);
	const attempt = (await db.get<StoredProject>('projects', projectId))?.stateGenerations?.[token];
	if (!attempt) return;
	if (attemptLive(attempt, await db.all<JobRec>('jobs'))) throw unfinished();
	await db.update<StoredProject>('projects', projectId, (record) => {
		if (!record?.stateGenerations?.[token]) throw changed();
		delete record.stateGenerations[token];
		return record;
	});
}

/** `riding`: saved from the Riding template, so the notice says where to use it. */
export async function saveState(
	review: StateReview,
	riding = false,
	checkOwner?: () => Promise<void>
): Promise<void> {
	// With views never sent, no tab may be sending them while this save gives them up, and none may have bought them since
	// this review was read: saving the older subset would delete those paid views with the attempt.
	if (review.unmade.length || checkOwner)
		return withStateLock(review.token, async () => {
			await checkOwner?.();
			const attempt = (await db.get<StoredProject>('projects', review.projectId))
				?.stateGenerations?.[review.token];
			if (
				review.unmade.length &&
				attempt &&
				stateReviewReceipts(attempt, await db.all<JobRec>('jobs')) !== review.receipts
			)
				throw error(
					'New views finished for this State. Review it again before saving. Nothing was saved or charged.',
					'newViews'
				);
			return publishState(review, riding);
		});
	return publishState(review, riding);
}

async function publishState(review: StateReview, riding: boolean): Promise<void> {
	const { projectId, id } = review;
	assertSetupIdle(projectId);
	assertSelected(projectId);
	await flushSave();
	const { rec, project } = await loadProject(projectId);
	if (
		!rec.stateGenerations?.[review.token] ||
		// A changed source frame is disclosed in review, not a reason to throw away a paid result that still lines up.
		!stateSourceFits(project, review.sourceVersion) ||
		stateCaptureNameIssue(rec.manifest, id, Object.keys(rec.moveReviews ?? {}))
	)
		throw changed();
	const manifest = structuredClone(rec.manifest);
	const { rig } = manifest;
	const base = manifest.items.find((item) => item.id === rig.baseItem);
	const layer = base?.layers[0];
	if (!base || !layer?.cells) throw missing();
	const blobs = new Map<string, Blob>();
	// Recolors swap exact body colors, and a State is a new drawing with its own shading: put it on the body's colors (and
	// its shirt and shorts in their regions) or a recolor reaches only the pixels that happen to match. A body without
	// frames has no colors to match, so its State stays as drawn.
	const match = stateColorMatcher(project);
	const mark = regionMarker(project, id);
	const views = await Promise.all(
		review.views.map(async ({ direction, image: drawn }) => {
			const snapped = match ? match(drawn) : drawn;
			const image = mark ? mark(direction, 0, snapped) : snapped;
			const hash = await cellHash(image);
			blobs.set(hash.slice(7), await cellBlob(image));
			return [direction, [hash]] as const;
		})
	);
	layer.cells[id] = Object.fromEntries(views);
	const name = stateClipName(id);
	const clip: RigAnimation = {
		id,
		...(name && { name }),
		kind: 'state',
		cells: 1,
		loop: false,
		frames: [{ cell: 0, ms: 100 }],
		source: { endpoint: review.endpoint }
	};
	const posePlan = rec.stateGenerations?.[review.token]?.plan;
	const skeletons: NonNullable<StoredProject['skeletons']> = {};
	if (posePlan?.endpoint === '/animate-with-skeleton-v3') {
		clip.sources = {};
		const contacts: Partial<Record<DirectionName, [number, number][]>> = {};
		for (const { direction } of review.views) {
			const guide = posePlan.guides.find((entry) => entry.direction === direction);
			const hips = guide?.poses[0].filter(({ label }) => label.endsWith(' HIP'));
			if (!guide || hips?.length !== 2) continue;
			const target = guide.poses[0];
			const pose = fromApi(target, rig.cell);
			skeletons[`${id}/${direction}/0`] = pose;
			clip.sources[direction] = {
				route: 'skeleton-v3',
				reference: guide.reference,
				referenceKeypoints: guide.joints,
				keypoints: [target],
				provenance: []
			};
			const [left, right] = hips;
			const x = Math.floor(((left.x + right.x) / 2) * rig.cell.w);
			const y = Math.floor(((left.y + right.y) / 2) * rig.cell.h);
			contacts[direction] = [[x, y]];
			for (const mirror of rig.directions.filter(({ mirrorOf }) => mirrorOf === direction)) {
				contacts[mirror.id] = [[rig.cell.w - 1 - x, y]];
				skeletons[`${id}/${mirror.id}/0`] = flipSkeleton(pose, rig.cell.w);
			}
		}
		rig.anchors ??= {};
		(rig.anchors.hip ??= {})[id] = contacts;
	}
	assignNewClipExportId(clip, rig.animations);
	rig.animations.push(clip);
	base.provenance = [...(base.provenance ?? []), ...review.provenance];
	const previousHash = rig.baseHash;
	rig.baseHash = await baseHashOf(rig, storedCellHashes(rig, layer.cells));
	for (const item of manifest.items)
		if (item.baseHash === previousHash) item.baseHash = rig.baseHash;
	const activityId = rec.stateGenerations[review.token].scope;
	const kept = activityId?.startsWith('paid:')
		? {
				key: keptStateReceiptKey(activityId),
				update: () => ({ characterId: projectId, stateId: id }) satisfies KeptStateReceipt
			}
		: undefined;
	await flushSave();
	await db.updateCharacter<StoredProject>(
		projectId,
		blobs,
		(current) => {
			assertSelected(projectId);
			if (
				!current?.stateGenerations?.[review.token] ||
				stableStringify(withoutPlay(db.asLoaded(current)?.manifest)) !==
					stableStringify(withoutPlay(rec.manifest)) ||
				Object.hasOwn(current.moveReviews ?? {}, id)
			)
				throw changed();
			// A Play choice made while this was saving changes nothing the State was drawn from.
			if (current.manifest.play) manifest.play = current.manifest.play;
			else delete manifest.play;
			delete current.stateGenerations[review.token];
			if (review.childId) (current.managedStates ??= {})[id] = review.childId;
			else if (current.managedStates) delete current.managedStates[id];
			return {
				...current,
				manifest,
				...(Object.keys(skeletons).length && { skeletons: { ...current.skeletons, ...skeletons } }),
				savedAt: new Date().toISOString()
			};
		},
		undefined,
		kept
	);
	if (doc.id !== projectId) return syncStoredProject(projectId);
	await openProject(projectId, { quiet: true });
	if (doc.id !== projectId) return;
	ui.anim = id;
	ui.frame = 0;
	ui.tab = 'states';
	toast(message(riding ? 'stateGeneration.savedRiding' : 'stateGeneration.saved'));
	if (review.measureJoints) void measureApproved(projectId, id, review.token, review.measureJoints);
}

/** Measure only with the account that approved the price; another account or none leaves the State to fit from Moves. The
 *  key revision is taken before the check, so a key changed during it is refused rather than charged. */
async function measureApproved(
	projectId: string,
	stateId: string,
	token: string,
	{ generations, credential }: ApprovedMeasuring
) {
	const keyRevision = getKeyRevision();
	const same = await continuationCredential(token).then(
		(now) => now === credential,
		() => false
	);
	return measureNewStateJoints(projectId, stateId, same ? { generations, keyRevision } : undefined);
}
