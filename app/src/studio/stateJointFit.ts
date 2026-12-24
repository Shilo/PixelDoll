// Explicit, quoted joint fitting for saved generated State art so it can source a Move. Quote -> measure (paid,
// estimate-skeleton per exact drawn facing) -> review -> save. Nothing is written before the review is saved (except the
// receipts of checks when no facing fits), and the save publishes sources, skeletons and provenance in one transaction. Paid checks are queue records keyed by request hash, so
// measuring again after a reload re-attaches to done or running checks and never resends a failed or lost one.
import { app, getKeyRevision, refreshBalance } from '../lib/app.svelte.ts';
import { stableStringify } from '../lib/image/hash.ts';
import type { Img } from '../lib/image/png.ts';
import { maskIoU } from '../lib/image/similarity.ts';
import { LocalizedError, message } from '../lib/message.ts';
import { localizedPlanRestriction, planRestriction } from '../lib/pixellab/plans.ts';
import { canReopenQueuedCancellation, live, queue, type JobRec } from '../lib/pixellab/queue.ts';
import { clipQa, type ClipQa } from '../lib/rig/clips.ts';
import { opaqueBox } from '../lib/rig/normalize.ts';
import { fromApi, hasAll } from '../lib/rig/poses.ts';
import {
	DEFAULT_MOVE,
	cellHash,
	cellKey,
	humanoidBody,
	type DirectionName,
	type Keypoint,
	type Sha256
} from '../lib/rig/rig.ts';
import { flipSkeleton, type Skeleton } from '../lib/rig/skeleton.ts';
import { readStandingInput, type StandingInputResult } from '../lib/rig/standing-input.ts';
import { implicitStandingView } from '../lib/rig/standing-review.ts';
import { clipKind } from '../lib/runtime/timeline.js';
import * as db from '../lib/store/db.ts';
import type { Manifest, Project, Provenance } from '../lib/store/manifest.ts';
import { withoutPlay } from '../lib/store/playChoices.ts';
import { loadProject, type StoredProject } from '../lib/store/project.ts';
import { measureJoints, measurementInput, provOf } from './create.ts';
import { EST } from './movePricing.ts';
import { resolveMoveSource } from './moveSource.ts';
import {
	directionEditsBlocked,
	doc,
	flushSave,
	openProject,
	syncStoredProject,
	toast,
	withPaidStateOwnership
} from './state.svelte.ts';
import type { ReadyStatePlan } from './stateGenerationTransport.ts';

/** Saved State art from these endpoints is generated, not captured from a Move or imported. */
const GENERATED_ENDPOINTS = {
	'/animate-with-skeleton-v3': true,
	'/edit-animation-v2': true,
	'/edit-images-v2': true,
	'/edit-image-pro-flash': true,
	'/edit-image-pixen': true,
	'/transfer-outfit-v2': true,
	'/create-character-state': true
} satisfies Record<ReadyStatePlan['endpoint'], true>;
const MOTION = 'estimated:generated-state';
const scopeOf = (projectId: string, stateId: string) => `state-fit:${projectId}:${stateId}`;

export function isGeneratedState(clip: Manifest['rig']['animations'][number] | undefined) {
	return !!(
		clip &&
		clip.id !== DEFAULT_MOVE &&
		clipKind(clip) === 'state' &&
		clip.cells === 1 &&
		clip.source?.endpoint &&
		Object.hasOwn(GENERATED_ENDPOINTS, clip.source.endpoint)
	);
}

export interface StateJointFitView {
	direction: DirectionName;
	hash: Sha256;
	image: Img;
}
export interface StateJointFitTarget {
	stateId: string;
	/** Exact drawn facings that still need joints for the art they show now. */
	views: StateJointFitView[];
	/** Drawn facings whose saved joints already match their art. */
	fitted: DirectionName[];
}
export type StateJointCheckStatus = 'new' | 'queued' | 'running' | 'done' | 'stopped';
export interface StateJointFitQuote {
	projectId: string;
	stateId: string;
	manifestVersion: string;
	keyRevision: number;
	attempt: number;
	checks: { direction: DirectionName; hash: Sha256; status: StateJointCheckStatus }[];
	/** Includes approved checks that are queued but not sent yet. */
	generations: number;
}
export interface StateJointFitReview {
	projectId: string;
	stateId: string;
	manifestVersion: string;
	/** The measured facings, the only ones saved. */
	views: {
		direction: DirectionName;
		hash: Sha256;
		keypoints: Keypoint[];
		qa: ClipQa;
		standing: ReturnType<typeof standingBinding>;
	}[];
	/** One measurement receipt per view, in view order. */
	provenance: Provenance[];
	/** Receipts of paid checks whose joints were not used, naming the State cell they measured: recorded with the fit. */
	unfitted: Provenance[];
	/** Facings whose joints could not be measured: saved without them, and measured again on request. */
	notFitted: DirectionName[];
	/** Facings whose check stopped or failed: never resent here, so they are saved without joints. */
	unchecked: DirectionName[];
}

const changed = () =>
	new LocalizedError(
		'The source or quote changed. Check the cost again before generating.',
		'stateGeneration.changed'
	);
const unfinished = () =>
	new LocalizedError(
		'This attempt has unfinished or unavailable results. Check Activity. No request was resent.',
		'stateGeneration.unfinished'
	);
const unavailable = () =>
	new LocalizedError(
		'This frame does not have all saved views for this Move.',
		'stateCapture.unavailable'
	);
const connect = () =>
	new LocalizedError(
		'PixelLab could not confirm the account. Check your connection and try again.',
		'stateGeneration.connect'
	);
/** No facing gave usable joints. `gates` names the local check that stopped each facing, never provider text. */
export class StateJointsUnusable extends LocalizedError {
	constructor(
		direction: DirectionName,
		readonly gates: Partial<Record<DirectionName, string>> = {}
	) {
		super(`no valid joints found on the ${direction} view`, 'create.errors.validJointsFoundView', {
			direction
		});
	}
}
const noJoints = (direction: DirectionName, gates?: Partial<Record<DirectionName, string>>) =>
	new StateJointsUnusable(direction, gates);
/** An expression redraw keeps the Standing silhouette almost pixel for pixel; a new pose moves limbs well past this. */
const SAME_POSE_IOU = 0.97;

const standingBinding = (input: StandingInputResult) =>
	input.status === 'ready' ? input.stamp : input.status;

/** Verify the measured joints against the same Move source rule used after saving. */
function sourceUsable(
	manifest: Manifest,
	stateId: string,
	direction: DirectionName,
	hash: Sha256,
	keypoints: Keypoint[]
): boolean {
	const probe = structuredClone(manifest);
	const clip = probe.rig.animations.find((entry) => entry.id === stateId)!;
	clip.sources = {
		...clip.sources,
		[direction]: { route: 'import', reference: hash, measured: [keypoints], provenance: [] }
	};
	return !!resolveMoveSource(probe, { clip: stateId, cell: 0 }, [direction])?.views[direction];
}

/** The Standing view a State facing is checked against, as the measurement reads it when no Standing input is bound. */
const standingView = (manifest: Manifest, direction: DirectionName) =>
	manifest.rig.rest?.[direction] ?? implicitStandingView(manifest, direction);

/** Offline: facings still to measure whose drawn State keeps the Standing silhouette, such as an expression-only State. */
export function standingPoseFacings(project: Project, target: StateJointFitTarget) {
	return target.views.flatMap(({ direction, image }) => {
		const view = standingView(project.manifest, direction);
		const standing = view && project.images.get(view.image);
		return standing && maskIoU(image, standing) >= SAME_POSE_IOU ? [direction] : [];
	});
}

/** Whether a drawn facing's saved joints were measured on the art it shows now. */
export function facingFitted(
	clip: Manifest['rig']['animations'][number],
	direction: DirectionName,
	hash: Sha256
) {
	const saved = clip.sources?.[direction];
	return saved?.reference === hash && hasAll(saved.measured?.[0]);
}

/** Offline: the exact drawn facings of a saved generated State and whether each still needs joints. None for a
 *  four-legged body: the check fits only a humanoid. */
export async function stateJointFitTarget(
	project: Project,
	stateId: string
): Promise<StateJointFitTarget | undefined> {
	const { manifest } = project;
	const { rig } = manifest;
	const clip = rig.animations.find((entry) => entry.id === stateId);
	if (!clip || !isGeneratedState(clip) || !humanoidBody(rig)) return;
	const layers = manifest.items.find((item) => item.id === rig.baseItem)?.layers;
	const cells = layers?.length === 1 ? layers[0].cells?.[stateId] : undefined;
	if (!cells) return;
	const target: StateJointFitTarget = { stateId, views: [], fitted: [] };
	for (const { id: direction, mirrorOf } of rig.directions) {
		const hash = cells[direction]?.[0];
		// A State saved without a facing (it came back blank) fits the facings it has.
		if (mirrorOf || !hash) continue;
		const image = project.images.get(hash);
		if (
			!image ||
			image.w !== rig.cell.w ||
			image.h !== rig.cell.h ||
			!opaqueBox(image) ||
			(await cellHash(image)) !== hash
		)
			return;
		if (facingFitted(clip, direction, hash)) target.fitted.push(direction);
		else target.views.push({ direction, hash, image });
	}
	return target;
}

/** Mirrors the queue's resume-safe enqueue order: running, then done, then any stopped record blocks without resending. */
async function checkStatus(
	jobs: JobRec[],
	image: Img,
	attempt: number
): Promise<StateJointCheckStatus> {
	const { hash } = await measurementInput(image);
	const matches = jobs.filter((record) => record.requestHash === hash);
	if (matches.some((record) => record.state === 'queued')) return 'queued';
	if (matches.some(live)) return 'running';
	if (matches.some((record) => record.state === 'done')) return 'done';
	return matches.some((record) => !canReopenQueuedCancellation(record, attempt))
		? 'stopped'
		: 'new';
}

function assertSelected(projectId: string) {
	if (doc.id !== projectId || !projectId.startsWith('rig-')) throw changed();
}
function assertAccount(keyRevision?: number) {
	if (!app.key || app.keyRejected) throw connect();
	if (keyRevision !== undefined && keyRevision !== getKeyRevision()) throw changed();
}

function withFitLock<T>(projectId: string, work: () => Promise<T>): Promise<T> {
	if (!navigator.locks)
		return Promise.reject(
			new LocalizedError(
				'Use a current browser to safely generate States.',
				'stateGeneration.locksUnavailable'
			)
		);
	return navigator.locks.request(
		`pixeldoll-state-fit:${projectId}`,
		{ ifAvailable: true },
		(lock) => {
			if (!lock)
				throw new LocalizedError('Joint fitting is already in progress.', 'stateJointFit.busy');
			return work();
		}
	);
}

async function current(projectId: string, stateId: string) {
	assertSelected(projectId);
	await flushSave();
	const { rec, project } = await loadProject(projectId);
	const target = await stateJointFitTarget(project, stateId);
	if (!target?.views.length) throw unavailable();
	return { rec, project, target, manifestVersion: stableStringify(withoutPlay(rec.manifest)) };
}

/** Free: price the remaining checks. A stopped check blocks the quote because it is never resent automatically. */
export async function quoteStateJointFit(
	projectId: string,
	stateId: string,
	/** The account an earlier approval was checked against: a key changed since refuses the quote. */
	approvedRevision?: number
): Promise<StateJointFitQuote> {
	assertAccount(approvedRevision);
	const keyRevision = getKeyRevision();
	const random = crypto.getRandomValues(new Uint32Array(2));
	const attempt = (random[0] & 0x1fffff) * 2 ** 32 + random[1];
	const { target, manifestVersion } = await current(projectId, stateId);
	const jobs = queue.snapshot().jobs;
	const checks = await Promise.all(
		target.views.map(async ({ direction, hash, image }) => ({
			direction,
			hash,
			status: await checkStatus(jobs, image, attempt)
		}))
	);
	// A stopped check is never resent, but it only leaves its own facing unchecked.
	if (checks.every(({ status }) => status === 'stopped')) throw unfinished();
	const fresh = checks.filter(({ status }) => status === 'new').length;
	const queued = checks.filter(({ status }) => status === 'queued').length;
	if (fresh) {
		await refreshBalance();
		if (app.keyRejected || app.balanceError) throw connect();
		const restriction = planRestriction(app.balance, {
			method: 'POST',
			endpoint: '/estimate-skeleton',
			params: undefined
		});
		if (restriction) throw localizedPlanRestriction(restriction) ?? new Error(restriction);
	}
	assertSelected(projectId);
	assertAccount(keyRevision);
	return {
		projectId,
		stateId,
		manifestVersion,
		keyRevision,
		attempt,
		checks,
		generations: +((fresh + queued) * EST).toFixed(2)
	};
}

/** Paid: runs the approved checks only and returns a review. Writes nothing to the project. */
export function measureStateJoints(
	quote: StateJointFitQuote,
	signal?: AbortSignal,
	/** The Activity scope the checks run under: an AI app's paid start passes its own, so its approval fences them. */
	activityScope?: string
): Promise<StateJointFitReview> {
	return withPaidStateOwnership(() =>
		withFitLock(quote.projectId, () => measure(quote, signal, activityScope))
	);
}

async function measure(
	quote: StateJointFitQuote,
	caller?: AbortSignal,
	activityScope?: string
): Promise<StateJointFitReview> {
	caller?.throwIfAborted();
	const { projectId, stateId, keyRevision, attempt } = quote;
	const assertCurrent = () => {
		assertSelected(projectId);
		assertAccount(keyRevision);
		if (queue.role === 'follower') throw changed();
	};
	assertCurrent();
	const { rec, project, target, manifestVersion } = await current(projectId, stateId);
	if (manifestVersion !== quote.manifestVersion) throw changed();
	const jobs = queue.snapshot().jobs;
	const statuses = await Promise.all(
		target.views.map(({ image }) => checkStatus(jobs, image, attempt))
	);
	const approved = new Map(quote.checks.map((check) => [check.direction, check]));
	// Cheaper is fine (another tab finished a check). New or different checks need a new quote; a stopped one is not resent.
	if (
		target.views.length !== quote.checks.length ||
		target.views.some(({ direction, hash }, index) => {
			const check = approved.get(direction);
			const status = statuses[index];
			return (
				check?.hash !== hash ||
				(status === 'new' && check.status !== 'new') ||
				(status === 'queued' && check.status !== 'new' && check.status !== 'queued')
			);
		})
	)
		throw changed();
	assertCurrent();
	const projectAdmission: db.JobProjectAdmission<JobRec> = {
		projectId,
		admit: (record) => {
			assertCurrent();
			if (stableStringify(withoutPlay(db.asLoaded(record)?.manifest)) !== manifestVersion)
				throw changed();
		}
	};
	const controller = new AbortController();
	const signal = caller ? AbortSignal.any([controller.signal, caller]) : controller.signal;
	const stop = queue.subscribe(() => {
		try {
			assertCurrent();
		} catch (error) {
			controller.abort(error);
		}
	});
	try {
		const scope = activityScope ?? scopeOf(projectId, stateId);
		// Each facing settles on its own, so one failed check does not discard the paid measurements beside it.
		const results = await Promise.allSettled(
			target.views.map(({ direction, image }, index) =>
				statuses[index] === 'stopped' || approved.get(direction)?.status === 'stopped'
					? Promise.reject(unfinished())
					: measureJoints(image, true, signal, scope, {
							attempt,
							projectAdmission,
							quotedEstimate: {
								reuseOnly: approved.get(direction)?.status !== 'new',
								changed: () => {
									throw changed();
								}
							}
						})
			)
		);
		signal.throwIfAborted();
		const moved = results.find(
			(result): result is PromiseRejectedResult =>
				result.status === 'rejected' &&
				result.reason instanceof LocalizedError &&
				result.reason.translation.key === 'stateGeneration.changed'
		);
		if (moved) throw moved.reason;
		assertCurrent();
		const views: StateJointFitReview['views'] = [];
		const provenance: Provenance[] = [];
		const unfitted: Provenance[] = [];
		const notFitted: DirectionName[] = [];
		const unchecked: DirectionName[] = [];
		const gates: Partial<Record<DirectionName, string>> = {};
		// One facing without usable joints no longer costs the others their paid measurement.
		for (const [index, { direction, hash, image }] of target.views.entries()) {
			const result = results[index];
			if (result.status === 'rejected') {
				console.warn(`The ${direction} joint check did not finish.`, result.reason);
				unchecked.push(direction);
				gates[direction] = 'the joint check did not finish';
				continue;
			}
			const { keypoints, record } = result.value;
			const notUsed = (gate: string) => {
				gates[direction] = gate;
				notFitted.push(direction);
				unfitted.push(provOf(record, [`${stateId}/${direction}/0`]));
			};
			const standing = readStandingInput(rec, direction);
			if (standing.status === 'stale') {
				notUsed('Standing changed after this State was drawn');
				continue;
			}
			const restView =
				standing.status === 'ready'
					? { image: standing.stamp.image, keypoints: standing.points }
					: standingView(project.manifest, direction);
			const restJoints = restView?.keypoints;
			// The State's pose can be checked even when no Standing reference artwork is available.
			const rest = (restView && project.images.get(restView.image)) ?? image;
			const found = !!keypoints && hasAll(keypoints);
			const usable = found && sourceUsable(project.manifest, stateId, direction, hash, keypoints);
			const qa =
				found && usable
					? clipQa({
							anim: stateId,
							rest,
							frames: [image],
							measured: [keypoints],
							stray: 0,
							...(restJoints && hasAll(restJoints)
								? { facing: { dir: direction, rest: restJoints } }
								: {})
						})
					: undefined;
			if (!keypoints || !qa || qa.fails.length) {
				notUsed(
					!found
						? 'the joint check did not find every joint'
						: !usable || !qa
							? 'the measured joints cannot pose items on this body'
							: qa.fails.join('; ')
				);
				continue;
			}
			views.push({ direction, hash, keypoints, qa, standing: standingBinding(standing) });
			provenance.push(provOf(record));
		}
		if (!views.length) {
			// Nothing to review, but the checks were paid: keep their receipts.
			if (unfitted.length) await recordChecks(projectId, unfitted);
			const failed = results.find(
				(result): result is PromiseRejectedResult => result.status === 'rejected'
			);
			throw notFitted.length || !failed ? noJoints(notFitted[0], gates) : failed.reason;
		}
		return {
			projectId,
			stateId,
			manifestVersion,
			views,
			provenance,
			unfitted,
			notFitted,
			unchecked
		};
	} catch (error) {
		controller.abort(error);
		throw error;
	} finally {
		stop();
	}
}

/** Pure: the reviewed fit applied to copies of the manifest and skeletons. Mirrored facings derive from their originals. */
export function applyStateJointFit(
	manifest: Manifest,
	skeletons: Record<string, Skeleton> | undefined,
	review: Pick<StateJointFitReview, 'stateId' | 'provenance'> &
		Partial<Pick<StateJointFitReview, 'unfitted'>> & {
			views: Pick<StateJointFitReview['views'][number], 'direction' | 'hash' | 'keypoints'>[];
		}
): { manifest: Manifest; skeletons: Record<string, Skeleton> } {
	const next = structuredClone(manifest);
	const nextSkeletons = { ...skeletons };
	const { rig } = next;
	const clip = rig.animations.find((entry) => entry.id === review.stateId);
	const base = next.items.find((item) => item.id === rig.baseItem);
	if (!clip || !base || review.provenance.length !== review.views.length) throw changed();
	const start = base.provenance.length;
	base.provenance = withReceipts([...base.provenance, ...review.provenance], review.unfitted ?? []);
	const sources = { ...clip.sources };
	for (const [index, { direction, hash, keypoints }] of review.views.entries()) {
		sources[direction] = {
			route: 'import',
			reference: hash,
			referenceKeypoints: keypoints,
			keypoints: [keypoints],
			measured: [keypoints],
			motion: MOTION,
			provenance: [start + index]
		};
		nextSkeletons[cellKey(clip.id, direction, 0)] = fromApi(keypoints, rig.cell);
	}
	clip.sources = sources;
	const fitted = new Set(review.views.map(({ direction }) => direction));
	for (const { id, mirrorOf } of rig.directions) {
		const original =
			mirrorOf && fitted.has(mirrorOf) && nextSkeletons[cellKey(clip.id, mirrorOf, 0)];
		if (original) nextSkeletons[cellKey(clip.id, id, 0)] = flipSkeleton(original, rig.cell.w);
	}
	return { manifest: next, skeletons: nextSkeletons };
}

/** Appends receipts not already recorded: measuring again re-attaches to the same paid check. */
const withReceipts = (provenance: Provenance[], receipts: Provenance[]) => [
	...provenance,
	...receipts.filter(
		(receipt) =>
			!provenance.some(
				({ requestHash, createdAt }) =>
					requestHash === receipt.requestHash && createdAt === receipt.createdAt
			)
	)
];

/** Records the receipts of paid checks that fitted no facing, so recorded spend keeps them. */
async function recordChecks(projectId: string, receipts: Provenance[]) {
	await db.update<StoredProject>('projects', projectId, (record) => {
		const base = record?.manifest.items.find((item) => item.id === record.manifest.rig.baseItem);
		if (!record || !base) throw changed();
		base.provenance = withReceipts(base.provenance, receipts);
		record.savedAt = new Date().toISOString();
		return record;
	});
	if (doc.id === projectId) await openProject(projectId, { quiet: true });
	else await syncStoredProject(projectId);
}

/** Free: publishes reviewed joints, sources, skeletons and provenance together, or nothing. Gear is left unchanged. */
export function saveStateJointFit(review: StateJointFitReview): Promise<void> {
	return withFitLock(review.projectId, () => save(review));
}

async function save(review: StateJointFitReview): Promise<void> {
	const { projectId, stateId, manifestVersion } = review;
	const blocked = directionEditsBlocked(projectId);
	if (blocked) throw blocked;
	const { target, manifestVersion: saved } = await current(projectId, stateId);
	// Exactly the reviewed facings are saved, each still needing joints for the art it was measured on.
	const open = new Map(target.views.map(({ direction, hash }) => [direction, hash]));
	if (
		saved !== manifestVersion ||
		!review.views.length ||
		new Set(review.views.map(({ direction }) => direction)).size !== review.views.length ||
		review.views.some(({ direction, hash }) => open.get(direction) !== hash)
	)
		throw changed();
	await db.update<StoredProject>('projects', projectId, (record) => {
		assertSelected(projectId);
		if (!record || stableStringify(withoutPlay(db.asLoaded(record)?.manifest)) !== manifestVersion)
			throw changed();
		// Standing heads can change independently of the manifest while a review is open.
		for (const { direction, standing } of review.views)
			if (
				stableStringify(standingBinding(readStandingInput(record, direction))) !==
				stableStringify(standing)
			)
				throw changed();
		// Applied inside the transaction so concurrent skeleton writes for other cells are kept.
		const result = applyStateJointFit(record.manifest, record.skeletons, review);
		for (const { direction } of review.views)
			if (!resolveMoveSource(result.manifest, { clip: stateId, cell: 0 }, [direction]))
				throw noJoints(direction);
		record.manifest = result.manifest;
		record.skeletons = result.skeletons;
		record.savedAt = new Date().toISOString();
		return record;
	});
	if (doc.id === projectId) await openProject(projectId, { quiet: true });
	else await syncStoredProject(projectId);
}

/** Measures a just-saved generated State's joints with the generations its price included, so gear can follow it there
 *  (joint-follow.md). Nothing is resent: a check that stops leaves those facings without joints, and Fit joints in Moves
 *  offers them again. */
export async function measureNewStateJoints(
	projectId: string,
	stateId: string,
	/** The approved generations and the key revision its account was verified at; undefined: another account (or none) is
	 *  connected than the one that approved the price. */
	approved: { generations: number; keyRevision: number } | undefined
) {
	try {
		const { project } = await loadProject(projectId);
		if (!(await stateJointFitTarget(project, stateId))?.views.length) return;
		if (!approved) throw connect();
		const quote = await quoteStateJointFit(projectId, stateId, approved.keyRevision);
		if (quote.generations > approved.generations || quote.keyRevision !== approved.keyRevision)
			throw changed();
		const review = await measureStateJoints(quote);
		if (review.views.length) await saveStateJointFit(review);
		if (!review.notFitted.length && !review.unchecked.length) return;
		toast(message('stateGeneration.jointsPartly'), { tone: 'warning' });
	} catch (error) {
		toast(message('stateGeneration.jointsUnmeasured'), { tone: 'warning', error });
	}
}
