// Character creation freezes standing art. Generation measures missing joints for the exact source it uses.
import { bodyMoveReviewBinding } from '../lib/frames/body-move-input.ts';
import { automationEnabled } from '../lib/renderer.ts';
import {
	canReuseActivity,
	live,
	queue,
	reopenableCancellation,
	requestIdentity,
	retryableEstimate,
	type EstimateRetryIntent,
	type JobRec,
	type SubmitCredential
} from '../lib/pixellab/queue.ts';
import {
	registerForMove,
	registrationChanged,
	standingRegistrationRequest,
	type MoveRegistrationApproval
} from './moveRegistration.ts';
import { reportedUsage } from '../lib/pixellab/activity.ts';
import { prepareRigSetupLooks } from '../lib/items/variations.ts';
import { managedMoveAccess } from './pixelLabCharacterLink.ts';
import {
	PaidStepError,
	RequestStoppedError,
	spentGens,
	type PaidFailure,
	type PaidOption,
	type PaidReview,
	type PaidView
} from '../lib/pixellab/paid-results.ts';
import {
	MOVE_TEMPLATES,
	baseAnimation,
	frameOrder,
	png,
	routes,
	savedCharacterActionTemplate,
	type Direction,
	type Req,
	type SubmitResponse
} from '../lib/pixellab/routes.ts';
import { base64ToBytes, bytesToBase64, decodePng, makeImg, type Img } from '../lib/image/png.ts';
import type { ImageReference } from '../lib/image/reference.ts';
import { sha256, stableStringify } from '../lib/image/hash.ts';
import { encodePngBytes } from '../lib/image/pngraw.ts';
import * as db from '../lib/store/db.ts';
import {
	keptMoveReceiptKey,
	loadProject,
	readStoredImage,
	type KeptMoveReceipt,
	type StoredProject
} from '../lib/store/project.ts';
import { sameClipName, withClipWriteLock } from './clipName.ts';
import { stateAttempts } from './stateRecovery.ts';
import {
	MAX_FRAME,
	canvasLift,
	frameChangeText,
	frameFacts,
	freeOf,
	makeRoom,
	reframeCharacter,
	roomShort,
	roundedFrame,
	standingRoom,
	type FrameChange
} from '../lib/rig/reframe.ts';
import { itemContent, retainMoveChoices } from '../lib/store/identity.ts';
import { HEADROOM_MIN, buildRig } from '../lib/rig/freeze.ts';
import { liftToFit, normalize, opaqueBox } from '../lib/rig/normalize.ts';
import { maskIoU } from '../lib/image/similarity.ts';
import { flipH } from '../lib/rig/mirror.ts';
import {
	artFacing,
	isHorizontalFacing,
	sideFacingAvailable,
	southDiagonal,
	type HorizontalFacing,
	type SideFacingAngle
} from '../lib/rig/sideFacing.ts';
import {
	ANCHORS,
	DEFAULT_MOVE,
	DIRECTIONS,
	baseHashOf,
	cellHash,
	cellKey,
	cellKeys,
	storedCellHashes,
	defaultMs,
	playlist,
	rigArtworkVersion,
	validateRig,
	type ClipSource,
	type DirectionName,
	type ItemDrawing,
	type Keypoint,
	type RigAnimation,
	type RigDirection,
	type Rig,
	type Sha256
} from '../lib/rig/rig.ts';
import { anchorsOf, flipSkeleton, type Skeleton } from '../lib/rig/skeleton.ts';
import { readStandingInput } from '../lib/rig/standing-input.ts';
import {
	implicitStandingView,
	ItemStandingChangedError,
	standingReviewBinding,
	type EquipmentStandingReview,
	type RequestStandingReview,
	type StandingReviewBinding
} from '../lib/rig/standing-review.ts';
import { LABELS, armDepth, authoredPoses, fromApi, hasAll, toApi } from '../lib/rig/poses.ts';
import {
	importedClipSource,
	redoAfterSave,
	rigReady,
	setupRedoMoves,
	unposedView
} from '../lib/rig/setup.ts';
import { fixedFacingLocomotion, importedPoseIssues } from '../lib/rig/pose-review.ts';
import { PaletteRepairUnavailable, repairBodyPalette } from '../lib/rig/palette.ts';
import {
	RIG_GATES,
	actionOf,
	bodyComponents,
	clipQa,
	MISSING_JOINTS,
	poseBatches,
	poseCallGens,
	rawClip,
	type ClipQa
} from '../lib/rig/clips.ts';
import {
	anchorable,
	canAnchor,
	canPose,
	canPoseItem,
	canSheet,
	clipKeypoints,
	ITEM_SHEET_CHANGED,
	itemDrawingFor,
	itemImageEditTier,
	itemSheetWindows,
	posable,
	repairGridPlan,
	planAnchoredMove,
	itemPlanMinimumTier,
	assertItemBodyGuides,
	heldGridBodyGuides,
	itemFitStandingReview,
	itemGridStandingDirs,
	itemPoseBatches,
	itemPoseBatchGens,
	poseFitIssues
} from '../lib/items/items.ts';
import { itemAnimationSlot, requireSlot } from '../lib/items/slots.ts';
import { itemMoveFrame } from '../lib/items/move-frame.ts';
import {
	animateAnchoredItem,
	baseCell,
	poseItemClip,
	regridClip,
	sheetItemMove,
	PartialMoveError,
	type ItemViewTitle,
	type RepairReview,
	type RigCtx
} from '../lib/items/run.ts';
import { directionLabel } from './experience/movement.ts';
import { directionInline, directionNames } from './directionKeys.ts';
import { coverage } from './itemRoute.ts';
import { applyStandingItemJoints, standingItemJointSources } from './itemJointFit.ts';
import {
	CURRENT_FORMAT,
	type CellKey,
	type Item,
	type Manifest,
	type Project,
	type Provenance
} from '../lib/store/manifest.ts';
import {
	baseClothesIn,
	basePrompt,
	creatureLooks,
	looksOf,
	moveName,
	withoutBaseBody
} from './model.ts';
import { moveLooks } from './appearanceDescription.ts';
import {
	FACING_ROTATION_GENS,
	facingRotationRequest,
	rotationAnchors,
	rotationMidpoint,
	sideRotationDirections
} from './facingRotation.ts';
import {
	moveReferenceView,
	moveRequestReference,
	moveStandingInputs,
	moveStartImages,
	moveStartMatches,
	moveSourceFitsGeometry,
	moveSourceMatches,
	resolveMoveSource,
	savedReplacementSource,
	type MoveSource,
	type MoveStandingInputs
} from './moveSource.ts';
import {
	affectedMoveDirections,
	applyMoveLoop,
	movePlaybackChanged,
	clearMovePoseData,
	invalidateMoveItems,
	moveCandidateHasStructuralFailure,
	moveCandidateInput,
	moveCandidateMatches,
	moveRigVersion,
	type MoveCandidate
} from './replaceMove.ts';
import {
	BODY_TYPES,
	DETAIL_VALUES,
	MODEL_IDS,
	OUTLINE_VALUES,
	bodyErrors,
	bodyTemplate,
	characterReferenceIssue,
	facingErrors,
	modelOf,
	sizeErrors,
	type CharacterModel
} from './characterConfig.ts';
import { skeletonInput, unpadSkeleton } from '../lib/rig/estimate.ts';
import { splitBase } from '../lib/dress/regions.ts';
import { deriveMaterials, hasCompleteCells } from '../lib/dress/dress.ts';
import { saveSplit } from '../lib/dress/project.ts';
import {
	defaultMoveFrameCount,
	gaitTemplate,
	moveFrameCounts,
	moveReferenceEnd,
	moveTemplatePrompt,
	type MoveAnimationOptions
} from './moveAnimationOptions.ts';
import { cellImg } from '../lib/compose/compose.ts';
import {
	blockingIssues,
	errorKey,
	errorMessage,
	errorText,
	errorTranslation,
	LocalizedError,
	message,
	PreflightWarning,
	sameMessage,
	type Message
} from '../lib/message.ts';
import {
	CREDIT_USD_PER_CHECK,
	localizedPlanRestriction,
	PIXMINIMAX_MINIMUM_TIER
} from '../lib/pixellab/plans.ts';
import {
	EST,
	estimate,
	extendable,
	fixedPoses,
	genDirs,
	IMPORTED_MOTION,
	isAuthoredAction,
	itemJointChecks,
	itemJointHashes,
	itemMoveFrameIssue,
	moveAnimationModel,
	moveDirections,
	moveEstimate,
	moveFrames,
	moveMotionFrames,
	moveMotionGens,
	moveMotionSource,
	moveSpecForFacing,
	partialMoveTemplateIssue,
	moveChecksStart,
	dirsToCheckStart,
	humanoidBody,
	moveTemplate,
	nativeMoveTemplate,
	nativeTemplateMotion,
	usesMoveTemplate,
	nativeMoveGens,
	nativeMoveCell,
	pricesOnRegisteredCanvas,
	type MoveFrameSpec
} from './movePricing.ts';
import { skeletonPresetMode } from './moveActions.ts';
import { activityStateMessage } from './generationStatus.ts';
import type { WhisperKey } from 'whisper-i18n/svelte';
import en from '../locales/en.json';

/** The form sends an exact prompt, frame, camera and explicit direction plan. */
export const createMinimumTier = (spec: Pick<CreateSpec, 'sideFacingAngle'>) =>
	spec.sideFacingAngle === 22.5 ? PIXMINIMAX_MINIMUM_TIER : 0;

export interface CreateSpec {
	/** Displayed using the locale's default label, with the same public alias stem in every language. */
	unnamed?: true;
	sideFacingAngle?: SideFacingAngle;
	facingRerolls?: Partial<Record<HorizontalFacing, number>>;
	reference?: ImageReference;
	/** Absent: humanoid (PixelLab's mannequin template). Four-legged draws on the quadruped template (bodyTemplate). */
	bodyType?: 'four-legged';
	description: string;
	name: string;
	seed: number;
	size: number;
	frame?: number;
	directions: RigDirection[];
	view?: Rig['view'];
	exactPrompt?: boolean;
	/** Advanced: Pro or Pro Flash draws instead of V3 (absent = V3); outline and detail are V3 style hints. */
	model?: Exclude<CharacterModel, 'v3'>;
	outline?: string;
	detail?: string;
	activityScope?: string;
	projectId?: string;
	/** Recovery may reuse this exact draw without spending again. */
	approvedRecovery?: CreateRecoveryApproval;
	/** Preflight warnings (PreflightWarning ids) the user chose to generate past. */
	acceptedWarnings?: string[];
	/** Rows the drawn views sit above the fixed floor (canvasLift), chosen from the sizes when the creation starts: characters
	 *  of one body and frame size share a placement, and a resumed draft keeps the original placement. */
	lift?: number;
}
const CELL = 64;
// Read-only receipt lookup includes previously completed render attempts. New renders submit once.
const CLIP_ATTEMPTS = 2;

export const creationLooks = (
	spec: Pick<CreateSpec, 'description' | 'exactPrompt' | 'bodyType'>
) => {
	if (spec.bodyType) return creatureLooks(withoutBaseBody(spec.description));
	if (!spec.exactPrompt) return looksOf(spec.description);
	return looksOf(
		withoutBaseBody(spec.description).trim() || 'humanoid base body',
		baseClothesIn(spec.description) ?? null
	);
};
/** The first, paid drawing call: Character V3 from text, or Pro or Pro Flash when chosen in Advanced. */
export function drawRequest(
	spec: Pick<
		CreateSpec,
		| 'description'
		| 'exactPrompt'
		| 'size'
		| 'view'
		| 'model'
		| 'outline'
		| 'detail'
		| 'reference'
		| 'bodyType'
	>,
	seed: number | undefined
): Req {
	const common = {
		// The base body line describes a humanoid; a four-legged body is drawn from the user's words alone.
		description:
			spec.exactPrompt || spec.bodyType ? spec.description : basePrompt(spec.description),
		image_size: { width: spec.size, height: spec.size },
		view: spec.view ?? 'low top-down',
		template_id: bodyTemplate(spec.bodyType),
		...(seed === undefined ? {} : { seed })
	};
	const reference = spec.reference;
	if (spec.model === 'standard')
		return routes.createCharacterStandard({
			...common,
			...(reference ? { directions: { south: png(reference.base64) } } : {}),
			...(spec.outline ? { outline: spec.outline } : {}),
			...(spec.detail
				? { detail: spec.detail === 'highly detailed' ? 'high detail' : spec.detail }
				: {})
		});
	if (spec.model === 'pro')
		return routes.createCharacterPro({
			...common,
			no_background: true,
			...(reference ? { method: 'create_from_concept', concept_image: png(reference.base64) } : {})
		});
	return spec.model === 'pro-flash'
		? routes.createCharacterProFlash({
				...common,
				...(reference
					? {
							style_image: {
								image: png(reference.base64),
								size: { width: reference.width, height: reference.height },
								usage_description:
									'Use this image as guidance for the character design and pixel art style.'
							}
						}
					: {})
			})
		: routes.createCharacterV3({
				...common,
				...(reference ? { reference_image: png(reference.base64) } : {}),
				no_background: true,
				...(spec.outline ? { outline: spec.outline } : {}),
				...(spec.detail ? { detail: spec.detail } : {})
			});
}
/** Pro returns its views as an unlabeled list in PixelLab's direction order, which DIRECTIONS shares (verified live
 * 2026-11-13); the other models label each view by direction already. */
export const labelViews = <T extends { label: string }>(
	model: CreateSpec['model'],
	views: T[]
): T[] =>
	model === 'pro'
		? views.map((v) => ({ ...v, label: DIRECTIONS[Number(v.label)] ?? v.label }))
		: views;

// ---------- queue helpers ----------
/** Cancel sibling continuations when one direction fails; already submitted jobs remain queue-owned. */
const generationAttempts = new WeakMap<AbortSignal, number>();
const moveRequestReviews = new WeakMap<AbortSignal, RequestStandingReview>();
const moveDispatchGuards = new WeakMap<AbortSignal, () => Promise<void>>();
const generationMinimumTiers = new WeakMap<AbortSignal, number>();
interface GenerationRecovery {
	intent: EstimateRetryIntent;
	rawHashes: Set<string>;
	checkHashes: Set<string>;
	tail: Promise<void>;
}
const measurementRecoveries = new WeakMap<AbortSignal, GenerationRecovery>();
interface MoveReplayView {
	direction: Direction;
	gens: number;
	receipts: { id: string; hash: string }[];
}
interface MoveReplayApproval {
	input: string;
	views: MoveReplayView[];
}
const reviewedMoveReplays = new WeakMap<AbortSignal, MoveReplayView>();
interface CreateRecoveryApproval {
	receipts: { id: string; hash: string }[];
	rotations: string[];
}
const reviewedCreateRuns = new WeakMap<AbortSignal, CreateRecoveryApproval>();
const createPurchaseScopes = new WeakMap<AbortSignal, { revision: number; reuseOnly: boolean }>();
const missingCreateReceipt = () =>
	new LocalizedError(
		'A paid result is missing from this browser’s storage.',
		'create.errors.resultMissingStorage'
	);
/** A request a review would still have to buy: nothing is sent while a flow is priced or reviewed from the cache. */
class Unpaid extends Error {
	constructor(
		readonly path: string,
		readonly running = false
	) {
		super(`${path} is not in the request cache`);
	}
}
/** One direction replayed from the request cache only: the completed records it reused and the joint checks still unbought. */
interface DryRun {
	creationActivity?: { scope: string; bound: boolean };
	/** A persisted continuation can already have submitted requests that were still unbought in its review. */
	resuming?: { scope: string; receipts: MoveReplayView['receipts'] };
	records: JobRec[];
	/** In-flight requests a creation review priced as already submitted. */
	inFlight?: JobRec[];
	checks: number;
	unmeasured: boolean;
	/** A joint check of this replay is still at PixelLab, so what follows it is not known yet. */
	running: boolean;
	/** A request the stopped flow canceled before sending was never bought; a continuation on a new attempt sends it. */
	reopensCanceled?: boolean;
	/** Stopped records the replay met: a lost one may have charged without reporting it. */
	stopped?: JobRec[];
	/** A body render of this replay passed its identity, layout and pixel checks (renderClip), before its joint checks. */
	rendered?: boolean;
}
/** Runs of a free choice (Keep without fitting items, Save the finished views): every request is read from the cache, never
 *  sent. A missing record stops the run so the review is shown again; a stopped joint check leaves its frame unmeasured. */
const cacheOnlyRuns = new WeakMap<AbortSignal, CacheOnly>();
/** `receipts`: the exact records the review replayed for the free choice; any other record is not what was reviewed. */
type CacheOnly = { receipts?: ReadonlySet<string> };
/** In a review's replay, every frame's lookup settles before the first failure is thrown: a replay that stopped on one frame
 *  still prices the checks of its siblings and meets their receipts, so a free choice and the spent total reflect every
 *  frame. A live run fails at once instead, so its scope cancels sibling checks before they are sent. */
async function settledAll<T>(work: Promise<T>[], signal?: AbortSignal): Promise<T[]> {
	if (!signal || !dryRuns.has(signal)) return Promise.all(work);
	const results = await Promise.allSettled(work);
	const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
	if (failed) throw failed.reason;
	return results.map((r) => (r as PromiseFulfilledResult<T>).value);
}
/** A joint check a cache-only run found stopped: its outcome is unknown, so the frame is unmeasured and never sent again. */
class StoppedCheck extends Error {}
/** Every receipt a replay met, completed or stopped, once each: a stopped request's reported charge is still spent. */
const receiptsOf = (records: readonly JobRec[]) => [
	...new Map(records.map((r) => [r.id, r])).values()
];
/** The receipts replayed views met, completed and stopped, as a free choice is bound to them. */
const receiptIds = (views: readonly Pick<ReplayedView, 'records' | 'stopped'>[]) =>
	receiptsOf(views.flatMap((v) => [...v.records, ...v.stopped]))
		.map((r) => r.id)
		.sort();
/** Whether any of these records may have charged more than it reported (the paid review's spentUnknown). */
const costUnknown = (records: readonly JobRec[]) =>
	records.some((r) => !!r.costUnknown || r.state === 'lost');
const dryRuns = new WeakMap<AbortSignal, DryRun>();
/** The finished record a resume-safe run of `req` would return (done, or stopped and replayed), never one still running. */
export async function latestOutcome(req: Req): Promise<JobRec | undefined> {
	const matches = await requestMatches(req);
	return matches.some(live) ? undefined : (matches.find((r) => r.state === 'done') ?? matches[0]);
}
/** Ledger records of this exact request, newest first. */
async function requestMatches(req: Req): Promise<JobRec[]> {
	const { requestHash } = await requestIdentity(req);
	return queue
		.snapshot()
		.jobs.filter((r) => r.requestHash === requestHash)
		.sort((a, b) => b.createdAt - a.createdAt);
}
/** The completed record a real run of `req` would reuse, or why it cannot: Unpaid, or the stopped record it would replay. */
async function dryRecord(req: Req, label: string, dry: DryRun): Promise<JobRec> {
	let matches = await requestMatches(req);
	if (dry.creationActivity) {
		const { scope, bound } = dry.creationActivity;
		matches = matches.filter((record) => canReuseActivity(record, scope, bound));
	}
	if (dry.resuming) {
		const { scope, receipts } = dry.resuming;
		// Reconstruct the approved quote. Dispatch still goes through the queue, which reuses live or done
		// submissions and surfaces terminal outcomes without resending.
		matches = matches.filter(
			(record) => record.activityScope !== scope || receipts.some(({ id }) => id === record.id)
		);
	}
	const done = matches.find((r) => r.state === 'done');
	if (done) {
		if (!dry.records.includes(done)) dry.records.push(done);
		return done;
	}
	const active = matches.find(live);
	if (active) {
		dry.inFlight?.push(active);
		throw new Unpaid(req.path, true);
	}
	const stopped = dry.reopensCanceled
		? matches.find((r) => !reopenableCancellation(r)) // the real run's rule, without its attempt number
		: matches[0];
	// A resume-safe request replays its stopped record instead of sending again, so only a new seed can buy another.
	if (stopped) {
		(dry.stopped ??= []).push(stopped);
		throw new PaidStepError(
			`${label}: ${stopped.state}. Generation stopped without resending.`,
			'create.errors.requestStoppedResume',
			{
				state: activityStateMessage(stopped.state),
				error: stopped.error ? ` (${stopped.error.slice(0, 160)})` : ''
			},
			{ step: req.path, failure: 'stopped', recordId: stopped.id }
		);
	}
	throw new Unpaid(req.path);
}
export async function parallelGeneration<T>(
	tasks: ((signal: AbortSignal) => Promise<T>)[],
	attempt?: number,
	recovery?: GenerationRecovery,
	minimumTier = 0,
	cacheOnly?: CacheOnly,
	replay?: MoveReplayView[],
	guard?: () => Promise<void>,
	requestReviews?: readonly RequestStandingReview[]
): Promise<T[]> {
	const scope = new AbortController();
	return Promise.all(
		tasks.map(async (task, index) => {
			try {
				scope.signal.throwIfAborted();
				const view = replay?.[index];
				const review = requestReviews?.[index];
				const signal = view || review ? AbortSignal.any([scope.signal]) : scope.signal;
				if (view) reviewedMoveReplays.set(signal, view);
				if (review) moveRequestReviews.set(signal, review);
				if (guard) moveDispatchGuards.set(signal, guard);
				if (!view && cacheOnly) cacheOnlyRuns.set(signal, cacheOnly);
				if (!view && recovery) measurementRecoveries.set(signal, recovery);
				generationMinimumTiers.set(signal, minimumTier);
				if (Number.isSafeInteger(attempt)) generationAttempts.set(signal, attempt!);
				return await task(signal);
			} catch (e) {
				scope.abort(e);
				throw e;
			}
		})
	);
}

/** A request's English label (the ledger and reports), optionally with the title Activity shows in the user's words. */
export type JobLabel = string | { text: string; title: Message };
export const FINDING_JOINTS: JobLabel = {
	text: 'Finding joints',
	title: message('activity.findingJoints')
};
/** What each running flow's Activity scope works on (such as "Hurt · Steel sword"), so its joint checks name it. */
const scopeSubjects = new Map<string, string>();
export function nameActivityScope(scope: string | undefined, subject: string) {
	if (scope) scopeSubjects.set(scope, subject);
}
export const jobTitle = (jobLabel: Exclude<JobLabel, string>, activityScope?: string) => {
	const subject = jobLabel === FINDING_JOINTS && activityScope && scopeSubjects.get(activityScope);
	return subject ? message('activity.findingJointsFor', { name: subject }) : jobLabel.title;
};
async function settleCreatePurchase(
	record: JobRec,
	req: Req,
	signal: AbortSignal,
	revision: number,
	activityScope?: string
): Promise<JobRec> {
	const owned = record.activityScope === activityScope;
	if (owned && record.state === 'queued' && !(await queue.canResumeBoundSubmission(record.id)))
		await queue.cancel(record.id, true);
	const wait = new AbortController();
	let canceling = false;
	const unsubscribe = queue.subscribe(({ jobs }) => {
		if (canceling || jobs.find(({ id }) => id === record.id)?.state !== 'queued') return;
		const minimum = generationMinimumTiers.get(signal) ?? 0;
		const restriction = queue.planBlocks(req, minimum);
		const sameCredential = revision === queue.credentialRevision;
		if (sameCredential && !restriction) return;
		if (!owned) {
			wait.abort(
				restriction
					? (localizedPlanRestriction(restriction) ?? new Error(restriction))
					: createCredentialChanged()
			);
			return;
		}
		canceling = true;
		void queue.cancel(record.id, true).catch((error: unknown) => wait.abort(error));
	});
	try {
		return await queue.settled(record.id, AbortSignal.any([signal, wait.signal]));
	} finally {
		unsubscribe();
	}
}

const createCredentialChanged = () =>
	new LocalizedError(
		'Reconnect the original PixelLab account to continue this request.',
		'connectSheet.reconnect'
	);

const templatePurchases = new WeakMap<AbortSignal, SubmitCredential>();

export async function run(
	req: Req,
	jobLabel: JobLabel,
	tag: string,
	cache = false,
	resumeSafe = req.method === 'POST',
	signal?: AbortSignal,
	activityScope?: string,
	approval?: {
		attempt: number;
		quotedEstimate: { reuseOnly: boolean; changed: () => never };
		projectAdmission?: db.JobProjectAdmission<JobRec>;
	},
	projectAdmission?: db.JobProjectAdmission<JobRec>
): Promise<JobRec> {
	signal?.throwIfAborted();
	const label = typeof jobLabel === 'string' ? jobLabel : jobLabel.text;
	const dry = signal && dryRuns.get(signal);
	if (dry) return dryRecord(req, label, dry);
	const createReview = signal && reviewedCreateRuns.get(signal);
	if (createReview) {
		const { requestHash } = await requestIdentity(req);
		const receipt = createReview.receipts.find(({ hash }) => hash === requestHash);
		if (receipt) {
			const saved = queue
				.snapshot()
				.jobs.find((r) => r.id === receipt.id && r.requestHash === requestHash);
			if (!saved) throw missingCreateReceipt();
			const result = live(saved) ? await queue.settled(saved.id) : saved;
			if (result.state !== 'done') throw missingCreateReceipt();
			return result;
		}
		if (!createReview.rotations.includes(requestHash)) throw missingCreateReceipt();
	}
	const replay = signal && reviewedMoveReplays.get(signal);
	if (replay) {
		const { requestHash } = await requestIdentity(req);
		signal?.throwIfAborted();
		const expected = replay.receipts.find((r) => r.hash === requestHash);
		if (expected) {
			const saved = queue
				.snapshot()
				.jobs.find(
					(r) => r.id === expected.id && r.requestHash === requestHash && r.state === 'done'
				);
			if (!saved) throw changedMoveReplay();
			return saved;
		}
		if (!replay.gens) throw changedMoveReplay();
	}
	const cacheOnly = signal && cacheOnlyRuns.get(signal);
	if (cacheOnly) {
		const reviewed = (r: JobRec) => !cacheOnly.receipts || cacheOnly.receipts.has(r.id);
		const matches = await requestMatches(req),
			done = matches.find((r) => r.state === 'done');
		if (done && reviewed(done)) return done;
		if (!done && req.path === '/estimate-skeleton' && matches.some(reviewed) && !matches.some(live))
			throw new StoppedCheck();
		throw new LocalizedError(
			'A result this free choice reuses is no longer saved, so nothing was requested. Review the move again.',
			'create.errors.freeChoiceCacheMissing'
		);
	}
	const recovery = signal ? measurementRecoveries.get(signal) : undefined;
	if (recovery) {
		const { requestHash } = await requestIdentity(req);
		const completed = queue
			.snapshot()
			.jobs.find((record) => record.requestHash === requestHash && record.state === 'done');
		if (req.path !== '/estimate-skeleton' && (!recovery.rawHashes.has(requestHash) || !completed))
			throw new LocalizedError(
				'Joint-check recovery cannot generate or re-roll body artwork. Existing results were kept.',
				'create.errors.jointCheckRecoveryCannot'
			);
		signal?.throwIfAborted();
		// Consume a reviewed check once, including when another tab already completed it. Repeated frames cannot buy it twice.
		const allowed = req.path === '/estimate-skeleton' && recovery.checkHashes.delete(requestHash);
		if (completed) return completed;
		if (!allowed)
			throw new LocalizedError(
				'Cached joint results changed. Review the body frames again before continuing. No replacement request was made.',
				'create.errors.cachedJointResultsChanged'
			);
	}
	const guard = signal && moveDispatchGuards.get(signal);
	if (guard) {
		await guard();
		signal?.throwIfAborted();
	}
	const createPurchase = signal && createPurchaseScopes.get(signal);
	if (createPurchase?.reuseOnly && signal) {
		const matches = await requestMatches(req);
		const cached = matches.find((record) => record.state === 'done');
		if (cached) return cached;
		const active = matches.find((record) => record.activityScope === activityScope && live(record));
		if (active) {
			const saved = await settleCreatePurchase(
				active,
				req,
				signal,
				createPurchase.revision,
				activityScope
			);
			if (saved.state === 'done') return saved;
		}
		throw new LocalizedError(
			'Review the character before continuing. No request was sent.',
			'create.errors.requestStoppedResume',
			{ state: activityStateMessage('canceled'), error: '' }
		);
	}
	if (createPurchase) {
		if (createPurchase.revision !== queue.credentialRevision) throw createCredentialChanged();
		const restriction = queue.planBlocks(req, signal ? generationMinimumTiers.get(signal) : 0);
		if (restriction) throw localizedPlanRestriction(restriction) ?? new Error(restriction);
	}
	const rec = await queue.enqueue(req, {
		label,
		...(typeof jobLabel === 'string' ? {} : { title: jobTitle(jobLabel, activityScope) }),
		tag,
		cache,
		resumeSafe,
		signal,
		activityScope,
		minimumTier: signal ? (generationMinimumTiers.get(signal) ?? 0) : 0,
		...(createPurchase && { bindSubmitCredential: true }),
		approvedCredential: signal && templatePurchases.get(signal),
		reuseAcrossScopesForCredential: req.path === '/create-character-v3' && tag === 'studio-move',
		attempt: approval?.attempt ?? (signal ? generationAttempts.get(signal) : undefined),
		quotedEstimate: approval?.quotedEstimate,
		projectAdmission: projectAdmission ?? approval?.projectAdmission,
		standingReview: req.method === 'POST' && signal ? moveRequestReviews.get(signal) : undefined,
		...(recovery && req.path === '/estimate-skeleton' ? { estimateRetry: recovery.intent } : {})
	});
	// Queue cancellation is consumer-aware: a failed flow cannot cancel deduplicated work another flow still needs.
	signal?.throwIfAborted();
	const r = !live(rec)
		? rec
		: createPurchase && signal
			? await settleCreatePurchase(rec, req, signal, createPurchase.revision, activityScope)
			: await queue.settled(rec.id, approval ? signal : undefined);
	signal?.throwIfAborted();
	if (r.state !== 'done')
		throw new RequestStoppedError(
			`${label}: ${r.state}${r.error ? ` (${r.error.slice(0, 160)})` : ''}${resumeSafe ? '. Generation stopped without resending. Review this request in Activity before starting again.' : ''}`,
			resumeSafe ? 'create.errors.requestStoppedResume' : 'create.errors.requestStopped',
			{
				state: activityStateMessage(r.state),
				error: r.error ? ` (${r.error.slice(0, 160)})` : ''
			},
			r.id
		);
	return r;
}
export const b64 = async (im: Img) => bytesToBase64(await encodePngBytes(im));

async function padStandardReference(
	reference: ImageReference,
	size: number
): Promise<ImageReference> {
	if (reference.width === size && reference.height === size) return reference;
	const source = await decodePng(base64ToBytes(reference.base64));
	const canvas = makeImg(size, size);
	const left = Math.floor((size - source.w) / 2);
	const top = Math.floor((size - source.h) / 2);
	for (let row = 0; row < source.h; row++) {
		const start = row * source.w * 4;
		canvas.data.set(
			source.data.subarray(start, start + source.w * 4),
			((top + row) * size + left) * 4
		);
	}
	return { base64: await b64(canvas), width: size, height: size };
}
/** Result images of a record, in frame order (labels "south/3" or "3"; character rotations are labeled by direction). */
export async function imagesOf(
	r: JobRec,
	read?: (sha: string) => Promise<Img>
): Promise<{ label: string; img: Img }[]> {
	const res = r.jobs.flatMap((s) => s.results).sort(frameOrder);
	return Promise.all(
		res.map(async (x) => {
			if (read) return { label: x.label, img: await read(x.sha) };
			const blob = await db.getBlob(x.sha);
			if (!blob)
				throw new LocalizedError(
					`result ${x.label} missing in storage`,
					'create.errors.resultMissingStorage'
				);
			return { label: x.label, img: await decodePng(blob) };
		})
	);
}
const kp4 = (label: string, x: number, y: number): Keypoint => ({
	label,
	x: +x.toFixed(4),
	y: +y.toFixed(4)
});
/** Validate original measurements before rounding/reordering can hide invalid values or duplicate labels. */
export function checkedKeypoints(raw: unknown): Keypoint[] | undefined {
	if (!hasAll(raw as Keypoint[])) return undefined;
	const points = raw as Keypoint[];
	return LABELS.map((label) => {
		const p = points.find((k) => k.label === label)!;
		return kp4(label, p.x, p.y);
	});
}
/** One estimate-skeleton check with its record for provenance; keypoints are undefined when the response is invalid. */
export async function measureJoints(
	im: Img,
	resumeSafe = true,
	signal?: AbortSignal,
	activityScope?: string,
	approval?: Parameters<typeof run>[7]
): Promise<{ keypoints: Keypoint[] | undefined; record: JobRec }> {
	const input = skeletonInput(im);
	const record = await run(
		routes.estimateSkeleton(png(await b64(input.image))),
		FINDING_JOINTS,
		'm2-skel',
		true,
		resumeSafe,
		signal,
		activityScope,
		approval
	);
	const points = checkedKeypoints(
		(record.response as { keypoints?: unknown } | undefined)?.keypoints
	);
	return {
		keypoints: points ? checkedKeypoints(unpadSkeleton(points, input, im)) : undefined,
		record
	};
}
/** estimate-skeleton (deterministic, 0.1 gen, cached by request) -> API keypoints in LABELS order; undefined on failure. */
export async function joints(
	im: Img,
	resumeSafe = true,
	signal?: AbortSignal,
	activityScope?: string,
	onRecord?: (record: JobRec) => void
): Promise<Keypoint[] | undefined> {
	try {
		const measure = async () => {
			const { keypoints, record } = await measureJoints(im, resumeSafe, signal, activityScope);
			onRecord?.(record);
			return keypoints;
		};
		const recovery = signal ? measurementRecoveries.get(signal) : undefined;
		if (!recovery) return await measure();
		const before = recovery.tail;
		let release!: () => void;
		recovery.tail = new Promise<void>((resolve) => {
			release = resolve;
		});
		await before;
		try {
			signal?.throwIfAborted();
			return await measure();
		} finally {
			release();
		}
	} catch (e) {
		const dry = signal && dryRuns.get(signal);
		if (dry && e instanceof Unpaid) {
			// A review prices an unbought check instead of failing on it; the steps after it are priced from the plan.
			if (e.running) dry.running = true;
			else dry.checks++;
			dry.unmeasured = true;
			return undefined;
		}
		if (e instanceof StoppedCheck) return undefined;
		if (resumeSafe) throw e;
		return undefined;
	}
}

// ---------- one clip-direction: raw skeleton-v3 on the rest view + structural checks + observations ----------
interface ClipJob {
	artDirection?: DirectionName;
	anim: string;
	dir: Direction;
	rest: Img;
	start?: { image: Img; keypoints: Keypoint[] };
	nativeStart?: Img;
	restKps: Keypoint[];
	keypoints: Keypoint[][];
	looks: string;
	seed: number;
	name: string;
	tick: () => void;
	view?: Manifest['rig']['view'];
	activityScope?: string;
	signal?: AbortSignal;
	action: string;
	paletteRepair?: boolean;
	authored?: boolean;
	native?: {
		request: Req;
		model: 'v3' | 'pixminimax';
		frames: number;
		words: ViewWords;
		offset: number;
	};
	/** Rows each motion frame was lifted by with the user's consent; disclosed with the clip's checks. */
	lifts?: readonly number[];
	/** What the clip's frames may not show as asked (an inferred pose, a missing echo); disclosed with its checks. */
	notes?: FrameNotes;
	/** keepUnposed: frames without measured joints are kept (and fail their joint checks) instead of stopping the view. */
	unposed?: boolean; /** The move and view in the user's words, for messages. */
	words: ViewWords;
	/** A four-legged body (humanoidBody): its native frames are not measured, since the joint check fits only a humanoid. */
	jointless?: boolean;
}
interface ClipOut {
	frames: Img[];
	measured: (Keypoint[] | undefined)[];
	qa: ClipQa;
	recs: JobRec[];
	/** The joint checks of the returned frames, kept as receipts. */
	checks: JobRec[];
	processing?: ClipSource['processing'];
}
/** The raw skeleton-v3 body render action: the move's label, never the user's description, whose prop words were drawn
 * into the frozen body (a sword from behind; prompt-trim-ab.md); the description drives the motion request only. The
 * visible-side pose style keeps the body bare: props and effects drawn here would be baked into every frame. */
export const bodyAction = (spec: Pick<MoveSpec, 'id' | 'action' | 'poseStyle'>) =>
	spec.action === 'ride'
		? 'seated astride, empty hands, no mount, no animal, no saddle, no props, no effects'
		: actionOf(spec.id) +
			(spec.poseStyle === 'visible-side-v1'
				? ', empty hands, no weapon, no props, no effects'
				: '');
async function renderClip(j: ClipJob): Promise<ClipOut> {
	const r = await run(
		j.native?.request ??
			rawClip({
				first: await b64(j.start?.image ?? j.rest),
				rest: j.start?.keypoints ?? j.restKps,
				keypoints: j.keypoints,
				description: j.looks,
				action: j.action,
				dir: j.artDirection ?? j.dir,
				seed: j.seed,
				view: j.view
			}),
		{
			text: `${j.name} · ${j.anim} ${j.dir}`,
			title: message('activity.titleMoveView', { name: j.name, ...j.words })
		},
		'studio-rig',
		false,
		true,
		j.signal,
		j.activityScope
	);
	j.tick();
	const outs = await imagesOf(r);
	const rejected = (failure: PaidFailure) => ({ step: 'render', failure, recordId: r.id });
	if (!j.native && outs.length !== j.keypoints.length)
		throw new PaidStepError(
			`${j.anim} ${j.dir}: PixelLab returned the wrong number of frames. No paid retry was started. Review Activity before requesting another attempt.`,
			'create.errors.pixellabReturnedWrongNumber',
			j.words,
			rejected('frame-count')
		);
	const nativeFrames =
		j.native &&
		(await normalizeNativeMoveFrames(
			r,
			outs,
			j.anim,
			j.native.words,
			j.dir,
			j.native.frames,
			j.nativeStart ?? j.rest,
			j.native.model,
			j.native.offset
		));
	const normalized = nativeFrames
		? []
		: outs.map((o) => normalize(o.img, j.rest.w, j.rest.h, 128, j.rest.w));
	if (normalized.some((n) => n.cutPx))
		throw new PaidStepError(
			`${j.anim} ${j.dir}: the body frames do not fit the ${j.rest.w} px frame. They were kept for review; nothing was saved.`,
			'create.errors.animationExceedsPxFrame',
			{ ...j.words, w: j.rest.w },
			rejected('overflow')
		);
	const rawFrames = nativeFrames ? nativeFrames.frames : normalized.map((n) => n.img);
	// Do not spend on joint measurements or another render when the returned artwork is empty.
	if (rawFrames.some((f) => !opaqueBox(f)))
		throw new PaidStepError(
			`${j.anim} ${j.dir}: PixelLab returned empty frames. No paid retry was started. Review Activity before requesting another attempt.`,
			'create.errors.pixellabReturnedEmptyFrames',
			j.words,
			rejected('empty')
		);
	const replaying = j.signal && dryRuns.get(j.signal);
	if (replaying) replaying.rendered = true;
	const candidate = j.paletteRepair
		? await paletteCandidate(j.anim, j.dir, j.rest, rawFrames, j.keypoints, 0)
		: { frames: rawFrames };
	const frames = candidate.frames;
	// Observation failures retain the generated art. Never re-roll it or silently freeze an incomplete rig.
	const checks: JobRec[] = [];
	const measured = j.jointless
		? frames.map(() => {
				j.tick(); // the progress total counts a check per frame
				return undefined;
			})
		: await settledAll(
				frames.map(async (f) => {
					const k = await joints(f, true, j.signal, j.activityScope, (record) =>
						checks.push(record)
					);
					j.tick();
					return k;
				}),
				j.signal
			);
	const dryJoints = j.signal && dryRuns.get(j.signal);
	if (dryJoints && dryJoints.unmeasured) throw new Unpaid('render-joints', dryJoints.running);
	if (!j.unposed && !j.jointless && measured.some((k) => !hasAll(k)))
		throw new PaidStepError(
			`${j.anim} ${j.dir}: valid joints were not found on every frame. Generated images are retained in Activity; the move stopped without redrawing them.`,
			'create.errors.validJointsWereFound',
			j.words,
			rejected('joints')
		);
	const qa = bodyClipQa(
		j.anim,
		j.rest,
		frames,
		j.native ? undefined : j.keypoints,
		measured,
		j.authored || !hasAll(j.restKps) ? undefined : { dir: j.dir, rest: j.restKps },
		j.lifts,
		nativeFrames ? { of: nativeFrames.frames.length, short: nativeFrames.short } : j.notes,
		j.jointless
	);
	return {
		frames,
		measured,
		qa,
		recs: [r],
		checks,
		...('processing' in candidate ? { processing: candidate.processing } : {})
	};
}

/** The body checks a generated clip is published with; a kept cached clip must reproduce them exactly. */
const bodyClipQa = (
	anim: string,
	rest: Img,
	frames: Img[],
	requested: Keypoint[][] | undefined,
	measured: (Keypoint[] | undefined)[],
	facing?: { dir: string; rest: Keypoint[] },
	lifts?: readonly number[],
	notes?: FrameNotes,
	jointless?: boolean
) => {
	const qa = clipQa({
		anim,
		rest,
		frames,
		requested,
		measured,
		stray: 0,
		disconnectedPixels: frames.reduce((sum, f) => sum + bodyComponents(f).detachedPixels, 0),
		...(facing ? { facing } : {}),
		...(jointless ? { jointless } : {})
	});
	const lifted = lifts?.filter(Boolean) ?? [];
	if (lifted.length)
		qa.warnings.push(liftNote(rest.w, Math.max(...lifted), lifted.length, lifts!.length));
	if (notes?.short) qa.warnings.push(shortNote(notes.of));
	for (const frame of notes?.bridged ?? []) qa.warnings.push(bridgeNote(frame, notes!.of));
	return qa;
};
/** Disclosures of `of` frames: `bridged` motion frames (0-based) whose joints were inferred from their measured neighbors,
 *  and `short` when PixelLab sent the frames without the start frame it documents sending first. */
type FrameNotes = { of: number; bridged?: readonly number[]; short?: true };
/** The one inferred pose is always disclosed (studioModel.bridgedJoints reads this wording). */
const bridgeNote = (frame: number, of: number) =>
	`joints of motion frame ${frame + 1} of ${of} were inferred from its neighbors`;
/** Exactly N frames for N + 1 cannot say whether the start echo or the last frame was left out (studioModel.shortFrames). */
const shortNote = (of: number) =>
	`PixelLab sent ${of} frames instead of ${of + 1}, so the first or last frame may differ`;
/** The disclosure a body made from a lifted motion keeps with its checks (rigQa), in the words of the consent. */
const liftNote = (size: number, px: number, frames: number, of: number) =>
	`motion lifted to fit the ${size} px frame: feet rise up to ${px} px in ${frames} of ${of} frames`;
/** Numerical body checks a partial or new targeted move must pass unless the user keeps the reviewed frames. */
const failsBodyGate = (qa: ClipQa, native = false) =>
	qa.fails.length > 0 ||
	(!native && (qa.adherence === null || qa.adherence > RIG_GATES.adherence)) ||
	qa.feetDrift > RIG_GATES.silhouetteBottomDelta ||
	qa.paletteFit < RIG_GATES.paletteFit ||
	qa.border > RIG_GATES.border;
/** Binds Keep consent to the character version, the exact cached render requests, the published PNGs and their checks. */
async function keptBodyHash(
	rigVersion: string,
	clips: { dir: DirectionName; rawHash: string; qa: ClipQa; frames: Img[] }[]
): Promise<string> {
	return sha256(
		stableStringify({
			rigVersion,
			clips: await Promise.all(
				[...clips]
					.sort((a, b) => a.dir.localeCompare(b.dir))
					.map(async (c) => ({
						dir: c.dir,
						rawHash: c.rawHash,
						qa: c.qa,
						frames: await Promise.all(c.frames.map((f) => cellHash(f)))
					}))
			)
		})
	);
}
/** Joints from a completed cached check only; undefined when none completed or its response is invalid. */
function cachedJoints(
	jobs: JobRec[],
	{ input, hash }: Awaited<ReturnType<typeof measurementInput>>,
	frame: Img
): Keypoint[] | undefined {
	const record = jobs.find((r) => r.requestHash === hash && r.state === 'done');
	const points =
		record && checkedKeypoints((record.response as { keypoints?: unknown })?.keypoints);
	return points ? checkedKeypoints(unpadSkeleton(points, input, frame)) : undefined;
}
export async function measurementInput(frame: Img) {
	const input = skeletonInput(frame);
	return {
		input,
		hash: (await requestIdentity(routes.estimateSkeleton(png(await b64(input.image))))).requestHash
	};
}
/** A palette repair is available only after complete original measurements prove every other body gate passed. */
async function paletteCandidate(
	anim: string,
	dir: DirectionName,
	rest: Img,
	frames: Img[],
	requested: Keypoint[][],
	stray: number,
	review?: RecoveryContext
): Promise<{ frames: Img[]; processing?: ClipSource['processing'] }> {
	const jobs = review?.jobs ?? queue.snapshot().jobs;
	const measured = await Promise.all(
		frames.map(async (frame) =>
			cachedJoints(jobs, await (review?.measurement(frame) ?? measurementInput(frame)), frame)
		)
	);
	if (measured.some((k) => !hasAll(k)))
		throw new RecoveryUnavailable(
			`${dir}: match body colors only after all original joint checks have completed.`,
			'create.errors.matchBodyColorsOnly',
			{ direction: dir }
		);
	const rawQa = clipQa({ anim, rest, frames, requested, measured, stray });
	if (rawQa.paletteFit >= RIG_GATES.paletteFit) return { frames }; // already-good views are bit-for-bit unchanged
	// Observations no longer trigger redraws, but an explicit palette-only repair still requires other checks to pass.
	if (
		rawQa.fails.length ||
		rawQa.adherence === null ||
		rawQa.adherence > RIG_GATES.adherence ||
		rawQa.feetDrift > RIG_GATES.silhouetteBottomDelta ||
		rawQa.border > RIG_GATES.border
	)
		throw new RecoveryUnavailable(
			`${dir}: color matching cannot repair pose, feet or border failures.`,
			'create.errors.colorMatchingCannotRepair',
			{ direction: dir }
		);
	let fixed: ReturnType<typeof repairBodyPalette>;
	try {
		fixed = repairBodyPalette(rest, frames);
	} catch (error) {
		// palette.ts has one bounded-drift refusal; keep its English and translate it here.
		if (error instanceof PaletteRepairUnavailable)
			throw new RecoveryUnavailable(error.message, 'create.errors.paletteDrift');
		throw error;
	}
	if (!fixed.changedPixels)
		throw new RecoveryUnavailable(
			`${dir}: the color drift is outside the bounded reference-palette repair.`,
			'create.errors.colorDriftOutsideBounded',
			{ direction: dir }
		);
	if (fixed.paletteFit < RIG_GATES.paletteFit)
		throw new RecoveryUnavailable(
			`${dir}: bounded color matching still fails the palette quality check. No new joint checks were started.`,
			'create.errors.boundedColorMatchingStill',
			{ direction: dir }
		);
	return {
		frames: fixed.frames,
		processing: {
			version: 'near-rest-v1',
			rawPaletteFit: fixed.rawPaletteFit,
			rawOutliers: fixed.rawOutliers,
			changedPixels: fixed.changedPixels,
			remainingOutliers: fixed.remainingOutliers,
			changedFrames: fixed.changedFrames,
			rawInputHashes: await Promise.all(
				frames.map(async (f) => `sha256:${await sha256(await encodePngBytes(f))}` as Sha256)
			),
			inputHashes: await Promise.all(
				fixed.frames.map(async (f) => `sha256:${await sha256(await encodePngBytes(f))}` as Sha256)
			)
		}
	};
}

/** Managed motion source on the rest character -> frames on the 64 cell -> estimated keypoint sequence. */
async function motion(
	req: Req,
	dir: Direction,
	/** The request's English label (`text`, also in English messages) and its Activity title. */
	jobLabel: { text: string; title: Message },
	words: ViewWords,
	tick: () => void,
	expected: number,
	signal?: AbortSignal,
	activityScope?: string,
	size = CELL,
	standing?: Img,
	lifts?: readonly number[],
	below = 0,
	echo: MotionEchoRule = 'optional-leading',
	loop = false
): Promise<{
	keypoints: Keypoint[][];
	record: JobRec;
	checks: JobRec[];
	motionEcho?: ClipSource['motionEcho'];
	motionBridged?: number[];
	short?: true;
}> {
	const label = jobLabel.text;
	const r = await run(req, jobLabel, 'studio-rig', false, true, signal, activityScope);
	tick();
	const normalized = await normalizeMotionFrames(
		r,
		(await imagesOf(r)).map((out) => out.img),
		dir,
		label,
		words,
		expected,
		size,
		standing,
		echo,
		lifts,
		'motion',
		below
	);
	const { motionEcho, short } = normalized,
		seam = trimStandingSeam(normalized.frames, standing, loop),
		frames = seam.frames;
	const checks: JobRec[] = [];
	const kps = await settledAll(
		frames.map(async (f) => {
			// An empty frame has no joints to measure; it is bridged from its neighbors or the view stops below.
			const k = opaqueBox(f)
				? await joints(f, true, signal, activityScope, (record) => checks.push(record))
				: undefined;
			tick();
			return k;
		}),
		signal
	);
	const dryJoints = signal && dryRuns.get(signal);
	if (dryJoints && dryJoints.unmeasured) throw new Unpaid('motion-joints', dryJoints.running);
	const filled = motionJoints(kps);
	if (!filled)
		throw new PaidStepError(
			`${label}: joints not found on every frame`,
			'create.errors.jointsFoundEveryFrame',
			words,
			{ step: 'motion', failure: 'joints', recordId: r.id }
		);
	// Skeleton renders accept joints inside the image only (Keypoint-Input x and y are 0..1). A lifted source whose joints
	// still fall outside stops here, before its render is bought.
	if (
		lifts?.some(Boolean) &&
		filled.some((k) => k.some((p) => p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1))
	)
		throw new PaidStepError(
			`${label}: the lifted motion still has joints outside the ${size} px frame. No body render was requested.`,
			'create.errors.liftedJointsOutside',
			{ ...words, size },
			{ step: 'motion', failure: 'overflow', recordId: r.id }
		);
	// Bridged frames are reported by their place in the returned motion, before any seam frame was dropped.
	const motionBridged = kps.flatMap((points, i) => (hasAll(points) ? [] : [i + seam.start]));
	return {
		keypoints: filled,
		record: r,
		checks,
		...(motionEcho ? { motionEcho } : {}),
		...(motionBridged.length ? { motionBridged } : {}),
		...(short ? { short } : {})
	};
}
/** A looping described motion that opens or closes on an exact copy of the standing pose it started from (PixMiniMax often
 *  opens on it, and a standalone loop is asked to end on it) holds the cycle on a stand at every seam. That one seam frame
 *  per end is dropped before its joints are measured, and the remaining poses are resampled to the move's frame count
 *  (sampleMovePoses). A motion with more than two such frames barely leaves the standing silhouette (a breath or a sway),
 *  so it is left whole. `start` is how many leading frames were dropped, so frame notes keep the returned numbering. */
const STANDING_SEAM_IOU = 0.99;
export function trimStandingSeam(
	frames: Img[],
	standing: Img | undefined,
	loop: boolean
): { frames: Img[]; start: number } {
	if (!loop || !standing || frames.length <= 3) return { frames, start: 0 };
	const still = frames.map((frame) => maskIoU(frame, standing) >= STANDING_SEAM_IOU);
	const start = still[0] ? 1 : 0,
		end = still.at(-1) ? frames.length - 1 : frames.length;
	// Fewer than three poses left would no longer be a cycle (and could not bridge a gap), so such a motion stays whole.
	if (still.filter(Boolean).length > 2 || end - start < 3) return { frames, start: 0 };
	return { frames: frames.slice(start, end), start };
}
/** Measured motion joints, with at most one interior frame that has none filled halfway between its measured neighbors.
 *  Motion joints only shape the poses the body render is asked for, and the render's own frames must still measure every
 *  joint, so one gap in a smooth motion is safe to bridge; requested keypoints never stand in for measured ones. Undefined
 *  when an end frame, two frames or neighboring frames have none. */
export function motionJoints(
	measured: readonly (Keypoint[] | undefined)[]
): Keypoint[][] | undefined {
	const missing = measured.flatMap((points, i) => (hasAll(points) ? [] : [i]));
	if (!missing.length) return measured as Keypoint[][];
	const [i] = missing;
	if (missing.length > 1 || i === 0 || i === measured.length - 1) return undefined;
	const before = measured[i - 1]!,
		after = measured[i + 1]!;
	return measured.map((points, j) =>
		j === i
			? LABELS.map((label) => {
					const a = before.find((p) => p.label === label)!,
						b = after.find((p) => p.label === label)!;
					return kp4(label, (a.x + b.x) / 2, (a.y + b.y) / 2);
				})
			: points!
	);
}

/** The one placement of managed motion frames (live, cached replay, standing echo, lift and Make room): PixelLab draws them
 *  from the registered standing view, centered on its canvas, so they land rig.artOffset rows lower once Adjust frame has
 *  moved our art since that registration. Native V3/PixMiniMax moves start from our own art and take no offset. */
export const artMapping = (rig: Pick<Manifest['rig'], 'artOffset'>, dir: DirectionName) =>
	rig.artOffset?.[dir] ?? 0;
/** Whether a returned frame 0 may be PixelLab's start frame sent back. `required-leading`: raw pixminimax documents
 *  frame_count + 1 frames with the input first. `optional-leading`: one extra frame is dropped by position, as managed
 *  motion sends the standing it registered first (despite `keep_first_frame: false` on described moves; the walk template
 *  sends no such flag) and that view need not match ours (Fix frames, Adjust frame, an outfit drawn at creation; known
 *  issues). Matching its pixels would make a paid motion a dead end that a re-roll repeats, so its overlap with our
 *  standing is recorded as evidence instead. */
type MotionEchoRule = 'required-leading' | 'optional-leading' | 'exact';
const motionEchoRule = (spec: MoveFrameSpec): MotionEchoRule =>
	moveMotionSource(spec) === 'standalone' ? 'required-leading' : 'optional-leading';
async function normalizeMotionFrames(
	r: JobRec,
	images: Img[],
	dir: Direction,
	/** The request's label, for the English message only; users read `words`. */
	label: string,
	words: ViewWords,
	expected: number,
	size: number,
	standing?: Img,
	echo: MotionEchoRule = 'optional-leading',
	lifts?: readonly number[],
	step = 'motion',
	/** Rows our standing art sits below the registered view, for motion or body frames drawn from that view. */
	below = 0
): Promise<{ frames: Img[]; motionEcho?: ClipSource['motionEcho']; short?: true }> {
	const rejected = (failure: PaidFailure) => ({ step, failure, recordId: r.id });
	const got = (r.response as SubmitResponse | undefined)?.directions;
	const sent = (r.params as { directions?: Direction[] } | undefined)?.directions;
	if (got && !got.includes(sent?.length === 1 ? sent[0] : dir))
		throw new PaidStepError(
			`${label}: PixelLab dropped the direction (busy). Try again.`,
			'create.errors.pixellabDroppedDirectionBusy',
			words,
			rejected('dropped')
		); // S4 truncation
	const returned = images.length,
		mismatch = new PaidStepError(
			`${label}: PixelLab returned ${returned} motion frames for ${expected} requested. No joint checks or body render were requested for this view.`,
			'create.errors.pixellabReturnedMotionFrames',
			{ ...words, returned, expected },
			rejected('frame-count')
		);
	const startKept = echo !== 'exact' && returned === expected + 1 && !!standing;
	if (returned !== expected && !startKept) throw mismatch;
	// Exactly N for a documented N + 1 is ambiguous (echo or last frame left out), never a reason to lose a paid result: the
	// frames are used in returned order and the ambiguity is disclosed. Any other count still stops; nothing is truncated.
	const short = echo === 'required-leading' && !startKept ? (true as const) : undefined;
	const normalizeFrame = (image: Img, lift = 0) => {
		const normalized = normalize(image, size, size, 128, size, lift - below);
		if (normalized.cutPx)
			throw new PaidStepError(
				`${label}: the motion does not fit the ${size} px frame. Its frames were kept for review; nothing was saved.`,
				'create.errors.motionExceedsPxFrame',
				{ ...words, size },
				rejected('overflow')
			);
		return normalized.img;
	};
	const frames = (startKept ? images.slice(1) : images).map((image, i) =>
		normalizeFrame(image, lifts?.[i])
	);
	// One empty interior motion frame is bridged like a joint gap (motionJoints): motion frames only shape the requested
	// poses and are never published. An empty end frame, more than one, or any empty body frame stops the view.
	const empty = frames.flatMap((f, i) => (opaqueBox(f) ? [] : [i]));
	if (
		empty.length &&
		(step !== 'motion' || empty.length > 1 || empty[0] === 0 || empty[0] === frames.length - 1)
	)
		throw new PaidStepError(
			`${label}: PixelLab returned an empty motion frame`,
			'create.errors.pixellabReturnedEmptyMotion',
			words,
			rejected('empty')
		);
	// Evidence of what a motion source's dropped frame was, recorded with the clip; it never decides anything.
	if (!startKept || step !== 'motion') return { frames, ...(short ? { short } : {}) };
	const echoed = normalize(images[0], size, size, 128, size, -below).img;
	return { frames, motionEcho: { maskIoU: maskIoU(echoed, standing!) } };
}

async function normalizeNativeMoveFrames(
	record: JobRec,
	outputs: { img: Img }[],
	move: string,
	words: ViewWords,
	dir: Direction,
	count: number,
	rest: Img,
	model: 'v3' | 'pixminimax',
	offset = 0
): Promise<{ frames: Img[]; short?: true }> {
	const template = !!(record.params as { template_action?: string } | undefined)?.template_action;
	return normalizeMotionFrames(
		record,
		outputs.map((out) => out.img),
		dir,
		`${move} ${dir}`,
		words,
		count,
		rest.w,
		rest,
		template ? 'exact' : model === 'pixminimax' ? 'required-leading' : 'optional-leading',
		undefined,
		'render',
		offset
	);
}

export const provOf = (r: JobRec, produced: CellKey[] = []): Provenance => {
	const params = r.params as Record<string, unknown>;
	return {
		endpoint: r.endpoint,
		params,
		seed: (params.seed as number) ?? 0,
		requestHash: `sha256:${r.requestHash}`,
		jobId: r.jobs[0]?.id,
		usage: reportedUsage(r),
		createdAt: new Date(r.submittedAt ?? r.createdAt).toISOString(),
		produced
	};
};
export const cellBlob = async (image: Img) =>
	new Blob([(await encodePngBytes(image)) as Uint8Array<ArrayBuffer>], { type: 'image/png' });
const putCell = async (h: Sha256, im: Img) => {
	if (!(await db.getBlob(h.slice(7)))) await db.put('blobs', h.slice(7), await cellBlob(im));
};
const warn = (clip: string, qa: ClipQa) =>
	[...qa.fails, ...(qa.warnings ?? [])].map((f) => `${clip}: ${f}`);

/** A published attempt is authoritative even after its user changes outfits, equipment, name or body moves. */
async function completedCreation(
	id: string,
	creationSpec: string
): Promise<StoredProject | undefined> {
	const saved = await db.get<StoredProject>('projects', id);
	if (saved && saved.creationSpec !== creationSpec)
		throw new LocalizedError(
			'This creation identity belongs to another saved character. Start a new character to keep both.',
			'create.errors.creationIdentityBelongsAnother'
		);
	return saved;
}

/** The character canvas of a drawn view: a V3 reference keeps its own height. */
const drawnCanvas = (spec: CreateSpec, img: Img, cell: number) =>
	Math.min(spec.reference && !spec.model ? img.h : img.w, cell);
/** A drawn view placed on the creation frame. */
const drawnView = (spec: CreateSpec, img: Img, cell: number) =>
	normalize(img, cell, cell, 128, drawnCanvas(spec, img, cell), spec.lift ?? 0);

export interface CreatePaidOption extends PaidOption {
	spec: CreateSpec;
}
export interface CreatePaidReview extends PaidReview {
	options: CreatePaidOption[];
	running: string[];
}
type DrawnViews = { label: string; img: Img }[];

async function rotationImages(record: JobRec): Promise<Img[]> {
	try {
		return (await imagesOf(record)).map(({ img }) => img);
	} catch (error) {
		if (
			!(error instanceof LocalizedError) ||
			error.translation.key !== 'create.errors.resultMissingStorage'
		)
			throw error;
		throw new PaidStepError(error.message, error.translation.key, error.translation.vars, {
			step: 'facing-angle',
			failure: 'dropped',
			recordId: record.id
		});
	}
}

async function plannedFacingRotations(spec: CreateSpec, drawn: DrawnViews) {
	if (spec.sideFacingAngle !== 22.5) return [];
	return Promise.all(
		sideRotationDirections(spec.directions).map(async (direction) => {
			const start = drawn.find(({ label }) => label === direction);
			const end = drawn.find(({ label }) => label === southDiagonal(direction));
			if (!start || !end) throw missingCreateReceipt();
			const [first, last] = rotationAnchors(start.img, end.img);
			const seed = spec.seed + (spec.facingRerolls?.[direction] ?? 0);
			const request = facingRotationRequest(direction, await b64(first), await b64(last), seed);
			return { direction, first, last, request };
		})
	);
}

async function quoteCreateOption(
	option: Omit<CreatePaidOption, 'gens' | 'paid'>,
	drawn: DrawnViews,
	records: readonly JobRec[]
): Promise<CreatePaidOption> {
	const rotationPlans = await plannedFacingRotations(option.spec, drawn);
	const missing = (await Promise.all(rotationPlans.map(({ request }) => requestIdentity(request))))
		.map(({ requestHash }) => requestHash)
		.filter((hash) => !records.some((record) => record.requestHash === hash));
	return {
		...option,
		gens: missing.length * FACING_ROTATION_GENS,
		paid: missing.length > 0,
		spec: {
			...option.spec,
			approvedRecovery: {
				receipts: records.map(({ id, requestHash: hash }) => ({ id, hash })),
				rotations: missing
			}
		}
	};
}

/** Review a paid draw from the cache and offer ways to save its artwork without another purchase. */
export async function reviewCreateResults(spec: CreateSpec): Promise<CreatePaidReview | undefined> {
	const { dry, outcome } = await replayCreate(spec);
	if (!outcome) return undefined;
	const base = dry.records[0]; // the draw is the first request
	if (!base) return undefined;
	const cell = spec.frame ?? CELL,
		drawn = labelViews(spec.model, await imagesOf(base));
	const views: PaidView[] = DIRECTIONS.map((d) => {
		const view = drawn.find((x) => x.label === d),
			placed = view && drawnView(spec, view.img, cell);
		const problem = !placed
			? message('create.errors.pixellabReturnedView', { direction: viewInline(d) })
			: placed.cutPx
				? message('create.errors.viewDoesFitPx', { direction: viewInline(d), cell })
				: !opaqueBox(placed.img)
					? message('create.errors.pixellabReturnedEmptyView', { direction: viewInline(d) })
					: undefined;
		return {
			label: viewName(d),
			state: problem ? 'failed' : 'ready',
			frames: view
				? [{ img: placed && !placed.cutPx ? placed.img : view.img, label: viewName(d) }]
				: [],
			notes: problem ? [problem] : []
		};
	});
	const options: CreatePaidOption[] = [];
	const paid = outcome instanceof PaidStepError ? outcome.paid : undefined;
	const running = dry.inFlight ?? [];
	const previous = spec.approvedRecovery?.receipts ?? [];
	const receipts = receiptsOf([
		...dry.records,
		...(dry.stopped ?? []),
		...running,
		...queue
			.snapshot()
			.jobs.filter((job) =>
				previous.some(({ id, hash }) => job.id === id && job.requestHash === hash)
			)
	]);
	for (const rotation of receipts.filter(({ endpoint }) => endpoint === '/animate-pixminimax')) {
		const direction = (rotation.params as { direction: HorizontalFacing }).direction;
		const rotationLabel = message('apiPeek.plan.facingRotation', {
			direction: viewInline(direction)
		});
		let frames: Img[] = [];
		let problem: Message | undefined;
		try {
			frames = await rotationImages(rotation);
		} catch (error) {
			if (!(error instanceof PaidStepError)) throw error;
			problem = error.translation;
		}
		views.push({
			label: rotationLabel,
			state: live(rotation)
				? 'running'
				: problem || rotation.id === paid?.recordId
					? 'failed'
					: 'ready',
			frames: frames.map((img, index) => ({
				img,
				label: message('fixFrames.frameLabel', { dir: rotationLabel, n: index + 1 })
			})),
			notes:
				rotation.id === paid?.recordId && outcome instanceof PaidStepError
					? [outcome.translation]
					: problem
						? [problem]
						: []
		});
	}
	if (outcome instanceof Unpaid && !running.length) {
		options.push(
			await quoteCreateOption(
				{
					id: 'resume',
					label: message('createReview.resume'),
					primary: true,
					spec
				},
				drawn,
				receipts
			)
		);
	} else if (
		paid?.failure === 'overflow' &&
		(paid.step === 'draw' || paid.step === 'facing-angle')
	) {
		const rotations = [];
		if (paid.step === 'facing-angle') {
			for (const { request, first, last } of await plannedFacingRotations(spec, drawn)) {
				const { requestHash } = await requestIdentity(request);
				const receipt = dry.records.find((job) => job.requestHash === requestHash);
				if (receipt) rotations.push({ first, last, frames: await rotationImages(receipt) });
			}
		}
		options.push(...(await placementOptions(spec, drawn, base, rotations)));
	}
	if (
		spec.sideFacingAngle === 22.5 &&
		!running.length &&
		(paid?.step === 'facing-angle' ||
			paid?.step === '/animate-pixminimax' ||
			(outcome instanceof Unpaid && outcome.path !== 'publish'))
	) {
		const rejected = receipts.find(({ id }) => id === paid?.recordId);
		const direction = (rejected?.params as { direction?: HorizontalFacing } | undefined)?.direction;
		if (direction) {
			const retry = {
				...spec,
				facingRerolls: {
					...spec.facingRerolls,
					[direction]: (spec.facingRerolls?.[direction] ?? 0) + 7919
				}
			};
			options.push(
				await quoteCreateOption(
					{
						id: 'reroll',
						label: message('createReview.retrySlightTurn'),
						spec: retry
					},
					drawn,
					receipts
				)
			);
		}
		options.push(
			await quoteCreateOption(
				{
					id: 'keep-available',
					label: message('createReview.keepThreeQuarter'),
					primary: !options.length,
					spec: { ...spec, sideFacingAngle: 45 }
				},
				drawn,
				receipts
			)
		);
	}
	return {
		views,
		spent: spentGens(receipts),
		...(costUnknown(receipts) ? { spentUnknown: true } : {}),
		recordIds: receipts.map((r) => r.id),
		running: running.map(({ id }) => id),
		options
	};
}
/** A creation replayed from the request cache only: the records it reused, and why it stopped (undefined: it completed). */
async function replayCreate(spec: CreateSpec): Promise<{ dry: DryRun; outcome: unknown }> {
	const scope = new AbortController(),
		dry: DryRun = { records: [], inFlight: [], checks: 0, unmeasured: false, running: false };
	dryRuns.set(scope.signal, dry);
	try {
		await createCharacter(spec, undefined, undefined, scope.signal);
		return { dry, outcome: undefined };
	} catch (error) {
		if (!(error instanceof Unpaid) && !(error instanceof PaidStepError)) throw error;
		return { dry, outcome: error };
	}
}
/** The draw is independent of placement. Fit the saved artwork in the same frame or the smallest larger frame. */
async function placementOptions(
	spec: CreateSpec,
	drawn: DrawnViews,
	base: JobRec,
	rotations: { first: Img; last: Img; frames: Img[] }[]
): Promise<CreatePaidOption[]> {
	const cell = spec.frame ?? CELL,
		views = DIRECTIONS.map((d) => drawn.find((view) => view.label === d)?.img);
	if (views.some((img) => !img)) return [];
	const fits = (candidate: CreateSpec, frame: number) =>
		views.every((img) => {
			const placed = drawnView(candidate, img!, frame);
			return !placed.cutPx && !!opaqueBox(placed.img);
		}) &&
		rotations.every(({ first, last, frames }) =>
			rotationMidpoint(frames, first, last, (img) => !drawnView(candidate, img, frame).cutPx)
		);
	const candidates: Omit<CreatePaidOption, 'gens' | 'paid' | 'primary'>[] = [];
	const raise = views.map((img) =>
		liftToFit(img!, cell, cell, 128, drawnCanvas(spec, img!, cell), -(spec.lift ?? 0))
	);
	if (raise.every((px) => px !== null) && Math.max(...raise) > 0) {
		const px = Math.max(...raise);
		candidates.push({
			id: 'lift',
			label: message('createReview.lift'),
			detail: message('createReview.liftDetail', { px, size: cell }),
			spec: { ...spec, lift: (spec.lift ?? 0) + px }
		});
	}
	// A new frame takes the placement a new character of that frame gets (startCreate).
	const framed = (frame: number): CreateSpec => ({
		...spec,
		frame,
		lift: canvasLift(spec.size, frame) || undefined
	});
	let smallest: number | undefined;
	for (let frame = cell + 1; frame <= MAX_FRAME && !smallest; frame++)
		if ((frame - spec.size) % 2 === 0 && fits(framed(frame), frame)) smallest = frame;
	if (smallest) {
		const rounded = roundedFrame(spec.size, smallest),
			size = fits(framed(rounded), rounded) ? rounded : smallest;
		candidates.push({
			id: 'enlarge-frame',
			label: message('createReview.largerFrame', { size }),
			detail: message('createReview.largerFrameDetail', { size }),
			spec: framed(size)
		});
	}
	const options: CreatePaidOption[] = [];
	for (const candidate of candidates) {
		const { dry, outcome } = await replayCreate(candidate.spec);
		// The paid draw must be reused, never bought again; anything but a completion or an unbought step is no way on.
		if (
			dry.records[0]?.id !== base.id ||
			(outcome && !(outcome instanceof Unpaid)) ||
			dry.inFlight?.length
		)
			continue;
		options.push(
			await quoteCreateOption(
				{
					...candidate,
					primary: !options.length
				},
				drawn,
				dry.records
			)
		);
	}
	return options;
}

/** Insert-only publication. Concurrent/recovered completion can never replace an already customized character. */
export async function publishCreatedCharacter(
	rec: StoredProject,
	images: Map<Sha256, Img>,
	unnamed = false
): Promise<string> {
	if (!rec.creationSpec)
		throw new LocalizedError(
			'This creation attempt has no saved fingerprint.',
			'create.errors.creationAttemptSavedFingerprint'
		);
	const blobs = new Map<string, Blob>();
	for (const [hash, im] of images)
		blobs.set(
			hash.slice(7),
			new Blob([(await encodePngBytes(im)) as Uint8Array<ArrayBuffer>], { type: 'image/png' })
		);
	try {
		const missingName = !rec.manifest.name.trim();
		const record = missingName
			? { ...rec, manifest: { ...rec.manifest, name: en.creationSettings.character } }
			: rec;
		await db.putCharacter(rec.id, record, blobs, unnamed || missingName ? 'character' : undefined);
	} catch (error) {
		if (!(await completedCreation(rec.id, rec.creationSpec))) throw error;
	}
	return rec.id;
}

export interface Progress {
	step: string;
	done: number;
	total: number;
	recIds: string[];
	/** The items step only: finished views per item, and the item being drawn now. */
	items?: Record<string, { done: number; total: number }>;
	item?: string;
}

/** Draw and save standing artwork in the Default clip, preserving the originals for future setup.
 * `onViews` receives the standing views of the chosen directions as soon as the draw is normalized. */
export async function createCharacter(
	spec: CreateSpec,
	onProgress: (p: Progress) => void = () => {},
	onViews: (views: { id: DirectionName; img: Img }[]) => void = () => {},
	/** A review's dry run (reviewCreateResults): every request is read from the cache and nothing is published. */
	signal?: AbortSignal,
	publishedOnly = false,
	reuseOnly = false,
	revision = queue.credentialRevision
): Promise<string> {
	const projectId = spec.projectId ?? `rig-${crypto.randomUUID()}`;
	const name = spec.name.trim() || en.creationSettings.character;
	const activityScope = spec.activityScope ?? projectId;
	if (!/^rig-[a-z0-9-]+$/.test(projectId))
		throw new LocalizedError(
			'This creation attempt has an invalid project identity. Start a new character.',
			'create.errors.creationAttemptInvalidProject'
		);
	const cell = spec.frame ?? CELL,
		directions = spec.directions,
		DIRS = directions.filter((d) => !d.mirrorOf).map((d) => d.id);
	const invalid = (english: string, key: WhisperKey, vars?: Record<string, string>) => [
		new LocalizedError(english, key, vars)
	];
	const errors = [
		...facingErrors(directions),
		...(spec.sideFacingAngle !== undefined &&
		((spec.sideFacingAngle !== 22.5 && spec.sideFacingAngle !== 45) ||
			!sideFacingAvailable(
				spec.view,
				directions.map(({ id }) => id)
			))
			? invalid(
					'Choose a Side camera and only east or west to set a facing angle.',
					'create.errors.facingAngleUnavailable'
				)
			: []),
		...(spec.frame !== undefined
			? sizeErrors(spec.size, cell, spec.model)
			: bodyErrors(spec.size, spec.model)),
		...(!spec.description.trim() || spec.description.length > 2000
			? invalid('Enter a prompt of 1–2,000 characters.', 'create.errors.promptLength')
			: []),
		...(!Number.isSafeInteger(spec.seed) ||
		spec.seed < 0 ||
		spec.seed > Number.MAX_SAFE_INTEGER - 100_000
			? invalid('Invalid seed.', 'create.errors.invalidSeed')
			: []),
		...(spec.view && !['low top-down', 'high top-down', 'side'].includes(spec.view)
			? invalid('Invalid camera.', 'create.errors.invalidCamera')
			: []),
		...(spec.model !== undefined && !MODEL_IDS.includes(spec.model)
			? invalid('Invalid model.', 'create.errors.invalidModel')
			: []),
		...(spec.bodyType !== undefined && !BODY_TYPES.includes(spec.bodyType)
			? invalid('Invalid body type.', 'create.errors.invalidBodyType')
			: []),
		...((spec.outline !== undefined || spec.detail !== undefined) && !modelOf(spec.model).styleHints
			? invalid(
					`Outline and detail do not apply to ${modelOf(spec.model).label}.`,
					'create.errors.styleUnsupported',
					{ model: modelOf(spec.model).label }
				)
			: []),
		...(spec.outline !== undefined && !OUTLINE_VALUES.includes(spec.outline)
			? invalid('Invalid outline.', 'create.errors.invalidOutline')
			: []),
		...(spec.detail !== undefined && !DETAIL_VALUES.includes(spec.detail)
			? invalid('Invalid detail.', 'create.errors.invalidDetail')
			: [])
	];
	// The English message keeps every reason; the translated message shows the first.
	errors.splice(0, errors.length, ...blockingIssues(errors, spec.acceptedWarnings));
	if (errors.length)
		throw new LocalizedError(
			errors.map((e) => e.message).join(' '),
			errors[0].translation.key,
			errors[0].translation.vars
		);
	const referenceIssue = characterReferenceIssue(spec.reference, spec.model, cell, spec.size);
	if (referenceIssue && blockingIssues([referenceIssue], spec.acceptedWarnings).length)
		throw referenceIssue;
	const creationSpec = await sha256(
		stableStringify({
			...spec,
			projectId: undefined,
			activityScope: undefined,
			approvedRecovery: undefined
		})
	);
	if (await completedCreation(projectId, creationSpec)) return projectId; // completion may have committed before its UI acknowledgment
	if (publishedOnly) throw missingCreateReceipt();
	const approved = signal && dryRuns.has(signal) ? undefined : spec.approvedRecovery;
	if (approved) {
		signal ??= new AbortController().signal;
		reviewedCreateRuns.set(signal, approved);
	}
	const looks = creationLooks(spec),
		view = spec.view ?? 'low top-down';
	const rotationDirections =
		spec.sideFacingAngle === 22.5 ? sideRotationDirections(directions) : [];
	const drawTotal = 1 + rotationDirections.length;
	onProgress({ step: 'draw', done: 0, total: drawTotal, recIds: [] });
	const drawSpec =
		spec.model === 'standard' && spec.reference
			? { ...spec, reference: await padStandardReference(spec.reference, spec.size) }
			: spec;
	const draw = drawRequest(drawSpec, spec.seed);
	// A new slight turn must be eligible for its full workflow before the base draw can charge.
	const minimumTier = createMinimumTier(spec);
	const dry = signal && dryRuns.get(signal);
	if (dry) dry.creationActivity = { scope: activityScope, bound: minimumTier > 0 };
	if (minimumTier && !dry) {
		signal ??= new AbortController().signal;
		generationMinimumTiers.set(signal, minimumTier);
		createPurchaseScopes.set(signal, { revision, reuseOnly });
	}
	const base = await run(
		draw,
		{
			text: `${name} · creating`,
			title: message('activity.titleDrawing', { name })
		},
		'studio-base',
		false,
		true,
		signal,
		activityScope
	);
	const drew = (failure: PaidFailure) => ({ step: 'draw', failure, recordId: base.id });

	// Keep all eight originals, including views hidden by the chosen mirrors.
	const rots = labelViews(spec.model, await imagesOf(base)),
		rest = {} as Record<DirectionName, Img>,
		restWarnings: string[] = [];
	let pad: [number, number] = [0, 0];
	for (const d of DIRECTIONS) {
		const r = rots.find((x) => x.label === d);
		if (!r)
			throw new PaidStepError(
				`PixelLab returned no ${d} view`,
				'create.errors.pixellabReturnedView',
				{ direction: viewInline(d) },
				drew('frame-count')
			);
		const n = drawnView(spec, r.img, cell);
		if (n.cutPx)
			throw new PaidStepError(
				`The ${d} view does not fit the ${cell} px frame. Increase Frame or reduce Body size before creating again.`,
				'create.errors.viewDoesFitPx',
				{ direction: viewInline(d), cell },
				drew('overflow')
			);
		const top = opaqueBox(n.img)?.y0 ?? cell;
		if (!opaqueBox(n.img))
			throw new PaidStepError(
				`PixelLab returned an empty ${d} view.`,
				'create.errors.pixellabReturnedEmptyView',
				{ direction: viewInline(d) },
				drew('empty')
			);
		if (top < HEADROOM_MIN)
			restWarnings.push(
				`${d}: standing headroom ${top} px; tall hair or hats may need a larger frame`
			);
		rest[d] = n.img;
		pad = n.offset;
	}
	const registrationViews = new Map<HorizontalFacing, Img>();
	const rotationRecords: JobRec[] = [];
	if (spec.sideFacingAngle) {
		for (const d of ['east', 'west'] as const) registrationViews.set(d, rest[d]);
		if (spec.sideFacingAngle === 45) {
			for (const d of registrationViews.keys()) rest[d] = rest[southDiagonal(d)];
		} else {
			onProgress({ step: 'draw', done: 1, total: drawTotal, recIds: [base.id] });
			for (const { direction: d, first, last, request } of await plannedFacingRotations(
				spec,
				rots
			)) {
				const record = await run(
					request,
					{
						text: `${name} · slight turn ${d}`,
						title: message('activity.titleFacingRotation', {
							name,
							direction: viewInline(d)
						})
					},
					'studio-base',
					true,
					true,
					signal,
					activityScope
				);
				rotationRecords.push(record);
				const frames = await rotationImages(record);
				let overflow = false;
				const picked = rotationMidpoint(frames, first, last, (frame) => {
					const fits = !drawnView(spec, frame, cell).cutPx;
					overflow ||= !fits;
					return fits;
				});
				if (!picked)
					throw new PaidStepError(
						`PixelLab could not produce a usable slight turn for ${d}.`,
						'create.errors.facingAngleFrame',
						{ direction: viewInline(d) },
						{
							step: 'facing-angle',
							failure: overflow ? 'overflow' : 'dropped',
							recordId: record.id
						}
					);
				rest[d] = drawnView(spec, picked, cell).img;
				onProgress({
					step: 'draw',
					done: 1 + rotationRecords.length,
					total: drawTotal,
					recIds: [base.id, ...rotationRecords.map(({ id }) => id)]
				});
			}
			// Retain a matching opposite standing view for direction changes after creation.
			if (rotationDirections.length === 1) {
				const drawn = rotationDirections[0];
				rest[drawn === 'east' ? 'west' : 'east'] = flipH(rest[drawn]);
			}
		}
	}
	const records = [base, ...rotationRecords];
	const abandoned = approved
		? queue
				.snapshot()
				.jobs.filter(
					(job) =>
						job.endpoint === '/animate-pixminimax' &&
						!records.some(({ id }) => id === job.id) &&
						approved.receipts.some(({ id, hash }) => id === job.id && hash === job.requestHash)
				)
		: [];
	onViews(
		directions.map((d) => ({ id: d.id, img: d.mirrorOf ? flipH(rest[d.mirrorOf]) : rest[d.id] }))
	);
	onProgress({ step: 'save', done: 0, total: 1, recIds: records.map(({ id }) => id) });
	const built = await buildRig(
		[{ id: DEFAULT_MOVE, dirs: Object.fromEntries(DIRS.map((d) => [d, [rest[d]]])) }],
		{ size: cell, directions }
	);
	if (built.errors.length)
		throw new LocalizedError(
			`The standing views do not fit together: ${built.errors.slice(0, 3).join('; ')}`,
			'create.errors.standingViewsDoFit',
			{ reasons: built.errors.slice(0, 3).join('; ') }
		);
	const rig = built.rig;
	rig.view = view;
	if (spec.sideFacingAngle) rig.sideFacingAngle = spec.sideFacingAngle;
	rig.template = bodyTemplate(spec.bodyType);
	rig.pad = { x: pad[0], y: pad[1] };
	rig.rest = {};
	for (const d of DIRECTIONS) rig.rest[d] = { image: await cellHash(rest[d]), keypoints: [] };
	for (const [d, image] of registrationViews)
		rig.rest[d]!.registrationImage = await cellHash(image);
	// Color preparation can recolor the saved frame without changing the original standing pose.
	rig.animations[0].sources = Object.fromEntries(
		DIRS.map((direction) => [
			direction,
			importedClipSource(
				rig.rest![direction]!.image,
				[],
				rotationDirections.includes(direction as HorizontalFacing)
					? [0, rotationDirections.indexOf(direction as HorizontalFacing) + 1]
					: [0],
				true
			)
		])
	);
	const cells: Record<string, Partial<Record<DirectionName, Sha256[]>>> = {};
	for (const k of cellKeys(rig)) {
		const [a, d, i] = k.split('/') as [string, DirectionName, string];
		((cells[a] ??= {})[d] ??= [])[+i] = built.cells[k].hash;
	}
	const errs = validateRig(
		rig,
		Object.fromEntries(Object.entries(built.cells).map(([key, c]) => [key, c.hash]))
	);
	if (errs.length)
		throw new LocalizedError(`rig not valid: ${errs.join('; ')}`, 'create.errors.rigValid', {
			errs: errs.join('; ')
		});
	const manifest: Manifest = {
		format: CURRENT_FORMAT,
		name,
		app: 'PixelDoll 0.1.0',
		rig,
		materials: [],
		slots: [{ id: 'body', z: 10, class: 'base', required: true }],
		items: [
			{
				id: 'base',
				name: 'Base body',
				slot: 'body',
				status: 'accepted',
				mirror: rig.directions.some((d) => d.mirrorOf) ? 'flip' : 'generate',
				materials: [],
				prompt: spec.description,
				baseHash: rig.baseHash,
				layers: [{ id: 'main', role: 'fg', z: 10, cells }],
				provenance: [
					...records.map((record) => provOf(record)),
					...abandoned.map((record) => ({ ...provOf(record), replaced: true as const }))
				]
			}
		],
		presets: [{ id: 'default', name: 'Base', items: { body: 'base' }, variants: {} }]
	};
	const rec: StoredProject = {
		id: projectId,
		creationSpec,
		savedAt: new Date().toISOString(),
		manifest,
		character: { id: '', looks },
		origin: 'studio',
		rigQa: {
			warnings: [...restWarnings, ...built.warnings],
			pivotFrom: built.pivotFrom,
			clips: {}
		}
	};
	const images = new Map<Sha256, Img>(Object.values(built.cells).map((c) => [c.hash, c.img]));
	for (const d of Object.keys(rig.rest) as DirectionName[]) images.set(rig.rest[d]!.image, rest[d]);
	for (const [d, image] of registrationViews) images.set(rig.rest[d]!.registrationImage!, image);
	if (signal && dryRuns.get(signal)) throw new Unpaid('publish');
	await publishCreatedCharacter(rec, images, spec.unnamed || !spec.name.trim());
	db.askPersist();
	return rec.id;
}

// ---------- add a move ----------
/** `replace`: re-render an existing clip (B9: the Ranger's managed idle -> authored idle) and re-pose `items` onto it. */
/** itemsOnly: the caller poses items onto a move the body already has (Make it, item frame repair); finishing changes no move. */
export interface MoveSpec {
	id: string;
	templateCredential?: SubmitCredential;
	templateCharacterId?: string;
	templateRegistration?: MoveRegistrationApproval;
	motionSource?: 'managed' | 'standalone';
	startFrom?: MoveSource;
	action?: string;
	text?: string;
	/** Another body's move (Import moves): per drawn direction, its joints fitted to this body (lib/rig/moveImport.ts
	 *  fitPose). Like an authored action, no motion request is bought; only the body is drawn in these poses. */
	poses?: Partial<Record<DirectionName, Keypoint[][]>>;
	frames: number;
	animation?: MoveAnimationOptions;
	items: string[];
	itemsOnly?: true;
	reviewBeforePublish?: true;
	reviewRegeneration?: { id: string; seed: number; activityScope?: string };
	reviewedMoveItems?: true;
	seed: number;
	/** Per-view seed salts chosen in a paid-result review: only that view's failed step is bought again. */
	reroll?: Partial<Record<DirectionName, { motion?: number; render?: number }>>;
	/** Consent from a paid-result review to save the cached body frames of views that came back without measured joints on
	 *  some frames: body only, and those views without poses (no sources, skeletons or anchors) and listed in rigQa.redo, to
	 *  make again before items can be fitted there. Views with measured joints keep their poses. Joints are never invented. */
	keepUnposed?: true;
	/** Consent from a paid-result review to save a new move with only its finished views (`dirs`): the other views stopped,
	 *  are listed in the review, and can be made later as a partial replacement at the same frame count. */
	finishedViews?: true;
	/** The records a review replayed for a free choice (keepUnposed, finishedViews): its run reuses exactly these. */
	reviewedReceipts?: string[];
	/** Receipt identities and priced directions of a continuation reviewed from the request cache. */
	moveReplay?: MoveReplayApproval;
	/** The attempt a reviewed continuation runs as (default: the seed). A new one reopens requests the stopped attempt
	 *  canceled before sending (queue autoCanceledAttempts), so they are sent instead of replayed as stopped. */
	attempt?: number;
	/** Consent to raise each overflowing motion frame of a view by these rows so the skeleton source fits the frame. */
	motionLift?: Partial<Record<DirectionName, number[]>>;
	/** Preflight warnings (PreflightWarning ids from movePreflightWarnings) the user chose to generate past. */
	acceptedWarnings?: string[];
	replace?: boolean;
	activityScope?: string;
	dirs?: DirectionName[];
	approvedDirs?: DirectionName[];
	/** Starting joint checks included in the reviewed body price, by facing. */
	approvedStartChecks?: DirectionName[];
	/** Saved starting images bound to the approved quote. Uploads travel with their own pixels. */
	approvedStartImages?: Partial<Record<DirectionName, Sha256>>;
	/** Effective Standing binding for each approved implicit facing. Null means its measurement is incomplete. */
	approvedStandingInputs?: MoveStandingInputs;
	/** Description frozen with the request so a later edit cannot change a resumed render. */
	appearance?: string;
	itemMethod?: 'grid' | 'anchor' | 'sheet';
	/** Fit missing equipment through the reviewed move picker. Old repair specs can still replace complete views. */
	fitItem?: true;
	/** The user explicitly chose to fit again on this move. */
	replaceItemFrames?: true;
	/** Approved joint checks on the frozen target before a held-item fit. */
	measureItemJoints?: true;
	/** Standing references reviewed for frozen joint QA, by drawn facing. Null means no reference exists. */
	itemJointStanding?: Partial<Record<DirectionName, StandingReviewBinding | null>>;
	/** The sheet route's measured crop cell (itemSheetWindows), priced and reviewed with the offer. */
	itemSheet?: { w: number; h: number };
	preferTierOneRepair?: true;
	redrawItem?: true;
	reuseItemFrames?: true;
	itemReview?: {
		gens: number;
		artwork: string;
		/** Remaining item pose batches, including which ranges use the grid fallback. */
		batches?: string[];
	};
	/** Durable consent for a long skeleton fit. The job ledger then resumes the exact seed. */
	itemPoseApproval?: { input: string; batches: string[] };
	/** Standing inputs reviewed for the paid equipment requests, by item. */
	itemFitStanding?: Record<string, EquipmentStandingReview>;
	poseStyle?: 'visible-side-v1';
	measurementRecovery?: {
		id: string;
		recordIds: string[];
		checkHashes: string[];
		rigVersion: string;
		/** Explicit consent to save reviewed cached body frames despite numerical body warnings (KeepBodyPlan.qaHash). */
		keep?: { qaHash: string };
	};
	bodyPaletteRepair?: {
		id: string;
		version: 'near-rest-v1';
		checkHashes: string[];
		rigVersion: string;
	};
	/** Exact cached body and equipment included with a joint-check or color recovery. */
	recoveryQuote?: { rawHashes: string[]; equipment?: RecoveryEquipment };
}
const recoverySpecHash = (spec: MoveSpec) =>
	sha256(stableStringify({ ...spec, measurementRecovery: undefined, activityScope: undefined }));
function approvedCheckHashes(value: unknown): Set<string> {
	const invalid = () =>
		new LocalizedError(
			'The reviewed joint-check hashes are invalid. Review the body frames and cost again.',
			'create.errors.reviewedJointCheckHashes'
		);
	if (!Array.isArray(value)) throw invalid();
	const hashes = new Set<string>();
	for (const hash of value) {
		if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash) || hashes.has(hash))
			throw invalid();
		hashes.add(hash);
	}
	return hashes;
}
function approvedMeasurementIds(intent: unknown): string[] | undefined {
	if (intent === undefined) return undefined;
	const invalid = () =>
		new LocalizedError(
			'The joint-check recovery intent is invalid.',
			'create.errors.jointCheckRecoveryIntent'
		);
	if (!intent || typeof intent !== 'object' || Array.isArray(intent)) throw invalid();
	const value = intent as Partial<NonNullable<MoveSpec['measurementRecovery']>>;
	if (
		typeof value.id !== 'string' ||
		!value.id.trim() ||
		typeof value.rigVersion !== 'string' ||
		!value.rigVersion ||
		!Array.isArray(value.recordIds)
	)
		throw invalid();
	const seen = new Set<string>();
	for (const id of value.recordIds) {
		if (typeof id !== 'string' || !id.trim() || seen.has(id)) throw invalid();
		seen.add(id);
	}
	approvedCheckHashes(value.checkHashes);
	if (
		value.keep !== undefined &&
		(!value.keep ||
			typeof value.keep !== 'object' ||
			typeof value.keep.qaHash !== 'string' ||
			!/^[a-f0-9]{64}$/.test(value.keep.qaHash) ||
			value.recordIds.length ||
			value.checkHashes!.length)
	)
		throw invalid();
	return value.recordIds;
}
function checkedPaletteIntent(intent: unknown, checkHashes = true): void {
	if (intent === undefined) return;
	if (!intent || typeof intent !== 'object' || Array.isArray(intent))
		throw new LocalizedError(
			'The body color-repair intent is invalid.',
			'create.errors.bodyColorRepairIntent'
		);
	const value = intent as Partial<NonNullable<MoveSpec['bodyPaletteRepair']>>;
	if (
		value.version !== 'near-rest-v1' ||
		typeof value.id !== 'string' ||
		!value.id.trim() ||
		typeof value.rigVersion !== 'string' ||
		!value.rigVersion
	)
		throw new LocalizedError(
			'This character or color-repair policy changed since review.',
			'create.errors.characterColorRepairPolicy'
		);
	if (checkHashes) approvedCheckHashes(value.checkHashes);
}
/** A completed body publication can outlive failed equipment work; only its exact durable receipt permits resuming. */
async function publishedMoveRecovery(rec: StoredProject, spec: MoveSpec): Promise<boolean> {
	const receipt = rec.moveRecovery,
		intent = spec.measurementRecovery ?? spec.bodyPaletteRepair;
	return (
		!!intent &&
		!!receipt &&
		receipt.id === intent.id &&
		receipt.originalRigVersion === intent.rigVersion &&
		receipt.specHash === (await recoverySpecHash(spec)) &&
		receipt.bodyRigVersion === moveRigVersion(rec)
	);
}
export const MOVE_STEPS = [
	{ id: 'register', label: message('setup.steps.register') },
	{ id: 'animate', label: message('create.moveSteps.animate') },
	{ id: 'save', label: message('create.moveSteps.save') },
	{ id: 'joints', label: message('setup.steps.joints') },
	{ id: 'items', label: message('create.moveSteps.items') }
];
/** Whether a new move's name belongs to a saved State or a State being made (names compare as clip names). */
export const stateHoldsMoveName = (
	rec: Pick<StoredProject, 'manifest' | 'stateGenerations'>,
	id: string
) =>
	!rec.manifest.rig.animations.some((clip) => clip.kind !== 'state' && clip.id === id) &&
	(stateAttempts(rec).some((attempt) => sameClipName(attempt.id, id)) ||
		rec.manifest.rig.animations.some((clip) => clip.kind === 'state' && sameClipName(clip.id, id)));
/** Why a move can't take this id: Default is every character's standing views, never generated or replaced. */
export const reservedMove = (id: string, existingMove = false) =>
	id === DEFAULT_MOVE || (id === 'standing' && !existingMove)
		? new LocalizedError(
				'Standing is reserved for the standing state. Name the move something else.',
				'create.errors.reservedMove'
			)
		: undefined;
function approvedMoveDirections(m: Manifest, spec: MoveSpec): DirectionName[] {
	const dirs = moveDirections(m, spec.dirs),
		approved = spec.approvedDirs;
	if (approved && (approved.length !== dirs.length || dirs.some((dir) => !approved.includes(dir))))
		throw new LocalizedError(
			'Character directions changed. Review the move’s current estimate before trying again. No generation was requested.',
			'create.errors.moveDirectionsChanged'
		);
	return dirs;
}

/** If an interrupted purchase never bound the source artwork, a reconstructed render may have a different request identity. */
function unboundMoveRender(spec: MoveSpec): boolean {
	return !!(
		!spec.approvedStartImages &&
		spec.activityScope &&
		spec.approvedStartChecks?.some((dir) => !spec.animation?.references?.[dir]?.start) &&
		queue
			.snapshot()
			.jobs.some(
				(job) =>
					job.activityScope === spec.activityScope &&
					job.endpoint === '/animate-with-skeleton-v3' &&
					job.requestStarted !== false
			)
	);
}
interface BodyPaletteStats {
	directions: DirectionName[];
	changedPixels: number;
	rawOutliers: number;
	remainingOutliers: number;
	changedFrames: number;
}
interface RecoveryEquipment {
	gens: number;
	tier: number;
	artwork: string;
}

function recoveryEquipment(m: Manifest, spec: MoveSpec): RecoveryEquipment | undefined {
	if (!spec.items.length) return undefined;
	const dirs = approvedMoveDirections(m, spec);
	const items = spec.items.map((id) => {
		const item = m.items.find((i) => i.id === id);
		if (!item) throw changedMoveReplay();
		return {
			id,
			prompt: item.prompt,
			route: item.route,
			dressed: item.dressed,
			key: item.key,
			cell: item.layers[0]?.cell,
			slot: requireSlot(m, item.slot),
			...(item.drawnFor ? { drawnFor: item.drawnFor, canvas: itemMoveFrame(m.rig, item) } : {})
		};
	});
	return {
		gens: moveEstimate(m, spec).items,
		tier: moveMinimumTier(m, spec),
		artwork: stableStringify({ dirs, items })
	};
}

function assertRecoveryEquipment(m: Manifest, spec: MoveSpec, published: boolean) {
	const reviewed = spec.recoveryQuote?.equipment;
	if (!reviewed) {
		if (spec.recoveryQuote && spec.items.length) throw changedMoveReplay();
		return;
	}
	const current = recoveryEquipment(
		m,
		published && !spec.itemsOnly
			? { ...spec, frames: moveFrames(m, spec), itemsOnly: true, replace: undefined }
			: spec
	);
	if (
		!current ||
		current.artwork !== reviewed.artwork ||
		current.tier > reviewed.tier ||
		current.gens > reviewed.gens
	)
		throw changedMoveReplay();
}
export interface MeasurementRecoveryPlan {
	recordIds: string[];
	checkHashes: string[];
	checks: number;
	gens: number;
	usd: number;
	rigVersion: string;
	rawHashes: string[];
	equipment?: RecoveryEquipment;
	palette?: BodyPaletteStats;
}
export interface BodyPaletteRepairPlan extends MeasurementRecoveryPlan, BodyPaletteStats {
	itemGens: number;
}
/** Cached body frames that passed every structural check but not the numerical body checks; saving them is the user's call. */
export interface KeepBodyPlan {
	qaHash: string;
	rigVersion: string;
	rawHashes: string[];
	directions: { dir: DirectionName; frames: Img[]; warnings: string[] }[];
}
interface CachedBodyClip {
	dir: DirectionName;
	rawHash: string;
	rest: Img;
	keypoints: Keypoint[][] | undefined;
	frames: Img[];
	facing?: { dir: string; rest: Keypoint[] };
	lifts?: readonly number[];
	notes?: FrameNotes;
}
/** An expected eligibility limit, distinct from a failed storage read or malformed PNG. */
class RecoveryUnavailable extends LocalizedError {}
/** Review only the selected standing views and exact cached results, never unrelated equipment sheets. */
async function recoveryContext(projectId: string) {
	const rec = await db.get<StoredProject>('projects', projectId);
	if (!rec) throw new Error(`project ${projectId} not found`);
	const images = new Map<string, Promise<Img>>(),
		normalized = new WeakMap<Img, ReturnType<typeof normalize>>();
	const encoded = new WeakMap<Img, Promise<string>>(),
		measurements = new WeakMap<Img, ReturnType<typeof measurementInput>>();
	return {
		rec,
		jobs: queue.snapshot().jobs,
		read(sha: string): Promise<Img> {
			let image = images.get(sha);
			if (!image) {
				image = db.getBlob(sha).then((blob) => {
					if (!blob)
						throw new LocalizedError(
							`Cached recovery image ${sha.slice(0, 12)} is missing in storage.`,
							'create.errors.cachedRecoveryImageMissing',
							{ sha: sha.slice(0, 12) }
						);
					return decodePng(blob);
				});
				images.set(sha, image);
			}
			return image;
		},
		normalize(image: Img) {
			let value = normalized.get(image);
			if (!value) {
				value = normalize(
					image,
					rec.manifest.rig.cell.w,
					rec.manifest.rig.cell.h,
					128,
					rec.manifest.rig.cell.w
				);
				normalized.set(image, value);
			}
			return value;
		},
		encode(image: Img) {
			let value = encoded.get(image);
			if (!value) {
				value = b64(image);
				encoded.set(image, value);
			}
			return value;
		},
		measurement(image: Img) {
			let value = measurements.get(image);
			if (!value) {
				value = measurementInput(image);
				measurements.set(image, value);
			}
			return value;
		}
	};
}
type RecoveryContext = Awaited<ReturnType<typeof recoveryContext>>;
interface MoveRecoveryReview {
	recovery?: MeasurementRecoveryPlan;
	colorRepair?: BodyPaletteRepairPlan;
	keep?: KeepBodyPlan;
	/** English, for logs and tests; `unavailableMessages` holds the same reasons for display. */
	unavailable?: string;
	unavailableMessages?: Message[];
}
const unavailableOf = (reasons: LocalizedError[]) =>
	reasons.length
		? {
				unavailable: reasons.map((r) => r.message).join(' '),
				unavailableMessages: reasons.map((r) => r.translation)
			}
		: {};
/** Recovery reuses completed body artwork: chosen views of a replacement, or every drawn view of a new move. */
function recoveryScopeIssue(
	m: Manifest,
	spec: MoveSpec,
	allowMotion = false
): RecoveryUnavailable | undefined {
	const authored =
		!spec.itemsOnly &&
		!spec.itemMethod &&
		(fixedPoses(spec) ||
			((allowMotion || moveAnimationModel(spec) !== 'skeleton-v3') && !bodyMoveIssue(m, spec))) &&
		(!!spec.dirs?.length || moveAnimationModel(spec) !== 'skeleton-v3');
	if (!authored)
		return new RecoveryUnavailable(
			'Joint-check recovery needs the original authored body-repair settings.',
			'create.errors.recoveryNeedsAuthored'
		);
	if (spec.replace) return undefined;
	if (m.rig.animations.some((a) => a.id === spec.id))
		return new RecoveryUnavailable(
			'This move was saved since that attempt. Nothing is left to recover.',
			'create.errors.recoveryAlreadySaved'
		);
	return moveDirections(m, spec.dirs).length === genDirs(m).length
		? undefined
		: new RecoveryUnavailable(
				'A new move needs every independently drawn direction.',
				'create.errors.newMoveNeedsEvery'
			);
}
/** One local review owns its memoized images. Reopening or executing always reads and validates fresh state. */
export async function reviewMoveRecovery(
	projectId: string,
	spec: MoveSpec
): Promise<MoveRecoveryReview> {
	if (
		spec.itemsOnly ||
		spec.itemMethod ||
		(!spec.dirs?.length && moveAnimationModel(spec) === 'skeleton-v3')
	)
		return {};
	const context = await recoveryContext(projectId);
	if (await publishedMoveRecovery(context.rec, spec)) return {};
	if (recoveryScopeIssue(context.rec.manifest, spec, true)) return {};
	// A new review grants no consent. Reconstruct the candidate against current inputs, keeping the exact color policy.
	const inspection = {
		...spec,
		measurementRecovery: undefined,
		bodyPaletteRepair: spec.bodyPaletteRepair && {
			...spec.bodyPaletteRepair,
			rigVersion: moveRigVersion(context.rec)
		}
	};
	try {
		const candidates: CachedBodyClip[] = [],
			plan = await inspectMeasurementRecovery(context, inspection, true, candidates);
		if (plan.checks && moveAnimationModel(spec) === 'skeleton-v3' && !fixedPoses(spec))
			return unavailableOf([
				new RecoveryUnavailable(
					'Keeping this move requires completed cached joint checks for every frame.',
					'create.errors.keepNeedsChecks'
				)
			]);
		if (plan.checks && plan.recordIds.length) return { recovery: plan };
		if (plan.checks)
			return unavailableOf([
				new RecoveryUnavailable(
					'Cached frames have no failed joint checks to retry.',
					'create.errors.noFailedChecks'
				)
			]);
		if (spec.bodyPaletteRepair) return { recovery: plan };
		// Color matching and keeping are independent choices: a limit on one never hides the other.
		let colorRepair: BodyPaletteRepairPlan | undefined;
		const unavailable: RecoveryUnavailable[] = [];
		try {
			if (moveAnimationModel(spec) === 'skeleton-v3' && fixedPoses(spec))
				colorRepair = await inspectBodyPaletteRepair(context, inspection);
		} catch (error) {
			if (!(error instanceof RecoveryUnavailable)) throw error;
			unavailable.push(error);
		}
		let keep: KeepBodyPlan | undefined;
		try {
			keep = await inspectKeptBody(context, inspection, plan, candidates);
		} catch (error) {
			if (!(error instanceof RecoveryUnavailable)) throw error;
			unavailable.push(error);
		}
		if (colorRepair || keep || unavailable.length)
			return { colorRepair, keep, ...unavailableOf(unavailable) };
		return spec.measurementRecovery ? { recovery: plan } : {};
	} catch (error) {
		if (error instanceof RecoveryUnavailable) return unavailableOf([error]);
		throw error;
	}
}
/** API-free: recompute the exact published checks of the original render from completed cached joints. Only frames that
 * fit, measured every joint and failed nothing structural can be kept; a clean clip needs no Keep. */
async function inspectKeptBody(
	context: RecoveryContext,
	spec: MoveSpec,
	plan: MeasurementRecoveryPlan,
	candidates: CachedBodyClip[]
): Promise<KeepBodyPlan | undefined> {
	if (spec.bodyPaletteRepair || plan.checks || plan.recordIds.length) return undefined;
	const jointless = !humanoidBody(context.rec.manifest.rig);
	const clips = await Promise.all(
		candidates.map(async (c) => {
			const measured = jointless
				? c.frames.map(() => undefined)
				: await Promise.all(
						c.frames.map(async (f) => cachedJoints(context.jobs, await context.measurement(f), f))
					);
			if (!jointless && measured.some((k) => !hasAll(k)))
				throw new RecoveryUnavailable(
					`${directionLabel(c.dir)}: some frames have no valid measured joints, so they cannot be kept.`,
					'create.errors.someFramesValidMeasured',
					{ direction: viewName(c.dir) }
				);
			return {
				...c,
				qa: bodyClipQa(
					spec.id,
					c.rest,
					c.frames,
					c.keypoints,
					measured,
					c.facing,
					c.lifts,
					c.notes,
					jointless
				)
			};
		})
	);
	const broken = clips.find((c) => c.qa.fails.length);
	if (broken)
		throw new RecoveryUnavailable(
			`${directionLabel(broken.dir)}: ${broken.qa.fails.join('; ')}. These frames cannot be kept.`,
			'create.errors.framesCannotKept',
			{ direction: viewName(broken.dir), reasons: broken.qa.fails.join('; ') }
		);
	if (
		!clips.length ||
		!clips.some((c) => failsBodyGate(c.qa, moveAnimationModel(spec) !== 'skeleton-v3'))
	)
		return undefined;
	return {
		qaHash: await keptBodyHash(plan.rigVersion, clips),
		rigVersion: plan.rigVersion,
		rawHashes: plan.rawHashes,
		directions: clips.map((c) => ({
			dir: c.dir,
			frames: c.frames,
			warnings: warn(`${spec.id}/${c.dir}`, c.qa)
		}))
	};
}
/** Preview the fixed, versioned color repair against cached raw art; no body or joint request is sent. */
export async function bodyPaletteRepairPlan(
	projectId: string,
	spec: MoveSpec
): Promise<BodyPaletteRepairPlan> {
	const plan = await inspectBodyPaletteRepair(await recoveryContext(projectId), spec);
	if (!plan)
		throw new RecoveryUnavailable(
			'No palette-only body failure can be matched safely.',
			'create.errors.paletteOnlyBodyFailure'
		);
	return plan;
}
async function inspectBodyPaletteRepair(
	context: RecoveryContext,
	spec: MoveSpec
): Promise<BodyPaletteRepairPlan | undefined> {
	const { rec } = context;
	const plan = await inspectMeasurementRecovery(
		context,
		{
			...spec,
			measurementRecovery: undefined,
			bodyPaletteRepair: {
				id: 'palette-review',
				version: 'near-rest-v1',
				checkHashes: [],
				rigVersion: moveRigVersion(rec)
			}
		},
		true
	);
	if (!plan.palette?.directions.length) return undefined;
	if (plan.recordIds.length)
		throw new RecoveryUnavailable(
			'Review unknown joint-check outcomes before matching these body colors.',
			'create.errors.reviewUnknownJointCheck'
		);
	return {
		...plan,
		...plan.palette,
		itemGens: plan.equipment?.gens ?? 0
	};
}
/** API-free review of exact cached body renders. Consent never applies to an unrelated image or regenerated body. */
export async function measurementRecoveryPlan(
	projectId: string,
	spec: MoveSpec
): Promise<MeasurementRecoveryPlan> {
	return inspectMeasurementRecovery(await recoveryContext(projectId), spec);
}
async function inspectMeasurementRecovery(
	context: RecoveryContext,
	spec: MoveSpec,
	reviewOnly = false,
	candidates?: CachedBodyClip[]
): Promise<MeasurementRecoveryPlan> {
	const { rec, jobs } = context;
	spec = moveSpecForFacing(rec.manifest, spec);
	const rig = rec.manifest.rig,
		rigVersion = moveRigVersion(rec),
		model = moveAnimationModel(spec),
		framesRequested = moveFrames(rec.manifest, spec);
	const scopeIssue = recoveryScopeIssue(
		rec.manifest,
		spec,
		(reviewOnly && !spec.bodyPaletteRepair) || !!spec.measurementRecovery?.keep
	);
	if (scopeIssue) throw scopeIssue;
	const approved = reviewOnly ? undefined : approvedMeasurementIds(spec.measurementRecovery);
	checkedPaletteIntent(spec.bodyPaletteRepair, !reviewOnly);
	const intent = spec.measurementRecovery ?? spec.bodyPaletteRepair;
	const allowed = !reviewOnly && intent ? approvedCheckHashes(intent.checkHashes) : undefined;
	if (
		spec.bodyPaletteRepair &&
		(model !== 'skeleton-v3' ||
			spec.bodyPaletteRepair.version !== 'near-rest-v1' ||
			!spec.bodyPaletteRepair.id ||
			spec.bodyPaletteRepair.rigVersion !== rigVersion)
	)
		throw new LocalizedError(
			'This character or color-repair policy changed since review.',
			'create.errors.characterColorRepairPolicy'
		);
	if (spec.measurementRecovery && spec.measurementRecovery.rigVersion !== rigVersion)
		throw new LocalizedError(
			'This character changed since these joint checks were reviewed.',
			'create.errors.characterChangedSinceJoint'
		);
	const seen = new Set<string>(),
		needed = new Set<string>(),
		recordIds = new Set<string>(),
		rawHashes: string[] = [];
	const palette: BodyPaletteStats = {
		directions: [],
		changedPixels: 0,
		rawOutliers: 0,
		remainingOutliers: 0,
		changedFrames: 0
	};
	const directions = moveDirections(rec.manifest, spec.dirs);
	if (unboundMoveRender(spec) || !moveStartMatches(rec, spec, directions))
		throw new RecoveryUnavailable(
			'The selected starting frame changed.',
			'moveSheet.startFrom.changed'
		);
	for (const d of directions) {
		const rest = moveRequestReference(rec, spec, d);
		if (!rest)
			throw new LocalizedError(
				`${d}: original standing artwork or joints are missing.`,
				'create.errors.originalStandingArtworkJoints',
				{ direction: viewName(d) }
			);
		const restImg = await context.read(rest.image.slice(7));
		const start = await moveReferenceImage(spec.animation?.references?.[d], 'start', rig.cell);
		const checkStart = moveChecksStart(rec.manifest, spec, d);
		const startArt = start ?? restImg;
		const startPoints = checkStart
			? cachedJoints(jobs, await context.measurement(startArt), startArt)
			: undefined;
		const restPoints = hasAll(rest.keypoints) || start ? rest.keypoints : startPoints;
		if (checkStart && !hasAll(startPoints))
			throw new RecoveryUnavailable(
				'Cached body reuse requires completed joint checks.',
				'create.errors.cachedBodyReuseRequires'
			);
		let keypoints: Keypoint[][] | undefined, notes: FrameNotes | undefined;
		const authored = isAuthoredAction(spec.action) && !moveTemplate(spec);
		if (model === 'skeleton-v3' && spec.poses) keypoints = spec.poses[d];
		else if (model === 'skeleton-v3' && authored)
			keypoints = authoredPoses(
				spec.action!,
				fromApi(hasAll(rest.keypoints) ? rest.keypoints : startPoints!, rig.cell),
				artFacing(rig, d),
				rig.cell.w,
				spec.poseStyle
			).map((p) => armDepth(toApi(p, rig.cell), artFacing(rig, d)));
		else if (model === 'skeleton-v3') {
			const motionStart = start ?? restImg;
			const request = moveMotionRequest(rec, spec, d as Direction, await b64(motionStart)),
				hash = (await requestIdentity(request)).requestHash,
				record = jobs.find((job) => job.requestHash === hash && job.state === 'done');
			if (!record)
				throw new RecoveryUnavailable(
					`${d}: the original completed motion is unavailable. No request was made.`,
					'create.errors.originalCompletedMotionUnavailable',
					{ direction: viewName(d) }
				);
			const normalized = await normalizeMotionFrames(
				record,
				(await imagesOf(record, context.read)).map((out) => out.img),
				d as Direction,
				`${spec.id} ${d} (motion)`,
				viewWords(rec.manifest, spec.id, d),
				moveMotionFrames(rec.manifest, spec),
				rig.cell.w,
				motionStart,
				motionEchoRule(spec),
				spec.motionLift?.[d],
				'motion',
				moveMotionSource(spec) === 'standalone' ? 0 : artMapping(rig, d)
			);
			const { short } = normalized,
				seam = trimStandingSeam(
					normalized.frames,
					motionStart,
					!!spec.animation?.loop && !moveTemplate(spec)
				),
				frames = seam.frames;
			// Only a check that completed with invalid joints may be bridged; a lost, stopped or unsent one is unknown.
			const checks = await Promise.all(
				frames.map(async (frame) => {
					if (!opaqueBox(frame)) return { done: true, points: undefined }; // never measured: nothing to wait for
					const measurement = await context.measurement(frame);
					return {
						done: jobs.some((r) => r.requestHash === measurement.hash && r.state === 'done'),
						points: cachedJoints(jobs, measurement, frame)
					};
				})
			);
			const measured = checks.every((check) => check.done)
				? motionJoints(checks.map((check) => check.points))
				: undefined;
			const gaps = checks.flatMap((check, i) => (hasAll(check.points) ? [] : [i + seam.start]));
			if (gaps.length || short)
				notes = {
					of: normalized.frames.length,
					...(gaps.length ? { bridged: gaps } : {}),
					...(short ? { short } : {})
				};
			if (!measured)
				throw new RecoveryUnavailable(
					`${d}: the original motion has no valid completed joint checks for every frame. No request was made.`,
					'create.errors.originalMotionValidCompleted',
					{ direction: viewName(d) }
				);
			keypoints = measured;
			rawHashes.push(hash);
		}
		if (keypoints)
			keypoints = movePoseEndpoints(
				sampleMovePoses(keypoints, framesRequested, spec.action, spec.animation?.loop),
				start ? startPoints : undefined
			);
		for (
			let attempt = 0;
			attempt < (spec.bodyPaletteRepair || model !== 'skeleton-v3' ? 1 : CLIP_ATTEMPTS);
			attempt++
		) {
			const first = await context.encode(model === 'skeleton-v3' ? (start ?? restImg) : restImg);
			const req =
				model !== 'skeleton-v3'
					? nativeMoveRequest(rec, spec, d, model, first)
					: rawClip({
							first,
							rest: startPoints ?? rest.keypoints,
							keypoints: keypoints!,
							description: moveLooks(rec, spec),
							action: bodyAction(spec),
							dir: artFacing(rig, d),
							seed: viewSeed(spec, d, 'render')! + attempt * 7919,
							view: rig.view
						});
			const rawHash = (await requestIdentity(req)).requestHash;
			const raw = jobs.find((r) => r.requestHash === rawHash && r.state === 'done');
			if (!raw) {
				if (!attempt)
					throw new RecoveryUnavailable(
						`${d}: the original completed body render is unavailable. No body was regenerated.`,
						'create.errors.originalCompletedBodyRender',
						{ direction: viewName(d) }
					);
				break;
			}
			const outputs = await imagesOf(raw, context.read);
			if (
				model === 'skeleton-v3' &&
				(outputs.length !== framesRequested || outputs.some((o) => !o.img.w || !o.img.h))
			)
				throw new LocalizedError(
					`${d}: the cached body render is incomplete.`,
					'create.errors.cachedBodyRenderIncomplete',
					{ direction: viewName(d) }
				);
			rawHashes.push(rawHash);
			const nativeFrames =
				model !== 'skeleton-v3' &&
				(await normalizeNativeMoveFrames(
					raw,
					outputs,
					spec.id,
					viewWords(rec.manifest, spec.id, d),
					d,
					framesRequested,
					start ?? restImg,
					model,
					nativeMoveTemplate(spec) ? artMapping(rig, d) : 0
				));
			const normalized = nativeFrames ? [] : outputs.map((out) => context.normalize(out.img));
			if (normalized.some((n) => n.cutPx || !opaqueBox(n.img)))
				throw new LocalizedError(
					`${d}: the cached body frames do not fit this character. No body was regenerated.`,
					'create.errors.cachedBodyFramesDo',
					{ direction: viewName(d) }
				);
			const frames = nativeFrames ? nativeFrames.frames : normalized.map((n) => n.img);
			if (nativeFrames && nativeFrames.short) notes = { of: frames.length, short: true };
			// Only the first render is ever published; a later seed is a legacy attempt, never a keep candidate.
			if (!attempt && !spec.bodyPaletteRepair)
				candidates?.push({
					dir: d,
					rawHash,
					rest: restImg,
					keypoints,
					frames,
					...(spec.motionLift?.[d] ? { lifts: spec.motionLift[d] } : {}),
					...(notes ? { notes } : {}),
					...(!(authored && model === 'skeleton-v3') && restPoints && hasAll(restPoints)
						? { facing: { dir: d, rest: restPoints } }
						: {})
				});
			const candidate = spec.bodyPaletteRepair
				? await paletteCandidate(spec.id, d, restImg, frames, keypoints!, 0, context)
				: { frames };
			if ('processing' in candidate && candidate.processing) {
				palette.directions.push(d);
				palette.changedPixels += candidate.processing.changedPixels;
				palette.rawOutliers += candidate.processing.rawOutliers;
				palette.remainingOutliers += candidate.processing.remainingOutliers;
				palette.changedFrames += candidate.processing.changedFrames.length;
			}
			// A four-legged body's frames were never measured, so they have no joint checks to recover.
			if (humanoidBody(rig))
				for (const frame of candidate.frames) {
					const { input, hash } = await context.measurement(frame);
					if (seen.has(hash)) continue;
					seen.add(hash);
					const matches = jobs
						.filter((r) => r.requestHash === hash)
						.reverse()
						.sort((a, b) => b.createdAt - a.createdAt);
					const reviewed = approved ? matches.filter((r) => approved.includes(r.id)) : [];
					for (const old of reviewed) {
						if (!retryableEstimate(old))
							throw new LocalizedError(
								'A reviewed joint check is no longer eligible for explicit recovery.',
								'create.errors.reviewedJointCheckLonger'
							);
						recordIds.add(old.id);
					}
					const done = matches.find((r) => r.state === 'done');
					if (done) {
						const points = checkedKeypoints((done.response as { keypoints?: unknown })?.keypoints);
						if (!points || !checkedKeypoints(unpadSkeleton(points, input, frame)))
							throw new LocalizedError(
								'A completed joint check has invalid measurements.',
								'create.errors.completedJointCheckInvalid'
							);
						continue;
					}
					const active = matches.find(live);
					if (active) {
						if (
							!spec.measurementRecovery ||
							active.estimateRecovery?.id !== spec.measurementRecovery.id
						)
							throw new RecoveryUnavailable(
								'Wait for the current joint checks to finish before recovering them.',
								'create.errors.waitCurrentJointChecks'
							);
						needed.add(hash);
						continue;
					}
					const latest = matches[0];
					if (latest) {
						if (
							spec.measurementRecovery &&
							latest.estimateRecovery?.id === spec.measurementRecovery.id
						) {
							needed.add(hash);
							continue;
						}
						if (!retryableEstimate(latest) || (approved && !approved.includes(latest.id)))
							throw new LocalizedError(
								'A joint-check outcome changed. Review the exact checks again before retrying.',
								'create.errors.jointCheckOutcomeChanged'
							);
						recordIds.add(latest.id);
					}
					needed.add(hash);
				}
		}
	}
	if (approved && (recordIds.size !== approved.length || approved.some((id) => !recordIds.has(id))))
		throw new LocalizedError(
			'The reviewed joint checks do not match these exact cached body frames.',
			'create.errors.reviewedJointChecksDo'
		);
	if (approved && !approved.length && needed.size)
		throw new LocalizedError(
			'Cached body reuse requires completed joint checks. Review the unfinished checks before continuing.',
			'create.errors.cachedBodyReuseRequires'
		);
	if (allowed && [...needed].some((hash) => !allowed.has(hash)))
		throw new LocalizedError(
			'The pending joint checks changed. Review their exact frames and cost again.',
			'create.errors.pendingJointChecksChanged'
		);
	return {
		recordIds: [...recordIds].sort(),
		checkHashes: [...needed].sort(),
		checks: needed.size,
		gens: +(needed.size * EST).toFixed(2),
		usd: +(needed.size * CREDIT_USD_PER_CHECK).toFixed(5),
		rigVersion,
		rawHashes,
		equipment: recoveryEquipment(rec.manifest, spec),
		...(spec.bodyPaletteRepair ? { palette } : {})
	};
}

/** Approved work can use several routes when the views of one move have different inputs. */
export function missingItemMoves(
	m: Manifest,
	itemId: string,
	drawing: ItemDrawing,
	seed = 1 + Math.floor(Math.random() * 1_000_000),
	images?: ReadonlyMap<string, Img>,
	/** Only these views (e.g. those a Move Review accepted), applied before the route is chosen and its sheet measured. */
	onlyDirs?: readonly DirectionName[],
	options: { clip?: string; replaceItemFrames?: true; preferTierOneRepair?: true } = {}
): MoveSpec[] {
	const item = extendable(m, itemId);
	if (!item) return [];
	const { clipDirs } = coverage({ rec: { manifest: m } } as RigCtx);
	const held = itemAnimationSlot(m, item).class === 'held';
	return m.rig.animations.flatMap((a): MoveSpec[] => {
		const { clip, replaceItemFrames, preferTierOneRepair } = options;
		if (
			(clip && a.id !== clip) ||
			(a.id === item.standing && a.cells === 1) ||
			a.id === DEFAULT_MOVE
		)
			return [];
		const missing = (clipDirs?.[a.id] ?? []).filter(
			(d) =>
				(!onlyDirs || onlyDirs.includes(d)) &&
				a.sources?.[d]?.motion !== 'imported-rest' &&
				!!item.dressed?.[d] &&
				(replaceItemFrames || !hasCompleteCells(m, item, a.id, d))
		);
		if (!missing.length) return [];
		const base: MoveSpec = {
			id: a.id,
			frames: a.cells,
			items: [item.id],
			itemsOnly: true,
			fitItem: true,
			seed,
			...(replaceItemFrames ? { replaceItemFrames } : {})
		};
		const sheet =
			images && drawing === 'sheet'
				? itemSheetWindows(m, images, item, a.id, missing)?.cell
				: undefined;
		if (
			sheet &&
			itemDrawingFor(m, item, drawing, missing, { anim: a.id, cell: sheet, frames: a.cells }) ===
				'sheet'
		)
			return [{ ...base, dirs: missing, itemMethod: 'sheet', itemSheet: sheet }];
		const posed: DirectionName[] = [],
			anchored: DirectionName[] = [],
			individual: MoveSpec[] = [];
		for (const dir of missing) {
			const ready = !!clipKeypoints(m.rig, a.id, dir);
			const reuse = itemDrawingFor(m, item, drawing, [dir]) === 'skeleton';
			const restReady = hasAll(m.rig.rest?.[dir]?.keypoints);
			if (reuse && restReady) {
				if (ready) posed.push(dir);
				else individual.push({ ...base, dirs: [dir], measureItemJoints: true });
			} else if (held)
				individual.push({
					...base,
					dirs: [dir],
					...(reuse && restReady ? {} : { itemMethod: 'grid', preferTierOneRepair }),
					...(ready ? {} : { measureItemJoints: true })
				});
			else if (canAnchor(m, item, [dir])) anchored.push(dir);
			else if (ready && restReady && canPoseItem(m, item, [dir])) posed.push(dir);
		}
		return [
			...(posed.length ? [{ ...base, dirs: posed }] : []),
			...(anchored.length ? [{ ...base, dirs: anchored, itemMethod: 'anchor' as const }] : []),
			...individual
		];
	});
}
export function partialMoveFrameIssue(
	m: Manifest,
	spec: Pick<MoveSpec, 'id'> & MoveFrameSpec,
	directionCount: number
): LocalizedError | undefined {
	const existing = m.rig.animations.find((move) => move.id === spec.id);
	return existing && directionCount !== genDirs(m).length && existing.cells !== moveFrames(m, spec)
		? new LocalizedError(
				'A partial repair must keep the existing frame count.',
				'create.errors.partialRepairMustKeep'
			)
		: undefined;
}
export function bodyMoveIssue(
	m: Manifest,
	s: MoveFrameSpec & Pick<MoveSpec, 'text' | 'startFrom'>,
	blocked = false
): LocalizedError | undefined {
	const frames = moveFrames(m, s);
	const model = moveAnimationModel(s);
	const suffix = blocked ? ' No generation was requested.' : '';
	const template = nativeMoveTemplate(s);
	const skeleton = moveTemplate(s);
	if (
		(s.animation?.skeletonPreset &&
			(!skeleton ||
				s.motionSource !== 'managed' ||
				m.rig.sideFacingAngle === 22.5 ||
				(s.animation.frameCount !== undefined && s.animation.frameCount > skeleton.frames) ||
				Object.values(s.animation.references ?? {}).some(
					(reference) => reference?.end !== undefined
				))) ||
		(s.animation?.templateAction &&
			(!template ||
				s.motionSource !== 'managed' ||
				m.rig.sideFacingAngle === 22.5 ||
				s.poses ||
				s.startFrom ||
				(s.animation.frameCount !== undefined && s.animation.frameCount !== template.frames) ||
				Object.values(s.animation.references ?? {}).some(
					(reference) => reference?.start || reference?.end !== undefined
				)))
	)
		return new LocalizedError(
			'Choose Standing and reset the start and end frames to use a template.',
			'moveSheet.actionTemplateNeedsStanding'
		);
	if (!moveFrameCounts(model, m.rig.cell.w).includes(frames))
		return new LocalizedError(
			`Choose a frame count supported by this animation model and canvas. This move has ${frames}.${suffix}`,
			blocked ? 'create.errors.moveAnimationFramesBlocked' : 'create.errors.moveAnimationFrames',
			{ frames }
		);
	const { w, h } = m.rig.cell;
	if (w !== h)
		return new LocalizedError('Move generation needs a square frame.', 'moveSheet.squareFrame');
	if (model === 'skeleton-v3' && !humanoidBody(m.rig))
		return new LocalizedError(
			`Skeleton V3 moves need a humanoid body. Choose V3 or PixMiniMax for this character.${suffix}`,
			blocked ? 'create.errors.skeletonNeedsHumanoidBlocked' : 'create.errors.skeletonNeedsHumanoid'
		);
	if (
		Object.values(s.animation?.references ?? {}).some(({ start, end }) =>
			[start, model === 'skeleton-v3' ? undefined : end].some(
				(frame) => frame && (frame.width !== w || frame.height !== h)
			)
		)
	)
		return moveReferenceIssue(m.rig.cell);
	return template || skeleton || gaitTemplate(s.action) || fixedPoses(s) || s.text?.trim()
		? undefined
		: new LocalizedError(
				`Describe this move before generating it.${suffix}`,
				blocked ? 'create.errors.describeMoveBlocked' : 'create.errors.describeMove'
			);
}
/** The drawn (not mirrored) views a move has frames in. */
const drawnViews = (
	rig: Pick<Rig, 'directions'>,
	cells: Partial<Record<DirectionName, (Sha256 | null)[]>> | undefined
) => rig.directions.filter((d) => !d.mirrorOf && cells?.[d.id]?.some(Boolean)).map((d) => d.id);
/** Equipment cannot be fitted where a move was kept without poses; making the move again there is the way on. */
function unposedMoveIssue(
	m: Manifest,
	move: string,
	dirs: readonly DirectionName[],
	redo: readonly string[]
): LocalizedError | undefined {
	const anim = m.rig.animations.find((a) => a.id === move),
		dir = anim && dirs.find((d) => unposedView(redo, anim, d));
	return dir
		? new LocalizedError(
				`${move} ${dir} was kept without poses. Make that view again before fitting equipment there. No generation was requested.`,
				'create.errors.moveKeptUnposed',
				viewWords(m, move, dir)
			)
		: undefined;
}
const replacementBodyQa = () =>
	new LocalizedError(
		'The replacement still fails body-pose quality checks. Existing directions were kept. Review the results before trying again.',
		'create.errors.replacementFailsQa'
	);
const newMoveBodyQa = () =>
	new LocalizedError(
		'The new move fails body-pose quality checks, so it was not saved. Review the results before trying again.',
		'create.errors.newMoveFailsQa'
	);

export function skeletonMoveReview(
	rec: StoredProject,
	spec: MoveSpec,
	error: unknown,
	qualityDirs: readonly DirectionName[],
	candidate?: MoveCandidate
) {
	if (reservedMove(spec.id) || spec.itemMethod === 'grid') return;
	const manifest = rec.manifest;
	const saved = manifest.rig.animations.find((clip) => clip.id === spec.id);
	const qualityError = spec.replace ? replacementBodyQa() : newMoveBodyQa();
	const bodyRejected =
		!spec.itemsOnly &&
		moveAnimationModel(spec) !== 'skeleton-v3' &&
		(errorTranslation(error)?.key === qualityError.translation.key ||
			error === qualityError.message);
	if (error && !bodyRejected) return;
	const draftWarning =
		candidate &&
		moveAnimationModel(spec) !== 'skeleton-v3' &&
		!moveCandidateHasStructuralFailure(candidate) &&
		Object.values(candidate.checks).some((qa) => failsBodyGate(qa, true));
	if (candidate ? !draftWarning : Object.hasOwn(rec.moveReviews ?? {}, spec.id)) return;
	try {
		const input = moveCandidateInput(rec, spec.id);
		if (candidate && !moveCandidateMatches(rec, candidate)) return;
		const failedDirs = draftWarning
			? candidate.dirs
			: bodyRejected
				? approvedMoveDirections(manifest, spec)
				: genDirs(manifest).filter((dir) => {
						const route = saved?.sources?.[dir]?.route;
						return qualityDirs.includes(dir) && (route === 'pixminimax' || route === 'v3');
					});
		if (!failedDirs.length || (bodyRejected && !!saved !== !!spec.replace)) return;
		const dirs =
			!draftWarning &&
			!bodyRejected &&
			failedDirs.some((dir) => savedCharacterActionTemplate(saved?.sources?.[dir]?.motion))
				? genDirs(manifest).filter((dir) => saved?.sources?.[dir]?.motion !== undefined)
				: failedDirs;
		if (bodyRejected && !moveStartMatches(rec, spec, dirs)) return;
		const motions = new Set(
			dirs.map((dir) => {
				const source = saved?.sources?.[dir];
				if (source?.route !== 'v3' && source?.route !== 'pixminimax') return;
				const template = savedCharacterActionTemplate(source.motion, source.route);
				if (template) return moveTemplatePrompt(template);
				const prefix = `${source.route}:`;
				if (source.motion?.startsWith(prefix)) return source.motion.slice(prefix.length);
			})
		);
		const motion = motions.values().next().value;
		if (!bodyRejected && !draftWarning && (motions.size !== 1 || !motion)) return;
		const action =
			bodyRejected || draftWarning
				? spec.action
				: motion === spec.id && (!!MOVE_TEMPLATES[motion] || isAuthoredAction(motion))
					? motion
					: undefined;
		const preferred = candidate?.animation.cells ?? saved?.cells ?? moveFrames(manifest, spec);
		const frameCount = defaultMoveFrameCount('skeleton-v3', manifest.rig.cell.w, preferred);
		const affected = affectedMoveDirections(manifest.rig, dirs);
		const startFrom =
			bodyRejected || draftWarning
				? spec.startFrom
				: savedReplacementSource(manifest, spec.id, dirs);
		if (startFrom && !moveSourceMatches(manifest, startFrom, dirs, rec.bodyFitting)) return;
		const loop =
			candidate && movePlaybackChanged(candidate.basePlayback, saved)
				? (saved?.moveLoop ?? saved?.loop)
				: (spec.animation?.loop ?? saved?.moveLoop ?? saved?.loop);
		const references = Object.fromEntries(
			dirs.flatMap((dir) => {
				const start = spec.animation?.references?.[dir]?.start;
				return start ? [[dir, { start }]] : [];
			})
		);
		const review: MoveSpec = {
			id: spec.id,
			...(!startFrom || isAuthoredAction(action) ? { motionSource: 'standalone' as const } : {}),
			action,
			text:
				(bodyRejected || draftWarning ? spec.text : action ? undefined : motion) ??
				(action ? moveTemplatePrompt(action, !!loop) : undefined),
			frames: preferred,
			animation: {
				model: 'skeleton-v3',
				frameCount,
				loop,
				...(Object.keys(references).length ? { references } : {})
			},
			startFrom,
			items: [],
			reviewBeforePublish: true,
			poseStyle: 'visible-side-v1',
			seed: 0,
			replace: !!saved,
			approvedDirs: dirs,
			...(saved ? { dirs } : {}),
			// Warnings the user already generated past (the frame room check) stay accepted for the same move.
			...(spec.acceptedWarnings ? { acceptedWarnings: spec.acceptedWarnings } : {})
		};
		if (
			dirs.some((dir) => !moveReferenceView(manifest, review, dir)) ||
			bodyMoveIssue(manifest, review) ||
			partialMoveTemplateIssue(manifest, review, dirs) ||
			partialMoveFrameIssue(manifest, review, dirs.length)
		)
			return;
		review.approvedStartChecks = dirsToCheckStart(manifest, { ...review, dirs });
		review.approvedStartImages = moveStartImages(manifest, review, dirs);
		review.approvedStandingInputs = moveStandingInputs(rec, review, dirs);
		if (!moveStartMatches(rec, review, dirs)) return;
		const estimate = moveEstimate(manifest, review);
		const tier = moveMinimumTier(manifest, review);
		if (Number.isFinite(estimate.gens) && estimate.gens > 0)
			return { review, estimate, tier, affected, input };
	} catch (error) {
		// Expected refusals (changed directions, missing frames) only withhold the offer; anything else is a bug to see.
		if (!(error instanceof LocalizedError)) console.error('skeleton move offer', error);
		return undefined;
	}
}

type ItemFitRecord = Parameters<typeof itemFitStandingReview>[0];

function itemFitDirs(m: Manifest, spec: MoveSpec, item: Item) {
	const existing = m.rig.animations.some((move) => move.id === spec.id);
	return moveDirections(m, spec.dirs).filter(
		(dir) =>
			spec.replaceItemFrames ||
			(!spec.fitItem && spec.itemMethod === 'grid') ||
			(!spec.itemsOnly && (spec.replace || !existing)) ||
			!hasCompleteCells(m, item, spec.id, dir)
	);
}

function itemFitReviewedDirs(m: Manifest, spec: MoveSpec, item: Item) {
	const dirs = itemFitDirs(m, spec, item);
	return spec.itemMethod === 'grid' ? itemGridStandingDirs(m, item, dirs) : dirs;
}

/** Capture the Standing inputs of the equipment included in a move quote. */
export function reviewItemFitStanding(record: ItemFitRecord, spec: MoveSpec) {
	const result: Record<string, EquipmentStandingReview> = {};
	if (spec.itemMethod === 'anchor') return result;
	const m = record.manifest;
	for (const item of m.items) {
		if (!spec.items.includes(item.id)) continue;
		if (spec.itemMethod === 'grid') {
			const frames = m.rig.animations.find((move) => move.id === spec.id)?.cells ?? 0;
			const cells = itemFitDirs(m, spec, item).flatMap((dir) =>
				Array.from({ length: frames }, (_, i) => cellKey(spec.id, dir, i) as CellKey)
			);
			assertItemBodyGuides(record, heldGridBodyGuides(m, item, cells));
		}
		const source = spec.itemMethod === 'grid' || spec.itemMethod === 'sheet' ? 'rest' : 'design';
		const input = itemFitStandingReview(record, item, itemFitReviewedDirs(m, spec, item), source);
		if (input) result[item.id] = input;
	}
	return result;
}

function assertItemFitStanding(record: ItemFitRecord, spec: MoveSpec) {
	const current = reviewItemFitStanding(record, spec);
	for (const item of record.manifest.items) {
		if (!spec.items.includes(item.id)) continue;
		const approved = spec.itemFitStanding?.[item.id];
		const binding = current[item.id];
		if (
			approved &&
			(approved.projectId !== record.id || (binding && approved.standing !== binding.standing))
		)
			throw new ItemStandingChangedError();
		for (const dir of itemFitReviewedDirs(record.manifest, spec, item)) {
			const now = binding?.facings[dir];
			const then = approved?.facings[dir];
			if (spec.itemFitStanding) {
				if (stableStringify(now) !== stableStringify(then)) throw new ItemStandingChangedError();
			} else if (
				now?.revisionId &&
				(spec.itemsOnly ||
					spec.startFrom ||
					stableStringify(now) !== stableStringify(spec.approvedStandingInputs?.[dir]))
			) {
				throw new ItemStandingChangedError();
			}
		}
	}
}

export function moveMinimumTier(
	manifest: Manifest,
	spec: MoveSpec,
	record?: ItemFitRecord
): number {
	const frameIssue = itemMoveFrameIssue(manifest, spec);
	if (frameIssue) throw frameIssue;
	if (spec.reuseItemFrames) return 0;
	spec = moveSpecForFacing(manifest, spec);
	const existing = manifest.rig.animations.find((animation) => animation.id === spec.id),
		redraw = spec.replace || !existing,
		model = moveAnimationModel(spec),
		needsPixMiniMax =
			redraw &&
			!spec.itemsOnly &&
			(model === 'pixminimax' ||
				(model === 'skeleton-v3' && !fixedPoses(spec) && moveMotionSource(spec) === 'standalone')),
		frames = redraw ? moveFrames(manifest, spec) : existing.cells,
		rig = redraw
			? {
					...manifest.rig,
					animations: manifest.rig.animations.filter((animation) => animation.id !== spec.id)
				}
			: manifest.rig;
	return Math.max(
		needsPixMiniMax ? PIXMINIMAX_MINIMUM_TIER : 0,
		...spec.items.map((id) => {
			const item = manifest.items.find((candidate) => candidate.id === id);
			if (!item)
				throw new LocalizedError(
					'The selected equipment is no longer available.',
					'create.errors.selectedEquipmentLongerAvailable'
				);
			const dirs = itemFitDirs(manifest, spec, item);
			if (spec.itemMethod === 'grid')
				return dirs.length
					? Math.max(
							...repairGridPlan(
								itemMoveFrame(rig, item),
								frames,
								spec.preferTierOneRepair,
								spec.redrawItem
							).map((batch) => batch.tier)
						)
					: 0;
			if (spec.itemMethod === 'sheet') return dirs.length ? itemImageEditTier() : 0;
			const calls =
				spec.itemMethod === 'anchor'
					? planAnchoredMove(manifest.rig, item, spec.id, dirs)
					: itemPoseBatches(
							{ ...manifest, rig },
							item,
							spec.id,
							frames,
							dirs,
							spec.replaceItemFrames ? spec.seed : undefined,
							record
						).filter((call) => !call.kept);
			return itemPlanMinimumTier(calls, itemMoveFrame(rig, item), true);
		})
	);
}

export const longItemPose = (spec: MoveSpec) =>
	!!(spec.itemsOnly && !spec.replace && !spec.itemMethod && poseBatches(spec.frames).length > 1);

function itemPoseApproval(m: Manifest, spec: MoveSpec, record?: ItemFitRecord) {
	const dirs = moveDirections(m, spec.dirs);
	const calls = spec.items.flatMap((id) => {
		const item = m.items.find((candidate) => candidate.id === id);
		if (!item) return [];
		const replacementSeed = spec.replaceItemFrames ? spec.seed : undefined;
		const pending = itemFitDirs(m, spec, item);
		const needed = new Set(
			itemPoseBatches(m, item, spec.id, spec.frames, pending, replacementSeed, record)
				.filter((call) => !call.kept)
				.map((call) => call.cells[0])
		);
		// Durable consent keeps the existing move identity as views finish. The Standing approval
		// independently binds the effective source of the remaining views.
		return itemPoseBatches(m, item, spec.id, spec.frames, dirs, replacementSeed).map((call) => ({
			id: stableStringify([id, call.cells]),
			inputs: [item.route, call.inputs],
			needed: needed.has(call.cells[0])
		}));
	});
	return {
		input: stableStringify({
			id: spec.id,
			frames: spec.frames,
			dirs,
			items: spec.items,
			seed: spec.seed,
			calls: calls.map(({ id, inputs }) => [id, inputs])
		}),
		batches: calls.filter((call) => call.needed).map((call) => call.id)
	};
}

function itemJointStandingReview(
	record: ItemFitRecord,
	dirs: readonly DirectionName[]
): NonNullable<MoveSpec['itemJointStanding']> {
	return Object.fromEntries(
		dirs.map((dir) => {
			if (readStandingInput(record, dir).status === 'stale') throw new ItemStandingChangedError();
			return [dir, standingReviewBinding(record, dir) ?? null];
		})
	);
}

/** Bind a delayed item-only click to its priced artwork. Other queued moves may update this item's unrelated clips. */
/** `redo`: the record's rigQa.redo (setupRedoMoves), so a view kept without poses is named with its way on. */
export function reviewItemMove(
	m: Manifest,
	spec: MoveSpec,
	redo: readonly string[] = [],
	record?: ItemFitRecord
): MoveSpec {
	if (!spec.itemsOnly)
		throw new LocalizedError(
			'Only existing item frames can use this review.',
			'create.errors.onlyExistingItemFrames'
		);
	const frameIssue = itemMoveFrameIssue(m, spec);
	if (frameIssue) throw frameIssue;
	const dirs = moveDirections(m, spec.dirs);
	if (
		spec.itemMethod !== 'anchor' &&
		spec.itemMethod !== 'sheet' &&
		!spec.measureItemJoints &&
		!(spec.fitItem && spec.itemMethod === 'grid'
			? dirs.every((dir) => !!clipKeypoints(m.rig, spec.id, dir))
			: canPose(m.rig, { anims: [spec.id], dirs }))
	)
		throw (
			unposedMoveIssue(m, spec.id, dirs, redo) ??
			new LocalizedError(
				'This move has missing or invalid stored joints. Set up its poses before generating equipment. No generation was requested.',
				'create.errors.moveMissingInvalidStored'
			)
		);
	const rows = <T>(value: Partial<Record<DirectionName, T>> | undefined) => {
		const entries = dirs
			.filter((dir) => value?.[dir] !== undefined)
			.map((dir) => [dir, value![dir]]);
		return entries.length ? Object.fromEntries(entries) : undefined;
	};
	const items = [m.rig.baseItem, ...spec.items].map((id) => {
		const item = m.items.find((i) => i.id === id);
		if (!item)
			throw new LocalizedError(
				'The selected equipment is no longer available.',
				'create.errors.selectedEquipmentLongerAvailable'
			);
		const ignoreOutputs = spec.reviewedMoveItems && id !== m.rig.baseItem;
		return {
			...itemContent(item),
			baseHash: spec.reviewedMoveItems ? undefined : item.baseHash,
			qa: undefined,
			provenance: undefined,
			designWarnings: undefined,
			materials: undefined,
			hides: undefined,
			coverage: ignoreOutputs
				? undefined
				: item.coverage?.filter(
						(key) =>
							key.startsWith(`${spec.id}/`) && dirs.includes(key.split('/')[1] as DirectionName)
					),
			baseCut: ignoreOutputs ? undefined : rows(item.baseCut?.[spec.id]),
			paletteRepairs: item.paletteRepairs?.filter(
				(p) => p.anim === spec.id && dirs.includes(p.dir)
			),
			layers: item.layers.map((layer) => ({
				...layer,
				cells: ignoreOutputs ? undefined : rows(layer.cells?.[spec.id]),
				sheets: ignoreOutputs ? undefined : layer.sheets?.[spec.id],
				sourceSheets: ignoreOutputs ? undefined : layer.sourceSheets?.[spec.id]
			}))
		};
	});
	const rig = m.rig;
	const fitRig = spec.fitItem
		? {
				...rig,
				rest: rows(rig.rest),
				animations: rig.animations
					.filter((move) => move.id === spec.id)
					.map((move) => ({
						...move,
						sources: spec.measureItemJoints ? undefined : rows(move.sources)
					})),
				anchors: spec.measureItemJoints
					? undefined
					: Object.fromEntries(
							Object.entries(rig.anchors ?? {}).flatMap(([anchor, tracks]) => {
								const track = rows(tracks?.[spec.id]);
								return track ? [[anchor, { [spec.id]: track }]] : [];
							})
						)
			}
		: rig;
	const artwork = stableStringify({
		rig: rigArtworkVersion(
			spec.reviewedMoveItems
				? {
						...fitRig,
						baseHash: '' as Sha256,
						animations: fitRig.animations.filter((move) => move.id === spec.id),
						anchors: spec.fitItem
							? fitRig.anchors
							: Object.fromEntries(
									Object.entries(m.rig.anchors ?? {}).flatMap(([anchor, track]) =>
										track?.[spec.id] ? [[anchor, { [spec.id]: track[spec.id] }]] : []
									)
								)
					}
				: fitRig,
			undefined
		),
		items,
		scope: {
			id: spec.id,
			frames: spec.frames,
			dirs: spec.dirs,
			items: spec.items,
			itemMethod: spec.itemMethod,
			itemSheet: spec.itemSheet,
			fitItem: spec.fitItem,
			replaceItemFrames: spec.replaceItemFrames,
			measureItemJoints: spec.measureItemJoints,
			standingBodies: spec.fitItem
				? spec.items.map((id) => {
						const standing = m.items.find((item) => item.id === id)?.standing;
						const body = m.items.find((item) => item.id === rig.baseItem)?.layers[0];
						return standing ? rows(body?.cells?.[standing]) : undefined;
					})
				: undefined,
			preferTierOneRepair: spec.preferTierOneRepair,
			redrawItem: spec.redrawItem,
			poseBatches:
				longItemPose(spec) && !spec.measureItemJoints
					? itemPoseApproval(m, { ...spec, seed: 0 }, record)
					: undefined,
			// The redraw and sheet prompts read the slot (its creative hint and behavior): a change must refuse a resumed request
			// before it is rebuilt with another identity and paid for again.
			redrawSlots:
				spec.redrawItem || spec.itemMethod === 'sheet' || spec.fitItem
					? items.slice(1).map((item) => requireSlot(m, item.slot))
					: undefined
		}
	});
	if (spec.measureItemJoints && !record) throw new ItemStandingChangedError();
	const itemJointStanding =
		spec.measureItemJoints && record ? itemJointStandingReview(record, dirs) : undefined;
	const itemFitStanding = record ? reviewItemFitStanding(record, spec) : spec.itemFitStanding;
	const plan = record && !spec.itemMethod ? itemMovePosePlan(m, spec, record) : undefined;
	const gens = plan
		? plan.reduce(
				(sum, call) => sum + itemPoseBatchGens(call, call.cell),
				itemJointChecks(m, spec) * EST
			)
		: moveEstimate(m, spec).items;
	return {
		...spec,
		itemJointStanding,
		...(itemFitStanding ? { itemFitStanding } : {}),
		itemReview: {
			gens,
			artwork,
			...(plan && {
				batches: plan.map((call) =>
					stableStringify([call.itemId, call.kind, call.cells, call.cell])
				)
			})
		}
	};
}

export function itemMoveReviewMatches(
	m: Manifest,
	spec: MoveSpec,
	redo: readonly string[] = [],
	record?: ItemFitRecord
): boolean {
	if ((!record && spec.measureItemJoints) || itemMoveFrameIssue(m, spec)) return false;
	try {
		if (record) {
			assertItemFitStanding(record, spec);
			if (
				spec.measureItemJoints &&
				stableStringify(spec.itemJointStanding) !==
					stableStringify(itemJointStandingReview(record, moveDirections(m, spec.dirs)))
			)
				return false;
		}
		if (spec.itemPoseApproval) {
			if (!longItemPose(spec) || spec.itemReview) return false;
			const approval = itemPoseApproval(m, spec, record);
			return (
				approval.input === spec.itemPoseApproval.input &&
				approval.batches.every((batch) => spec.itemPoseApproval!.batches.includes(batch))
			);
		}
		if (longItemPose(spec) && !spec.itemReview && !spec.reuseItemFrames) return false;
		if (!spec.itemReview) return !spec.reviewedMoveItems;
		const { artwork, batches, gens } = spec.itemReview;
		const reviewed = reviewItemMove(m, spec, redo, record).itemReview!;
		return (
			reviewed.artwork === artwork &&
			(!batches ||
				(spec.reviewedMoveItems
					? !!reviewed.batches?.every((batch) => batches.includes(batch))
					: stableStringify(reviewed.batches) === stableStringify(batches))) &&
			(spec.reviewedMoveItems ? reviewed.gens <= gens : reviewed.gens === gens)
		);
	} catch (error) {
		if (error instanceof ItemStandingChangedError) return false;
		throw error;
	}
}

function itemMovePosePlan(m: Manifest, spec: MoveSpec, record?: ItemFitRecord) {
	const move = m.rig.animations.find((animation) => animation.id === spec.id);
	if (!move || spec.itemMethod) return [];
	return spec.items.flatMap((id) => {
		const item = m.items.find((candidate) => candidate.id === id);
		if (!item) return [];
		const dirs = moveDirections(m, spec.dirs).filter(
			(dir) => spec.replaceItemFrames || !hasCompleteCells(m, item, spec.id, dir)
		);
		return itemPoseBatches(
			m,
			item,
			spec.id,
			move.cells,
			dirs,
			spec.replaceItemFrames ? spec.seed : undefined,
			record
		)
			.filter((call) => !call.kept)
			.map((call) => ({ ...call, itemId: item.id, cell: item.layers[0]?.cell ?? m.rig.cell }));
	});
}

/** The route an offer really runs, which can differ from the choice asked for: a held redraw is a masked hand-area inpaint
 *  ('masked'), and frozen frames are dressed on an inpaint grid ('grid'). */
export type ItemFitMethod =
	ItemDrawing | 'masked' | 'grid' | 'measure-and-reuse' | 'measure-and-redraw';

/** An unsupported pose or grid has no valid price. Keep the offer visible with its reason instead of breaking the view. */
export function itemMoveOffer(
	m: Manifest,
	specs: MoveSpec[],
	redo: readonly string[] = [],
	record?: ItemFitRecord
): {
	specs: MoveSpec[];
	gens: number | null;
	error: Message | string;
	poseIssues: string[];
	methods: ItemFitMethod[];
	/** Views of these moves kept without poses: priced out of the offer and named here, so the user knows to make them again. */
	unposed: Message[];
} {
	const unposed = specs
		.flatMap((spec) => unposedViewNote(m, spec, redo))
		.filter((note, i, all) => all.findIndex((other) => sameMessage(note, other)) === i);
	try {
		const reviewed = specs.map((spec) => reviewItemMove(m, spec, redo, record));
		const plans = reviewed.map((spec) => ({ spec, calls: itemMovePosePlan(m, spec, record) }));
		const methods = plans.flatMap(({ spec, calls }): ItemFitMethod[] => {
			if (spec.measureItemJoints)
				return [spec.itemMethod === 'grid' ? 'measure-and-redraw' : 'measure-and-reuse'];
			if (spec.itemMethod === 'sheet') return ['sheet'];
			if (spec.itemMethod === 'grid') return ['masked'];
			if (spec.itemMethod) return ['anchor'];
			return calls.map(({ kind }) => (kind === 'grid' ? 'grid' : 'skeleton'));
		});
		return {
			specs: reviewed,
			gens: reviewed.reduce((sum, spec) => sum + spec.itemReview!.gens, 0),
			error: '',
			poseIssues: [...new Set(plans.flatMap(({ calls }) => poseFitIssues(m.rig, calls)))],
			methods: [...new Set(methods)],
			unposed
		};
	} catch (error) {
		return {
			specs: [],
			gens: null,
			error: errorMessage(error),
			poseIssues: [],
			methods: [],
			unposed
		};
	}
}
/** Moves an item would be posed onto whose views were all kept without poses: missingItemMoves makes no offer for them, so
 *  they are named here (no price, no paid action) wherever item offers show. Moves the item is drawn on (itemDrawingFor
 *  with `drawing`, the Settings > Creation default) need no poses and are never named. */
export function unposedItemMoves(
	m: Manifest,
	itemId: string,
	drawing: ItemDrawing,
	redo: readonly string[]
): { move: string; note: Message }[] {
	const item = extendable(m, itemId);
	if (!item) return [];
	const offered = new Set(missingItemMoves(m, itemId, drawing, 0).map((spec) => spec.id));
	return m.rig.animations.flatMap((a) =>
		offered.has(a.id) || itemDrawingFor(m, item, drawing) === 'anchor'
			? []
			: unposedViewNote(m, { id: a.id }, redo).map((note) => ({ move: a.id, note }))
	);
}
/** The drawn views of a skeleton-posed item move that were kept without poses and so are left out of its offer
 *  (missingItemMoves posts only posed views): one note naming the move and those views. Anchored fitting needs no poses. */
function unposedViewNote(
	m: Manifest,
	spec: Pick<MoveSpec, 'id' | 'dirs' | 'itemMethod'>,
	redo: readonly string[]
): Message[] {
	const anim = m.rig.animations.find((a) => a.id === spec.id),
		base = m.items.find((item) => item.id === m.rig.baseItem)?.layers[0];
	if (!anim || spec.itemMethod === 'anchor' || ('fitItem' in spec && spec.fitItem)) return [];
	const dirs = drawnViews(m.rig, base?.cells?.[spec.id]).filter(
		(d) => !spec.dirs?.includes(d) && unposedView(redo, anim, d)
	);
	return dirs.length
		? [
				message('moveReview.unposedViews', {
					move: moveName(spec.id, m.rig.animations),
					directions: dirs.map(viewName),
					count: dirs.length
				})
			]
		: [];
}

/** Item routes whose result waits for the player's review before it saves: their priced review stays on the spec, so a
 *  resumed request reattaches to the reviewed one and saved-frame recovery can rebuild it. */
const reviewedItemRoute = (spec: Pick<MoveSpec, 'itemMethod'>) =>
	spec.itemMethod === 'grid' || spec.itemMethod === 'sheet';

/** Measure the approved frozen view, then publish its setup metadata in one transaction. */
async function prepareItemJoints(
	ctx: RigCtx,
	spec: MoveSpec,
	dir: DirectionName,
	onProgress: (progress: Progress) => void
) {
	const { manifest } = ctx.rec;
	const { rig } = manifest;
	if (clipKeypoints(rig, spec.id, dir)) return;
	const move = rig.animations.find((clip) => clip.id === spec.id)!;
	const input = readStandingInput(ctx.rec, dir);
	const rest =
		input.status === 'ready'
			? { image: input.stamp.image, keypoints: input.points }
			: implicitStandingView(manifest, dir);
	const assertPreparedInputs = (current: StoredProject | undefined) => {
		if (
			!current ||
			!itemMoveReviewMatches(current.manifest, spec, setupRedoMoves(current), current)
		)
			throw changedMoveCandidate();
		return current;
	};
	assertPreparedInputs(ctx.rec);
	const signal = new AbortController().signal;
	const standing = spec.itemJointStanding?.[dir];
	if (standing) moveRequestReviews.set(signal, standing);
	moveDispatchGuards.set(signal, async () => {
		assertPreparedInputs(await db.get<StoredProject>('projects', ctx.rec.id));
	});
	const seen = new Map<Sha256, Awaited<ReturnType<typeof measureJoints>>>();
	const keypoints: Keypoint[][] = [];
	const frames = Array.from({ length: move.cells }, (_, i) =>
		baseCell(ctx, cellKey(spec.id, dir, i))
	);
	const unavailable = () =>
		new LocalizedError(
			'The move’s joints could not be found reliably. Your artwork was kept.',
			'itemGeneration.jointsUnavailable'
		);
	if (spec.reuseItemFrames) throw unavailable();
	if (frames.some((frame) => !opaqueBox(frame))) throw unavailable();
	const report = () =>
		onProgress({
			step: 'joints',
			done: seen.size,
			total: itemJointHashes(manifest, spec).length,
			recIds: []
		});
	report();
	for (const frame of frames) {
		const hash = await cellHash(frame);
		let result = seen.get(hash);
		if (!result) {
			result = await measureJoints(frame, true, signal, spec.activityScope);
			if (!result.keypoints) throw unavailable();
			seen.set(hash, result);
			report();
		}
		keypoints.push(result.keypoints!);
	}
	const reference = rest?.image ?? (await cellHash(frames[0]));
	const source = importedClipSource(reference, keypoints, []);
	const measuredMove = { ...move, sources: { ...move.sources, [dir]: source } };
	const findings = importedPoseIssues(
		{ ...rig, rest: { [dir]: rest }, animations: [measuredMove] },
		{ dirs: [dir] }
	);
	const check = clipQa({
		anim: move.id,
		rest: ctx.project.images.get(reference) ?? frames[0],
		frames,
		measured: keypoints,
		stray: 0,
		...(rest && fixedFacingLocomotion(move.id) ? { facing: { dir, rest: rest.keypoints } } : {})
	});
	if (check.fails.length || findings.length) throw unavailable();
	await db.update<StoredProject>('projects', ctx.rec.id, (live) => {
		const current = assertPreparedInputs(live);
		const { rig: savedRig, items } = current.manifest;
		if (clipKeypoints(savedRig, spec.id, dir)) return current;
		const savedMove = savedRig.animations.find((clip) => clip.id === spec.id)!;
		const base = items.find((item) => item.id === savedRig.baseItem)!;
		source.provenance = Array.from(
			seen.values(),
			({ record }) => base.provenance.push(provOf(record)) - 1
		);
		(savedMove.sources ??= {})[dir] = source;
		const skeletons = (current.skeletons ??= {});
		for (const facing of savedRig.directions.filter(
			(entry) => entry.id === dir || entry.mirrorOf === dir
		)) {
			const poses = keypoints.map((points, index) => {
				const skeleton = fromApi(points, savedRig.cell);
				return (skeletons[cellKey(spec.id, facing.id, index)] = facing.mirrorOf
					? flipSkeleton(skeleton, savedRig.cell.w)
					: skeleton);
			});
			for (const id of ANCHORS) {
				const points = poses.map((pose) => anchorsOf(pose)[id]);
				if (points.every((point) => point !== undefined))
					(((savedRig.anchors ??= {})[id] ??= {})[spec.id] ??= {})[facing.id] = points;
			}
		}
		const qa = (current.rigQa ?? {}) as {
			clips?: Record<string, ClipQa>;
			warnings?: string[];
			redo?: string[];
		};
		const key = `${spec.id}/${dir}`;
		current.rigQa = {
			...qa,
			clips: { ...qa.clips, [key]: check },
			warnings: [
				...(qa.warnings ?? []).filter((warning) => !warning.startsWith(`${key}:`)),
				...warn(key, check)
			],
			redo: redoAfterSave(
				setupRedoMoves(current),
				savedMove,
				drawnViews(savedRig, base.layers[0].cells?.[spec.id])
			)
		};
		current.savedAt = new Date().toISOString();
		return current;
	});
}

/**
 * Freeze a pose-first or text-rendered body move, then
 * the chosen items posed onto it. Resumable: a body clip already saved is kept, items that already have it are skipped.
 */
export function addMove(
	projectId: string,
	spec: MoveSpec,
	onProgress?: (p: Progress) => void,
	onReviewed?: () => Promise<void>
) {
	const work = () => addMoveUnlocked(projectId, spec, onProgress, onReviewed);
	// Joint measurement writes the clip, and simultaneous long fits could buy the same missing batches.
	return !spec.itemsOnly || spec.measureItemJoints || longItemPose(spec)
		? withClipWriteLock(projectId, spec.id, work)
		: work();
}

async function addMoveUnlocked(
	projectId: string,
	spec: MoveSpec,
	onProgress: (p: Progress) => void = () => {},
	onReviewed: () => Promise<void> = async () => {}
): Promise<{
	warnings: string[];
	reviewItems?: string[];
	qualityDirs?: DirectionName[];
	repairReview?: RepairReview;
	moveReview?: string;
}> {
	approvedMeasurementIds(spec.measurementRecovery);
	checkedPaletteIntent(spec.bodyPaletteRepair);
	// Keeping reviewed frames is free and body-only: equipment for the move is a separate, priced choice afterward.
	if (
		spec.measurementRecovery?.keep &&
		(spec.items.length ||
			spec.itemsOnly ||
			spec.itemMethod ||
			spec.itemReview ||
			spec.reuseItemFrames ||
			spec.bodyPaletteRepair)
	)
		throw new LocalizedError(
			'Keeping reviewed body frames saves only the body. No request was made.',
			'create.errors.keepingReviewedBodyFrames'
		);
	const { rec, project: loaded } = await loadProject(projectId);
	spec = moveSpecForFacing(rec.manifest, spec);
	checkedReviewChoices(rec.manifest, spec);
	checkedPoses(rec.manifest, spec);
	// A staged review of this move decides first: a direct run would buy frames that could not be saved beside it.
	if (!spec.itemsOnly && !spec.reviewBeforePublish && Object.hasOwn(rec.moveReviews ?? {}, spec.id))
		throw new LocalizedError(
			'This move has frames waiting in its review. Save or discard them first. No request was made.',
			'moveSheet.checkpoint.reviewWaiting'
		);
	if (!spec.itemsOnly && stateHoldsMoveName(rec, spec.id))
		throw new LocalizedError('That State name is unavailable.', 'stateCapture.takenName');
	if (spec.reviewBeforePublish) {
		if (spec.items.length || spec.itemsOnly || spec.itemMethod)
			throw new LocalizedError(
				'Review the move before animating items.',
				'moveSheet.checkpoint.beforeItems'
			);
		const saved = Object.hasOwn(rec.moveReviews ?? {}, spec.id)
			? rec.moveReviews![spec.id]
			: undefined;
		// A draft staged on another rig (a resize since) is stale: it is refused below, never resumed as is.
		if (
			saved &&
			saved.spec.activityScope === spec.activityScope &&
			saved.spec.seed === spec.seed &&
			moveCandidateMatches(rec, saved)
		)
			return { warnings: saved.warnings, moveReview: spec.id };
		if (saved || spec.reviewRegeneration) {
			if (!saved || spec.reviewRegeneration?.id !== spec.id) throw changedMoveCandidate();
			const original = currentMoveCandidate(rec, spec.reviewRegeneration);
			if (!moveCandidateMatches(rec, original)) throw changedMoveCandidate();
		}
	}
	if (!spec.itemsOnly) {
		const dirs = approvedMoveDirections(rec.manifest, spec);
		if (unboundMoveRender(spec) || !moveStartMatches(rec, spec, dirs))
			throw new LocalizedError(
				'The selected starting frame changed.',
				'moveSheet.startFrom.changed'
			);
		const uploads = await moveStartUploads(rec.manifest, spec);
		const warning = blockingIssues(
			movePreflightWarnings(loaded, spec, uploads),
			spec.acceptedWarnings
		)[0];
		if (warning) throw warning;
	}
	const existing = rec.manifest.rig.animations.find((a) => a.id === spec.id);
	// Saved-frame recovery only reattaches completed equipment requests, never a new or replaced body clip.
	if (
		spec.reuseItemFrames &&
		((reviewedItemRoute(spec) && !spec.itemReview) || !spec.itemsOnly || !existing || spec.replace)
	)
		throw new LocalizedError(
			'Saved equipment recovery needs an existing move and its equipment only. No generation was requested.',
			'create.errors.savedEquipmentRecoveryNeeds'
		);
	const assertReview = (record: StoredProject) => {
		const { manifest } = record;
		const frameIssue = itemMoveFrameIssue(manifest, spec);
		if (frameIssue) throw frameIssue;
		assertItemFitStanding(record, spec);
		if (!itemMoveReviewMatches(manifest, spec, setupRedoMoves(record), record)) {
			throw new LocalizedError(
				'This character, item or price changed. Reopen the item and review its current estimate before generating. No paid request was made.',
				'create.errors.characterItemPriceChanged'
			);
		}
	};
	assertReview(rec);
	if (spec.replaceItemFrames && (!spec.fitItem || !spec.itemsOnly)) throw changedMoveCandidate();
	if (spec.redrawItem && (spec.itemMethod !== 'grid' || !spec.itemReview))
		throw new LocalizedError(
			'Review the item redraw and its estimate before generating. No request was made.',
			'create.errors.reviewItemRedrawFirst'
		);
	const dirs = approvedMoveDirections(rec.manifest, spec);
	if (
		spec.measureItemJoints &&
		(!spec.fitItem ||
			!spec.itemsOnly ||
			!existing ||
			dirs.length !== 1 ||
			spec.items.length !== 1 ||
			(!clipKeypoints(rec.manifest.rig, spec.id, dirs[0]) &&
				(!spec.itemReview || spec.reuseItemFrames)))
	)
		throw changedMoveCandidate();
	if (
		spec.itemMethod === 'sheet' &&
		(!spec.itemSheet ||
			!spec.itemReview ||
			spec.items.length !== 1 ||
			spec.items.some((id) => {
				const item = rec.manifest.items.find((i) => i.id === id);
				return !item || !canSheet(rec.manifest, item, dirs);
			}))
	)
		throw new LocalizedError(ITEM_SHEET_CHANGED, 'itemRoute.errors.itemSheetChanged');
	if (spec.itemMethod === 'anchor' || spec.itemMethod === 'sheet') {
		if (
			!spec.itemsOnly ||
			!existing ||
			spec.replace ||
			spec.measurementRecovery ||
			spec.bodyPaletteRepair ||
			!spec.items.length ||
			spec.items.some((id) => !anchorable(rec.manifest).some((i) => i.id === id))
		)
			throw new LocalizedError(
				'Anchored equipment generation requires an existing move and its saved standing items. No generation was requested.',
				'create.errors.anchoredEquipmentGenerationRequires'
			);
	} else if (
		spec.itemsOnly &&
		existing &&
		!spec.replace &&
		!spec.measurementRecovery &&
		!spec.bodyPaletteRepair
	) {
		if (
			(!spec.measureItemJoints &&
				!(spec.fitItem && spec.itemMethod === 'grid'
					? dirs.every((dir) => !!clipKeypoints(rec.manifest.rig, spec.id, dir))
					: canPose(rec.manifest.rig, { anims: [spec.id], dirs }))) ||
			spec.items.some((id) => {
				const item = rec.manifest.items.find((candidate) => candidate.id === id);
				return (
					!item ||
					(spec.fitItem && spec.itemMethod === 'grid'
						? !extendable(rec.manifest, id) || !dirs.every((dir) => !!item.dressed?.[dir])
						: !canPoseItem(rec.manifest, item, dirs))
				);
			})
		)
			throw (
				unposedMoveIssue(rec.manifest, spec.id, dirs, setupRedoMoves(rec)) ??
				new LocalizedError(
					'This move or item has missing stored joints or standing references. Set up its poses before generating equipment. No generation was requested.',
					'create.errors.moveItemMissingStored'
				)
			);
	} else if (spec.itemsOnly && !rigReady(rec))
		throw new LocalizedError(
			'Set up this character before fitting equipment to its moves.',
			'create.errors.setUpRigFirst'
		);
	if (
		spec.itemMethod === 'grid' &&
		(!existing || dirs.length !== 1 || spec.items.length !== 1 || !spec.itemsOnly || spec.replace)
	)
		throw new LocalizedError(
			'Choose one item and one facing of an existing move before repairing. No generation was requested.',
			'create.errors.chooseRepairTarget'
		);
	const reserved = reservedMove(spec.id, !!existing && existing.kind !== 'state');
	if (reserved && (spec.replace || !existing)) throw reserved;
	if (existing?.kind === 'state' && spec.replace)
		throw new LocalizedError(
			'A State cannot be replaced as a Move.',
			'moveSheet.startFrom.stateTarget'
		);
	if (!existing && !spec.finishedViews && dirs.length !== genDirs(rec.manifest).length)
		throw new LocalizedError(
			'A new move needs every independently drawn direction.',
			'create.errors.newMoveNeedsEvery'
		);
	const frameIssue = !spec.itemsOnly && partialMoveFrameIssue(rec.manifest, spec, dirs.length);
	if (frameIssue) throw frameIssue;
	if (!spec.itemMethod && !spec.itemsOnly && spec.items.length) {
		const eligible = new Set(posable(rec.manifest, dirs).map((item) => item.id));
		if (spec.items.some((id) => !eligible.has(id)))
			throw new LocalizedError(
				'Selected equipment no longer has standing designs for all selected views. Review the equipment selection before trying again. No generation was requested.',
				'create.errors.selectedEquipmentLongerStanding'
			);
	}
	const intent = spec.measurementRecovery ?? spec.bodyPaletteRepair;
	const published = await publishedMoveRecovery(rec, spec);
	assertRecoveryEquipment(rec.manifest, spec, published);
	const minimumTier = moveMinimumTier(rec.manifest, spec, rec);
	const blocked =
		!spec.reuseItemFrames && minimumTier > 0
			? queue.planBlocks({ method: 'POST', path: '/animate-with-skeleton-v3' }, minimumTier)
			: null;
	if (blocked) throw localizedPlanRestriction(blocked) ?? new Error(blocked);
	const recovery =
		intent && !published ? await measurementRecoveryPlan(projectId, spec) : undefined;
	if (
		recovery &&
		spec.recoveryQuote &&
		stableStringify(recovery.rawHashes) !== stableStringify(spec.recoveryQuote.rawHashes)
	)
		throw changedMoveReplay();
	if (!published && (spec.replace || !existing)) {
		const candidate = await addBodyClip(projectId, spec, onProgress, recovery);
		if (candidate) return { warnings: candidate.warnings, moveReview: spec.id };
	}
	// Freeze durable garment-region colors before posing: this move's frames when the request draws its body (also one
	// resumed after a reload cut it off between saving the frames and splitting them), or a body never split. Item work on a
	// move the body already had (a repair, Make it) splits nothing, so those frames keep their pixels.
	// saveSplit also advances an exact audit recovery receipt, so interrupted equipment work can resume safely.
	const normalized = await loadProject(projectId),
		body = normalized.project.manifest.items.find(
			(item) => item.id === normalized.project.manifest.rig.baseItem
		),
		split =
			!spec.fitItem && (published || !spec.itemsOnly || body?.regions !== 'shirt-shorts')
				? await splitBase(normalized.project, spec.id)
				: null;
	deriveMaterials(normalized.project);
	if (split?.dirty) await saveSplit(projectId, normalized.project.manifest, split);
	if (
		spec.measureItemJoints &&
		dirs.length === 1 &&
		existing &&
		spec.items.some((id) => {
			const item = normalized.rec.manifest.items.find((entry) => entry.id === id);
			return (
				item &&
				(spec.replaceItemFrames ||
					!hasCompleteCells(normalized.rec.manifest, item, spec.id, dirs[0]))
			);
		})
	)
		await prepareItemJoints(normalized, spec, dirs[0], onProgress);
	const fresh = await loadProject(projectId),
		frames = fresh.rec.manifest.rig.animations.find((a) => a.id === spec.id)!.cells;
	assertReview(fresh.rec);
	if (
		spec.itemReview &&
		!reviewedItemRoute(spec) &&
		(!spec.reviewedMoveItems || longItemPose(spec))
	) {
		const reviewed = spec.itemReview;
		if (longItemPose(spec))
			spec.itemPoseApproval = itemPoseApproval(fresh.rec.manifest, spec, fresh.rec);
		delete spec.itemReview;
		try {
			await onReviewed();
		} catch (error) {
			// A resume may reuse the operation's own saved frames after durable consent.
			spec.itemReview = reviewed;
			delete spec.itemPoseApproval;
			throw error;
		}
	}
	const assertArtwork = (record: StoredProject, id: string, targetDirs: DirectionName[]) => {
		const target = { ...spec, items: [id], dirs: targetDirs };
		assertItemFitStanding(record, target);
		if (!spec.itemsOnly) return;
		const m = record.manifest;
		if (
			reviewItemMove(m, target, [], record).itemReview!.artwork !==
			reviewItemMove(fresh.rec.manifest, target, [], fresh.rec).itemReview!.artwork
		)
			throw new LocalizedError(
				'The item frames changed before generation. Reopen the item to review them again.',
				'create.errors.itemFramesChangedGeneration'
			);
	};
	const plans = spec.items.map((id) => {
		const it = fresh.rec.manifest.items.find((i) => i.id === id);
		if (!it)
			throw new LocalizedError(
				'This item changed or went to the Trash while the move was being prepared.',
				'create.errors.itemChangedWasRemoved'
			);
		return {
			id,
			dirs: dirs.filter(
				(d) =>
					spec.replaceItemFrames ||
					(!spec.fitItem && spec.itemMethod === 'grid') ||
					!hasCompleteCells(fresh.rec.manifest, it, spec.id, d)
			)
		};
	});
	const perItem: Record<string, { done: number; total: number }> = {};
	for (const plan of plans) {
		const item = fresh.rec.manifest.items.find((candidate) => candidate.id === plan.id)!;
		perItem[plan.id] = {
			done: 0,
			total: spec.itemMethod
				? plan.dirs.length
				: itemPoseBatches(
						fresh.rec.manifest,
						item,
						spec.id,
						frames,
						plan.dirs,
						spec.replaceItemFrames ? spec.seed : undefined,
						fresh.rec
					).filter((call) => !call.kept).length
		};
	}
	const itemTotal = Object.values(perItem).reduce((total, item) => total + item.total, 0);
	// A long skeleton fit keeps completed batches. Anchored requests still retry the full incomplete view.
	const partialSaved = (error: unknown): never => {
		if (!(error instanceof PartialMoveError)) throw error;
		if (error.savedFrames.length) {
			const ranges = (frames: number[]) =>
				frames
					.reduce<number[][]>((runs, frame) => {
						const last = runs.at(-1);
						if (last && frame === last.at(-1)! + 1) last.push(frame);
						else runs.push([frame]);
						return runs;
					}, [])
					.map((run) => (run.length > 1 ? `${run[0] + 1}–${run.at(-1)! + 1}` : `${run[0] + 1}`))
					.join(', ');
			const english = [
				...error.savedDirs.map(directionLabel),
				...error.savedFrames.map((f) => `${directionLabel(f.dir)} frames ${ranges(f.frames)}`)
			].join(', ');
			const saved = [
				...error.savedDirs.map(directionLabel),
				...error.savedFrames.map((f) =>
					message('create.errors.savedFrameRange', {
						view: directionLabel(f.dir),
						frames: ranges(f.frames)
					})
				)
			];
			throw new LocalizedError(
				`${errorText(error.reason)} The finished frames were saved (${english}).`,
				spec.replace
					? 'create.errors.partialSaved'
					: spec.itemMethod
						? 'create.errors.partialSavedRedraw'
						: 'create.errors.partialPoseSaved',
				{ reason: errorMessage(error.reason), views: saved }
			);
		}
		const views = error.savedDirs.map(directionLabel).join(', ');
		throw new LocalizedError(
			`${errorText(error.reason)} The finished views were saved (${views})${spec.replace ? '.' : `; ${spec.reuseItemFrames ? 'Generate new frames' : 'Try again'} requests only the missing ones.`}`,
			spec.replace
				? 'create.errors.partialSaved'
				: spec.reuseItemFrames
					? 'create.errors.partialSavedNewFrames'
					: 'create.errors.partialSavedRetry',
			{ reason: errorMessage(error.reason), views }
		);
	};
	let posed = 0;
	// Activity names an item request by the item, move and view in the user's words.
	const itemTitle =
		(manifest: Manifest, item: Item): ItemViewTitle =>
		(anim, dir) =>
			message('activity.titleItemView', { item: item.name, ...viewWords(manifest, anim, dir) });
	let drawing: string | undefined;
	const report = () =>
		onProgress({
			step: 'items',
			done: Math.min(itemTotal, posed),
			total: itemTotal,
			recIds: [],
			items: structuredClone(perItem),
			item: drawing
		});
	if (itemTotal) report();
	const tick = () => {
		posed++;
		const item = drawing && perItem[drawing];
		if (item) item.done = Math.min(item.total, item.done + 1);
		report();
	};
	for (const plan of plans) {
		if (!plan.dirs.length) continue;
		drawing = plan.id;
		report();
		const ctx = await loadProject(projectId),
			it = ctx.rec.manifest.items.find((i) => i.id === plan.id);
		if (!it)
			throw new LocalizedError(
				'This item changed or went to the Trash while the move was being prepared.',
				'create.errors.itemChangedWasRemoved'
			);
		assertArtwork(ctx.rec, plan.id, plan.dirs);
		assertRecoveryEquipment(ctx.rec.manifest, spec, true);
		if (spec.itemMethod === 'anchor')
			await animateAnchoredItem(ctx, it, spec.id, plan.dirs, spec.seed, tick, {
				savedOnly: spec.reuseItemFrames,
				plannedDirs: spec.reuseItemFrames ? dirs : undefined,
				activityScope: spec.activityScope,
				title: itemTitle(ctx.rec.manifest, it)
			}).catch(partialSaved);
		else if (spec.itemMethod === 'sheet') {
			const review = await sheetItemMove(ctx, it, spec.id, plan.dirs, spec.seed, spec.itemSheet!, {
				savedOnly: spec.reuseItemFrames,
				activityScope: spec.activityScope,
				title:
					plan.dirs.length === 1
						? itemTitle(ctx.rec.manifest, it)(spec.id, plan.dirs[0])
						: message('activity.titleItemViews', {
								item: it.name,
								move: moveName(spec.id, ctx.rec.manifest.rig.animations),
								count: plan.dirs.length
							})
			});
			plan.dirs.forEach(tick);
			return { warnings: [], repairReview: review };
		} else if (spec.itemMethod === 'grid')
			for (const d of plan.dirs) {
				const current = await loadProject(projectId),
					item = current.rec.manifest.items.find((i) => i.id === plan.id);
				if (!item)
					throw new LocalizedError(
						'This item changed or went to the Trash while the move was being prepared.',
						'create.errors.itemChangedWasRemoved'
					);
				assertArtwork(current.rec, plan.id, [d]);
				const result = await regridClip(
					current,
					item,
					spec.id,
					d,
					spec.seed,
					spec.preferTierOneRepair,
					spec.activityScope,
					spec.reuseItemFrames,
					spec.redrawItem,
					itemTitle(current.rec.manifest, item)
				);
				tick();
				if (result.review) return { warnings: [], repairReview: result.review };
			}
		else
			await poseItemClip(
				ctx,
				it,
				spec.id,
				tick,
				spec.seed,
				plan.dirs,
				spec.activityScope,
				!!spec.reuseItemFrames,
				itemTitle(ctx.rec.manifest, it),
				spec.replaceItemFrames ? spec.seed : undefined
			).catch(partialSaved);
	}
	const saved = (await loadProject(projectId)).rec;
	const clipQa = (saved.rigQa as { clips?: Record<string, ClipQa> } | undefined)?.clips ?? {};
	// Include this move's current nested observations, including after resume. Flattened historical notes may be stale.
	const warnings: string[] = Object.entries(clipQa)
		.filter(([clip]) => clip.startsWith(`${spec.id}/`))
		.flatMap(([clip, qa]) => warn(clip, qa));
	const reviewItems = saved.manifest.items
		.filter(
			(item) =>
				spec.items.includes(item.id) &&
				Object.entries(item.qa?.clips ?? {}).some(
					([clip, qa]) =>
						clip.startsWith(`${spec.id}/`) && (qa.status === 'warn' || qa.status === 'fail')
				)
		)
		.map((item) => item.id);
	for (const id of reviewItems)
		warnings.push(
			`${saved.manifest.items.find((item) => item.id === id)!.name}: item quality checks need review. No paid retry was started.`
		);
	const qualityDirs = dirs.filter((dir) => {
		const clip = `${spec.id}/${dir}`;
		return (
			// Frames the user chose to keep despite their numbers are not offered a paid redraw right after Keep.
			(!published &&
				(spec.replace || !existing) &&
				!spec.measurementRecovery?.keep &&
				!spec.keepUnposed &&
				clipQa[clip] &&
				failsBodyGate(clipQa[clip], true)) ||
			plans.some(
				(plan) =>
					plan.dirs.includes(dir) &&
					saved.manifest.items.find((item) => item.id === plan.id)?.qa?.clips?.[clip]?.status ===
						'fail'
			)
		);
	});
	return {
		warnings: [...new Set(warnings)],
		...(qualityDirs.length ? { qualityDirs } : {}),
		...(reviewItems.length ? { reviewItems } : {})
	};
}

type MoveRequestSpec = Omit<MoveSpec, 'seed'> & { seed?: number };

export function moveMotionRequest(
	rec: Pick<StoredProject, 'manifest' | 'character'>,
	spec: MoveRequestSpec,
	dir: Direction,
	first = '[starting artwork]',
	preview = false
): Req {
	spec = moveSpecForFacing(rec.manifest, spec);
	if (moveMotionSource(spec) === 'standalone') {
		return nativeMoveRequest(
			rec,
			{
				...spec,
				motionSource: 'standalone',
				animation: {
					...spec.animation,
					model: 'pixminimax',
					frameCount: moveMotionFrames(rec.manifest, spec)
				}
			},
			dir,
			'pixminimax',
			first,
			preview
		);
	}
	const template = moveTemplate(spec);
	const direction = artFacing(rec.manifest.rig, dir);
	return routes.animateCharacter(
		template
			? {
					...baseAnimation(
						'skeleton-v3',
						rec.character?.id ?? '',
						template,
						[direction],
						viewSeed(spec, dir, 'motion')
					),
					mode: skeletonPresetMode(spec.animation?.skeletonPreset),
					...(spec.animation?.skeletonPreset ? { animation_name: spec.id } : {}),
					...(spec.animation?.templatePrompt
						? { action_description: spec.animation.templatePrompt }
						: {})
				}
			: {
					character_id: rec.character?.id ?? '',
					mode: 'pixminimax',
					action_description: `${moveMotionText(spec)}, unarmed, no weapon, no props, no other people, no effects`,
					frame_count: moveMotionFrames(rec.manifest, spec),
					keep_first_frame: false,
					animation_name: spec.id,
					directions: [direction],
					seed: viewSeed(spec, dir, 'motion')
				}
	);
}

/** A per-view re-roll salts only that view's failed step, so every other view and step keeps reusing what it bought. */
const viewSeed = (
	spec: Pick<MoveRequestSpec, 'seed' | 'reroll'>,
	dir: DirectionName,
	step: 'motion' | 'render'
): number | undefined =>
	spec.seed === undefined
		? undefined
		: spec.seed + (step === 'render' ? 101 : 0) + (spec.reroll?.[dir]?.[step] ?? 0);

export function nativeMoveRequest(
	rec: Pick<StoredProject, 'manifest' | 'character'>,
	spec: MoveRequestSpec,
	dir: Direction,
	model: 'v3' | 'pixminimax',
	first: string,
	preview = false
): Req {
	const rig = rec.manifest.rig;
	const direction = artFacing(rig, dir);
	const template = nativeMoveTemplate(spec);
	if (template)
		return routes.animateCharacter({
			character_id: rec.character?.id ?? '',
			mode: model,
			template_action: template.action,
			directions: [direction],
			animation_name: spec.id,
			seed: viewSeed(spec, dir, 'motion')
		});
	const motion = moveMotionText(spec);
	const retainAngle =
		rig.sideFacingAngle === 22.5 && isHorizontalFacing(dir)
			? ', keep the slight turn toward the viewer from the starting frame'
			: '';
	const reference = spec.animation?.references?.[dir];
	const start = reference?.start
		? preview
			? '[uploaded start frame]'
			: reference.start.base64
		: first;
	const end = moveReferenceEnd(
		reference?.end === undefined
			? undefined
			: { end: reference.end && (preview ? '[uploaded end frame]' : reference.end.base64) },
		spec.animation?.loop && (moveMotionSource(spec) !== undefined || !gaitTemplate(spec.action)),
		start
	);
	const guard = ', unarmed, no weapon, no props, no other people, no effects';
	const body = {
		first_frame: png(start),
		...(end ? { last_frame: png(end) } : {}),
		frame_count: moveFrames(rec.manifest, spec),
		...(spec.seed === undefined ? {} : { seed: viewSeed(spec, dir, 'motion') }),
		no_background: true as const,
		enhance_prompt: false as const
	};
	return model === 'v3'
		? routes.animateWithTextV3({
				...body,
				action: `${motion.slice(0, retainAngle ? 800 : 900)}${guard}, keep facing ${direction}${retainAngle}`
			})
		: routes.animatePixminimax({
				...body,
				description: `${motion.slice(0, retainAngle ? 800 : 900)}${guard}${retainAngle}`,
				subject_description: moveLooks(rec, spec).slice(0, 300),
				...(!reference?.start
					? {
							initial_pose: spec.startFrom
								? 'the pose in the supplied frame'
								: 'standing upright with empty hands'
						}
					: {}),
				view: rec.manifest.rig.view ?? 'low top-down',
				direction
			});
}

function moveMotionText(spec: MoveRequestSpec): string {
	if (spec.text?.trim()) return spec.text.trim();
	const motion = actionOf(spec.action ?? spec.id);
	return gaitTemplate(spec.action) && spec.animation?.loop
		? `${motion.slice(0, 830)}, continuous even strides, no stopping or settling into a standing pose`
		: motion.slice(0, 900);
}

async function moveReferenceImage(
	reference: NonNullable<MoveAnimationOptions['references']>[DirectionName],
	kind: 'start' | 'end',
	cell: Manifest['rig']['cell']
): Promise<Img | undefined> {
	const input = reference?.[kind];
	if (!input) return;
	const image = await decodePng(base64ToBytes(input.base64));
	if (
		image.w !== cell.w ||
		image.h !== cell.h ||
		!opaqueBox(image) ||
		!image.data.some((alpha, index) => index % 4 === 3 && alpha === 0)
	)
		throw moveReferenceIssue(cell);
	return image;
}

const moveReferenceIssue = (cell: Manifest['rig']['cell']) =>
	new LocalizedError(
		'Use a frame of the correct size with a transparent background.',
		'moveSheet.referenceInvalid',
		{ width: cell.w, height: cell.h }
	);

function movePoseEndpoints(poses: Keypoint[][], start?: Keypoint[]): Keypoint[][] {
	return start ? [start, ...poses.slice(1)] : poses;
}

function requireMoveStartJoints(
	points: Keypoint[] | undefined,
	direction: DirectionName
): Keypoint[] {
	if (!points || !hasAll(points))
		throw new PaidStepError(
			'No usable pose was found in the start frame.',
			'moveSheet.referencePoseInvalid',
			{ direction: viewName(direction) },
			{ step: 'start-joints', failure: 'joints' }
		);
	return points;
}

function sampleMovePoses(
	poses: Keypoint[][],
	frames: number,
	action?: string,
	loop?: boolean
): Keypoint[][] {
	if (poses.length === frames) return poses;
	const open = action === 'death' || loop === false;
	return Array.from({ length: frames }, (_, index) => {
		if (open && index === frames - 1) return poses[poses.length - 1];
		const phase = open
				? (index * (poses.length - 1)) / (frames - 1)
				: (index * poses.length) / frames,
			before = Math.floor(phase),
			mix = phase - before;
		const after = new Map(poses[(before + 1) % poses.length].map((point) => [point.label, point]));
		return poses[before].map((point) => {
			const next = after.get(point.label)!;
			return {
				...point,
				...kp4(point.label, point.x + (next.x - point.x) * mix, point.y + (next.y - point.y) * mix)
			};
		});
	});
}

/** App-side checks that warn before a body move is bought. Each returns a PreflightWarning the user can explicitly generate
 *  past (MoveSheet shows it and offers Generate move anyway). Requests PixelLab would refuse, missing data and saved-data corruption
 *  stay hard stops instead: bodyMoveIssue, partialMoveFrameIssue, reservedMove and addMove's prerequisites. */
export const movePreflightWarnings = (
	p: Project,
	spec: MoveSpec,
	uploads?: ReadonlyMap<DirectionName, Img>
): PreflightWarning[] => {
	const warning = frameRoomWarning(p, spec, uploads);
	return warning ? [warning] : [];
};

export async function moveStartUploads(
	manifest: Manifest,
	spec: Pick<MoveSpec, 'animation' | 'dirs'>
): Promise<Map<DirectionName, Img>> {
	const views = await Promise.all(
		moveDirections(manifest, spec.dirs).map(async (direction) => {
			const reference = spec.animation?.references?.[direction];
			const image = await moveReferenceImage(reference, 'start', manifest.rig.cell);
			return image ? [[direction, image] as const] : [];
		})
	);
	return new Map(views.flat());
}
/** A body move from standing views with less room than a move reaches (lib/rig/reframe.ts moveReach) may step past the
 *  frame and stop after paying. MoveSheet offers Make room (free, Adjust frame) or Generate move anyway. */
export function frameRoomWarning(
	p: Project,
	spec: MoveSpec,
	uploads?: ReadonlyMap<DirectionName, Img>
): PreflightWarning | undefined {
	if (spec.itemsOnly) return undefined;
	const m = p.manifest,
		frame = m.rig.cell.w,
		views = moveDirections(m, spec.dirs).flatMap((direction) => {
			const source = moveReferenceView(m, spec, direction);
			const image = uploads?.get(direction) ?? (source && p.images.get(source.image));
			return image ? [image] : [];
		}),
		room = standingRoom(views, frame);
	if (!room || !roomShort(room)) return undefined;
	return new PreflightWarning(
		'frame-room-move',
		`This move may step past the ${frame} px frame: the character has ${room.below} px below its feet. Make room for free first, or generate the move anyway.`,
		'moveSheet.frameRoom',
		{ frame, below: room.below }
	);
}

interface BodyClipPlan {
	rec: StoredProject;
	project: Project;
	spec: MoveSpec;
	model: ReturnType<typeof moveAnimationModel>;
	/** Joints known before any request (fixedPoses): the authored action, or `imported` for spec.poses. */
	authored?: string;
	n: number;
}
function bodyClipPlan(rec: StoredProject, project: Project, spec: MoveSpec): BodyClipPlan {
	spec = moveSpecForFacing(rec.manifest, spec);
	const model = moveAnimationModel(spec);
	return {
		rec,
		project,
		spec,
		model,
		authored:
			model !== 'skeleton-v3'
				? undefined
				: spec.poses
					? IMPORTED_MOTION
					: isAuthoredAction(spec.action) && !moveTemplate(spec)
						? spec.action
						: undefined,
		n: moveFrames(rec.manifest, spec)
	};
}
async function bodyStartPose(
	image: Img,
	direction: DirectionName,
	spec: MoveSpec,
	signal: AbortSignal,
	onRecord?: (record: JobRec) => void
): Promise<NonNullable<ClipJob['start']>> {
	const points = await joints(image, true, signal, spec.activityScope, onRecord);
	const dry = dryRuns.get(signal);
	if (dry?.unmeasured) throw new Unpaid('start-joints', dry.running);
	return { image, keypoints: requireMoveStartJoints(points, direction) };
}
/** One view of a body move: motion source -> keypoints -> body render -> checks. A review replays it from the cache only. */
async function bodyClip(
	plan: BodyClipPlan,
	d: Direction,
	signal: AbortSignal,
	tick: () => void,
	startImage?: Img,
	start?: ClipJob['start']
): Promise<{
	d: Direction;
	keypoints: Keypoint[][];
	out: ClipOut;
	motion?: JobRec;
	/** The motion frames' joint checks. */
	motionChecks?: JobRec[];
	motionEcho?: ClipSource['motionEcho'];
	motionBridged?: number[];
}> {
	const { rec, project, spec, model, authored, n } = plan,
		m = rec.manifest,
		rig = m.rig;
	const reference = moveRequestReference(rec, spec, d)!;
	const restKps =
			hasAll(reference.keypoints) || startImage
				? reference.keypoints
				: (start?.keypoints ?? reference.keypoints),
		restImg = project.images.get(reference.image)!;
	if (model !== 'skeleton-v3') {
		const out = await renderClip({
			anim: spec.id,
			dir: d,
			rest: restImg,
			nativeStart: startImage,
			restKps,
			keypoints: [],
			looks: moveLooks(rec, spec),
			seed: spec.seed,
			name: m.name,
			tick,
			view: rig.view,
			signal,
			activityScope: spec.activityScope,
			action: bodyAction(spec),
			unposed: !!spec.keepUnposed,
			words: viewWords(m, spec.id, d),
			jointless: !humanoidBody(rig),
			native: {
				request: nativeMoveRequest(rec, spec, d, model, await b64(restImg)),
				model,
				frames: n,
				offset: nativeMoveTemplate(spec) ? artMapping(rig, d) : 0,
				words: viewWords(m, spec.id, d)
			}
		});
		return { d, keypoints: out.measured as Keypoint[][], out };
	}
	let keypoints: Keypoint[][],
		source: JobRec | undefined,
		motionChecks: JobRec[] | undefined,
		motionEcho: ClipSource['motionEcho'],
		motionBridged: number[] | undefined,
		notes: FrameNotes | undefined;
	if (spec.poses) keypoints = spec.poses[d]!;
	else if (authored)
		keypoints = authoredPoses(
			authored,
			fromApi(hasAll(restKps) ? restKps : start!.keypoints, rig.cell),
			artFacing(rig, d),
			rig.cell.w,
			spec.poseStyle
		).map((p) => armDepth(toApi(p, rig.cell), artFacing(rig, d)));
	else {
		const motionStart = startImage ?? restImg;
		const request = moveMotionRequest(
			rec,
			spec,
			d,
			moveMotionSource(spec) === 'standalone' ? await b64(motionStart) : undefined
		);
		const result = await motion(
			request,
			d,
			{
				text: `${m.name} · ${spec.id} ${d} (motion)`,
				title: message('activity.titleMoveMotion', { name: m.name, ...viewWords(m, spec.id, d) })
			},
			viewWords(m, spec.id, d),
			tick,
			moveMotionFrames(m, spec),
			signal,
			spec.activityScope,
			rig.cell.w,
			motionStart,
			spec.motionLift?.[d],
			moveMotionSource(spec) === 'standalone' ? 0 : artMapping(rig, d),
			motionEchoRule(spec),
			// Template loops are whole cycles; only a described loop can stall on the standing pose.
			!!spec.animation?.loop && !moveTemplate(spec)
		);
		keypoints = result.keypoints;
		source = result.record;
		motionChecks = result.checks;
		motionEcho = result.motionEcho;
		motionBridged = result.motionBridged;
		if (motionBridged || result.short)
			notes = {
				of: moveMotionFrames(m, spec),
				...(motionBridged ? { bridged: motionBridged } : {}),
				...(result.short ? { short: result.short } : {})
			};
	}
	keypoints = movePoseEndpoints(
		sampleMovePoses(keypoints, n, spec.action, spec.animation?.loop),
		startImage ? start?.keypoints : undefined
	);
	return {
		d,
		keypoints,
		...(source ? { motion: source } : {}),
		...(motionChecks?.length ? { motionChecks } : {}),
		...(motionEcho ? { motionEcho } : {}),
		...(motionBridged ? { motionBridged } : {}),
		out: await renderClip({
			artDirection: artFacing(rig, d),
			anim: spec.id,
			dir: d,
			rest: restImg,
			start,
			restKps,
			keypoints,
			authored: !!authored,
			looks: moveLooks(rec, spec),
			seed: viewSeed(spec, d, 'render')!,
			name: m.name,
			tick,
			view: rig.view,
			signal,
			activityScope: spec.activityScope,
			action: bodyAction(spec),
			paletteRepair: !!spec.bodyPaletteRepair,
			lifts: spec.motionLift?.[d],
			...(notes ? { notes } : {}),
			unposed: !!spec.keepUnposed,
			words: viewWords(m, spec.id, d)
		})
	};
}
/** Imported joints draw a whole new skeleton move: every drawn view, one frame count, every joint of every frame. */
function checkedPoses(m: Manifest, spec: MoveSpec) {
	if (spec.poses === undefined) return;
	const views = genDirs(m),
		entries = Object.entries(spec.poses);
	if (
		spec.itemsOnly ||
		spec.replace ||
		spec.action ||
		spec.startFrom ||
		spec.keepUnposed ||
		moveAnimationModel(spec) !== 'skeleton-v3' ||
		entries.length !== views.length ||
		new Set(entries.map(([, frames]) => (Array.isArray(frames) ? frames.length : -1))).size !== 1 ||
		entries.some(
			([dir, frames]) =>
				!views.includes(dir as DirectionName) ||
				!Array.isArray(frames) ||
				!frames.length ||
				!frames.every(hasAll)
		)
	)
		throw new LocalizedError(
			'This review choice no longer matches the move. Review it again. No request was made.',
			'create.errors.reviewChoiceInvalid'
		);
}
/** Review choices are exact: salts and lifts only for drawn views, lifts only for a generated motion source. */
function checkedReviewChoices(m: Manifest, spec: MoveSpec) {
	const views = genDirs(m),
		invalid = () =>
			new LocalizedError(
				'This review choice no longer matches the move. Review it again. No request was made.',
				'create.errors.reviewChoiceInvalid'
			);
	const record = (value: unknown) =>
		!!value && typeof value === 'object' && !Array.isArray(value)
			? Object.entries(value as Record<string, unknown>)
			: undefined;
	// Kept without poses only as body frames: never with equipment, and over an existing move only as its replacement.
	if (
		spec.keepUnposed !== undefined &&
		(spec.keepUnposed !== true ||
			spec.items.length ||
			spec.itemsOnly ||
			spec.itemMethod ||
			spec.reviewBeforePublish ||
			(!spec.replace && m.rig.animations.some((a) => a.id === spec.id)))
	)
		throw invalid();
	if (
		spec.reviewedReceipts !== undefined &&
		(!(spec.keepUnposed || spec.finishedViews) ||
			!Array.isArray(spec.reviewedReceipts) ||
			spec.reviewedReceipts.some((id) => typeof id !== 'string' || !id) ||
			new Set(spec.reviewedReceipts).size !== spec.reviewedReceipts.length)
	)
		throw invalid();
	// Finished views only of a new, body-only move: some drawn views, never an existing move or equipment.
	if (
		spec.finishedViews !== undefined &&
		(spec.finishedViews !== true ||
			spec.replace ||
			!spec.dirs?.length ||
			spec.dirs.some((dir) => !views.includes(dir)) ||
			spec.items.length ||
			spec.itemsOnly ||
			spec.itemMethod ||
			m.rig.animations.some((a) => a.id === spec.id))
	)
		throw invalid();
	if (spec.reroll !== undefined) {
		const entries = record(spec.reroll);
		if (!entries) throw invalid();
		for (const [dir, salts] of entries) {
			const steps = record(salts);
			if (
				!views.includes(dir as DirectionName) ||
				!steps ||
				steps.some(
					([step, salt]) =>
						(step !== 'motion' && step !== 'render') ||
						!Number.isSafeInteger(salt) ||
						(salt as number) < 1 ||
						(salt as number) > 1e9
				)
			)
				throw invalid();
		}
	}
	if (spec.motionLift !== undefined) {
		const entries = record(spec.motionLift);
		if (
			!entries ||
			moveAnimationModel(spec) !== 'skeleton-v3' ||
			fixedPoses(spec) ||
			entries.some(
				([dir, lifts]) =>
					!views.includes(dir as DirectionName) ||
					!Array.isArray(lifts) ||
					lifts.length !== moveMotionFrames(m, spec) ||
					lifts.some((px) => !Number.isSafeInteger(px) || px < 0 || px >= m.rig.cell.h)
			)
		)
			throw invalid();
	}
}

/** A view of a stopped body move replayed from the request cache: what it bought, what stopped it, what is left to buy. */
interface ReplayedView {
	d: Direction;
	/** `running`: a request of this view is still at PixelLab, so its result is not known yet. */
	state: 'ready' | 'pending' | 'running' | 'failed';
	gens: number;
	records: JobRec[];
	/** Stopped records this view met (DryRun.stopped). */
	stopped: JobRec[];
	/** Its body render passed every check before its joint checks (DryRun.rendered). */
	rendered?: boolean;
	/** A request of this view is still at PixelLab, whatever stopped it otherwise (DryRun.running): its outcome is not known,
	 *  so nothing may be chosen for it yet. */
	running?: boolean;
	error?: PaidStepError;
	clip?: Awaited<ReturnType<typeof bodyClip>>;
}
/** A move (new, replaced or some views) whose stopped views only lack measured joints on their body frames can be kept
 *  free: body only, those views without poses, so items are fitted there after they are made again. Every other view must
 *  already be finished, so keeping never buys more work. Decided by the typed failure, never by text. */
export const keepableUnposed = (
	views: readonly Pick<ReplayedView, 'state' | 'error' | 'rendered' | 'running'>[]
) =>
	views.some((v) => v.state === 'failed') &&
	views.every(
		(v) =>
			v.state === 'ready' ||
			(v.state === 'failed' &&
				!v.running &&
				((v.error?.paid.failure === 'joints' && v.error.paid.step === 'render') ||
					// a stopped joint check on a render that passed its checks: unknown, kept unmeasured, never sent again
					(v.rendered &&
						v.error?.paid.failure === 'stopped' &&
						v.error.paid.step === '/estimate-skeleton')))
	);
async function replayView(
	plan: BodyClipPlan,
	d: Direction,
	resuming?: DryRun['resuming']
): Promise<ReplayedView> {
	const scope = new AbortController(),
		dry: DryRun = {
			records: [],
			checks: 0,
			unmeasured: false,
			running: false,
			reopensCanceled: true,
			resuming
		};
	dryRuns.set(scope.signal, dry);
	const priced = (gens: number) => +(dry.checks * EST + gens).toFixed(2);
	try {
		const reference = plan.spec.animation?.references?.[d];
		const image = await moveReferenceImage(reference, 'start', plan.rec.manifest.rig.cell);
		if (plan.model !== 'skeleton-v3')
			await moveReferenceImage(reference, 'end', plan.rec.manifest.rig.cell);
		const start = moveChecksStart(plan.rec.manifest, plan.spec, d)
			? await bodyStartPose(
					image ?? plan.project.images.get(moveRequestReference(plan.rec, plan.spec, d)!.image)!,
					d,
					plan.spec,
					scope.signal
				)
			: undefined;
		const clip = await bodyClip(plan, d, scope.signal, () => {}, image, start);
		return { d, state: 'ready', gens: 0, records: dry.records, stopped: dry.stopped ?? [], clip };
	} catch (error) {
		if (error instanceof Unpaid)
			return {
				d,
				state: error.running ? 'running' : 'pending',
				gens: priced(unpaidGens(plan, error)),
				records: dry.records,
				stopped: dry.stopped ?? []
			};
		if (error instanceof PaidStepError)
			return {
				d,
				state: 'failed',
				gens: priced(0),
				records: dry.records,
				stopped: dry.stopped ?? [],
				...(dry.rendered ? { rendered: true } : {}),
				...(dry.running ? { running: true } : {}),
				error
			};
		throw error;
	}
}
const changedMoveReplay = () =>
	new LocalizedError(
		'The character or saved results changed. Review the move and its current cost again.',
		'moveSheet.checkpoint.changed'
	);

const moveReplayInput = (rec: StoredProject, spec: MoveSpec) =>
	sha256(
		stableStringify({
			rig: moveRigVersion(rec),
			looks: moveLooks(rec),
			tier: moveMinimumTier(rec.manifest, spec),
			spec: { ...spec, activityScope: undefined, moveReplay: undefined }
		})
	);

function moveReplayViews(views: readonly ReplayedView[]): MoveReplayView[] {
	return views.map(({ d, gens, records }) => ({
		direction: d,
		gens,
		receipts: records
			.map(({ id, requestHash }) => ({ id, hash: requestHash }))
			.sort((a, b) => a.id.localeCompare(b.id))
	}));
}

async function moveReplayApproval(
	{ rec, spec }: BodyClipPlan,
	views: readonly ReplayedView[]
): Promise<MoveReplayApproval> {
	return { input: await moveReplayInput(rec, spec), views: moveReplayViews(views) };
}

/** Check the simulated reframe and its exact saved receipts before changing the character. Dispatch still replays
 * the quote and checks the receipts as each request is reached. */
export async function assertReframedMoveReplay(rec: StoredProject, spec: MoveSpec): Promise<void> {
	const approval = spec.moveReplay;
	if (
		!approval ||
		!moveStartMatches(rec, spec, approvedMoveDirections(rec.manifest, spec)) ||
		(await moveReplayInput(rec, spec)) !== approval.input
	)
		throw changedMoveReplay();
	const completed = new Map(
		queue
			.snapshot()
			.jobs.filter((record) => record.state === 'done')
			.map((record) => [record.requestHash, record.id])
	);
	if (
		approval.views.some(({ receipts }) =>
			receipts.some(({ id, hash }) => completed.get(hash) !== id)
		)
	)
		throw changedMoveReplay();
}
/** The planned price of the step a replay could not take from the cache and of every step of that view after it. */
function unpaidGens({ rec, spec, model, authored, n }: BodyClipPlan, e: Unpaid): number {
	const m = rec.manifest,
		checks = n * EST,
		render = poseCallGens(n);
	if (model !== 'skeleton-v3')
		return e.path === 'render-joints'
			? 0
			: (e.running ? 0 : nativeMoveGens(model, nativeMoveCell(m, spec), n)) +
					(humanoidBody(m.rig) ? checks : 0);
	if (e.path === 'render-joints') return 0;
	if (e.path === '/animate-with-skeleton-v3') return (e.running ? 0 : render) + checks;
	if (e.path === 'motion-joints' || authored) return render + checks;
	return (
		(e.running && e.path !== 'start-joints' ? 0 : moveMotionGens(m, spec)) +
		moveMotionFrames(m, spec) * EST +
		render +
		checks
	);
}
/** The seed a view's failed step takes for a re-roll: the motion source, or only the body render on a kept motion. */
function rerollStep(plan: BodyClipPlan, error: PaidStepError): 'motion' | 'render' | undefined {
	const { step } = error.paid;
	if (step === '/estimate-skeleton' || step === 'start-joints') return undefined; // a joint check is deterministic: re-rolling cannot change it
	if (plan.model !== 'skeleton-v3') return 'motion';
	return step === 'render' || step === '/animate-with-skeleton-v3' ? 'render' : 'motion';
}
const viewName = (d: DirectionName) => message(directionNames[d]);
/** A view's name inside a sentence ("no south view"), cased as the language writes it there. */
const viewInline = (d: DirectionName) => message(directionInline[d]);
/** A view of a move in the user's words, for a message: the move's name and the direction's. */
type ViewWords = {
	move: Message | string;
	direction: Message;
};
const viewWords = (m: Manifest, move: string, d: DirectionName): ViewWords => ({
	move: moveName(move, m.rig.animations),
	direction: viewName(d)
});
const salt = (previous = 0) => previous + 1 + Math.floor(Math.random() * 1_000_000);
/** The motion frames of a returned source: one extra leading frame is the start frame sent back, which normalizeMotionFrames
 *  drops by position, so it never asks for a lift or room. */
const motionFramesOf = (images: Img[], expected: number) =>
	images.length === expected + 1 ? images.slice(1) : images;
/** Rows each returned motion frame needs to fit the cell, or null when lifting cannot fit one (cut at a side or the top). */
async function motionLiftOf(
	plan: BodyClipPlan,
	record: JobRec,
	d: DirectionName
): Promise<number[] | null> {
	const { rec, spec } = plan,
		size = rec.manifest.rig.cell.w,
		expected = moveMotionFrames(rec.manifest, spec),
		frames = motionFramesOf(
			(await imagesOf(record)).map((out) => out.img),
			expected
		);
	if (frames.length !== expected) return null;
	const below = moveMotionSource(spec) === 'standalone' ? 0 : artMapping(rec.manifest.rig, d),
		lifts = frames.map((image) => liftToFit(image, size, size, 128, size, below));
	return lifts.every((lift): lift is number => lift !== null) ? lifts : null;
}

/** Make room and continue: Adjust frame keeps character.id, so every cached motion request stays reusable and only the
 *  joint checks and body renders on the changed frame are bought. The change is Make room's (lib/rig/reframe.ts) with every
 *  cached motion this continuation reuses, in every view, kept inside the frame where artMapping will place it; priced by a
 *  replay of the changed character from the cache. Undefined when nothing overflowed, or when no change fits. */
async function makeRoomOption(
	plan: BodyClipPlan,
	failed: ReplayedView[],
	dirs: Direction[],
	primary: boolean
): Promise<MovePaidOption | undefined> {
	if (
		moveMotionSource(plan.spec) === 'standalone' ||
		Object.values(plan.spec.startFrom?.views ?? {}).some((view) => view?.guideInvalidated) ||
		!failed.length ||
		failed.some((v) => v.error?.paid.failure !== 'overflow')
	)
		return undefined;
	const { rec, project } = plan,
		m = rec.manifest,
		size = m.rig.cell.w,
		spec = resumeSpec(plan.spec, { motionLift: undefined });
	const model = plan.model;
	const actionTemplate = nativeMoveTemplate(spec);
	const boxes: { y0: number; y1: number; x0: number; x1: number }[] = [];
	if (actionTemplate || (model === 'skeleton-v3' && !plan.authored))
		for (const d of dirs) {
			const request =
				model === 'skeleton-v3'
					? moveMotionRequest(rec, spec, d)
					: nativeMoveRequest(rec, spec, d, model, '');
			const hash = (await requestIdentity(request)).requestHash,
				cached = queue
					.snapshot()
					.jobs.find((job) => job.requestHash === hash && job.state === 'done');
			if (!cached) continue;
			const images = (await imagesOf(cached)).map((out) => out.img);
			for (const img of actionTemplate
				? images
				: motionFramesOf(images, moveMotionFrames(m, spec))) {
				const box = opaqueAt(img, 128);
				if (!box) continue;
				const x = Math.floor((size - img.w) / 2),
					y = Math.floor((size - img.h) / 2) + artMapping(m.rig, d);
				boxes.push({ x0: box.x0 + x, x1: box.x1 + x, y0: box.y0 + y, y1: box.y1 + y });
			}
		}
	const change = makeRoom(
		await frameFacts(rec, project.images, readStoredImage),
		freeOf(boxes, size)
	);
	if (change.limit || (change.size === size && !change.dy)) return undefined;
	if (
		change.size !== size &&
		dirs.some((dir) => {
			const reference = spec.animation?.references?.[dir];
			return reference?.start || (plan.model !== 'skeleton-v3' && reference?.end);
		})
	)
		return undefined;
	const { record, newImages } = await reframeCharacter(
		rec,
		project.images,
		change,
		readStoredImage
	);
	if (spec.startFrom) {
		const source = spec.startFrom.replacement
			? savedReplacementSource(record.manifest, spec.startFrom.clip, dirs)
			: resolveMoveSource(record.manifest, spec.startFrom, dirs, false, record.bodyFitting);
		if (!source) return undefined;
		spec.startFrom = source;
	}
	if (bodyMoveIssue(record.manifest, spec)) return undefined;
	if (spec.approvedStartImages)
		spec.approvedStartImages = moveStartImages(record.manifest, spec, dirs);
	if (spec.approvedStandingInputs)
		spec.approvedStandingInputs = moveStandingInputs(record, spec, dirs);
	// Reframing can invalidate a standing correction. Replaying without it would change the approved request.
	if (!moveStartMatches(record, spec, dirs)) return undefined;
	const next = bodyClipPlan(
		record,
		{ manifest: record.manifest, images: new Map([...project.images, ...newImages]) },
		spec
	);
	const views = await Promise.all(dirs.map((d) => replayView(next, d))),
		gens = +views.reduce((sum, v) => sum + v.gens, 0).toFixed(2);
	return {
		id: 'enlarge-frame',
		label: message('moveReview.makeRoom'),
		// Raw native requests use the resized standing image. Managed templates reuse the same registered input.
		detail: message(
			model === 'skeleton-v3' || actionTemplate
				? 'moveReview.makeRoomDetail'
				: 'moveReview.makeRoomDetailRedraw',
			{ change: frameChangeText(size, change) }
		),
		gens,
		paid: gens > 0,
		primary,
		spec: { ...spec, moveReplay: await moveReplayApproval(next, views) },
		change: { size: change.size, dy: change.dy },
		reviewed: rec
	};
}
/** The box of pixels at or above `thr` alpha: what normalize keeps and counts as cut. */
function opaqueAt(im: Img, thr: number) {
	let x0 = im.w,
		y0 = im.h,
		x1 = -1,
		y1 = -1;
	for (let y = 0; y < im.h; y++)
		for (let x = 0; x < im.w; x++)
			if (im.data[(y * im.w + x) * 4 + 3] >= thr) {
				x0 = Math.min(x0, x);
				x1 = Math.max(x1, x);
				y0 = Math.min(y0, y);
				y1 = y;
			}
	return x1 < 0 ? undefined : { x0, y0, x1, y1 };
}
export interface MovePaidOption extends PaidOption {
	spec: MoveSpec;
	/** `enlarge-frame`: the free Adjust frame change applied before the move continues with `spec`. */
	change?: FrameChange;
	/** The character `change` was planned and priced on; a changed character needs a new review. */
	reviewed?: StoredProject;
}
export interface MovePaidReview extends PaidReview {
	options: MovePaidOption[];
}
/** A new move saved with only its finished views: the same reviewed attempt narrowed to them, and an explicit start frame
 *  narrowed to the same views, so it still matches its source (moveSourceMatches compares exactly these views). */
export const finishedViewsSpec = (spec: MoveSpec, finished: DirectionName[]): MoveSpec =>
	resumeSpec(spec, {
		finishedViews: true,
		dirs: finished,
		approvedDirs: finished,
		...(spec.startFrom
			? {
					startFrom: {
						...spec.startFrom,
						views: Object.fromEntries(
							finished.flatMap((d) =>
								spec.startFrom!.views[d] ? [[d, spec.startFrom!.views[d]]] : []
							)
						)
					}
				}
			: {})
	});
/** The next attempt of a reviewed move keeps its seed, so every completed request is reused; only consents change. */
/** Every way on is body only and lands in the staged visual review (addBodyClip reviewBeforePublish): equipment is a
 *  separate, freshly quoted choice after Save, never posed automatically after a recovery. */
const resumeSpec = (spec: MoveSpec, change: Partial<MoveSpec> = {}): MoveSpec => ({
	...spec,
	templateRegistration: undefined,
	items: [],
	itemReview: undefined,
	reviewedMoveItems: undefined,
	reviewBeforePublish: true,
	reuseItemFrames: undefined,
	measurementRecovery: undefined,
	bodyPaletteRepair: undefined,
	recoveryQuote: undefined,
	moveReplay: undefined,
	activityScope: undefined,
	attempt: salt(),
	...change
});
/** A failed equipment run whose paid frames finished can be completed from them (Use saved frames), for free. */
export function savedItemFramesUsable(
	spec: MoveSpec | null | undefined,
	error: unknown,
	jobs: readonly JobRec[]
) {
	if (!spec?.itemsOnly || spec.replace) return false;
	if (spec.itemMethod !== 'grid' && spec.itemMethod !== 'sheet')
		return (
			!spec.itemReview &&
			(errorKey(error) === 'itemRoute.errors.itemMoveSaveConflict' ||
				errorKey(error) === 'itemRoute.errors.itemMoveSaveConflictAlso')
		);
	const sheetRedraw = !!spec.redrawItem || spec.itemMethod === 'sheet';
	return (
		!!spec.itemReview &&
		!(
			[
				'itemRoute.errors.invalidItemGridSheet',
				'itemRoute.errors.invalidItemGridLayout',
				'itemRoute.errors.savedFramesUnavailable',
				'itemRoute.errors.itemSheetChanged',
				'itemRoute.errors.itemSheetNoView'
			] as const
		).some((key) => key === errorKey(error)) &&
		jobs.some(
			(job) =>
				job.activityScope === spec.activityScope &&
				job.endpoint === (sheetRedraw ? '/edit-images-v2' : '/inpaint-v3') &&
				job.state === 'done'
		)
	);
}
/** A stop whose start pose no longer matches: only the free ways on stay, since a paid one would draw from the old start. */
export const moveStartChanged = (error: unknown) =>
	errorKey(error) === 'moveSheet.referencePoseInvalid' ||
	errorKey(error) === 'moveSheet.startFrom.changed';
/** API-free review of a stopped body move: every view replayed from the request cache in one pass, showing what each bought
 * and why it stopped, with each way on priced from the cache (0 when nothing is left to buy). Undefined when its body is
 * already saved or this is equipment-only work. */
export async function reviewMoveResults(
	projectId: string,
	spec: MoveSpec
): Promise<MovePaidReview | undefined> {
	if (spec.itemsOnly || spec.itemMethod) return undefined;
	const { rec, project } = await loadProject(projectId),
		m = rec.manifest;
	if (spec.templateRegistration && !rec.character?.id) return undefined;
	if (bodyMoveIssue(m, spec) || (!spec.replace && m.rig.animations.some((a) => a.id === spec.id)))
		return undefined;
	const dirs = approvedMoveDirections(m, spec) as Direction[],
		plan = bodyClipPlan(rec, project, resumeSpec(spec));
	if (
		dirs.some((direction) => !moveRequestReference(rec, spec, direction)) ||
		unboundMoveRender(spec) ||
		!moveStartMatches(rec, spec, dirs)
	)
		return;
	const replay = (candidate: MoveSpec) =>
		Promise.all(dirs.map((d) => replayView({ ...plan, spec: candidate }, d)));
	const total = (views: ReplayedView[]) => +views.reduce((sum, v) => sum + v.gens, 0).toFixed(2);
	const views = await replay(plan.spec);
	const registration = spec.templateRegistration
		? queue
				.snapshot()
				.jobs.find(
					(job) =>
						job.activityScope === spec.templateRegistration?.scope &&
						job.endpoint === '/create-character-v3' &&
						job.state === 'done'
				)
		: undefined;
	const records = [...new Map(views.flatMap((v) => v.records).map((r) => [r.id, r])).values()];
	if (registration) records.unshift(registration);
	// A view that completed and misses only numerical body checks is not failed: every way on lands in the staged review,
	// where keeping it is free, so it never prices a re-roll.
	const failed = views.filter((v) => v.state === 'failed');
	const options: MovePaidOption[] = [];
	// Lift every overflowing motion that a vertical lift can fit; anything else that stopped is re-rolled at its own step.
	const lifts: NonNullable<MoveSpec['motionLift']> = {},
		reroll: NonNullable<MoveSpec['reroll']> = { ...plan.spec.reroll },
		rerolled: Direction[] = [];
	const notes = new Map<Direction, (Message | string)[]>();
	for (const v of failed) {
		const error = v.error;
		const source =
			error?.paid.recordId &&
			records.concat(queue.snapshot().jobs).find((r) => r.id === error.paid.recordId);
		if (
			error?.paid.failure === 'overflow' &&
			error.paid.step === 'motion' &&
			source &&
			!plan.spec.motionLift?.[v.d]
		) {
			const lift = await motionLiftOf(plan, source, v.d);
			if (lift) {
				lifts[v.d] = lift;
				const raised = lift.filter(Boolean);
				notes.set(v.d, [
					message('moveReview.liftable', {
						px: Math.max(...raised),
						frames: raised.length,
						total: lift.length
					})
				]);
				continue;
			}
			notes.set(v.d, [message('moveReview.notLiftable')]);
		}
		const step = error ? rerollStep(plan, error) : 'render';
		if (step) {
			reroll[v.d] = { ...reroll[v.d], [step]: salt(reroll[v.d]?.[step]) };
			rerolled.push(v.d);
		}
	}
	const names = (list: DirectionName[]) => list.map(viewName);
	const lifted = Object.keys(lifts) as Direction[];
	if (!failed.length)
		options.push({
			id: 'resume',
			label: message('moveReview.resume'),
			gens: total(views),
			paid: total(views) > 0,
			primary: true,
			spec: { ...plan.spec, moveReplay: await moveReplayApproval(plan, views) }
		});
	if (lifted.length && lifted.length + rerolled.length === failed.length) {
		const candidate = resumeSpec(plan.spec, {
			motionLift: { ...plan.spec.motionLift, ...lifts },
			...(rerolled.length ? { reroll } : {})
		});
		const replayed = await replay(candidate),
			gens = total(replayed),
			raised = lifted.flatMap((d) => lifts[d]!.filter(Boolean));
		const px = Math.max(...raised);
		options.push({
			id: 'lift',
			label: rerolled.length
				? message('moveReview.liftAndReroll', { views: names(rerolled) })
				: message('moveReview.lift'),
			detail: message(
				px <= RIG_GATES.silhouetteBottomDelta
					? 'moveReview.liftDetail'
					: spec.dirs?.length
						? 'moveReview.liftDetailReview'
						: 'moveReview.liftDetailWarned',
				{
					views: names(lifted),
					px,
					frames: raised.length,
					total: lifted.length * moveMotionFrames(m, spec),
					limit: RIG_GATES.silhouetteBottomDelta
				}
			),
			gens,
			paid: gens > 0,
			primary: true,
			spec: {
				...candidate,
				moveReplay: await moveReplayApproval({ ...plan, spec: candidate }, replayed)
			}
		});
	}
	const enlarge = await makeRoomOption(
		plan,
		failed,
		dirs,
		!options.some((option) => option.primary)
	);
	if (enlarge) options.push(enlarge);
	if (rerolled.length || lifted.length) {
		// Re-rolling instead of lifting buys a new motion source for the overflowing views too.
		const all = { ...reroll };
		for (const d of lifted) all[d] = { ...all[d], motion: salt(all[d]?.motion) };
		const candidate = resumeSpec(plan.spec, { reroll: all }),
			replayed = await replay(candidate),
			gens = total(replayed),
			changed = [...rerolled, ...lifted];
		options.push({
			id: 'reroll',
			label: message('moveReview.reroll', { views: names(changed) }),
			detail: message('moveReview.rerollDetail'),
			gens,
			paid: gens > 0,
			spec: {
				...candidate,
				moveReplay: await moveReplayApproval({ ...plan, spec: candidate }, replayed)
			}
		});
	}
	if (keepableUnposed(views)) {
		const candidate = resumeSpec(plan.spec, {
			keepUnposed: true,
			reviewBeforePublish: undefined
		});
		// Free by construction: every view is a cached completed render. A replay that would buy anything is no Keep.
		const kept = await replay(candidate);
		if (!total(kept) && !kept.some((v) => v.running || v.state === 'running'))
			options.push({
				id: 'keep-unposed',
				label: message('moveReview.keepUnposed'),
				detail: message('moveReview.keepUnposedDetail'),
				gens: 0,
				paid: false,
				spec: { ...candidate, reviewedReceipts: receiptIds(kept) }
			});
	}
	// A new move whose other views stopped can still be saved with the views that finished, for free and in the staged review;
	// nothing is requested again, and the views left out are named.
	const finished = views.filter((v) => v.state === 'ready').map((v) => v.d);
	if (!spec.replace && finished.length && finished.length < views.length) {
		const candidate = finishedViewsSpec(plan.spec, finished);
		const kept = await Promise.all(
			finished.map((d) => replayView({ ...plan, spec: candidate }, d))
		);
		if (!total(kept))
			options.push({
				id: 'keep-finished',
				label: message('moveReview.saveFinished'),
				detail: message('moveReview.saveFinishedDetail', {
					views: names(finished),
					missing: names(dirs.filter((d) => !finished.includes(d))),
					count: dirs.length - finished.length
				}),
				gens: 0,
				paid: false,
				spec: { ...candidate, reviewedReceipts: receiptIds(kept) }
			});
	}
	// Keeping what was paid for, for free, leads; the paid ways on stay available after it.
	const freeKeep = options.findIndex(
		(option) => !option.paid && (option.id === 'keep-unposed' || option.id === 'keep-finished')
	);
	if (freeKeep >= 0) {
		const [keep] = options.splice(freeKeep, 1);
		for (const option of options) option.primary = false;
		options.unshift({ ...keep, primary: true });
	}
	// What each view bought: the output a step rejected, as PixelLab returned it.
	const shown = await Promise.all(
		views.map(async (v) => {
			const id = v.error?.paid.recordId,
				source = id && queue.snapshot().jobs.find((r) => r.id === id && r.state === 'done');
			// Finished body frames that only miss a numerical check are shown by the Keep review, not twice.
			const images = source ? (await imagesOf(source)).map((out) => out.img) : [];
			return images.map((img, i) => ({
				img,
				label: message('paidReview.frame', { view: viewName(v.d), number: i + 1 })
			}));
		})
	);
	return {
		views: views.map((v, i) => ({
			label: viewName(v.d),
			// A view with a request still at PixelLab is running even when another of its requests stopped: the review and
			// Generate again wait for it (PaidReview, MoveSheet paidRunning).
			state: v.running ? 'running' : failed.includes(v) ? 'failed' : v.state,
			frames: shown[i],
			notes: [
				...(v.error ? [v.error.translation] : []),
				...(v.state === 'pending' || v.state === 'running'
					? [message('moveReview.pending', { gens: v.gens })]
					: []),
				...(notes.get(v.d) ?? [])
			]
		})),
		...(() => {
			const receipts = receiptsOf([...records, ...views.flatMap((v) => v.stopped)]);
			return {
				spent: spentGens(receipts),
				...(costUnknown(receipts) ? { spentUnknown: true } : {}),
				recordIds: receipts.map((r) => r.id)
			};
		})(),
		options
	};
}

async function addBodyClip(
	projectId: string,
	spec: MoveSpec,
	onProgress: (p: Progress) => void,
	recovery?: MeasurementRecoveryPlan
) {
	const registration =
		spec.moveReplay ||
		spec.measurementRecovery ||
		spec.bodyPaletteRepair ||
		spec.keepUnposed ||
		spec.finishedViews
			? undefined
			: spec.templateRegistration;
	if (registration) {
		const credential = spec.templateCredential;
		const { rec } = await loadProject(projectId);
		const m = rec.manifest;
		const dirs = approvedMoveDirections(m, spec);
		const issue = bodyMoveIssue(m, spec, true);
		if (issue) throw issue;
		if (
			registration.scope !== spec.activityScope ||
			!credential ||
			spec.replace ||
			spec.motionSource !== 'managed' ||
			!usesMoveTemplate(spec) ||
			!moveStartMatches(rec, spec, dirs) ||
			dirsToCheckStart(m, { ...spec, dirs }).some(
				(direction) => !spec.approvedStartChecks?.includes(direction)
			) ||
			moveEstimate(m, { ...spec, dirs }).gens > registration.moveGens
		)
			throw registrationChanged();
		await registerForMove(projectId, registration.input, dirs, async (plan) => {
			const { signal } = new AbortController();
			templatePurchases.set(signal, credential);
			onProgress({ step: 'register', done: 0, total: 1, recIds: [] });
			const managed = await run(
				await standingRegistrationRequest(
					plan.views,
					plan.looks,
					plan.view,
					registration.seed,
					plan.body
				),
				{
					text: `${m.name} · PixelLab`,
					title: message('apiPeek.plan.registerExisting')
				},
				'studio-move',
				false,
				true,
				signal,
				spec.activityScope
			);
			onProgress({ step: 'register', done: 1, total: 1, recIds: [managed.id] });
			const id = (managed.response as { character_id?: string })?.character_id;
			if (!id)
				throw new LocalizedError(
					'PixelLab did not return a managed character ID.',
					'setup.errors.noCharacterId'
				);
			return { id, record: provOf(managed) };
		});
	}
	const { rec, project } = await loadProject(projectId),
		m = rec.manifest,
		rig = m.rig;
	const issue = bodyMoveIssue(m, spec, true);
	if (issue) throw issue;
	if (spec.templateCharacterId && spec.templateCharacterId !== rec.character?.id)
		throw registrationChanged();
	let version = moveRigVersion(rec);
	let candidateInput = moveCandidateInput(rec, spec.id);
	if (recovery && recovery.rigVersion !== version)
		throw new LocalizedError(
			'This character changed since these joint checks were reviewed.',
			'create.errors.characterChangedSinceJoint'
		);
	const intent = spec.measurementRecovery ?? spec.bodyPaletteRepair;
	const receiptSpecHash = intent ? await recoverySpecHash(spec) : undefined;
	const dirs = approvedMoveDirections(m, spec) as Direction[],
		affected = affectedMoveDirections(rig, dirs),
		n = moveFrames(m, spec),
		name = m.name;
	if (registration && moveEstimate(m, { ...spec, dirs }).gens > registration.moveGens)
		throw registrationChanged();
	// A new form approval must match the views it keeps. Reviewed continuations bind to the receipts they already bought.
	if (
		spec.approvedStartImages &&
		!spec.moveReplay &&
		!recovery &&
		!spec.keepUnposed &&
		!spec.finishedViews
	) {
		const templateIssue = partialMoveTemplateIssue(m, spec, dirs);
		if (templateIssue) throw templateIssue;
	}
	const plan = bodyClipPlan(rec, project, spec),
		{ model, authored } = plan;
	const sourceChanged = (current: StoredProject) =>
		!moveStartMatches(current, spec, dirs) ||
		(spec.startFrom
			? !recovery && !moveSourceMatches(current.manifest, spec.startFrom, dirs, current.bodyFitting)
			: dirs.some(
					(direction) =>
						moveReferenceView(current.manifest, spec, direction)?.image !==
						moveReferenceView(m, spec, direction)?.image
				));
	assertRecoveryEquipment(m, spec, false);
	if (
		!moveStartMatches(rec, spec, dirs) ||
		(spec.startFrom &&
			(!moveSourceFitsGeometry(m, spec.startFrom) ||
				(!recovery && !moveSourceMatches(m, spec.startFrom, dirs, rec.bodyFitting))))
	)
		throw new LocalizedError(
			'The selected starting frame changed. Choose the source again. No generation was requested.',
			'moveSheet.startFrom.changed'
		);
	const approval = spec.moveReplay;
	if (approval) {
		if ((await moveReplayInput(rec, spec)) !== approval.input) throw changedMoveReplay();
		const replayed = await Promise.all(
			dirs.map((dir) => {
				const view = approval.views.find(({ direction }) => direction === dir);
				return replayView(
					plan,
					dir,
					spec.activityScope && view
						? { scope: spec.activityScope, receipts: view.receipts }
						: undefined
				);
			})
		);
		if (
			replayed.some(
				(view) => view.state === 'running' || view.running || view.state === 'failed'
			) ||
			stableStringify(moveReplayViews(replayed)) !== stableStringify(approval.views)
		)
			throw changedMoveReplay();
	}
	const guard = spec.startFrom?.replacement
		? undefined
		: async () => {
				const current = await db.get<StoredProject>('projects', projectId);
				if (!current || sourceChanged(current)) throw changedMoveCandidate();
			};
	const requestReviews = (current: StoredProject) =>
		spec.startFrom?.replacement
			? undefined
			: dirs.map((direction) => {
					const binding = spec.startFrom
						? bodyMoveReviewBinding(current, spec.startFrom, direction)
						: standingReviewBinding(current, direction);
					if (!binding) throw changedMoveCandidate();
					return binding;
				});
	const starts = new Map<DirectionName, Img>();
	const sourceImages = new Map<DirectionName, Img>();
	const startChecks = dirs.filter((direction) => moveChecksStart(m, spec, direction));
	const approvedStartChecks =
		spec.approvedStartChecks ??
		dirs.filter((direction) => !!spec.animation?.references?.[direction]?.start);
	if (startChecks.some((direction) => !approvedStartChecks.includes(direction)))
		throw new LocalizedError(
			'The starting pose changed. Review the move’s current estimate before trying again. No generation was requested.',
			'moveSheet.startFrom.changed'
		);
	for (const direction of dirs) {
		const reference = spec.animation?.references?.[direction];
		const start = await moveReferenceImage(reference, 'start', rig.cell);
		if (start) starts.set(direction, start);
		if (model !== 'skeleton-v3') await moveReferenceImage(reference, 'end', rig.cell);
		const rest = moveRequestReference(rec, spec, direction);
		const image = rest && project.images.get(rest.image);
		if (!rest || image?.w !== rig.cell.w || image.h !== rig.cell.h || !opaqueBox(image))
			throw new LocalizedError(
				`${direction}: starting artwork is missing.`,
				'moveSheet.startFrom.missingViews',
				{ directions: viewName(direction) }
			);
		if (spec.startFrom && (await cellHash(image)) !== rest.image)
			throw new LocalizedError(
				'The selected starting frame changed. Choose the source again. No generation was requested.',
				'moveSheet.startFrom.changed'
			);
		sourceImages.set(direction, image);
	}
	const total =
		dirs.length *
			(1 + n + (authored || model !== 'skeleton-v3' ? 0 : 1 + moveMotionFrames(m, spec))) +
		startChecks.length;
	let done = 0;
	const tick = () =>
		onProgress({ step: 'animate', done: Math.min(total, ++done), total, recIds: [] });
	onProgress({ step: 'animate', done: 0, total, recIds: [] });
	const extra = dirs.map((): JobRec[] => []);
	const minimumTier = moveMinimumTier(m, spec);
	// Free choices reuse what the review saw, the exact receipts it replayed, and never send a request.
	const cacheOnly =
		spec.keepUnposed || spec.finishedViews
			? { ...(spec.reviewedReceipts ? { receipts: new Set(spec.reviewedReceipts) } : {}) }
			: undefined;
	const recoveryState = recovery && {
		intent: spec.measurementRecovery ?? { id: spec.bodyPaletteRepair!.id, recordIds: [] },
		rawHashes: new Set(recovery.rawHashes),
		checkHashes: new Set(recovery.checkHashes),
		tail: Promise.resolve()
	};
	// The account can change while a move waits in the queue or before Generate again. Check before paying for joints.
	const noNewCalls =
		cacheOnly ||
		spec.measurementRecovery?.keep ||
		spec.moveReplay?.views.every(({ gens }) => gens === 0);
	if (spec.motionSource === 'managed' && usesMoveTemplate(spec) && queue.key && !noNewCalls) {
		const revision = queue.credentialRevision;
		const access = await managedMoveAccess(
			queue.key,
			registration && rec.character ? { ...rec.character, verifyStanding: true } : rec.character,
			project,
			AbortSignal.timeout(120_000)
		);
		if (access.templateError) throw access.templateError;
		const canvas = spec.animation?.templateCell;
		const available = nativeMoveTemplate(spec)
			? access.actionTemplateDirections
			: access.templateDirections;
		if (
			revision !== queue.credentialRevision ||
			dirs.some((dir) => !available?.includes(dir)) ||
			// An action named without its body, such as Walk, uses a mannequin clip.
			(!nativeMoveTemplate(spec) &&
				(spec.animation?.skeletonPreset?.body ?? 'mannequin') !== access.skeletonBody) ||
			(pricesOnRegisteredCanvas(spec) &&
				(!canvas ||
					!access.templateCell ||
					canvas.w !== access.templateCell.w ||
					canvas.h !== access.templateCell.h))
		)
			throw new LocalizedError(
				'PixelLab template access changed. Open New move to review the estimate again.',
				'moveSheet.templateAccessChanged'
			);
	}
	const startPoses = startChecks.length
		? await parallelGeneration(
				dirs.map((direction, index) => async (signal) => {
					if (spec.templateCredential) templatePurchases.set(signal, spec.templateCredential);
					if (!startChecks.includes(direction)) return undefined;
					const image = starts.get(direction) ?? sourceImages.get(direction)!;
					const start = await bodyStartPose(image, direction, spec, signal, (record) =>
						extra[index].push(record)
					);
					signal.throwIfAborted();
					tick();
					return start;
				}),
				spec.attempt ?? spec.seed,
				recoveryState,
				minimumTier,
				cacheOnly,
				spec.moveReplay?.views,
				guard,
				requestReviews(rec)
			)
		: [];
	// Preserve exact measurements while the dependent artwork is still pending.
	const chosenState =
		!spec.startFrom?.replacement &&
		rig.animations.find(
			(clip) =>
				clip.id === spec.startFrom?.clip &&
				clip.kind === 'state' &&
				clip.id !== DEFAULT_MOVE &&
				clip.cells === 1
		);
	const fittedClip = chosenState ? chosenState.id : DEFAULT_MOVE;
	const bodyCells = m.items.find((item) => item.id === rig.baseItem)?.layers[0]?.cells;
	const sourceFits =
		spec.startFrom && !chosenState
			? []
			: dirs.flatMap<{
					direction: DirectionName;
					hash: Sha256;
					keypoints: Keypoint[];
					record: JobRec;
					binding: 'rest' | 'active' | 'state';
				}>((direction, index) => {
					const start = startPoses[index];
					const record = extra[index][0];
					const hash = moveRequestReference(rec, spec, direction)?.image;
					if (!start || !record || starts.has(direction) || !hash) return [];
					// Use the new estimate for this Move only. The State still holds its historical observation.
					if (spec.startFrom?.views[direction]?.guideInvalidated) return [];
					const active = bodyCells?.[fittedClip]?.[direction]?.[0];
					const fit = { direction, hash, keypoints: start.keypoints, record };
					if (chosenState) return active === hash ? [{ ...fit, binding: 'state' }] : [];
					const [source] = standingItemJointSources(m, DEFAULT_MOVE, [direction]) ?? [];
					if (source?.hash === hash) return [{ ...fit, binding: 'rest' }];
					if (rig.rest?.[direction]?.registrationOnly && active === hash)
						return [{ ...fit, binding: 'active' }];
					return [];
				});
	const saveSourceFits = (record: StoredProject) => {
		for (const fit of sourceFits) applyStandingItemJoints(record, fittedClip, [fit], fit.binding);
		return record;
	};
	let remembered = false;
	let standingRecord = rec;
	if (sourceFits.length && !intent && !approval && !cacheOnly) {
		const projected = saveSourceFits(structuredClone(rec));
		if (moveFrames(projected.manifest, spec) === n) {
			const refreshLooks = registration && (await prepareRigSetupLooks(rec, projected));
			const saved = await db.update<StoredProject>('projects', projectId, (current) => {
				if (!current || moveRigVersion(current) !== version || sourceChanged(current))
					throw changedMoveCandidate();
				saveSourceFits(current);
				if (refreshLooks) refreshLooks(current);
				return current;
			});
			version = moveRigVersion(saved);
			candidateInput = moveCandidateInput(saved, spec.id);
			standingRecord = saved;
			remembered = true;
		}
	}
	const clips = await parallelGeneration(
		dirs.map((d, index) => (signal) => {
			if (spec.templateCredential) templatePurchases.set(signal, spec.templateCredential);
			return bodyClip(
				plan,
				d,
				signal,
				() => {
					signal.throwIfAborted();
					tick();
				},
				starts.get(d),
				startPoses[index]
			);
		}),
		spec.attempt ?? spec.seed,
		recoveryState,
		minimumTier,
		cacheOnly,
		spec.moveReplay?.views,
		guard,
		requestReviews(standingRecord)
	);

	onProgress({ step: 'save', done: 0, total: 1, recIds: [] });
	const fresh = (await db.get<StoredProject>('projects', projectId))!;
	if (!fresh || moveRigVersion(fresh) !== version || sourceChanged(fresh))
		throw new LocalizedError(
			'This character changed in another tab while the move was generating. Reopen it before trying again.',
			'create.errors.characterChangedAnotherTab'
		);
	if (sourceFits.length && !remembered) saveSourceFits(fresh);
	const fm = fresh.manifest,
		frig = fm.rig,
		baseIt = fm.items.find((i) => i.id === frig.baseItem)!;
	const old = frig.animations.find((a) => a.id === spec.id);
	const original = rec.manifest.rig.animations.find((animation) => animation.id === spec.id);
	const basePlayback = original && { loop: original.loop, moveLoop: original.moveLoop };
	const frameMs = defaultMs(spec.id);
	const skeletonPreset = moveTemplate(spec);
	const referenceCount =
		skeletonPreset?.frames ??
		(model === 'skeleton-v3' && authored
			? moveFrames(m, { action: spec.action, frames: spec.frames, poses: spec.poses })
			: n);
	const durationMs = referenceCount * frameMs;
	const anim: RigAnimation = {
		...old,
		id: spec.id,
		cells: n,
		loop: old?.loop ?? true,
		frames:
			old?.cells === n
				? old.frames
				: playlist(n, frameMs).map(({ cell }) => ({
						cell,
						ms: Math.round(((cell + 1) * durationMs) / n) - Math.round((cell * durationMs) / n)
					})),
		sources: { ...old?.sources }
	};
	if (dirs.length === genDirs(m).length) {
		if (skeletonPreset) {
			anim.source = {
				endpoint: routes.animateCharacter({ character_id: '' }).path,
				mode: skeletonPresetMode(spec.animation?.skeletonPreset),
				template_animation_id: skeletonPreset.template,
				...(spec.animation?.templatePrompt
					? { action_description: spec.animation.templatePrompt }
					: {})
			};
		} else if (anim.source?.mode === 'skeleton-v3' || anim.source?.mode === 'template')
			delete anim.source;
	}
	for (const d of affected) delete anim.sources![d];
	const keep = spec.measurementRecovery?.keep;
	let staged = !!spec.reviewBeforePublish;
	// Kept without poses: only the views whose frames lack measured joints; no frame's joints are invented, so those views
	// wait to be made again before items fit them, and every other view keeps its poses.
	const unposedDirs = spec.keepUnposed
		? clips.filter((c) => c.out.measured.some((k) => !hasAll(k))).map((c) => c.d)
		: [];
	const structural = clips.some((c) =>
		c.out.qa.fails.some((f) => !(unposedDirs.includes(c.d) && f === MISSING_JOINTS))
	);
	if (keep) {
		// Consent covers only the reviewed frames and checks, recomputed here from the cached render that was replayed.
		const kept = clips.map((c) => ({
			dir: c.d,
			rawHash: c.out.recs[0]?.requestHash ?? '',
			qa: c.out.qa,
			frames: c.out.frames
		}));
		if (kept.some((c) => c.qa.fails.length) || (await keptBodyHash(version, kept)) !== keep.qaHash)
			throw new LocalizedError(
				'These body frames or their quality checks changed since review. Nothing was saved and no request was made. Review them again.',
				'create.errors.bodyFramesTheirQuality'
			);
	} else if (spec.keepUnposed) {
		// The user kept these reviewed frames as they are; only their missing joints are accepted.
		if (structural) throw old ? replacementBodyQa() : newMoveBodyQa();
	} else if (
		!spec.reviewBeforePublish &&
		spec.dirs &&
		clips.some(({ out: { qa } }) => failsBodyGate(qa, model !== 'skeleton-v3'))
	) {
		// A structural failure (missing joints, a broken frame) cannot be kept; a view that misses only the numerical body
		// checks was paid for, so it goes to the staged review where Save or Discard is the user's free choice.
		if (structural) throw old ? replacementBodyQa() : newMoveBodyQa();
		staged = true;
	}
	const layer = baseIt.layers[0],
		cellMap: Partial<Record<DirectionName, (Sha256 | null)[]>> = {
			...baseIt.layers[0].cells?.[spec.id]
		};
	const skeletons = (fresh.skeletons ??= {}),
		warnings: string[] = [];
	const reviewBlobs = staged ? new Map<string, Blob>() : null;
	const writeCell = async (hash: Sha256, image: Img) => {
		if (reviewBlobs) reviewBlobs.set(hash.slice(7), await cellBlob(image));
		else await putCell(hash, image);
	};
	const provenanceStart = baseIt.provenance.length;
	clearMovePoseData(frig, skeletons, spec.id, dirs);
	for (const [index, c] of clips.entries()) {
		const produced = c.out.frames.map((_, i) => cellKey(spec.id, c.d, i) as CellKey);
		const sources = [...extra[index], ...(c.motion ? [c.motion] : [])];
		// Joint checks are receipts too: they follow the render and produce no cell. Repeated frames share one check.
		const checks = [
			...new Map([...(c.motionChecks ?? []), ...c.out.checks].map((r) => [r.id, r])).values()
		];
		const idx = [...sources, ...c.out.recs, ...checks].map(
			(r, j) =>
				baseIt.provenance.push(
					provOf(r, j >= sources.length && j < sources.length + c.out.recs.length ? produced : [])
				) - 1
		);
		const reference = moveRequestReference(rec, spec, c.d)!;
		const src: ClipSource = {
			route: model,
			reference: reference.image,
			...(spec.startFrom
				? {
						referenceKeypoints: startPoses[index]?.keypoints ?? spec.startFrom.views[c.d]!.keypoints
					}
				: spec.approvedStandingInputs?.[c.d]?.revisionId
					? { referenceKeypoints: reference.keypoints }
					: {}),
			keypoints: c.keypoints,
			motion:
				nativeTemplateMotion(spec) ??
				(model !== 'skeleton-v3'
					? `${model}:${spec.text?.trim() || spec.action || spec.id}`
					: moveTemplate(spec)
						? `managed-${skeletonPresetMode(spec.animation?.skeletonPreset)}:${moveTemplate(spec)!.template}`
						: spec.poses
							? IMPORTED_MOTION
							: authored
								? `authored:${spec.action}`
								: `pixminimax:${spec.text?.trim() || spec.action || spec.id}`),
			measured: c.out.measured.map((x) => x ?? []),
			...(c.out.processing ? { processing: c.out.processing } : {}),
			...(c.motionEcho ? { motionEcho: c.motionEcho } : {}),
			...(c.motionBridged ? { motionBridged: c.motionBridged } : {}),
			provenance: idx
		};
		const unposed = unposedDirs.includes(c.d);
		if (!unposed) anim.sources![c.d] = src;
		cellMap[c.d] = await Promise.all(
			c.out.frames.map(async (f, i) => {
				const h = await cellHash(f);
				await writeCell(h, f);
				const s = c.out.measured[i];
				if (s && !unposed) skeletons[cellKey(spec.id, c.d, i)] = fromApi(s, frig.cell);
				return h;
			})
		);
		warnings.push(...warn(`${spec.id}/${c.d}`, c.out.qa));
	}
	for (const d of frig.directions.filter((x) => x.mirrorOf)) {
		const src = clips.find((c) => c.d === d.mirrorOf);
		if (!src) continue;
		cellMap[d.id] = await Promise.all(
			src.out.frames.map(async (f, i) => {
				const im = flipH(f),
					h = await cellHash(im);
				await writeCell(h, im);
				const s = skeletons[cellKey(spec.id, src.d, i)];
				if (s) skeletons[cellKey(spec.id, d.id, i)] = flipSkeleton(s, frig.cell.w);
				return h;
			})
		);
	}
	if (!Object.keys(anim.sources!).length) delete anim.sources;
	// anchors for the new clip straight from the measured keypoints (no patch tracking: the clip is posed, not redrawn); an
	// unposed view (and its mirror) has no skeletons, so it gets no anchors
	for (const id of ANCHORS) {
		const pts = (d: DirectionName) =>
			Array.from({ length: n }, (_, i) => {
				const s = skeletons[cellKey(spec.id, d, i)];
				return s ? anchorsOf(s)[id] : undefined;
			});
		const track = ((frig.anchors ??= {})[id] ??= {});
		for (const d of frig.directions.filter((d) => affected.includes(d.id))) {
			const p = pts(d.id);
			if (p.every(Boolean)) (track[spec.id] ??= {})[d.id] = p as [number, number][];
		}
	}
	frig.animations = old
		? frig.animations.map((a) => (a === old ? anim : a))
		: [...frig.animations, anim];
	(layer.cells ??= {})[spec.id] = cellMap;
	// adding a clip changes baseHash; items made against the old base keep every old cell, so they move to the new hash
	const hashes = storedCellHashes(frig, layer.cells);
	const oldHash = frig.baseHash;
	frig.baseHash = await baseHashOf(frig, hashes);
	// Unchanged clips keep their hashes. Replaced clips lose item coverage in the publication transaction below.
	for (const it of fm.items) if (it.baseHash === oldHash) it.baseHash = frig.baseHash;
	const errs = validateRig(frig);
	if (!errs.length)
		errs.push(
			...validateRig(
				{
					...frig,
					animations: [anim],
					directions: frig.directions.filter((direction) => affected.includes(direction.id))
				},
				hashes
			)
		);
	if (errs.length)
		throw new LocalizedError(`rig not valid: ${errs.join('; ')}`, 'create.errors.rigValid', {
			errs: errs.join('; ')
		});
	const qa = (fresh.rigQa ?? {}) as { warnings?: string[]; clips?: Record<string, ClipQa> };
	const checks = Object.fromEntries(clips.map((clip) => [`${spec.id}/${clip.d}`, clip.out.qa]));
	if (reviewBlobs) {
		const candidate: MoveCandidate = {
			// A staged numbers-only result is body only, like every review: equipment is a separate priced choice after Save.
			spec: spec.reviewBeforePublish
				? spec
				: {
						...spec,
						items: [],
						itemReview: undefined,
						reviewedMoveItems: undefined,
						reviewBeforePublish: true
					},
			input: candidateInput,
			dirs,
			animation: anim,
			basePlayback,
			cells: cellMap,
			provenance: baseIt.provenance.slice(provenanceStart),
			provenanceStart,
			anchors: Object.fromEntries(
				Object.entries(frig.anchors ?? {}).flatMap(([id, track]) =>
					track?.[spec.id] ? [[id, { [spec.id]: track[spec.id] }]] : []
				)
			),
			skeletons: Object.fromEntries(
				Object.entries(skeletons).filter(([key]) => key.startsWith(`${spec.id}/`))
			),
			checks,
			warnings,
			...(intent
				? {
						moveRecovery: {
							id: intent.id,
							originalRigVersion: intent.rigVersion,
							specHash: receiptSpecHash!
						}
					}
				: {})
		};
		await db.updateCharacter<StoredProject>(
			projectId,
			reviewBlobs,
			(current) => {
				if (
					!current ||
					moveCandidateInput(current, spec.id) !== candidate.input ||
					sourceChanged(current)
				)
					throw new LocalizedError(
						'The character changed before the review was saved.',
						'moveSheet.checkpoint.changed'
					);
				if (spec.reviewRegeneration) currentMoveCandidate(current, spec.reviewRegeneration);
				else if (Object.hasOwn(current.moveReviews ?? {}, spec.id)) throw changedMoveCandidate();
				if (sourceFits.length && !remembered) saveSourceFits(current);
				candidate.input = moveCandidateInput(current, spec.id);
				current.moveReviews = { ...current.moveReviews, [spec.id]: candidate };
				return current;
			},
			moveCandidateBlobGuard(cellMap, reviewBlobs)
		);
		return candidate;
	}
	fresh.rigQa = {
		...qa,
		warnings: [
			...(qa.warnings ?? []).filter((w) => !affected.some((d) => w.startsWith(`${spec.id}/${d}:`))),
			...warnings
		],
		clips: { ...qa.clips, ...checks },
		...(setupRedoMoves(fresh).length || unposedDirs.length
			? {
					redo: redoAfterSave(setupRedoMoves(fresh), anim, drawnViews(frig, cellMap), unposedDirs)
				}
			: {})
	};
	// R6 P1-5: `fresh` was read before ~30 cell writes; graft only what this clip changed onto the CURRENT record in one
	// transaction, so an item accepted or an outfit autosaved meanwhile survives.
	const saveBody = (cur: StoredProject | undefined) => {
		if (!cur) throw new Error(`project ${projectId} vanished`);
		if (moveRigVersion(cur) !== version || sourceChanged(cur))
			throw new LocalizedError(
				'This character changed in another tab before the move could be saved. Reopen it before trying again.',
				'create.errors.characterChangedAnotherTab2'
			);
		clearMovePoseData(cur.manifest.rig, (cur.skeletons ??= {}), spec.id, dirs);
		const cb = cur.manifest.items.find((i) => i.id === frig.baseItem)!;
		if (old) invalidateMoveItems(cur.manifest, spec.id, dirs);
		// Export choices can change while artwork is being generated. The current record owns those choices.
		retainMoveChoices(frig, cur.manifest.rig);
		applyMoveLoop(
			anim,
			spec.animation?.loop,
			basePlayback,
			cur.manifest.rig.animations.find((animation) => animation.id === spec.id)
		);
		cur.manifest.rig = frig;
		cb.provenance = baseIt.provenance;
		cb.layers[0].cells = layer.cells;
		for (const it of cur.manifest.items) if (it.baseHash === oldHash) it.baseHash = frig.baseHash;
		cur.skeletons = { ...cur.skeletons, ...skeletons };
		cur.rigQa = fresh.rigQa;
		if (intent)
			cur.moveRecovery = {
				id: intent.id,
				originalRigVersion: intent.rigVersion,
				bodyRigVersion: moveRigVersion(cur),
				specHash: receiptSpecHash!
			};
		cur.savedAt = new Date().toISOString();
		return cur;
	};
	const kept =
		keep && spec.activityScope?.startsWith('paid:')
			? {
					key: keptMoveReceiptKey(spec.activityScope),
					record: {
						characterId: projectId,
						moveId: spec.id,
						reviewId: keep.qaHash
					} satisfies KeptMoveReceipt
				}
			: undefined;
	await db.update('projects', projectId, saveBody, [], kept && (() => kept));
}

const changedMoveCandidate = () =>
	new LocalizedError(
		'The character or move changed. Reopen the review before continuing.',
		'moveSheet.checkpoint.changed'
	);

function currentMoveCandidate(
	rec: StoredProject,
	reviewed: Pick<MoveSpec, 'id' | 'seed' | 'activityScope'>
) {
	const id = reviewed.id;
	const saved = Object.hasOwn(rec.moveReviews ?? {}, id) ? rec.moveReviews![id] : undefined;
	if (
		!saved ||
		saved.spec.activityScope !== reviewed.activityScope ||
		saved.spec.seed !== reviewed.seed
	)
		throw changedMoveCandidate();
	return saved;
}

export async function readMoveCandidateImages(candidate: MoveCandidate) {
	const images = new Map<string, Img>();
	const hashes = new Set(Object.values(candidate.cells).flatMap((cells) => cells ?? []));
	await Promise.all(
		[...hashes].map(async (hash) => {
			if (!hash) return;
			const blob = await db.getBlob(hash.slice(7));
			if (!blob)
				throw new LocalizedError(
					'The reviewed frames are no longer available.',
					'moveSheet.checkpoint.missingFrames'
				);
			images.set(hash, await decodePng(blob));
		})
	);
	return images;
}

function moveCandidateBlobGuard(cells: MoveCandidate['cells'], written: Map<string, Blob>) {
	return {
		keys: [...new Set(Object.values(cells).flat())].flatMap((hash) =>
			hash && !written.has(hash.slice(7)) ? [hash.slice(7)] : []
		),
		missing: () =>
			new LocalizedError(
				'The reviewed frames are no longer available.',
				'moveSheet.checkpoint.missingFrames'
			)
	};
}

export async function resolveMoveCandidate(
	projectId: string,
	reviewed: MoveCandidate,
	accept: boolean
) {
	const id = reviewed.spec.id;
	const verifyArtwork = (candidate: MoveCandidate) => {
		if (automationEnabled() && stableStringify(candidate.cells) !== stableStringify(reviewed.cells))
			throw changedMoveCandidate();
	};
	if (!accept) {
		await db.update<StoredProject>('projects', projectId, (current) => {
			if (!current) throw changedMoveCandidate();
			currentMoveCandidate(current, reviewed.spec);
			verifyArtwork(currentMoveCandidate(current, reviewed.spec));
			delete current.moveReviews![id];
			return current;
		});
		return;
	}
	const { rec, project } = await loadProject(projectId);
	const candidate = currentMoveCandidate(rec, reviewed.spec);
	verifyArtwork(candidate);
	if (!moveCandidateMatches(rec, candidate)) throw changedMoveCandidate();
	if (moveCandidateHasStructuralFailure(candidate))
		throw new LocalizedError(
			'This move needs fixes before it can be kept.',
			'moveSheet.checkpoint.hardFailure'
		);
	const version = moveRigVersion(rec);
	const rig = rec.manifest.rig;
	const oldHash = rig.baseHash;
	const base = rec.manifest.items.find((item) => item.id === rig.baseItem)!;
	const provenanceStart = base.provenance.length;
	const next = structuredClone(candidate.animation);
	for (const dir of candidate.dirs) {
		const source = next.sources?.[dir];
		if (source)
			source.provenance = source.provenance?.map(
				(index) => index - candidate.provenanceStart + provenanceStart
			);
	}
	if (candidate.spec.replace)
		rig.animations = rig.animations.map((move) => (move.id === id ? next : move));
	else rig.animations.push(next);
	clearMovePoseData(rig, (rec.skeletons ??= {}), id, candidate.dirs);
	for (const [anchor, track] of Object.entries(candidate.anchors ?? {}))
		if (track?.[id])
			((rig.anchors ??= {})[anchor as keyof NonNullable<Rig['anchors']>] ??= {})[id] = track[id];
	base.provenance.push(...candidate.provenance);
	(base.layers[0].cells ??= {})[id] = candidate.cells;
	for (const [hash, image] of await readMoveCandidateImages(candidate))
		project.images.set(hash, image);
	rig.baseHash = await baseHashOf(rig, storedCellHashes(rig, base.layers[0].cells));
	const split = await splitBase(project, id);
	deriveMaterials(project);
	const blobs = new Map<string, Blob>();
	for (const [hash, image] of split.images) blobs.set(hash.slice(7), await cellBlob(image));
	const affected = affectedMoveDirections(rig, candidate.dirs);
	await db.updateCharacter<StoredProject>(
		projectId,
		blobs,
		(current) => {
			if (
				!current ||
				moveRigVersion(current) !== version ||
				current.manifest.rig.baseHash !== oldHash
			)
				throw changedMoveCandidate();
			if (!moveCandidateMatches(current, currentMoveCandidate(current, reviewed.spec)))
				throw changedMoveCandidate();
			verifyArtwork(currentMoveCandidate(current, reviewed.spec));
			const manifest = current.manifest;
			const currentBase = manifest.items.find((item) => item.id === rig.baseItem)!;
			if (currentBase.provenance.length !== provenanceStart) throw changedMoveCandidate();
			clearMovePoseData(manifest.rig, (current.skeletons ??= {}), id, candidate.dirs);
			if (candidate.spec.replace) invalidateMoveItems(manifest, id, candidate.dirs);
			retainMoveChoices(rig, manifest.rig);
			applyMoveLoop(
				next,
				candidate.spec.animation?.loop,
				candidate.basePlayback,
				manifest.rig.animations.find((animation) => animation.id === id)
			);
			manifest.rig = rig;
			if (candidate.moveRecovery)
				current.moveRecovery = {
					...candidate.moveRecovery,
					bodyRigVersion: moveRigVersion(current)
				};
			Object.assign(currentBase, {
				provenance: base.provenance,
				layers: base.layers,
				regions: base.regions,
				materials: base.materials
			});
			manifest.materials = [
				...manifest.materials.filter((material) => material.owner !== base.id),
				...rec.manifest.materials.filter((material) => material.owner === base.id)
			];
			for (const item of manifest.items)
				if (item.baseHash === oldHash) item.baseHash = rig.baseHash;
			Object.assign(current.skeletons, candidate.skeletons);
			const qa = (current.rigQa ?? {}) as { warnings?: string[]; clips?: Record<string, ClipQa> };
			current.rigQa = {
				...qa,
				warnings: [
					...(qa.warnings ?? []).filter(
						(warning) => !affected.some((dir) => warning.startsWith(`${id}/${dir}:`))
					),
					...candidate.warnings
				],
				clips: { ...qa.clips, ...candidate.checks },
				...(setupRedoMoves(current).length
					? {
							redo: redoAfterSave(
								setupRedoMoves(current),
								next,
								drawnViews(rig, base.layers[0].cells?.[id])
							)
						}
					: {})
			};
			delete current.moveReviews![id];
			current.savedAt = new Date().toISOString();
			return current;
		},
		moveCandidateBlobGuard(base.layers[0].cells?.[id] ?? {}, blobs)
	);
	return moveCandidateInput(rec, id);
}

/** Copy a loaded (fixture) project into IndexedDB as an editable rig project, so items can be generated for it. */
/** One copy per body: saveCopy returns an existing copy, with its edits, instead of saving another. */
export const savedCopyId = (m: Manifest) => `rig-${m.rig.baseHash.slice(7, 19)}`;

export async function saveCopy(
	p: { manifest: Manifest; images: Map<string, Img> },
	name: string,
	standingSource?: string,
	/** The copied character's ID: one that rides itself rides itself as a copy too. */
	from?: string
): Promise<string> {
	const m: Manifest = structuredClone(p.manifest);
	m.name = name;
	const id = savedCopyId(m);
	delete m.exportId;
	if (from && m.rig.mount?.character === from) m.rig.mount = { character: id };
	if (await db.get('projects', id)) return id;
	const images = new Map(p.images);
	// The bundled demo explicitly supplies its standing source; imported characters never guess a move by name.
	if (standingSource && !m.rig.animations.some((a) => a.id === DEFAULT_MOVE)) {
		const source = m.rig.animations.find((a) => a.id === standingSource);
		if (!source)
			throw new LocalizedError(
				'The demo standing reference is missing.',
				'create.errors.demoStandingReferenceMissing'
			);
		for (const item of m.items) {
			// Equipment covers the standing move exactly where it covers the source frame.
			if (item.coverage)
				item.coverage.push(
					...m.rig.directions
						.filter(
							(dir) => !dir.mirrorOf && item.coverage!.includes(`${standingSource}/${dir.id}/0`)
						)
						.map((dir) => `${DEFAULT_MOVE}/${dir.id}/0` as const)
				);
			for (const layer of item.layers) {
				(layer.cells ??= {})[DEFAULT_MOVE] = {};
				for (const dir of m.rig.directions) {
					const image = cellImg(p, layer, standingSource, dir.id, 0);
					if (!image && item.id === m.rig.baseItem)
						throw new LocalizedError(
							`The demo has no standing body facing ${dir.id}.`,
							'create.errors.demoStandingBodyFacing',
							{ id: dir.id }
						);
					const hash = image ? await cellHash(image) : null;
					layer.cells[DEFAULT_MOVE][dir.id] = [hash];
					if (image && hash) images.set(hash, image);
				}
			}
		}
		m.rig.animations.unshift({ id: DEFAULT_MOVE, cells: 1, loop: true, frames: playlist(1, 100) });
		const hashes: Record<string, Sha256> = {},
			base = m.items.find((i) => i.id === m.rig.baseItem)!;
		for (const key of cellKeys(m.rig)) {
			const [anim, dir, frame] = key.split('/'),
				image = cellImg(
					{ manifest: m, images },
					base.layers[0],
					anim,
					dir as DirectionName,
					+frame
				);
			if (image) hashes[key] = await cellHash(image);
		}
		const oldHash = m.rig.baseHash;
		m.rig.baseHash = await baseHashOf(m.rig, hashes);
		for (const item of m.items) if (item.baseHash === oldHash) item.baseHash = m.rig.baseHash;
	}
	const blobs = new Map<string, Blob>();
	for (const [h, im] of images)
		blobs.set(
			h.slice(7),
			new Blob([(await encodePngBytes(im)) as Uint8Array<ArrayBuffer>], { type: 'image/png' })
		);
	try {
		await db.putCharacter(
			id,
			{
				id,
				savedAt: new Date().toISOString(),
				manifest: m,
				skeletons: {},
				rigQa: { warnings: [], pivotFrom: '', tracks: [] },
				origin: 'studio'
			} satisfies StoredProject,
			blobs
		);
	} catch (error) {
		if (!(await db.get('projects', id))) throw error;
	}
	return id;
}
