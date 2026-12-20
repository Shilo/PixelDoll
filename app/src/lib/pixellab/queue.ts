// One job queue for every PixelLab call (architecture §9).
// Ledger rule: a record is persisted before submit, its background_job_ids right after, result PNGs the moment a job completes.
// A record with job ids is never resubmitted; reload resumes polling. A paid POST without a clear "rejected" answer (network
// error, 500/502/504, timeout) is marked lost, never resent: the server may have created and charged the job.
// Cross-tab: only the tab holding the Web Lock "pixeldoll-queue" submits/polls (leader). Other tabs (followers) mirror the
// ledger: every save posts the record id on a same-origin BroadcastChannel and the other tabs read just that record (full
// re-read every 30 s as a fallback). The leader adopts records a follower wrote, dropping duplicates of its own requests.
// Only a leader marks orphaned `submitting` records lost, so another live tab's in-flight jobs are never touched.
// Credentials stay in the connected tab. BroadcastChannel is origin-wide (including sibling Pages sites), so it carries
// only ledger notifications and a credential-free forget signal; keys are never broadcast or accepted from messages.
import {
	api as realApi,
	ApiError,
	type ErrorKind,
	jobErrorCode,
	jobFailureText,
	isNetwork,
	isPolicy,
	hasJobEvidence,
	noAnimationJobsStarted,
	paidRequestRejected
} from './client.ts';
import {
	jobIdsOf,
	jobImages,
	type Balance,
	type Job,
	type Req,
	type SubmitResponse,
	type Usage
} from './routes.ts';
import { endpointLimit, planCapacity, requestedSlots } from './capacity.ts';
import { PLAN_JOB_LIMITS, planRestriction, requestTier } from './plans.ts';
import { sha256, stableStringify } from '../image/hash.ts';
import { base64ToBytes, bytesToBase64, pngSize } from '../image/png.ts';
import { encodePngBytes } from '../image/pngraw.ts';
import * as db from '../store/db.ts';
import type { StoredProject } from '../store/project.ts';
import {
	ITEM_STANDING_REVIEW_CHANGED,
	ITEM_STANDING_REVIEW_KEY,
	ItemStandingChangedError,
	matchesStandingReview,
	sameStandingReview,
	STANDING_REVIEW_CHANGED,
	type RequestStandingReview
} from '../rig/standing-review.ts';
import {
	activityRequest,
	beginActivityCall,
	finishActivityCall,
	requestCost,
	restoreActivityRequest,
	usageOf,
	type ActivityContext,
	type PaidEstimate
} from './activity.ts';

import { workspaceCopy } from '../store/workspace-mode.ts';
import { LocalizedError, message, type Message } from '../message.ts';
import {
	cancelTabHandoff,
	clearTabHandoff,
	grantTabHandoff,
	isTabHandoffRequest,
	publishTabHandoff,
	tabHandoffGrant
} from './tab-handoff.ts';

const BODY_FRAME_REVIEW_CHANGED = 'The selected starting frame changed. Nothing was sent.';
const BODY_FRAME_REVIEW_KEY = 'moveSheet.startFrom.changed';

export type RecState =
	'queued' | 'submitting' | 'running' | 'done' | 'failed' | 'canceled' | 'lost';
export interface Result {
	label: string;
	sha: string;
	w?: number;
	h?: number;
}
export interface SubJob {
	id: string; // background_job_id
	characterId?: string;
	status: string; // remote status word
	done: boolean;
	remoteDone?: boolean; // completed remotely, downloads may still be pending
	usage?: Usage | null;
	progress?: number;
	queuePosition?: number;
	eta?: number;
	lastPoll?: number;
	tries?: number; // failed result downloads (backoff, give up after MAX_TRIES)
	unsaved?: number; // valid results this device failed to save in a row: retried with backoff, never given up
	pendingUrls?: { label: string; url: string }[];
	results: Result[];
	error?: string;
	policy?: boolean;
	failedAtProvider?: true;
	errorCode?: number;
}
export interface SubmitCredential {
	readonly salt: string;
	readonly digest: string;
}

export interface JobRec {
	id: string;
	label: string;
	/** The row title users read in Activity, localized when shown; `label` stays the English text for the ledger and reports. */
	title?: Message;
	tag?: string;
	activityScope?: string;
	paidEstimate?: PaidEstimate;
	method: Req['method'];
	endpoint: string;
	params: unknown; // request body; images replaced by {$blob: sha256}; never the key
	inputs: string[]; // input blob hashes
	requestHash: string;
	/** Pre-submit ownership for new State purchases and their quoted measurements. */
	submitCredential?: SubmitCredential;
	/** Standing inputs reviewed for this request, independent of HTTP/cache identity. */
	standingReview?: RequestStandingReview;
	/** An unfinished purchase belongs to the explicit approval for this activity. */
	boundActivity?: true;
	state: RecState;
	attempts: number;
	requestStarted?: boolean; // persisted immediately before transport; false means preparation never reached a request
	nextAt: number;
	waitingForCapacity?: boolean;
	minimumTier?: number;
	waitingForPlan?: string;
	createdAt: number;
	submittedAt?: number;
	finishedAt?: number;
	response?: unknown; // submit response, long strings stripped
	jobs: SubJob[];
	error?: string;
	/** The class of the last API error (client.ts classify): Activity says what a refusal means without reading its text. */
	errorKind?: ErrorKind;
	estimateRecovery?: { id: string; retryOf?: string }; // explicit, persisted measurement-only retry; original unknown record is retained
	autoCanceledAttempts?: number[]; // known automatic pre-submit cancellation; only a distinct explicit attempt may reopen
	gens: number; // reported charges only; with costUnknown they are a known part, never the whole cost
	usd: number;
	paidRefusal?: true; // provider response proves this automated POST did not start paid work
	costUnknown?: true; // settled without a usage report for every job: the cost is unknown, never $0
	saving?: true; // snapshot only: finished in this tab, its result is still being stored (shown in progress, no Stop)
}

/** The request may have reached PixelLab, so a POST may already be charged. */
export const wasRequested = (r: JobRec) =>
	r.attempts > 0 && r.requestStarted !== false && !/nothing was sent/i.test(r.error ?? '');

export const canReuseActivity = (
	record: Pick<JobRec, 'state' | 'activityScope' | 'boundActivity'>,
	activityScope?: string,
	bound = false
) =>
	record.state === 'done' ||
	record.activityScope === activityScope ||
	(!record.boundActivity && !bound);

const isManagedState = (record: JobRec) =>
	record.method === 'POST' && record.endpoint === '/create-character-state';
const submitDigest = (salt: string, key: string) => sha256(`pixeldoll:submit:${salt}:${key}`);
export async function captureSubmitCredential(key: string): Promise<SubmitCredential> {
	const salt = crypto.randomUUID();
	return { salt, digest: await submitDigest(salt, key) };
}

export function managedStateSubmitChildId(record: JobRec): string | undefined {
	if (!isManagedState(record) || record.jobs.length !== 1) return undefined;
	const submit = record.response as SubmitResponse | null | undefined;
	const parentId = (record.params as { character_id?: unknown } | null)?.character_id;
	const childId = submit?.character_id;
	if (
		!submit?.background_job_id ||
		submit.background_job_id !== record.jobs[0].id ||
		typeof childId !== 'string' ||
		!/^\S+$/.test(childId) ||
		childId === parentId
	)
		return undefined;
	return childId;
}

const UNREADABLE =
	'This saved request could not be read. It was not resent; its result and cost are unknown.';
/** A stored row the queue can show, or undefined when it is not a record at all. Older or damaged rows never stop the app
 *  from opening: a record whose jobs or results cannot be read becomes terminal and unreadable (lost: it may have been
 *  charged), so it is listed but never polled, downloaded or resent. */
export function readableRecord(raw: unknown): JobRec | undefined {
	if (!raw || typeof raw !== 'object' || typeof (raw as { id?: unknown }).id !== 'string')
		return undefined;
	const r = raw as JobRec;
	const subJob = (s: unknown): s is SubJob => !!s && typeof s === 'object';
	// Readers sort and open each result by its label and hash, so a damaged entry makes the whole record unreadable.
	const result = (x: unknown): x is Result =>
		!!x &&
		typeof x === 'object' &&
		typeof (x as Result).label === 'string' &&
		typeof (x as Result).sha === 'string';
	if (
		Array.isArray(r.jobs) &&
		r.jobs.every((s) => subJob(s) && Array.isArray(s.results) && s.results.every(result)) &&
		typeof r.createdAt === 'number'
	)
		return r;
	const unreadable: JobRec = {
		...r,
		state: 'lost',
		createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0,
		jobs: (Array.isArray(r.jobs) ? r.jobs : [])
			.filter(subJob)
			// Results that are still whole stay listed, so what was saved can be found again; nothing is resent.
			.map((s) => ({
				...s,
				done: true,
				results: Array.isArray(s.results) ? s.results.filter(result) : []
			})),
		error: UNREADABLE,
		costUnknown: true
	};
	repaired.add(unreadable);
	return unreadable;
}
/** Records readableRecord rebuilt from a damaged row: load stores them once, so every reader of the store sees them lost. */
const repaired = new WeakSet<JobRec>();

export function queueErrorParts(record: JobRec): (Message | string)[] {
	const raw = record.error;
	if (!raw) return [];
	if (raw === UNREADABLE) return [message('activity.error.unreadable')];
	const failed = record.jobs.filter((job) => job.error);
	if (failed.length && raw === failed.map((job) => job.error).join(' | '))
		return failed.map((job) => {
			const error = job.error!;
			if (job.failedAtProvider) return error;
			if (job.done && job.status === 'lost') return message('activity.error.jobMissing');
			if (job.done && job.status === 'failed') {
				const malformed =
					/^PixelLab sent a malformed result \(([\s\S]*)\); the cost may be spent$/.exec(error);
				if (malformed) return message('activity.error.malformed', { error: malformed[1] });
				const urls = job.pendingUrls?.map(({ url }) => url).join(' ');
				const suffix = `. Download manually: ${urls}`;
				const prefix = `result download failed ${job.tries}x: `;
				if (urls && job.tries && error.startsWith(prefix) && error.endsWith(suffix))
					return message('activity.error.download', {
						count: job.tries,
						error: error.slice(prefix.length, -suffix.length),
						urls
					});
			}
			return error;
		});
	if (record.state === 'lost') {
		if (
			raw ===
			'page closed during submit; the job may have run (check pixellab.ai). Not resubmitted.'
		)
			return [message('activity.error.closedDuringSubmit')];
		const evidence =
			/^PixelLab returned job evidence with an error \(([\s\S]*)\)\. The request may have run and been charged; not resent\.$/.exec(
				raw
			);
		if (evidence) return [message('activity.error.jobEvidence', { error: evidence[1] })];
		const unclear =
			/^no clear answer from PixelLab \(([\s\S]*)\)\. The job may have run and been charged \(check pixellab\.ai\); not resent\.$/.exec(
				raw
			);
		if (unclear) return [message('activity.error.unclearAnswer', { error: unclear[1] })];
	}
	if (record.state === 'failed' && record.requestStarted === false) {
		if (raw === 'page closed before request preparation finished; nothing was sent.')
			return [message('activity.error.closedBeforeSend')];
		if (raw === STANDING_REVIEW_CHANGED) return [message('moveSheet.checkpoint.changed')];
		if (raw === BODY_FRAME_REVIEW_CHANGED) return [message(BODY_FRAME_REVIEW_KEY)];
		if (raw === ITEM_STANDING_REVIEW_CHANGED) return [message(ITEM_STANDING_REVIEW_KEY)];
		if (raw === 'request could not be saved; nothing was sent')
			return [message('activity.error.notSaved')];
		const missing = /^input image (\S+) missing from storage; nothing was sent$/.exec(raw);
		if (missing && record.inputs.some((hash) => hash.slice(0, 12) === missing[1]))
			return [message('activity.error.missingInput', { hash: missing[1] })];
	}
	if (record.state === 'canceled') {
		if (raw === 'Request stopped before sending. No API request was made.')
			return [message('activity.error.stoppedBeforeSend')];
		const duplicate = /^duplicate of (\S+) \(sent from two tabs\)$/.exec(raw);
		if (duplicate) return [message('activity.error.duplicate', { id: duplicate[1] })];
	}
	return [raw];
}

export type Role = 'solo' | 'leader' | 'follower';
/** Stop a local runner after yielding, leaving its paid requests for the next owner. */
export const queueOwnershipYield = Symbol('queue ownership yielded');
export interface QueueSnapshot {
	jobs: JobRec[];
	role: Role;
	recovering: boolean;
	recoveryFailed: boolean;
	paused: null | 'auth' | 'credits' | 'offline' | 'storage'; // offline (B15): browser offline or a request got no answer; storage: the ledger could not be read or saved; nothing is sent
	concurrency: number;
	current: number;
	capacityPlan: string | null;
	capacityRetryAt: number;
	sessionGens: number;
	sessionUsd: number;
	sessionUnknown: number; // calls settled this session whose cost PixelLab did not report
	counts: Record<'pending' | 'running' | 'failed' | 'done', number>;
}

export interface Deps {
	api: <T>(
		key: string,
		method: string,
		path: string,
		body?: unknown,
		signal?: AbortSignal,
		context?: ActivityContext
	) => Promise<T>;
	put: (key: string, rec: JobRec) => Promise<void>;
	claimEstimate: (
		rec: JobRec,
		chooseExisting: (records: JobRec[]) => JobRec | undefined,
		projectAdmission?: db.JobProjectAdmission<JobRec>
	) => Promise<JobRec>;
	get: (key: string) => Promise<JobRec | undefined>;
	getStandingProject: (id: string) => Promise<StoredProject | undefined>;
	/** Atomic read-modify-write of one record: `next` sees the stored record and returns the record to write, or undefined to
	 * leave it untouched. Resolves with the record stored afterward. `next` must be synchronous. */
	transition: (
		key: string,
		next: (stored: JobRec | undefined) => JobRec | undefined
	) => Promise<JobRec | undefined>;
	del: (key: string) => Promise<unknown>;
	all: () => Promise<JobRec[]>;
	putBlob: (bytes: Uint8Array) => Promise<string>;
	getBlob: (sha: string) => Promise<Blob | undefined>;
	fetchBytes: (url: string, context?: ActivityContext) => Promise<Uint8Array>;
	now: () => number;
	locks: Pick<LockManager, 'request'> | null; // Web Locks (null = single tab)
	channel: string; // cross-tab BroadcastChannel; self-tests use their own so they never signal the live app's tabs
	lockName: string;
	recordTag?: string; // a separate queue owns only this tag; Studio excludes the research queue
	online: () => boolean; // navigator.onLine
}

const POLL_MS = 5000,
	SYNC_MS = 1500,
	ASK_MS = 500,
	FULL_SYNC_MS = 30_000,
	MAX_TRIES = 10,
	MAX_PX = 2048,
	LOCK = 'pixeldoll-queue';
export const studioQueueLock = LOCK;
export const MOTION_LAB_TAG = 'motion-lab-2026-10-28';
export const ITEM_TRIAL_TAG = 'item-trials-2026-11-06';
const LOST_AFTER_MS = 120_000;
const PROBE_MS = 15_000;

export const live = (r?: JobRec) =>
	!!r && (r.state === 'queued' || r.state === 'submitting' || r.state === 'running');
const seededOf = (r: JobRec) => typeof (r.params as { seed?: unknown } | null)?.seed === 'number';
type CapacityState = Pick<
	QueueSnapshot,
	'concurrency' | 'current' | 'capacityPlan' | 'capacityRetryAt'
>;
type Msg = {
	forget?: boolean;
	keyReady?: boolean;
	keyNeeded?: boolean;
	handoff?: boolean;
	editHandoff?: unknown;
	rec?: string;
	sync?: boolean;
	capacity?: CapacityState;
	capacitySync?: boolean;
	/** A follower asks the leader, which owns the submitted jobs and their credential, to stop this record. */
	stop?: string;
	/** The follower's id for the answer to its stop. */
	stopReply?: string;
	/** The leader's answer: whether the stop was confirmed and saved. */
	stopped?: { reply: string; ok: boolean };
};
/** How long a follower waits for the leading tab to answer a stop before saying it could not be confirmed. */
const STOP_REPLY_MS = 15_000;

export const backoff = (attempt: number, rnd = Math.random()) =>
	Math.min(60_000, 2000 * 2 ** Math.max(0, attempt - 1)) * (0.5 + 0.5 * rnd);

const strip = (v: unknown): unknown =>
	typeof v === 'string' && v.length > 300
		? `<${v.length} chars>`
		: Array.isArray(v)
			? v.map(strip)
			: v && typeof v === 'object'
				? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x)]))
				: v;

const isB64 = (v: unknown): v is { type: 'base64'; base64: string } =>
	!!v &&
	typeof v === 'object' &&
	(v as { type?: unknown }).type === 'base64' &&
	typeof (v as { base64?: unknown }).base64 === 'string';

async function mapDeep(
	v: unknown,
	fn: (o: Record<string, unknown>) => Promise<unknown> | undefined
): Promise<unknown> {
	if (Array.isArray(v)) return Promise.all(v.map((x) => mapDeep(x, fn)));
	if (!v || typeof v !== 'object') return v;
	const r = fn(v as Record<string, unknown>);
	if (r) return r;
	// Visit every key before awaiting any, like arrays: fn then runs synchronously in depth-first request order.
	const entries = Object.entries(v),
		values = await Promise.all(entries.map(([, x]) => mapDeep(x, fn)));
	const out: Record<string, unknown> = {};
	entries.forEach(([k], i) => (out[k] = values[i]));
	return out;
}

/** The same canonical request identity used by enqueue, without writing blobs during recovery preflight. */
export async function requestIdentity(
	req: Req,
	putBlob: (bytes: Uint8Array) => Promise<string> = sha256
) {
	const inputs: string[] = [];
	const params = await mapDeep(req.body ?? null, (o) => {
		if (!isB64(o)) return undefined;
		// Reserve the slot now, in request order: images hash concurrently, and completion order would vary.
		const slot = inputs.push('') - 1;
		return (async () => {
			const sha = await putBlob(base64ToBytes(o.base64));
			inputs[slot] = sha;
			return { ...o, base64: undefined, $blob: sha };
		})();
	});
	const requestHash = await sha256(
		stableStringify({ method: req.method, endpoint: req.path, params })
	);
	return { params, inputs, requestHash };
}

export interface EstimateRetryIntent {
	id: string;
	recordIds: readonly string[];
}
/** Unknown measurements require a new explicit reviewed intent; accepted background jobs are never cloned. */
export function retryableEstimate(r: JobRec): boolean {
	return (
		r.method === 'POST' &&
		r.endpoint === '/estimate-skeleton' &&
		!r.jobs.length &&
		!hasJobEvidence(r.response) &&
		(r.state === 'lost' || (r.state === 'canceled' && !!r.autoCanceledAttempts?.length))
	);
}

/** An automatically canceled record that never left the browser; a later flow attempt may reopen it. */
export function reopenableCancellation(record: JobRec): boolean {
	return (
		record.state === 'canceled' &&
		record.requestStarted !== true &&
		record.submittedAt == null &&
		!record.jobs.length &&
		!!record.autoCanceledAttempts?.length
	);
}

export function canReopenQueuedCancellation(record: JobRec, attempt?: number): boolean {
	return (
		reopenableCancellation(record) &&
		attempt !== undefined &&
		Number.isSafeInteger(attempt) &&
		!record.autoCanceledAttempts!.includes(attempt)
	);
}

const queuedWithoutJobs = (record: JobRec) => record.state === 'queued' && !record.jobs.length;
/** An explicit Stop may also replace an automatic cancel of the same unsent row: it must never be reopened later. */
const unsentForExplicitStop = (record: JobRec) =>
	queuedWithoutJobs(record) ||
	(record.state === 'canceled' && !record.jobs.length && !!record.autoCanceledAttempts);

/** setInterval that keeps ticking in background tabs (worker-driven); plain setInterval where Worker is missing (node). */
let ticker: Worker | null | undefined;
const ticks = new Map<number, () => void>();
let nextTick = 0;
function every(ms: number, fn: () => void): () => void {
	if (ticker === undefined) {
		try {
			ticker = new Worker(new URL('./ticker.worker.ts', import.meta.url), { type: 'module' });
			ticker.onmessage = (e: MessageEvent<number>) => ticks.get(e.data)?.();
		} catch {
			ticker = null;
		}
	}
	if (!ticker) {
		const t = setInterval(fn, ms);
		return () => clearInterval(t);
	}
	const id = ++nextTick,
		w = ticker;
	ticks.set(id, fn);
	w.postMessage({ id, ms });
	return () => {
		ticks.delete(id);
		w.postMessage({ id });
	};
}

/** A valid PixelLab result this device could not save: a storage fault to retry, never a malformed or failed job. */
class ResultNotStored extends Error {
	constructor(label: string, cause: unknown) {
		super(`${label}: could not be saved on this device (${(cause as Error)?.message ?? cause})`, {
			cause
		});
	}
}

const paidScopes = new Map<
	string,
	{
		approved: () => boolean;
		verify?: () => Promise<boolean>;
		estimate?: PaidEstimate;
		postCount: number;
		submissionsStopped: boolean;
		reused: boolean;
	}
>();

function paidPostScope(method: JobRec['method'], scope?: string) {
	return method === 'POST' && scope?.startsWith('paid:') ? scope : undefined;
}

let postAdmission: (() => Promise<void> | undefined) | undefined;
/** Waits before a POST is admitted when it returns a promise, which rejects to refuse. The Studio uses it to warn once per visit in a browser that erases
 *  its storage (studio/storageRisk.svelte.ts). It runs before reuse checks, so a held request cannot race a duplicate. */
export function setPostAdmission(admit: (() => Promise<void> | undefined) | undefined) {
	postAdmission = admit;
}

/** Automation approvals live in the current renderer. Restoring a ledger can poll its jobs but cannot buy more work. */
export function authorizePaidScope(
	scope: string,
	approved: () => boolean,
	verify?: () => Promise<boolean>,
	estimate?: PaidEstimate
) {
	if (!scope.startsWith('paid:') || paidScopes.has(scope))
		throw new Error('This spending approval is unavailable.');
	const approval = {
		approved: (): boolean => !approval.submissionsStopped && approved(),
		verify,
		estimate,
		postCount: 0,
		submissionsStopped: false,
		reused: false
	};
	paidScopes.set(scope, approval);
	return (): {
		postInvoked: boolean;
		postCount: number;
		canceledBeforeSubmit?: true;
		remainingSubmissionsStopped?: true;
	} => {
		if (paidScopes.get(scope) === approval) paidScopes.delete(scope);
		return {
			postInvoked: approval.postCount > 0,
			postCount: approval.postCount,
			...(approval.submissionsStopped &&
				(approval.postCount
					? { remainingSubmissionsStopped: true as const }
					: { canceledBeforeSubmit: true as const }))
		};
	};
}

/** The scheduler checks this fence in the same turn in which it starts counting a POST. */
export function stopPaidScopeSubmissions(scope: string) {
	const approval = paidScopes.get(scope);
	if (!approval) return 'inactive';
	if (!approval.postCount && approval.reused) return 'reused';
	approval.submissionsStopped = true;
	return approval.postCount ? 'remaining' : 'canceled';
}

export class Queue {
	private recs = new Map<string, JobRec>();
	private persisting = new Set<string>(); // first ledger write must commit before the scheduler may send
	private busy = new Set<string>(); // rec ids / subjob ids with an op in flight
	private listeners = new Set<(s: QueueSnapshot) => void>();
	private timer: (() => void) | null = null;
	private ticking = false;
	/** Finished jobs whose valid results could not be saved yet, by job id (see poll). */
	private held = new Map<string, Job>();
	/** Records whose latest save failed: saved again until it lands, so a settled result is never only in memory. */
	private writes = new Map<
		string,
		{ started: number; pending: number; failed: boolean; retry: boolean }
	>();
	private recordRetryAt = 0;
	/** A finished record as stored: one whose save is pending or failed is returned only once its outcome is stored. */
	private stored(r: JobRec) {
		return !live(r) && this.unsaved(r.id) ? this.settled(r.id) : Promise.resolve(r);
	}
	/** Paid results only this tab holds (an unsaved record or a held job): it keeps leading until they are saved. */
	private holdsUnsaved() {
		return this.writes.size > 0 || this.held.size > 0;
	}
	/** Whether this tab's latest version of a record is not stored yet: a write is pending, or the latest one failed. */
	private unsaved(id: string) {
		return this.writes.has(id);
	}
	/** Runs one write of a record: only the latest write decides whether the record is stored, so an earlier write that
	 *  lands after a later one started never makes the later outcome look stored. Only a plain save is retried when it
	 *  fails: a conditional one (pre-submit, cancel) keeps its own recovery, which a blind retry would bypass. */
	private async write<T>(id: string, run: () => Promise<T>, retried = true): Promise<T> {
		const entry = this.writes.get(id) ?? { started: 0, pending: 0, failed: false, retry: true };
		this.writes.set(id, entry);
		const revision = ++entry.started;
		entry.pending++;
		let ok = false;
		try {
			const out = await run();
			ok = true;
			return out;
		} finally {
			entry.pending--;
			// A failed conditional write (a cancel) stays unresolved, so nothing settles or cleans it up, but it is never
			// retried blindly: its own Try again, or the stored row another tab writes, resolves it.
			if (revision === entry.started) {
				entry.failed = !ok;
				entry.retry = retried;
			}
			if (!entry.pending && !entry.failed && this.writes.get(id) === entry) this.writes.delete(id);
		}
	}
	/** Followers' stops waiting for the leading tab's answer, by reply id. */
	private stopReplies = new Map<string, (ok: boolean) => void>();
	// Explicit stops of records this tab is sending: the last check before the request leaves sends none of them.
	private userStops = new Set<string>();
	/** While this tab starts leading and reads its records again. */
	private reloading: Promise<void> | null = null;
	private recoveringLedger: ReadonlyMap<string, JobRec> | null = null;
	private connectedFollowerWaiting = false;
	private savedWorkNeedsKey = false;
	private stopping = new Map<string, Promise<void>>();
	private ledgerVersion = 0;
	private recoveryFailed = false;
	// Order of the latest storage outcomes (reads and writes apart): the storage notice lifts only once a later read and a
	// later write have both succeeded, never because a tick returned without touching storage.
	private storageSeq = 0;
	private readOk = 0;
	private readBad = 0;
	private writeOk = 0;
	private writeBad = 0;
	// Results are blobs: a small record save can succeed while a large blob save still fails (quota), so blobs count apart.
	private blobOk = 0;
	private blobBad = 0;
	private storageProbeAt = 0;
	private disconnected = false;
	private capacityProbe: object | null = null;
	private capacityRead: Promise<void> | null = null;
	private capacityKnown = false;
	private accountBalance: Balance | null = null;
	private throttled = false;
	private capacityFailures = 0;
	private capacitySuccesses = 0;
	private capacityCheckedAt = -Infinity;
	private detectCapacity = false;
	private deps: Deps;
	private readonly atomicEstimateStore: boolean;
	private follower: (() => void) | null = null;
	private release: (() => void) | null = null;
	private connection: AbortController | null = null;
	private connectedOnce = false;
	private keyRevision = 0; // includes Forget/reconnect with the same value; never persisted
	private submitMatches = new WeakMap<SubmitCredential, boolean>();
	private submitScopes = new Map<
		string,
		{ signals: Map<AbortSignal, number | undefined>; unscoped: boolean }
	>(); // ephemeral consumers; never persisted
	private merged = 0;
	private probeAt = 0;
	private chan: BroadcastChannel | null = null;
	private activityInspection = new Map<string, Promise<void>>();
	role: Role = 'solo';
	readonly tabId = globalThis.crypto?.randomUUID?.();
	key = '';
	/** The app's own check that nothing in this tab is mid-generation; an idle leader hands the jobs to a tab that asks. */
	canYield: () => boolean = () => true;
	canYieldToConnected: () => boolean = () => true;
	private wantsLead = false;
	private asking: (() => void) | null = null;
	paused: QueueSnapshot['paused'] = null;
	concurrency: number = PLAN_JOB_LIMITS.unknown;
	current: number = PLAN_JOB_LIMITS.unknown;
	capacityPlan: string | null = null;
	capacityRetryAt = 0;
	sessionGens = 0;
	sessionUsd = 0;
	sessionUnknown = 0;

	constructor(deps: Partial<Deps> = {}) {
		// Injected storage must supply its own claim rather than mixing its records with IndexedDB.
		this.atomicEstimateStore = !!deps.claimEstimate || (!deps.put && !deps.all);
		this.deps = {
			api: realApi,
			put: (k, r) => db.put('jobs', k, r),
			claimEstimate: (r, choose, projectAdmission) => db.claimJob(r, choose, projectAdmission),
			get: (k) => db.get<JobRec>('jobs', k),
			getStandingProject: (id) => db.get<StoredProject>('projects', id),
			transition: async (k, next) => {
				let stored: JobRec | undefined;
				const unchanged = new Error('unchanged');
				try {
					return await db.update<JobRec>('jobs', k, (current) => {
						stored = current;
						const out = next(current);
						if (!out) throw unchanged; // aborts the transaction without writing
						return out;
					});
				} catch (e) {
					if (e === unchanged) return stored;
					throw e;
				}
			},
			del: (k) => db.del('jobs', k),
			all: () => db.all<JobRec>('jobs'),
			putBlob: (b) => db.putBlob(b),
			getBlob: db.getBlob,
			fetchBytes: async (url, context) => {
				const id = beginActivityCall('GET', url, undefined, context, 'download');
				let status: number | null = null;
				try {
					const r = await fetch(url, { credentials: 'omit', cache: 'no-store' }); // storage CDN: no auth header, ever
					status = r.status;
					if (!r.ok) throw new Error(`GET ${url} -> ${r.status}`);
					const bytes = new Uint8Array(await r.arrayBuffer());
					finishActivityCall(id, status, true);
					return bytes;
				} catch (e) {
					finishActivityCall(id, status, false);
					throw e;
				}
			},
			now: Date.now,
			locks: workspaceCopy ? null : (globalThis.navigator?.locks ?? null),
			channel: LOCK,
			lockName: LOCK,
			online: () => globalThis.navigator?.onLine ?? true,
			...deps
		};
		if (!deps.transition && (deps.put || deps.get)) {
			// An injected store without its own transaction (self-tests, unit fakes): read then write the same store.
			const { put: write } = this.deps;
			this.deps.transition = async (k, next) => {
				const stored = deps.get
						? await deps.get(k)
						: (await deps.all?.())?.find((record) => record.id === k),
					out = next(stored);
				if (!out) return stored;
				await write(k, out);
				return out;
			};
		}
		const track =
			<A extends unknown[], R>(op: (...args: A) => Promise<R>, kind: 'read' | 'write' | 'blob') =>
			async (...args: A): Promise<R> => {
				try {
					const out = await op(...args);
					if (kind === 'write') this.writeOk = ++this.storageSeq;
					else if (kind === 'blob') this.blobOk = ++this.storageSeq;
					else this.readOk = ++this.storageSeq;
					return out;
				} catch (e) {
					if (kind === 'write') this.writeBad = ++this.storageSeq;
					else if (kind === 'blob') this.blobBad = ++this.storageSeq;
					else this.readBad = ++this.storageSeq;
					this.storageFailed();
					throw e;
				}
			};
		this.deps.put = track(this.deps.put, 'write');
		this.deps.transition = track(this.deps.transition, 'write');
		this.deps.putBlob = track(this.deps.putBlob, 'blob');
		this.deps.all = track(this.deps.all, 'read');
		this.deps.get = track(this.deps.get, 'read');
		this.deps.getStandingProject = track(this.deps.getStandingProject, 'read');
		const { all, get } = this.deps;
		const owns = (r: JobRec) => this.ownsRecord(r);
		// Every stored row is read through readableRecord: one damaged row must never stop the queue.
		this.deps.all = async () =>
			(await all()).flatMap((row) => readableRecord(row) ?? []).filter(owns);
		this.deps.get = async (id) => {
			const r = readableRecord(await get(id));
			return r && owns(r) ? r : undefined;
		};
	}
	private ownsRecord(r: Pick<JobRec, 'tag'>) {
		return this.deps.recordTag === undefined
			? r.tag !== MOTION_LAB_TAG && r.tag !== ITEM_TRIAL_TAG
			: r.tag === this.deps.recordTag;
	}

	// ---- store contract (Svelte `$queue`) ----
	subscribe(fn: (s: QueueSnapshot) => void) {
		this.listeners.add(fn);
		fn(this.snapshot());
		return () => this.listeners.delete(fn);
	}
	snapshot(): QueueSnapshot {
		const jobs = [...(this.recoveringLedger ?? this.recs).values()]
			.sort((a, b) => a.createdAt - b.createdAt)
			.map(({ submitCredential: _, ...r }) => ({
				...r,
				// A result counts once it is stored: until then every reader sees the request still in progress, so no
				// dependent step advances on a result that reload and other tabs would not see. A stop or failure shows at once.
				...(r.state === 'done' && this.unsaved(r.id)
					? { state: 'running' as const, saving: true as const }
					: {}),
				jobs: r.jobs.map((s) => ({ ...s, results: [...s.results] }))
			}));
		const counts = { pending: 0, running: 0, failed: 0, done: 0 };
		for (const r of jobs) {
			if (r.state === 'queued') counts.pending++;
			else if (r.state === 'submitting' || r.state === 'running') counts.running++;
			else if (r.state === 'done') counts.done++;
			else if (r.state === 'failed' || r.state === 'lost') counts.failed++;
		}
		return {
			jobs,
			role: this.role,
			recovering: !!this.reloading,
			recoveryFailed: this.recoveryFailed,
			paused: this.paused,
			concurrency: this.concurrency,
			current: this.current,
			capacityPlan: this.capacityPlan,
			capacityRetryAt: this.capacityRetryAt,
			sessionGens: this.sessionGens,
			sessionUsd: this.sessionUsd,
			sessionUnknown: this.sessionUnknown,
			counts
		};
	}
	private emit() {
		const s = this.snapshot();
		for (const l of this.listeners) l(s);
		if (this.role === 'leader')
			this.chan?.postMessage({
				keyNeeded: this.savedWorkNeedsKey && !this.key,
				capacity: {
					concurrency: this.concurrency,
					current: this.current,
					capacityPlan: this.capacityPlan,
					capacityRetryAt: this.capacityRetryAt
				}
			} satisfies Msg);
	}
	private async save(r: JobRec) {
		// Tracked from before writing: a waiter must never take a settled record that is not stored yet (another notice can
		// emit while the write is pending or failing).
		await this.write(r.id, () => this.deps.put(r.id, r));
		this.chan?.postMessage({ rec: r.id } satisfies Msg); // other tabs read just this record
		this.emit();
		this.requestLeadership();
	}
	/** Write `r` only while the stored record still passes `allowed` (or is absent); a loser gets the stored record instead. */
	private async saveIf(r: JobRec, allowed: (stored: JobRec) => boolean): Promise<JobRec | null> {
		const record = structuredClone(r);
		let blocked: JobRec | null = null;
		await this.write(
			r.id,
			() =>
				this.deps.transition(r.id, (stored) => {
					if (!stored || !this.ownsRecord(stored) || allowed(stored)) return record;
					blocked = stored;
					return undefined;
				}),
			false
		);
		if (blocked) return blocked;
		this.chan?.postMessage({ rec: r.id } satisfies Msg);
		this.emit();
		this.requestLeadership();
		return null;
	}
	/** Resolves with the record once it is finished (done, failed, canceled or lost). */
	settled(id: string, signal?: AbortSignal): Promise<JobRec> {
		return this.waitForStoredRecord(id, (record) => !live(record), signal);
	}

	private waitForStoredRecord(
		id: string,
		ready: (record: JobRec) => boolean,
		signal?: AbortSignal
	): Promise<JobRec> {
		return new Promise((res, reject) => {
			signal?.throwIfAborted();
			let done = false;
			const abort = () => {
				done = true;
				un();
				reject(signal?.reason);
			};
			const un = this.subscribe((s) => {
				const r = s.jobs.find((j) => j.id === id);
				// Only a stored outcome counts: a dependent step never advances on a result that reload would not see.
				if (!done && r && !this.unsaved(id) && ready(r)) {
					done = true;
					signal?.removeEventListener('abort', abort);
					res(r);
					queueMicrotask(() => un());
				}
			});
			if (!done) signal?.addEventListener('abort', abort, { once: true });
		});
	}

	// ---- lifecycle ----
	/** Become the leader if no other tab is, else mirror the ledger until the leader's tab closes. */
	async connect() {
		this.connectedOnce = true;
		this.disconnect();
		const connection = new AbortController(),
			{ signal } = connection;
		this.connection = connection;
		this.disconnected = false;
		const locks = this.deps.locks;
		if (!locks) {
			await this.load();
			if (!signal.aborted) this.start();
			return;
		}
		this.role = 'follower';
		this.recoveryFailed = false;
		if (typeof BroadcastChannel !== 'undefined') {
			this.chan = new BroadcastChannel(this.deps.channel);
			this.chan.onmessage = (e: MessageEvent<Msg>) => {
				if (signal.aborted) return;
				const m = e.data ?? {};
				if (m.forget === true) this.setKey('', false);
				if (m.stopped && typeof m.stopped.reply === 'string')
					this.stopReplies.get(m.stopped.reply)?.(m.stopped.ok === true);
				if (typeof m.stop === 'string' && (this.role === 'leader' || this.reloading)) {
					const { stop, stopReply } = m;
					const respond = async () => {
						await this.reloading;
						if (signal.aborted || this.role !== 'leader') return false;
						// Confirm only a stop of a record this tab knows: one it has not read yet could still be sent later.
						if (!this.recs.has(stop)) await this.pull(stop);
						if (signal.aborted || this.role !== 'leader' || !this.recs.has(stop)) return false;
						await this.cancel(stop);
						return true;
					};
					void respond()
						.catch((error: unknown) => {
							console.error('queue stop', error);
							return false;
						})
						.then((ok) => {
							if (!signal.aborted && typeof stopReply === 'string')
								this.chan?.postMessage({ stopped: { reply: stopReply, ok } } satisfies Msg);
						});
				}
				if (m.keyReady === true && !this.key && (this.role === 'leader' || this.reloading)) {
					if (this.canYieldForKey()) {
						this.stepBack();
						return;
					}
					this.connectedFollowerWaiting = true;
				}
				if (this.reloading) return;
				// Another tab has a click waiting: step back (rejoin as follower) when nothing here is in flight.
				if (
					m.handoff === true &&
					this.role === 'leader' &&
					this.release &&
					!this.stopping.size &&
					!this.busy.size &&
					!this.holdsUnsaved() &&
					this.idle() &&
					this.canYield()
				)
					this.stepBack();
				if (
					isTabHandoffRequest(m.editHandoff) &&
					m.editHandoff.owner === this.tabId &&
					m.editHandoff.requester !== this.tabId &&
					this.deps.lockName === studioQueueLock &&
					this.role === 'leader' &&
					this.release &&
					!this.stopping.size &&
					!this.busy.size &&
					this.idle() &&
					this.canYield() &&
					grantTabHandoff(this.deps.lockName, m.editHandoff)
				)
					this.stepBack();
				if (typeof m.rec === 'string') void this.pull(m.rec);
				if (m.sync && this.role === 'follower') void this.sync();
				if (m.capacity && this.role === 'follower') {
					// Only the published capacity fields; a message never sets the key, role or records.
					const { concurrency, current, capacityPlan, capacityRetryAt } = m.capacity;
					if (Number.isFinite(concurrency)) this.concurrency = concurrency;
					if (Number.isFinite(current)) this.current = current;
					if (capacityPlan === null || typeof capacityPlan === 'string')
						this.capacityPlan = capacityPlan;
					if (Number.isFinite(capacityRetryAt)) this.capacityRetryAt = capacityRetryAt;
					this.emit();
					this.requestLeadership(m.keyNeeded === true);
				}
				if (m.capacitySync && this.role === 'leader') this.emit();
			};
		}
		// A replaced connection's recovery still owns its lock until the read settles. Sync after its cleanup.
		if (this.reloading)
			await this.reloading.catch((error: unknown) =>
				console.error('abandoned queue recovery', error)
			);
		if (signal.aborted) return;
		await this.sync(); // the UI has the ledger at once, whoever leads
		if (signal.aborted) return;
		const hold = () =>
			new Promise<void>((res) => {
				if (signal.aborted) return res();
				this.release = res;
				signal.addEventListener('abort', () => res(), { once: true });
			});
		let got: boolean;
		try {
			got = await new Promise<boolean>((res, reject) => {
				void locks
					.request(this.deps.lockName, { ifAvailable: true }, async (lock) => {
						const take = !!lock && !signal.aborted && this.acceptTabHandoff();
						if (!take) return res(false);
						await this.lead(connection);
						res(true);
						if (!signal.aborted) return hold();
					})
					.catch(reject);
			});
		} catch (e) {
			if (signal.aborted) return;
			throw e;
		}
		if (signal.aborted) return;
		if (got) return;
		this.chan?.postMessage({ capacitySync: true } satisfies Msg);
		this.follower = every(this.chan ? FULL_SYNC_MS : SYNC_MS, () => void this.sync());
		this.emit();
		const waitForLock = async () => {
			while (!signal.aborted) {
				let skipped = false;
				await locks.request(this.deps.lockName, { signal }, async () => {
					if (signal.aborted) return;
					if (!this.acceptTabHandoff()) {
						skipped = true;
						return;
					}
					await this.lead(connection);
					if (!signal.aborted) return hold();
				});
				if (!skipped || signal.aborted) return;
				// Release the lock before rejoining behind the requested tab. If it disappeared, the grant expires.
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
		};
		void waitForLock().catch((e) => {
			if (!signal.aborted) this.failRecovery(e);
		});
		this.requestLeadership();
	}
	private acceptTabHandoff(): boolean {
		if (this.deps.lockName !== studioQueueLock || !this.chan || !this.tabId) return true;
		const grant = tabHandoffGrant(this.deps.lockName);
		if (!grant) return true;
		if (grant.requester !== this.tabId) return false;
		clearTabHandoff(this.deps.lockName, grant.id);
		return true;
	}
	requestEditHandoff(owner: string, id: string): boolean {
		if (!this.canRequestEditHandoff || !this.chan || !this.tabId) return false;
		const editHandoff = { owner, requester: this.tabId, id };
		if (!publishTabHandoff(this.deps.lockName, editHandoff)) return false;
		this.chan.postMessage({ editHandoff } satisfies Msg);
		return true;
	}
	get canRequestEditHandoff(): boolean {
		return (
			this.role === 'follower' &&
			!this.reloading &&
			!this.recoveryFailed &&
			!!this.chan &&
			this.deps.lockName === studioQueueLock
		);
	}
	cancelEditHandoff(id: string): void {
		cancelTabHandoff(this.deps.lockName, id);
	}
	private async lead(connection: AbortController) {
		if (connection.signal.aborted) return;
		this.follower?.();
		this.follower = null;
		this.requestHandoff(false);
		this.ledgerVersion++;
		this.capacityCheckedAt = -Infinity;
		this.capacityKnown = false;
		// An explicit Stop of ours still waiting for its Try again survives the reload over a stored automatic cancel; a Try
		// again pressed meanwhile waits for the reload (see retryCancelSave).
		const stops = [...this.recs.values()].filter(
			(r) => this.writes.get(r.id)?.failed && r.state === 'canceled' && !r.autoCanceledAttempts
		);
		// Keep review forms mounted with the last complete ledger while the lock holder reloads.
		const previous = this.recs;
		this.recs = new Map();
		this.recoveringLedger = previous;
		const reloading = (async () => {
			await this.load(false);
			for (const mine of stops) {
				const stored = this.recs.get(mine.id);
				if (stored && this.keepsExplicitStop(mine, stored)) this.recs.set(mine.id, mine);
			}
		})();
		this.reloading = reloading;
		this.emit();
		try {
			await reloading;
		} catch (error) {
			if (this.reloading === reloading) this.recs = previous;
			throw error;
		} finally {
			if (this.reloading === reloading) {
				this.reloading = null;
				this.recoveringLedger = null;
			}
		}
		if (!connection.signal.aborted) {
			this.role = 'leader';
			this.emit();
			this.start();
		}
	}
	/** Stop driving jobs and release/cancel this connection's lock; paid requests are never resent. */
	disconnect() {
		this.connection?.abort();
		this.connection = null;
		this.ledgerVersion++;
		this.disconnected = true;
		this.connectedFollowerWaiting = false;
		this.savedWorkNeedsKey = false;
		this.stop();
		this.follower?.();
		this.follower = null;
		this.release?.();
		this.release = null;
		this.chan?.close();
		this.chan = null;
	}
	/** Follower: replace the mirror with the stored ledger. */
	async sync() {
		const version = this.ledgerVersion;
		const before = this.recs;
		const records = await this.deps.all();
		if (version !== this.ledgerVersion || this.reloading) return;
		this.recs = new Map(
			records.map((r) => {
				const mine = before.get(r.id);
				return [r.id, mine && this.keepsExplicitStop(mine, r) ? mine : r];
			})
		);
		// The stored row is authoritative, except an explicit Stop of ours still waiting for its Try again.
		for (const [id, entry] of this.writes)
			if (!entry.pending && this.recs.get(id) !== before.get(id)) this.writes.delete(id);
		this.emit();
		if (this.follower) this.requestLeadership();
	}
	/** Inspect mirrored/persisted submissions without making requests or eagerly decoding every saved input. */
	async inspectActivity(ids: string[], activityScope?: string): Promise<void> {
		const selected = new Set(ids);
		for (const rec of this.recs.values()) {
			if (
				(selected.has(rec.id) || (activityScope && rec.activityScope === activityScope)) &&
				wasRequested(rec)
			)
				await this.restoreActivity(rec);
		}
	}
	/** This tab's explicit Stop failed to save and the stored row is only an automatic cancel: keep the Stop (and its failed
	 *  write) so its Try again can replace the cancel, which could otherwise be reopened later. */
	private keepsExplicitStop(mine: JobRec | undefined, stored: JobRec) {
		const entry = this.writes.get(stored.id);
		return (
			!!mine &&
			!!entry?.failed &&
			!entry.pending &&
			mine.state === 'canceled' &&
			!mine.autoCanceledAttempts &&
			stored.state === 'canceled' &&
			!!stored.autoCanceledAttempts
		);
	}
	/** One record another tab saved: a follower mirrors it, the leader adopts it. */
	private async pull(id: string) {
		const version = this.ledgerVersion;
		const r = await this.deps.get(id);
		if (!r || version !== this.ledgerVersion || this.reloading) return;
		if (this.role === 'follower') {
			if (this.keepsExplicitStop(this.recs.get(id), r)) return;
			this.recs.set(id, r);
			if (!this.writes.get(id)?.pending) this.writes.delete(id); // the stored row is authoritative
			this.emit();
			this.requestLeadership();
		} else if (this.role === 'leader' && this.adopt(r)) this.emit();
	}
	/** Leader: full re-read fallback (a missed channel message). */
	private async merge() {
		const version = this.ledgerVersion;
		const records = await this.deps.all();
		if (version !== this.ledgerVersion) return;
		let changed = false;
		for (const r of records) changed = this.adopt(r) || changed;
		if (changed) this.emit();
	}
	/** Leader: adopt a record another tab enqueued (unless it repeats a live or cached request of mine: R6 P1-1), or its cancel
	 * of a still-queued record. */
	private adopt(r: JobRec): boolean {
		const mine = this.recs.get(r.id);
		if (!mine) {
			const dup =
				r.state === 'queued' &&
				[...this.recs.values()].find(
					(x) =>
						x.requestHash === r.requestHash &&
						(live(x) ||
							(x.state === 'done' && (seededOf(x) || x.endpoint === '/estimate-skeleton')))
				);
			this.recs.set(r.id, r);
			if (this.pollSubmitted(r)) {
				void this.save(r).catch((e) => console.error('queue', e));
				return true;
			}
			if (dup) {
				this.strengthenPlan(dup, r);
				Object.assign(r, {
					state: 'canceled',
					error: `duplicate of ${dup.id} (sent from two tabs)`,
					finishedAt: this.deps.now()
				});
				void this.save(r).catch((e) => console.error('queue', e));
			}
			return true;
		}
		// The stored row settles a conditional write this tab failed to save (a Stop another tab saved meanwhile).
		const entry = this.writes.get(r.id);
		if (
			entry?.failed &&
			!entry.pending &&
			!live(r) &&
			r.state === mine.state &&
			// A stored explicit Stop settles any local cancel; a stored automatic cancel settles only a local automatic one
			// (it could be reopened later, which an explicit Stop never is).
			(!r.autoCanceledAttempts || !!mine.autoCanceledAttempts)
		) {
			this.recs.set(r.id, r);
			this.writes.delete(r.id);
			return true;
		}
		if (mine.state === 'queued' && r.state === 'canceled' && !this.busy.has(r.id)) {
			this.recs.set(r.id, r);
			return true;
		}
		return r.state === 'queued' && this.strengthenPlan(mine, r);
	}
	/** A follower can strengthen eligibility, but must never replace the leader's transport state or payload. */
	private strengthenPlan(mine: JobRec, incoming: JobRec): boolean {
		const minimum = requestTier(incoming);
		if (
			mine.state !== 'queued' ||
			mine.requestHash !== incoming.requestHash ||
			minimum <= (mine.minimumTier ?? 0)
		)
			return false;
		mine.minimumTier = minimum;
		void this.persistTier(mine.id, minimum).catch((e) => console.error('queue', e));
		return true;
	}
	private async persistTier(id: string, minimumTier: number) {
		let changed = false;
		await this.deps.transition(id, (stored) => {
			if (!stored || stored.state !== 'queued' || minimumTier <= (stored.minimumTier ?? 0))
				return undefined;
			changed = true;
			return { ...stored, minimumTier };
		});
		if (changed) this.chan?.postMessage({ rec: id } satisfies Msg);
	}
	/** Submitted jobs only poll: a record that already has a remote job is never sent again. */
	private pollSubmitted(r: JobRec): boolean {
		if ((r.state !== 'queued' && r.state !== 'submitting') || !r.jobs.length) return false;
		r.state = 'running';
		r.waitingForPlan = undefined;
		r.waitingForCapacity = false;
		return true;
	}
	async load(notify = true) {
		for (const r of await this.deps.all()) {
			if (repaired.has(r) || this.pollSubmitted(r)) await this.deps.put(r.id, r);
			// Crashed between "submitting" and saving the job id: the server may have it. Never auto-resubmit.
			if (r.state === 'submitting') {
				r.state = r.requestStarted === false ? 'failed' : 'lost';
				r.error =
					r.requestStarted === false
						? 'page closed before request preparation finished; nothing was sent.'
						: 'page closed during submit; the job may have run (check pixellab.ai). Not resubmitted.';
				// Its cost is unknown; an earlier session spent it, so this session's totals stay unchanged.
				if (r.state === 'lost') r.costUnknown = true;
				await this.deps.put(r.id, r);
			}
			this.recs.set(r.id, r);
		}
		for (const r of this.recs.values())
			if (r.state === 'queued' && r.waitingForCapacity) {
				this.capacityRetryAt = Math.max(this.capacityRetryAt, r.nextAt);
				this.throttled = true;
			}
		// Reattach known remote jobs before polling, so reported usage belongs to their original paid submission.
		if (this.deps.api === realApi)
			for (const r of [...this.recs.values()]
				.filter((r) => wasRequested(r))
				.sort((a, b) => a.createdAt - b.createdAt)
				.slice(-200))
				await this.restoreActivity(r);
		if (notify) this.emit();
	}
	private async restoreActivity(r: JobRec) {
		const pending = this.activityInspection.get(r.id);
		if (pending) await pending;
		const task = this.restoreActivityRecord(r);
		this.activityInspection.set(r.id, task);
		try {
			await task;
		} finally {
			if (this.activityInspection.get(r.id) === task) this.activityInspection.delete(r.id);
		}
	}
	private async restoreActivityRecord(r: JobRec) {
		const existing = activityRequest(r.id);
		if (existing && !existing.restored) return;
		let body = existing ? existing.body : r.params;
		let bodyUnavailable = existing?.bodyUnavailable ?? false;
		if (!existing)
			try {
				body = await mapDeep(r.params, (o) =>
					typeof o.$blob === 'string'
						? (async () => {
								const blob = await this.deps.getBlob(o.$blob as string);
								if (!blob) throw new Error('stored input unavailable');
								const { $blob: _, ...rest } = o;
								return { ...rest, base64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())) };
							})()
						: undefined
				);
			} catch {
				bodyUnavailable = true;
			}
		// A sync may have supplied newer remote usage while the original PNG was being read.
		const current = this.recs.get(r.id) ?? r;
		// The live client records this request next. Only restore interrupted submissions after load marks them lost.
		if (current.state === 'submitting') return;
		if (!wasRequested(current)) return;
		restoreActivityRequest({
			queueId: current.id,
			queueTag: current.tag,
			activityScope: current.activityScope,
			label: current.label,
			method: current.method,
			endpoint: current.endpoint,
			body,
			bodyUnavailable,
			startedAt: current.submittedAt ?? current.createdAt,
			state: current.jobs.length || current.state === 'done' ? 'completed' : 'failed',
			jobs: current.jobs,
			usage: (current.response as { usage?: unknown } | undefined)?.usage
		});
	}
	start() {
		this.timer ??= every(1000, () =>
			this.tick().catch((e) => {
				// The ledger could not be read or saved: say so in Activity until storage is proven again.
				console.error('queue', e);
				this.storageFailed();
			})
		);
	}
	/** A storage read or write failed: hold sending and say so in Activity until storage is proven again. */
	private storageFailed() {
		if (this.paused) return;
		this.paused = 'storage';
		this.emit();
	}
	stop() {
		this.timer?.();
		this.timer = null;
	}
	/** Forget stops connected tabs without sharing credentials. A new key belongs only to this tab. */
	setKey(key: string, notifyForget = true) {
		this.keyRevision++;
		if (key !== this.key) {
			this.submitMatches = new WeakMap();
			// First connection happens AFTER ledger restore for memory-only keys. Keep that restored cooldown.
			if (key && this.key) {
				this.capacityRetryAt = 0;
				this.throttled = false;
				this.capacityFailures = 0;
			}
			this.concurrency = PLAN_JOB_LIMITS.unknown;
			this.current = this.throttled ? 1 : PLAN_JOB_LIMITS.unknown;
			this.accountBalance = null;
			this.capacityPlan = null;
			this.capacityCheckedAt = -Infinity;
			this.capacityKnown = false;
			this.capacityRead = null; // an old credential's read must not block the new one
			this.capacityProbe = null;
			this.capacitySuccesses = 0;
		}
		this.detectCapacity = !!key;
		this.key = key;
		this.connectedFollowerWaiting = false;
		if (!key && notifyForget) this.chan?.postMessage({ forget: true } satisfies Msg);
		if (key && this.paused === 'auth') this.paused = null;
		this.emit();
		if (key && this.role === 'follower')
			this.chan?.postMessage({ capacitySync: true } satisfies Msg);
		this.requestLeadership();
	}
	private requestLeadership(keyNeeded = false) {
		if (this.recoveryFailed) return;
		if (this.role === 'follower' && this.key && (keyNeeded || [...this.recs.values()].some(live)))
			this.chan?.postMessage({ keyReady: true } satisfies Msg);
		if (this.role === 'follower' && this.wantsLead)
			this.chan?.postMessage({ handoff: true } satisfies Msg);
	}
	private canYieldForKey(): boolean {
		return (
			!this.reloading &&
			this.role === 'leader' &&
			!!this.release &&
			!this.key &&
			!this.stopping.size &&
			!this.busy.size &&
			!this.holdsUnsaved() &&
			this.canYieldToConnected()
		);
	}
	/** Saved Studio work can need a key before it has a ledger row. Ask without sending any work or credential data. */
	setSavedWorkNeedsKey(needed: boolean) {
		if (this.savedWorkNeedsKey === needed) return;
		this.savedWorkNeedsKey = needed;
		if (needed && !this.key && this.role === 'leader') this.emit();
	}
	/** A follower with a waiting click asks the leader to hand over now, then every ASK_MS until it leads: a busy leader
	 *  can turn idle without any queue update. */
	requestHandoff(want = true) {
		this.wantsLead = want;
		this.asking?.();
		this.asking = want ? every(ASK_MS, () => this.requestLeadership()) : null;
		this.requestLeadership();
	}
	/** Leader to follower before the lock changes hands, so nothing new starts here in between; rejoin the lock queue. */
	private stepBack() {
		this.role = 'follower';
		this.emit();
		const reconnect = this.connect();
		const connection = this.connection;
		void reconnect.catch((error: unknown) => {
			if (this.connection === connection && !connection?.signal.aborted) this.failRecovery(error);
		});
	}
	private failRecovery(error: unknown) {
		this.recoveryFailed = true;
		this.paused = 'storage';
		this.emit();
		console.error('queue lock', error);
	}
	resume() {
		this.paused = null;
		this.emit();
	}
	/** Free account reads can update the published ceiling, never erase a busy-account cooldown. */
	setBalance(balance: Balance, key: string) {
		if (key !== this.key) return;
		const { limit, plan } = planCapacity(balance);
		this.accountBalance = balance;
		this.concurrency = limit;
		this.current = this.throttled ? Math.min(this.current, limit) : limit;
		this.capacityPlan = plan;
		this.capacityKnown = true;
		this.capacityCheckedAt = this.deps.now();
		this.emit();
	}
	/** Why the account's known plan can never run this request (null when it can, or while the plan is unknown). Optional
	 *  fallbacks check it before enqueueing, since the queue holds restricted work until the plan changes. */
	planBlocks(req: Req, minimumTier = 0): string | null {
		return planRestriction(this.accountBalance, {
			method: req.method,
			endpoint: req.path,
			params: req.body ?? null,
			minimumTier
		});
	}

	private activeSlots() {
		return [...this.recs.values()].reduce(
			(n, r) =>
				n +
				(r.submitCredential && this.submitMatches.get(r.submitCredential) === false
					? 0
					: r.state === 'submitting'
						? requestedSlots(r.endpoint, r.params)
						: r.state === 'running'
							? r.jobs.filter((s) => !s.done && !s.remoteDone).length
							: 0),
			0
		);
	}

	private async refreshCapacity() {
		const key = this.key,
			revision = this.keyRevision;
		this.capacityCheckedAt = this.deps.now(); // failure uses the fallback and is not hammered every second
		try {
			const balance = await this.deps.api<Balance>(key, 'GET', '/balance', undefined, undefined, {
				label: 'Check account concurrency',
				background: true
			});
			if (revision === this.keyRevision) this.setBalance(balance, key);
		} catch (e) {
			if (revision !== this.keyRevision || key !== this.key) return;
			this.capacityKnown = true; // retain the last ceiling (or fallback) when an account read fails
			if (e instanceof ApiError && e.kind === 'auth') this.paused = 'auth';
		}
	}

	private planWait(r: JobRec): string | null {
		if (this.detectCapacity && requestTier(r) > 0) {
			if (this.capacityRead) return 'Checking PixelLab plan before starting this workflow…';
			if (!this.accountBalance)
				return 'Waiting to verify your PixelLab plan. Retrying automatically…';
		}
		return planRestriction(this.accountBalance, r);
	}

	private async matchesSubmitCredential(binding: SubmitCredential, key: string) {
		if (!key || typeof binding?.salt !== 'string' || typeof binding.digest !== 'string')
			return false;
		const matches = this.submitMatches;
		const cached = matches.get(binding);
		if (cached !== undefined && key === this.key) return cached;
		const same = (await submitDigest(binding.salt, key)) === binding.digest;
		if (key === this.key) matches.set(binding, same);
		return same;
	}

	private async standingReviewMatches(binding: RequestStandingReview): Promise<boolean> {
		if (!binding || typeof binding.projectId !== 'string') return false;
		const project = await this.deps.getStandingProject(binding.projectId);
		return matchesStandingReview(project, binding);
	}

	private standingReviewFailure(review: RequestStandingReview | undefined) {
		return {
			state: 'failed' as const,
			requestStarted: false,
			finishedAt: this.deps.now(),
			waitingForPlan: undefined,
			waitingForCapacity: false,
			submittedAt: undefined,
			error:
				review?.kind === 'equipment'
					? ITEM_STANDING_REVIEW_CHANGED
					: review?.kind === 'body-frame'
						? BODY_FRAME_REVIEW_CHANGED
						: STANDING_REVIEW_CHANGED,
			errorKind: undefined
		};
	}

	get credentialRevision() {
		return this.keyRevision;
	}

	async canResumeBoundSubmission(id: string): Promise<boolean> {
		const record = this.recs.get(id);
		if (record?.state !== 'queued') return true;
		const key = this.key;
		return (
			!!record.submitCredential &&
			(await this.matchesSubmitCredential(record.submitCredential, key)) &&
			key === this.key
		);
	}

	private async hasPreparedInputs(): Promise<boolean> {
		// A broken stored request should fail locally without even an account lookup.
		const connection = this.connection;
		const key = this.key;
		const revision = this.keyRevision;
		let prepared = false;
		for (const r of this.recs.values())
			if (r.state === 'queued' && !this.persisting.has(r.id) && !this.busy.has(r.id)) {
				if (
					r.submitCredential !== undefined &&
					!(await this.matchesSubmitCredential(r.submitCredential, key))
				)
					continue;
				const standingMatches =
					r.standingReview === undefined || (await this.standingReviewMatches(r.standingReview));
				const blobs = standingMatches
					? await Promise.all(r.inputs.map((sha) => this.deps.getBlob(sha)))
					: [];
				if (
					this.disconnected ||
					connection !== this.connection ||
					this.role === 'follower' ||
					revision !== this.keyRevision
				)
					return false;
				if (
					this.recs.get(r.id) !== r ||
					r.state !== 'queued' ||
					this.persisting.has(r.id) ||
					this.busy.has(r.id)
				)
					continue;
				if (!standingMatches) {
					const failed = { ...r, ...this.standingReviewFailure(r.standingReview) };
					const stored = await this.saveIf(
						failed,
						(current) =>
							queuedWithoutJobs(current) &&
							sameStandingReview(current.standingReview, r.standingReview)
					);
					if (this.recs.get(r.id) === r) {
						const result = stored ?? failed;
						this.recs.set(r.id, result);
						if (!live(result)) this.submitScopes.delete(r.id);
						this.emit();
					}
					continue;
				}
				const missing = blobs.findIndex((blob) => !blob);
				if (missing < 0) {
					prepared = true;
					continue;
				}
				Object.assign(r, {
					state: 'failed',
					requestStarted: false,
					waitingForPlan: undefined,
					finishedAt: this.deps.now(),
					error: `input image ${r.inputs[missing].slice(0, 12)} missing from storage; nothing was sent`
				});
				this.submitScopes.delete(r.id);
				await this.save(r);
			}
		return prepared;
	}

	// ---- enqueue ----
	// Identical request (same endpoint + params + input images, explicit seed) reuses the stored record instead of paying again.
	// Paid requests are resume-safe by default; a new seed expresses an intentional re-roll. meta.cache also reuses
	// unseeded done GET records (deterministic routes such as GET /characters).
	async enqueue(
		req: Req,
		meta: {
			label?: string;
			title?: Message;
			tag?: string;
			activityScope?: string;
			minimumTier?: number;
			bindSubmitCredential?: boolean;
			approvedCredential?: SubmitCredential;
			reuseAcrossScopesForCredential?: boolean;
			cache?: boolean;
			resumeSafe?: boolean;
			signal?: AbortSignal;
			attempt?: number;
			quotedEstimate?: { reuseOnly: boolean; changed: () => never };
			estimateRetry?: EstimateRetryIntent;
			projectAdmission?: db.JobProjectAdmission<JobRec>;
			standingReview?: RequestStandingReview;
		} = {}
	): Promise<JobRec> {
		const connection = this.connection;
		const assertConnected = () => {
			meta.signal?.throwIfAborted(); // orchestration cancellation stops publication, never aborts a paid HTTP request
			if (this.connectedOnce && (!this.connection || this.connection !== connection))
				throw new Error('Queue disconnected. Reload PixelDoll before starting more work.');
		};
		assertConnected();
		const admission = req.method === 'POST' ? postAdmission?.() : undefined;
		if (admission) {
			await admission;
			assertConnected();
		}
		const paid = paidPostScope(req.method, meta.activityScope);
		const assertPaidAdmission = () => {
			if (paid && !paidScopes.get(paid)?.approved())
				throw new Error('The spending approval ended. No request was made.');
		};
		const assertPaidReusable = (r: JobRec) => {
			if (paid && live(r) && !r.jobs.length && r.activityScope !== meta.activityScope)
				throw new Error('A matching request is already pending under another approval.');
		};
		const claimPaidReuse = (record: JobRec) => {
			const approval = paid ? paidScopes.get(paid) : undefined;
			if (approval?.submissionsStopped && !approval.postCount)
				throw new Error('The AI app canceled this operation.');
			// Restored flows can read prior work without a live budget. A live operation that
			// already consumed a result cannot promise that no work will be saved.
			if (approval && !(record.activityScope === paid && queuedWithoutJobs(record)))
				approval.reused = true;
		};
		const stopIfExplicitlyCanceled = (record: JobRec) =>
			paid && paidScopes.get(paid)?.submissionsStopped ? this.cancel(record.id, true) : undefined;
		if (meta.quotedEstimate && (req.method !== 'POST' || req.path !== '/estimate-skeleton'))
			throw new Error('Quoted joint checks can only estimate a skeleton.');
		const projectPurchase = meta.tag === 'studio-state' || meta.tag === 'studio-item-variations';
		const bindSubmit =
			req.method === 'POST' &&
			(projectPurchase ||
				!!meta.quotedEstimate ||
				!!meta.bindSubmitCredential ||
				!!meta.approvedCredential);
		const projectAdmission = !!meta.projectAdmission && !meta.quotedEstimate;
		if (projectAdmission && (!bindSubmit || !projectPurchase))
			throw new Error('Project admission requires a credential-bound purchase.');
		const revision = this.keyRevision;
		const key = this.key;
		const reconnect = () =>
			new LocalizedError(
				'Reconnect the original PixelLab account to continue this request.',
				'connectSheet.reconnect'
			);
		if (
			meta.approvedCredential &&
			(!key ||
				!(await this.matchesSubmitCredential(meta.approvedCredential, key)) ||
				key !== this.key ||
				revision !== this.keyRevision)
		)
			throw reconnect();
		const assertAdmission = () => {
			assertConnected();
			if (bindSubmit && (key !== this.key || revision !== this.keyRevision)) throw reconnect();
		};
		const assertReusable = async (r: JobRec) => {
			if (
				meta.standingReview &&
				!r.jobs.length &&
				(r.state === 'queued' || (r.state === 'submitting' && r.submittedAt === undefined)) &&
				!sameStandingReview(meta.standingReview, r.standingReview)
			) {
				if (meta.standingReview.kind === 'equipment') throw new ItemStandingChangedError();
				if (meta.standingReview.kind === 'body-frame')
					throw new LocalizedError(BODY_FRAME_REVIEW_CHANGED, BODY_FRAME_REVIEW_KEY);
				throw new LocalizedError(STANDING_REVIEW_CHANGED, 'moveSheet.checkpoint.changed');
			}
			if (!r.jobs.length && live(r) && r.submitCredential !== undefined) {
				const same = await this.matchesSubmitCredential(r.submitCredential, key);
				assertConnected();
				if (!same || key !== this.key || revision !== this.keyRevision) throw reconnect();
			}
		};
		if (!this.ownsRecord({ tag: meta.tag }))
			throw new Error(
				'This request belongs to a different queue. Open its own workflow before submitting.'
			);
		if (
			meta.estimateRetry &&
			(req.method !== 'POST' ||
				req.path !== '/estimate-skeleton' ||
				!meta.estimateRetry.id ||
				!Array.isArray(meta.estimateRetry.recordIds))
		)
			throw new Error('Explicit measurement recovery is only available for reviewed joint checks.');
		const { params, inputs, requestHash } = await requestIdentity(req, this.deps.putBlob);
		assertAdmission(); // obsolete async flows cannot publish another request during disconnect/HMR navigation
		const seeded = typeof (params as { seed?: unknown } | null)?.seed === 'number';
		// A resumed paid flow must never turn a terminal/unknown outcome into another submission. Explicit re-rolls change seed.
		const resumeSafe = meta.resumeSafe ?? req.method === 'POST';
		let matches = (meta.quotedEstimate || meta.projectAdmission ? [] : [...this.recs.values()])
			.filter(
				(r) =>
					r.requestHash === requestHash &&
					(meta.reuseAcrossScopesForCredential ||
						canReuseActivity(r, meta.activityScope, meta.bindSubmitCredential))
			)
			.reverse()
			.sort((a, b) => b.createdAt - a.createdAt);
		if (meta.reuseAcrossScopesForCredential) {
			const compatible = await Promise.all(
				matches.map(
					(record) =>
						record.submitCredential && this.matchesSubmitCredential(record.submitCredential, key)
				)
			);
			assertAdmission();
			matches = matches.filter((_, index) => compatible[index]);
		}
		// Retries and repeats of one request share its hash. Prefer useful newer work before considering an old failure.
		const active = matches.find(live);
		if (active) {
			assertPaidReusable(active);
			if (active.submitCredential !== undefined || meta.standingReview)
				await assertReusable(active);
			claimPaidReuse(active);
			this.observeScope(active.id, meta.signal, meta.attempt);
			if (this.pollSubmitted(active)) {
				await this.save(active);
				return active;
			}
			if (active.state === 'queued' && (meta.minimumTier ?? 0) > (active.minimumTier ?? 0)) {
				active.minimumTier = meta.minimumTier;
				await this.persistTier(active.id, meta.minimumTier!);
			}
			return active;
		}
		const done = matches.find((r) => r.state === 'done');
		if (done && (seeded || meta.cache || resumeSafe)) {
			claimPaidReuse(done);
			return this.stored(done);
		}
		let retryOf: string | undefined;
		if (meta.estimateRetry) {
			// Deterministic record identity also prevents two follower tabs from creating two retries for one consent.
			const previous = matches.find((r) => r.estimateRecovery?.id === meta.estimateRetry!.id);
			if (previous) {
				claimPaidReuse(previous);
				return this.stored(previous); // including another unknown outcome: reload never grants a second submission
			}
			const source = matches.find((r) => meta.estimateRetry!.recordIds.includes(r.id));
			if (source) {
				if (!retryableEstimate(source) || matches[0]?.id !== source.id)
					throw new Error('The reviewed joint check changed. Review it again before retrying.');
				retryOf = source.id;
			}
		}
		if (resumeSafe && !retryOf) {
			const terminal = matches.find((r) => !canReopenQueuedCancellation(r, meta.attempt));
			if (terminal) {
				claimPaidReuse(terminal);
				return this.stored(terminal);
			}
		}
		assertPaidAdmission();
		const now = this.deps.now();
		const submitCredential =
			bindSubmit && key
				? (meta.approvedCredential ?? (await captureSubmitCredential(key)))
				: undefined;
		const paidEstimate = paid ? paidScopes.get(paid)?.estimate : undefined;
		const rec: JobRec = {
			id: meta.estimateRetry
				? `estimate-recovery-${await sha256(retryOf ?? requestHash)}`
				: crypto.randomUUID(),
			...(meta.estimateRetry
				? { estimateRecovery: { id: meta.estimateRetry.id, ...(retryOf ? { retryOf } : {}) } }
				: {}),
			label: meta.label ?? req.path,
			...(meta.title ? { title: meta.title } : {}),
			tag: meta.tag,
			activityScope: meta.activityScope,
			...(paidEstimate && { paidEstimate }),
			minimumTier: meta.minimumTier,
			method: req.method,
			endpoint: req.path,
			params,
			inputs,
			requestHash,
			...(meta.standingReview ? { standingReview: meta.standingReview } : {}),
			...(meta.bindSubmitCredential ? { boundActivity: true } : {}),
			...(submitCredential ? { submitCredential } : {}),
			state: 'queued',
			attempts: 0,
			requestStarted: false,
			nextAt: 0,
			createdAt: now,
			jobs: [],
			gens: 0,
			usd: 0
		};
		const exactEstimate =
			this.atomicEstimateStore &&
			resumeSafe &&
			req.method === 'POST' &&
			req.path === '/estimate-skeleton';
		if (meta.estimateRetry || meta.quotedEstimate || exactEstimate || projectAdmission) {
			// Project admission and resume-safe measurements claim against the durable ledger before publishing.
			let inserted = false;
			const chooseExisting = (records: JobRec[]) => {
				records = records.filter((r) => this.ownsRecord(r));
				assertAdmission(); // scope/session changes before the transaction inserts must leave no queued orphan
				if (projectAdmission) {
					assertPaidAdmission();
					if (!rec.submitCredential) throw reconnect();
					inserted = true;
					return undefined;
				}
				const current = records
					.filter((r) => r.requestHash === requestHash)
					.reverse()
					.sort((a, b) => b.createdAt - a.createdAt);
				const useful = current.find(live) ?? current.find((r) => r.state === 'done');
				if (useful) return useful;
				assertPaidAdmission();
				if (meta.quotedEstimate || (exactEstimate && !meta.estimateRetry)) {
					if (meta.quotedEstimate?.reuseOnly) meta.quotedEstimate.changed();
					const terminal = current.find(
						(record) => !canReopenQueuedCancellation(record, meta.attempt)
					);
					if (terminal) {
						if (meta.quotedEstimate) meta.quotedEstimate.changed();
						return terminal;
					}
					if (bindSubmit && !rec.submitCredential) throw reconnect();
					inserted = true;
					return undefined;
				}
				const previous = records.find((r) => r.id === rec.id);
				if (previous) {
					if (previous.requestHash !== requestHash || previous.endpoint !== '/estimate-skeleton')
						throw new Error('The joint-check recovery identity does not match.');
					return previous; // even lost: a reviewed source may be forked only once, regardless of consent UUID
				}
				if (retryOf) {
					const source = current.find((r) => r.id === retryOf);
					if (!source || !retryableEstimate(source) || current[0]?.id !== retryOf)
						throw new Error('The reviewed joint check changed before it could be retried.');
				} else if (current.length)
					throw new Error('A joint check appeared after review. Review it before retrying.');
				inserted = true;
				return undefined;
			};
			const claimed = await this.deps.claimEstimate(rec, chooseExisting, meta.projectAdmission);
			// A concurrent call may already be driving this exact object. A delayed claim snapshot must not roll it back.
			const owned = this.recs.get(claimed.id);
			const result =
				claimed.state === 'done' && owned?.state === 'queued' && !this.busy.has(owned.id)
					? claimed
					: (owned ?? claimed);
			if (!inserted) assertPaidReusable(result);
			if (!inserted && (result.submitCredential !== undefined || meta.standingReview))
				await assertReusable(result);
			if (!inserted) claimPaidReuse(result);
			if (owned !== result) this.recs.set(claimed.id, result);
			this.observeScope(result.id, meta.signal, meta.attempt);
			try {
				assertConnected();
			} catch (e) {
				if (
					inserted &&
					result.state === 'queued' &&
					(!meta.signal ||
						this.flowAborted(result.id) ||
						(this.connectedOnce && this.connection !== connection))
				) {
					result.autoCanceledAttempts = this.cancellationAttempts(result.id);
					await this.cancel(result.id, true);
				}
				throw e;
			}
			this.chan?.postMessage({ rec: result.id } satisfies Msg);
			this.emit();
			const stopping = inserted && stopIfExplicitlyCanceled(result);
			if (stopping) await stopping;
			return result;
		}
		assertAdmission();
		assertPaidAdmission();
		if (bindSubmit && !rec.submitCredential) throw reconnect();
		this.persisting.add(rec.id);
		this.recs.set(rec.id, rec);
		this.observeScope(rec.id, meta.signal, meta.attempt);
		try {
			await this.save(rec);
		} catch (e) {
			if (this.recs.get(rec.id) === rec) this.recs.delete(rec.id);
			this.writes.delete(rec.id); // a request whose enqueue failed is never saved later
			throw e;
		} finally {
			this.persisting.delete(rec.id);
		}
		const stopping = stopIfExplicitlyCanceled(rec);
		if (stopping) await stopping;
		return rec;
	}

	/** A deduplicated request may serve several flows. One failed consumer cannot cancel another consumer's work. */
	observeScope(id: string, signal?: AbortSignal, attempt?: number) {
		let consumers = this.submitScopes.get(id);
		if (!consumers)
			this.submitScopes.set(id, (consumers = { signals: new Map(), unscoped: false }));
		if (!signal) {
			consumers.unscoped = true;
			return;
		}
		if (consumers.signals.has(signal)) return;
		consumers.signals.set(signal, Number.isSafeInteger(attempt) ? attempt : undefined);
		const abort = () => {
			if (signal.reason === queueOwnershipYield) {
				for (const previous of consumers.signals.keys())
					if (previous.aborted) consumers.signals.delete(previous);
				return;
			}
			if (this.flowAborted(id)) {
				const r = this.recs.get(id);
				if (r?.state === 'queued') r.autoCanceledAttempts = this.cancellationAttempts(id);
				// A failed save keeps the record canceled in this tab (nothing is sent from here); cancelAbortedScope retries it.
				void this.cancel(id, true).catch((e) => console.error('queue', e));
			}
		};
		if (signal.aborted) abort();
		else signal.addEventListener('abort', abort, { once: true });
	}
	private flowAborted(id: string): boolean {
		const consumers = this.submitScopes.get(id);
		return (
			!!consumers &&
			!consumers.unscoped &&
			consumers.signals.size > 0 &&
			[...consumers.signals.keys()].every((s) => s.aborted)
		);
	}
	async cancelAbortedScope(id: string) {
		const record = this.recs.get(id);
		if (record?.state === 'canceled') await this.saveIf(record, queuedWithoutJobs);
		else if (this.flowAborted(id) && record?.state === 'queued') await this.cancel(id, true);
	}
	private cancellationAttempts(id: string): number[] | undefined {
		const consumers = this.submitScopes.get(id),
			attempts = [...(consumers?.signals.values() ?? [])];
		return consumers &&
			!consumers.unscoped &&
			attempts.length &&
			attempts.every((a) => a !== undefined)
			? [...new Set(attempts as number[])]
			: undefined;
	}

	// ---- the loop ----
	/** B15: offline -> pause (nothing is sent, so no paid call can be lost to a dead connection); a request that got no
	 * answer pauses too. Resume when the browser is online again and, for the leader, a free GET /balance gets through. */
	goOffline() {
		if (this.paused) return; // auth / credits stay the stronger reason
		this.paused = 'offline';
		this.probeAt = this.deps.now() + 3000;
		this.emit();
	}
	private async network(now: number): Promise<boolean> {
		if (!this.deps.online()) {
			this.goOffline();
			return false;
		}
		if (this.paused !== 'offline') return true;
		if (this.role === 'follower' || !this.key) {
			this.resume();
			return true;
		} // nothing to probe with: trust the browser
		if (now < this.probeAt) return false;
		this.probeAt = now + PROBE_MS;
		const credentialRevision = this.keyRevision;
		try {
			await this.deps.api(this.key, 'GET', '/balance', undefined, undefined, {
				label: 'Connection recovery',
				background: true
			});
		} catch (e) {
			if (credentialRevision !== this.keyRevision) return false;
			if (isNetwork(e)) return false;
			if (e instanceof ApiError && (e.kind === 'auth' || e.kind === 'credits')) {
				this.paused = e.kind;
				this.emit();
				return false;
			}
		}
		if (credentialRevision !== this.keyRevision) return false;
		if (this.paused === 'offline') this.resume();
		return true;
	}
	async tick(): Promise<void> {
		if (this.ticking) return;
		if (this.connectedFollowerWaiting && this.canYieldForKey()) {
			// Request a fresh reply. The connected follower could have closed while recovery was running.
			this.connectedFollowerWaiting = false;
			this.emit();
		}
		this.ticking = true;
		let work: { ops: Promise<void>[]; capacity?: Promise<void> };
		try {
			work = await this.work();
		} finally {
			this.ticking = false;
		}
		await Promise.all(work.ops);
		// Storage works again once a read, a record save and a result save each succeeded after their last failure (sending
		// still saves first, so nothing went out unsaved meanwhile).
		if (
			this.paused === 'storage' &&
			(!this.readBad || this.readOk > this.readBad) &&
			(!this.writeBad || this.writeOk > this.writeBad) &&
			(!this.blobBad || this.blobOk > this.blobBad)
		)
			this.resume();
		if (work.capacity) {
			await work.capacity;
			await this.tick();
		}
	}
	private async work(): Promise<{ ops: Promise<void>[]; capacity?: Promise<void> }> {
		const connection = this.connection;
		const disconnected = () =>
			this.disconnected ||
			(this.connectedOnce &&
				(!this.connection || this.connection !== connection || connection?.signal.aborted));
		if (disconnected()) return { ops: [] };
		if (this.role !== 'follower')
			for (const r of this.recs.values()) if (this.pollSubmitted(r)) await this.save(r);
		const now = this.deps.now();
		// Results already in memory, and records whose save failed, are saved whatever the credential or connection: only
		// storage has to work. Remote polls and downloads stay behind the network gate below.
		const saving: Promise<void>[] = [];
		if (this.role !== 'follower')
			for (const r of this.recs.values())
				for (const s of r.jobs)
					if (
						this.held.has(s.id) &&
						!s.done &&
						!this.busy.has(s.id) &&
						now - (s.lastPoll ?? 0) >= Math.max(POLL_MS, backoff(s.unsaved ?? 1))
					)
						saving.push(this.guard(s.id, () => this.poll(r, s)));
		if (this.role !== 'follower' && now >= this.recordRetryAt && this.writes.size) {
			this.recordRetryAt = now + POLL_MS;
			for (const [id, entry] of this.writes) {
				const r = this.recs.get(id);
				if (!r) this.writes.delete(id);
				else if (
					entry.failed &&
					entry.retry &&
					!entry.pending &&
					!this.busy.has(id) &&
					!this.persisting.has(id)
				)
					saving.push(this.guard(id, () => this.save(r)));
			}
		}
		if (!(await this.network(now)) || disconnected()) return { ops: saving };
		if (this.role === 'follower') return { ops: [] }; // the leader tab submits and polls
		// A failed ledger read is retried on the next tick, so a working ledger lifts the storage notice at once.
		if (
			this.role === 'leader' &&
			(now - this.merged >= (this.chan ? FULL_SYNC_MS : SYNC_MS) ||
				(this.paused === 'storage' && this.readBad > this.readOk))
		) {
			this.merged = now;
			await this.merge();
		}
		if (disconnected()) return { ops: [] }; // a suspended tick cannot drive jobs after its lock/session was released
		const ops: Promise<void>[] = [...saving];
		let capacity: Promise<void> | undefined;
		// A bound project read can fail before account discovery. Retry the local read while sending stays paused,
		// even if an unverified plan would hold the request out of the submit loop.
		if (
			this.paused === 'storage' &&
			this.readBad > this.readOk &&
			[...this.recs.values()].some((r) => r.state === 'queued' && r.standingReview !== undefined)
		)
			await this.hasPreparedInputs();
		if (
			this.key &&
			!this.paused &&
			this.detectCapacity &&
			!this.capacityRead &&
			now - this.capacityCheckedAt >= 60_000 &&
			(await this.hasPreparedInputs())
		) {
			if (disconnected()) return { ops: [] };
			const read = this.refreshCapacity();
			this.capacityRead = read;
			const refreshed = read.finally(() => {
				if (this.capacityRead === read) this.capacityRead = null;
			});
			if (!this.capacityKnown) capacity = refreshed;
		}
		if (disconnected()) return { ops: [] };
		// While storage is paused, one queued request at a time may try its conditional pre-submit write: if it lands, storage
		// is proven and the request goes on (it was saved first); if not, nothing is sent. Never while result saves fail.
		const probingStorage =
			this.paused === 'storage' &&
			(!this.blobBad || this.blobOk > this.blobBad) &&
			now >= this.storageProbeAt;
		if (probingStorage) this.storageProbeAt = now + POLL_MS;
		if (
			this.key &&
			(!this.paused || probingStorage) &&
			(!this.capacityRead || this.capacityKnown) &&
			!this.capacityProbe &&
			now >= this.capacityRetryAt
		) {
			let active = this.activeSlots();
			const sending = new Map<string, number>();
			for (const r of this.recs.values())
				if (r.state === 'submitting') sending.set(r.endpoint, (sending.get(r.endpoint) ?? 0) + 1);
			const key = this.key;
			const revision = this.keyRevision;
			for (const r of [...this.recs.values()].sort((a, b) => a.createdAt - b.createdAt)) {
				if (active >= this.concurrency) break;
				if (
					r.state !== 'queued' ||
					r.nextAt > now ||
					this.busy.has(r.id) ||
					this.persisting.has(r.id)
				)
					continue;
				if (r.submitCredential !== undefined) {
					const same = await this.matchesSubmitCredential(r.submitCredential, key);
					if (disconnected() || key !== this.key || revision !== this.keyRevision) break;
					if (!same || this.recs.get(r.id) !== r || r.state !== 'queued') continue;
				}
				const restriction = this.planWait(r);
				if (restriction) {
					if (r.waitingForPlan !== restriction) {
						r.waitingForPlan = restriction;
						// Like submit: another tab's durable cancel (or receipt) wins over this display-only hold.
						ops.push(
							this.guard(r.id, async () => {
								const stored = await this.saveIf(r, queuedWithoutJobs);
								if (stored) {
									this.recs.set(r.id, stored);
									if (!live(stored)) this.submitScopes.delete(r.id);
									this.emit();
								}
							})
						);
					}
					continue; // Hold restricted work; allowed requests and accepted-job polling continue.
				}
				const slots = requestedSlots(r.endpoint, r.params);
				// A request needing more slots than the plan allows runs alone; the server is the final authority on acceptance.
				if (active && active + slots > this.concurrency) continue;
				const endpointSending = sending.get(r.endpoint) ?? 0;
				if (endpointSending >= endpointLimit(r.endpoint)) continue;
				sending.set(r.endpoint, endpointSending + 1);
				active += slots;
				const probe = this.throttled ? {} : null;
				if (probe) this.capacityProbe = probe;
				ops.push(
					this.guard(r.id, async () => {
						try {
							await this.submit(r, !!probe, probingStorage);
						} finally {
							if (probe && this.capacityProbe === probe) this.capacityProbe = null;
							this.settleUserStop(r.id);
						}
					})
				);
				if (this.throttled || probingStorage) break; // one probe at a time (capacity or storage)
			}
		}
		// A held job whose record moved on (stopped, cleared, finished elsewhere) no longer needs its answer.
		for (const id of this.held.keys())
			if (
				![...this.recs.values()].some(
					(r) => r.state === 'running' && r.jobs.some((s) => s.id === id && !s.done)
				)
			)
				this.held.delete(id);
		if (this.key && this.paused !== 'auth')
			for (const r of this.recs.values()) {
				if (r.state !== 'running') continue;
				for (const s of r.jobs) {
					if (s.done || this.busy.has(s.id) || this.stopping.has(r.id)) continue;
					if (s.remoteDone) {
						if (
							!(s.tries || s.unsaved) ||
							now - (s.lastPoll ?? 0) >= backoff((s.tries ?? 0) + (s.unsaved ?? 0))
						)
							ops.push(this.guard(s.id, () => this.download(r, s)));
					} else if (
						!s.lastPoll ||
						now - s.lastPoll >= (s.unsaved ? Math.max(POLL_MS, backoff(s.unsaved)) : POLL_MS)
					)
						ops.push(this.guard(s.id, () => this.poll(r, s)));
				}
			}
		return { ops, capacity };
	}
	private async guard(id: string, fn: () => Promise<void>) {
		this.busy.add(id);
		try {
			await fn();
		} catch (e) {
			console.error('queue', e);
		} finally {
			this.busy.delete(id);
			if (this.role === 'leader' && !this.key && !this.busy.size) this.emit(); // a waiting connected follower can retry handoff
		}
	}

	private async submit(r: JobRec, probe: boolean, storageProbe = false) {
		if (this.pollSubmitted(r)) {
			await this.save(r);
			return;
		}
		const connection = this.connection;
		const credentialRevision = this.keyRevision;
		const key = this.key;
		const binding = r.submitCredential;
		const standingReview = r.standingReview;
		const before = {
			waitingForPlan: r.waitingForPlan,
			attempts: r.attempts,
			requestStarted: r.requestStarted
		};
		r.waitingForPlan = undefined;
		r.state = 'submitting';
		r.attempts++;
		r.requestStarted = false;
		// persisted before the request leaves, and only from a still-queued record without jobs: another tab's durable
		// queued-only cancel (or receipt) wins over this submission, and this submission makes later queued-only cancels no-ops
		let stored: JobRec | null;
		try {
			stored = await this.saveIf(
				r,
				(current) =>
					queuedWithoutJobs(current) &&
					current.submitCredential?.salt === binding?.salt &&
					current.submitCredential?.digest === binding?.digest &&
					sameStandingReview(current.standingReview, standingReview)
			);
		} catch (e) {
			// Nothing was sent: back to queued as it was, so a later tick submits it once storage works (the storage notice
			// holds sending meanwhile). Another tab's stored cancel or receipt still wins at that next conditional write.
			Object.assign(r, before, { state: 'queued' });
			this.writes.delete(r.id);
			this.emit();
			throw e;
		}
		if (stored) {
			this.recs.set(r.id, stored);
			if (this.pollSubmitted(stored)) await this.save(stored);
			if (!live(stored)) this.submitScopes.delete(r.id);
			this.emit();
			return;
		}
		const requeueBeforeSend = async () => {
			if (this.userStops.has(r.id)) {
				// Stopped while it was being sent: it ends here, never stored as waiting to be sent again.
				Object.assign(r, {
					state: 'canceled',
					requestStarted: false,
					error: 'Request stopped before sending. No API request was made.',
					finishedAt: this.deps.now()
				});
				delete r.autoCanceledAttempts;
				r.attempts--;
				this.submitScopes.delete(r.id);
				await this.save(r);
				return;
			}
			r.waitingForPlan = this.planWait(r) ?? undefined;
			r.requestStarted = false;
			r.state = 'queued';
			r.attempts--;
			r.nextAt = Math.max(r.nextAt, this.capacityRetryAt);
			await this.save(r);
		};
		let blockedByStorage = false;
		const checkStandingReview = async (review: RequestStandingReview) => {
			try {
				return await this.standingReviewMatches(review);
			} catch (e) {
				blockedByStorage = true;
				throw e;
			}
		};
		const paid = paidPostScope(r.method, r.activityScope);
		try {
			const body = await mapDeep(r.params, (o) => {
				// inside the try: a missing input fails the record, never sticks it in `submitting`
				if (typeof o.$blob !== 'string') return undefined;
				const { $blob, ...rest } = o;
				return (async () => {
					const blob = await this.deps.getBlob($blob as string);
					if (!blob)
						throw new Error(
							`input image ${($blob as string).slice(0, 12)} missing from storage; nothing was sent`
						);
					return { ...rest, base64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())) };
				})();
			});
			// Persisting and rehydrating inputs await storage. A released queue or failed sibling must not send afterward.
			const canceled = () =>
				(this.connectedOnce &&
					(!this.connection || this.connection !== connection || connection?.signal.aborted)) ||
				this.flowAborted(r.id) ||
				this.userStops.has(r.id);
			const cancelBeforeSend = async () => {
				Object.assign(r, {
					state: 'canceled',
					requestStarted: false,
					error: 'Request stopped before sending. No API request was made.',
					finishedAt: this.deps.now(),
					autoCanceledAttempts: this.cancellationAttempts(r.id)
				});
				// The person's own Stop is never reopened by recovery.
				if (this.userStops.has(r.id)) delete r.autoCanceledAttempts;
				this.submitScopes.delete(r.id);
				await this.save(r);
			};
			if (paid && !paidScopes.get(paid)?.approved()) {
				await cancelBeforeSend();
				return;
			}
			if (canceled()) {
				await cancelBeforeSend();
				return;
			}
			// A storage pause no longer holds the storage probe whose own conditional write just landed (storage is proven for
			// it): rolling it back to queued could leave `submitting` stored if the tab closes. Read at every check, so any
			// other pause, or result saves failing meanwhile, still holds it.
			const storageProven = () =>
				storageProbe && this.paused === 'storage' && (!this.blobBad || this.blobOk > this.blobBad);
			const held = () =>
				credentialRevision !== this.keyRevision ||
				key !== this.key ||
				// The scheduler matched this binding for the captured key. Both the credential and match must still hold.
				(binding !== undefined && this.submitMatches.get(binding) !== true) ||
				this.disconnected ||
				(this.paused && !storageProven()) ||
				this.deps.now() < this.capacityRetryAt ||
				this.planWait(r);
			const failStandingReview = async () => {
				Object.assign(r, this.standingReviewFailure(standingReview));
				r.attempts--;
				this.submitScopes.delete(r.id);
				await this.save(r);
			};
			if (held()) {
				return requeueBeforeSend();
			}
			if (standingReview !== undefined) {
				const matches = await checkStandingReview(standingReview);
				if (canceled()) {
					await cancelBeforeSend();
					return;
				}
				if (held()) {
					return requeueBeforeSend();
				}
				if (!matches) {
					return failStandingReview();
				}
			}
			r.requestStarted = true;
			try {
				await this.save(r);
			} catch (e) {
				r.requestStarted = false;
				if (standingReview !== undefined) {
					blockedByStorage = true;
					throw e;
				}
				// a crash from this point has an unknown transport outcome; never auto-resubmit it
				throw new Error('request could not be saved; nothing was sent');
			}
			// The final ledger save can yield to an editor publication. Recheck before invoking HTTP.
			const standingMatches =
				standingReview === undefined || (await checkStandingReview(standingReview));
			const verify = paid ? paidScopes.get(paid)?.verify : undefined;
			if (verify && !(await verify())) {
				await cancelBeforeSend();
				return;
			}
			if (canceled()) {
				await cancelBeforeSend();
				return;
			}
			if (held()) {
				return requeueBeforeSend();
			}
			if (!standingMatches) {
				return failStandingReview();
			}
			// Once invoked, HTTP may have left the browser. Scope cancellation never aborts it or changes uncertainty handling.
			r.submittedAt = this.deps.now();
			if (paid) {
				const approval = paidScopes.get(paid);
				if (!approval?.approved()) {
					delete r.submittedAt;
					await cancelBeforeSend();
					return;
				}
				// A missing or refused response cannot justify refunding a POST we invoked; only a capacity requeue can (below).
				approval.postCount++;
			}
			const response = this.deps.api<SubmitResponse>(
				key,
				r.method,
				r.endpoint,
				body ?? undefined,
				undefined,
				{ queueId: r.id, queueTag: r.tag, activityScope: r.activityScope, label: r.label }
			);
			this.emit(); // notify only after HTTP invocation; listeners cannot reopen the guarded pre-submit boundary
			const res = await response;
			r.response = strip(res);
			const ids = jobIdsOf(res);
			r.error = undefined;
			r.errorKind = undefined; // an earlier refusal no longer explains this accepted (possibly charged) request
			r.waitingForCapacity = false;
			r.jobs = ids.map((id) => ({ id, status: 'submitted', done: false, results: [] }));
			if (ids.length) r.state = 'running';
			else if (isManagedState(r)) {
				r.error =
					'no clear answer from PixelLab (missing State job receipt). The job may have run and been charged (check pixellab.ai); not resent.';
				this.finish(r, 'lost');
			} else this.finish(r); // synchronous route (estimate-skeleton, balance)
			if (
				credentialRevision === this.keyRevision &&
				key === this.key &&
				this.throttled &&
				this.deps.now() >= this.capacityRetryAt
			) {
				this.capacityFailures = 0;
				this.current = Math.min(this.concurrency, Math.max(1, this.activeSlots()));
				// Short/synchronous jobs may never fill every slot. Five accepted probes restore full throughput too.
				if (this.current >= this.concurrency || (probe && ++this.capacitySuccesses >= 5)) {
					this.throttled = false;
					this.current = this.concurrency;
				}
			}
		} catch (e) {
			if (blockedByStorage) {
				return requeueBeforeSend();
			}
			const err =
				e instanceof ApiError ? e : new ApiError(-1, 'other', (e as Error)?.message ?? String(e));
			const currentCredential = credentialRevision === this.keyRevision;
			if (err.message === 'no API key set') r.requestStarted = false; // client guard rejected before fetch
			r.error = err.message;
			r.errorKind = err.kind;
			// refused before any job existed; B15 live: a 500 "Failed to start any animation jobs" (busy account) said so in words
			if (r.method === 'POST' && hasJobEvidence(err.body)) {
				// Accepted-job evidence outranks every error classification, including auth/credits that normally wait for reconnection.
				if (currentCredential && (err.kind === 'auth' || err.kind === 'credits'))
					this.paused = err.kind;
				r.response = strip(err.body); // retain the known identifiers for manual review without resubmitting
				r.error = `PixelLab returned job evidence with an error (${err.message}). The request may have run and been charged; not resent.`;
				this.finish(r, 'lost'); // unknown cost unless the error body reported usage
			} else if (
				paid &&
				paidRequestRejected(r.endpoint, err.status, err.body) &&
				(err.kind !== 'retry' || r.tag === 'studio-state')
			) {
				// 401 and 402 wait for the user. A capacity refusal (429 or no jobs started) falls through to the capacity
				// requeue below, like Studio work.
				r.paidRefusal = true;
				if (currentCredential && (err.kind === 'auth' || err.kind === 'credits'))
					this.paused = err.kind;
				r.state = 'failed';
				r.finishedAt = this.deps.now();
			} else if (
				err.kind === 'retry' &&
				r.tag !== 'studio-state' &&
				(r.method !== 'POST' || paidRequestRejected(r.endpoint, err.status, err.body))
			) {
				r.state = 'queued';
				if (
					currentCredential &&
					key === this.key &&
					(err.status === 429 || noAnimationJobsStarted(r.endpoint, err))
				) {
					const now = this.deps.now();
					if (now >= this.capacityRetryAt) this.capacityFailures++;
					this.capacityRetryAt = Math.max(
						this.capacityRetryAt,
						now + Math.max(backoff(this.capacityFailures), err.retryAfterMs ?? 0)
					);
					this.throttled = true;
					this.capacitySuccesses = 0;
					this.current = Math.max(1, Math.min(this.current - 1, this.activeSlots()));
					r.waitingForCapacity = true;
					r.nextAt = this.capacityRetryAt;
				} else r.nextAt = this.deps.now() + Math.max(backoff(r.attempts), err.retryAfterMs ?? 0);
			} else if (
				r.tag === 'studio-state' &&
				(err.kind === 'auth' ||
					err.kind === 'credits' ||
					(err.kind === 'retry' && paidRequestRejected(r.endpoint, err.status, err.body)))
			) {
				this.finish(r, 'failed');
			} else if (
				err.kind === 'retry' ||
				(!(e instanceof ApiError) &&
					r.method === 'POST' &&
					r.requestStarted &&
					r.submittedAt !== undefined)
			) {
				// post-send bookkeeping can also hide an accepted paid request
				r.error = `no clear answer from PixelLab (${err.message}). The job may have run and been charged (check pixellab.ai); not resent.`;
				this.finish(r, 'lost'); // no job yet, so its cost is unknown
				if (currentCredential && isNetwork(err)) this.goOffline(); // B15: stop here instead of losing the next queued job too
			} else if (err.kind === 'auth' || err.kind === 'credits') {
				if (currentCredential) this.paused = err.kind;
				r.state = 'queued';
			} else {
				r.state = 'failed';
				r.finishedAt = this.deps.now();
			}
			// A documented refusal proves nothing was sent, so the requeued record is unsent again and an aborted flow can
			// reopen it (canReopenQueuedCancellation) instead of being stuck behind a canceled, "started" record.
			if (
				r.state === 'queued' &&
				(r.method !== 'POST' || paidRequestRejected(r.endpoint, err.status, err.body))
			) {
				// Sending it again inside the same approval is not a paid resend: PixelLab refused this POST before starting
				// any job (docs/research/pixellab/pixellab_current_capabilities_2026-10.md: 429 is the concurrency limit), so
				// nothing was charged. The refused POST leaves the scope's count so settlement matches the POSTs it can see.
				const approval = paid && r.submittedAt !== undefined ? paidScopes.get(paid) : undefined;
				if (approval && approval.postCount > 0) approval.postCount--;
				r.requestStarted = false;
				delete r.submittedAt;
			}
		}
		if (r.state === 'queued' && this.userStops.has(r.id)) {
			// Stopped while it was being sent, and PixelLab refused it: it ends here instead of being stored as waiting, so no
			// reload or failed later save can send it again.
			r.state = 'canceled';
			r.finishedAt = this.deps.now();
			r.waitingForCapacity = false;
			delete r.autoCanceledAttempts;
		}
		if (r.state !== 'queued') this.submitScopes.delete(r.id);
		await this.save(r);
	}

	private async poll(r: JobRec, s: SubJob) {
		const key = this.key,
			credentialRevision = this.keyRevision,
			connection = this.connection;
		const currentCredential = () =>
			!this.disconnected &&
			connection === this.connection &&
			credentialRevision === this.keyRevision &&
			key === this.key;
		// A finished job whose valid results this device failed to save is kept in memory and saved again from here, so a
		// result PixelLab later expires is not lost while storage recovers. Saving it needs no credential or connection.
		const held = this.held.get(s.id);
		if (!held) {
			// A different account can report an accepted job as missing. Keep it recoverable for its paying account.
			if (r.submitCredential && !(await this.matchesSubmitCredential(r.submitCredential, key)))
				return;
			if (this.deps.api === realApi) await this.restoreActivity(r);
			// Restoring inspection data awaits storage: Forget/reconnect or releasing the queue must stop the old poll.
			if (!key || !currentCredential()) return;
		}
		s.lastPoll = this.deps.now();
		let job: Job;
		if (held) job = held;
		else
			try {
				job = await this.deps.api<Job>(
					key,
					'GET',
					`/background-jobs/${encodeURIComponent(s.id)}`,
					undefined,
					undefined,
					{
						queueId: r.id,
						queueTag: r.tag,
						activityScope: r.activityScope,
						label: r.label,
						background: true
					}
				);
			} catch (e) {
				if (s.done) return;
				if (!(e instanceof ApiError)) throw e;
				if (e.kind === 'auth') {
					s.error = e.message;
					if (currentCredential()) this.paused = 'auth';
				} else if (isNetwork(e)) {
					s.error = e.message;
					if (currentCredential()) this.goOffline();
				} // B15
				else if (e.kind === 'notfound' && this.deps.now() - (r.submittedAt ?? 0) > LOST_AFTER_MS) {
					s.done = true;
					s.status = 'lost';
					s.error = 'job not found (auto-deleted before results were saved; cost may be spent)';
					this.settle(r);
				} else s.error = e.message; // transient: poll again in 5 s, never resubmit
				return this.save(r);
			}
		if (s.done) return;
		const lr = job.last_response;
		s.status = job.status;
		s.progress = lr?.progress;
		s.queuePosition = lr?.queue_position;
		s.eta = lr?.estimated_wait_seconds;
		s.error = undefined;
		if (job.status === 'failed' || isPolicy(job)) {
			s.done = true;
			s.usage = job.usage;
			s.policy = isPolicy(job);
			s.failedAtProvider = true;
			s.errorCode = jobErrorCode(job);
			s.error = jobFailureText(job);
			this.settle(r);
		} else if (job.status === 'cancelled') {
			s.done = true;
			s.usage = job.usage;
			this.settle(r);
		} else if (job.status === 'completed') {
			s.usage = job.usage;
			const ims = jobImages(lr);
			try {
				if (isManagedState(r)) {
					const childId = managedStateSubmitChildId(r);
					if (!childId) throw new Error('missing State submit receipt');
					if (job.id !== s.id) throw new Error('State job ID does not match the submit receipt');
					if (lr?.character_id !== undefined && lr.character_id !== childId)
						throw new Error('State child ID does not match the submit receipt');
					s.characterId = lr?.character_id;
				} else if (!ims.length) throw new Error('no images');
				// validate every inline image before anything counts as done (R6 P2-11)
				for (const im of ims)
					if (!im.url)
						await this.saveResult(
							s,
							im.label,
							base64ToBytes(im.b64 ?? im.rgba?.b64 ?? ''),
							im.rgba
						);
			} catch (e) {
				if (e instanceof ResultNotStored) {
					// This device could not save a valid result: keep the job open and its answer in memory, so a later poll saves it
					// again without asking PixelLab (blobs are content addressed, so a second save is the same blob). Storage is
					// paused meanwhile.
					s.results = [];
					s.lastPoll = this.deps.now();
					s.unsaved = (s.unsaved ?? 0) + 1;
					this.held.set(s.id, job);
					throw e;
				}
				this.held.delete(s.id);
				delete s.unsaved;
				Object.assign(s, {
					done: true,
					status: 'failed',
					results: [],
					error: `PixelLab sent a malformed result (${(e as Error).message}); the cost may be spent`
				});
				this.settle(r);
				return this.save(r);
			}
			this.held.delete(s.id);
			s.remoteDone = true;
			s.pendingUrls = ims.filter((im) => im.url).map((im) => ({ label: im.label, url: im.url! }));
			await this.save(r); // inline images are safe now; URLs are persisted for download
			// A held answer is saved locally; its URLs are fetched by the network-gated loop, never from here while offline.
			return held && s.pendingUrls.length ? undefined : this.download(r, s);
		}
		await this.save(r);
	}

	private async saveResult(
		s: SubJob,
		label: string,
		bytes: Uint8Array,
		rgba?: { w: number; h: number }
	) {
		const size = rgba
			? bytes.length === rgba.w * rgba.h * 4
				? { w: rgba.w, h: rgba.h }
				: null
			: pngSize(bytes);
		if (!size || !(size.w > 0 && size.h > 0 && size.w <= MAX_PX && size.h <= MAX_PX))
			throw new Error(`${label}: not a valid image`);
		const png = rgba
			? await encodePngBytes({ ...size, data: new Uint8ClampedArray(bytes) })
			: bytes;
		let sha: string;
		try {
			sha = await this.deps.putBlob(png);
		} catch (e) {
			throw new ResultNotStored(label, e);
		}
		s.results.push({ label, sha, ...size });
	}

	private async download(r: JobRec, s: SubJob) {
		try {
			while (s.pendingUrls?.length) {
				const { label, url } = s.pendingUrls[0];
				await this.saveResult(
					s,
					label,
					await this.deps.fetchBytes(url, {
						queueId: r.id,
						queueTag: r.tag,
						activityScope: r.activityScope,
						label: `${r.label} · ${label}`,
						background: true
					})
				);
				s.pendingUrls.shift();
				delete s.unsaved;
				await this.save(r);
			}
		} catch (e) {
			// storage CDN error or bad bytes: back off (tick), give up after MAX_TRIES with the URLs kept (R6 P2-9)
			s.lastPoll = this.deps.now();
			// This device failing to save is not a failed download: retry with its own backoff, never giving up (storage is
			// paused meanwhile).
			if (e instanceof ResultNotStored) {
				s.unsaved = (s.unsaved ?? 0) + 1;
				throw e;
			}
			if (!this.deps.online()) {
				this.goOffline();
				return this.save(r);
			} // B15: no connection is not a failed try
			// A fetch TypeError while online may be an outage (pause; the probe holds every download) or a storage host that keeps
			// refusing (CORS, CSP): it counts, so that case gives up below instead of pausing and resuming forever.
			if (e instanceof TypeError) this.goOffline();
			s.tries = (s.tries ?? 0) + 1;
			s.error = `result download failed ${s.tries}x: ${(e as Error).message}`;
			if (s.tries >= MAX_TRIES) {
				Object.assign(s, {
					done: true,
					status: 'failed',
					error: `${s.error}. Download manually: ${s.pendingUrls!.map((u) => u.url).join(' ')}`
				});
				this.settle(r);
			}
			return this.save(r);
		}
		s.done = true;
		s.error = undefined;
		this.settle(r);
		await this.save(r);
	}

	private settle(r: JobRec) {
		if (!r.jobs.every((s) => s.done)) return;
		const failed = r.jobs.filter((s) => s.error);
		if (failed.length) r.error = failed.map((s) => s.error).join(' | ');
		const canceled = r.jobs.every((s) => s.status === 'cancelled');
		const lost = r.jobs.every((s) => s.status === 'lost');
		this.finish(
			r,
			canceled ? 'canceled' : lost ? 'lost' : failed.length === r.jobs.length ? 'failed' : 'done'
		);
	}
	private finish(r: JobRec, state: RecState = 'done') {
		// Concurrent paths (a double Stop, a poll landing during a cancel) may settle one record twice: count it once.
		if (!live(r)) return;
		const priced = requestCost(
			usageOf((r.response as { usage?: unknown } | undefined)?.usage),
			r.jobs.map((s) => usageOf(s.usage))
		);
		const { cost } = priced,
			reported = priced.reported || r.method !== 'POST'; // reads are free, as in Activity
		r.gens = cost.generations ?? 0;
		r.usd = cost.usd ?? 0;
		if (reported) delete r.costUnknown;
		else r.costUnknown = true;
		this.sessionGens += r.gens;
		this.sessionUsd += r.usd;
		this.sessionUnknown += Number(!reported);
		r.state = state;
		r.finishedAt = this.deps.now();
	}

	// ---- user actions ----
	/** Confirm a stop already fenced by stopPaidScopeSubmissions, including after its approval closes. */
	async cancelQueuedPaidScope(scope: string, stop: 'canceled' | 'remaining', signal?: AbortSignal) {
		const late = stop === 'remaining';
		const records = [...this.recs.values()].filter(
			(record) =>
				record.activityScope === scope &&
				!this.persisting.has(record.id) &&
				(!late || (record.method === 'POST' && record.submittedAt == null && !record.jobs.length))
		);
		await Promise.all(
			records.map(async (record) => {
				if (queuedWithoutJobs(record)) await this.cancel(record.id, true);
				else if (
					record.state === 'canceled' &&
					!record.requestStarted &&
					!record.jobs.length &&
					this.failedConditionalWrite(record.id)
				) {
					const stored = await this.saveIf(record, queuedWithoutJobs);
					if (stored) {
						this.recs.set(stored.id, stored);
						this.emit();
					}
				}
				// A scheduler write can still be replacing the durable pre-POST marker.
				// Confirm cancellation only after the ledger can survive a reload.
				if (this.recs.get(record.id)?.state === 'submitting' || this.unsaved(record.id)) {
					const stored = await this.waitForStoredRecord(
						record.id,
						(current) => current.state !== 'submitting' || current.submittedAt != null,
						signal
					);
					// The scheduler may have returned a pre-POST record to the queue while paused.
					if (queuedWithoutJobs(stored) && stored.submittedAt == null)
						await this.cancel(record.id, true);
				}
			})
		);
	}

	private failedConditionalWrite(id: string) {
		const write = this.writes.get(id);
		// A scheduler cancellation may still have a persisted submitting row.
		// Leave its plain write and automatic retry in charge of that transition.
		return !!write?.failed && !write.pending && !write.retry;
	}

	async cancel(id: string, queuedOnly = false): Promise<void> {
		if (this.reloading)
			await this.reloading.catch(() => {
				throw new LocalizedError(
					'PixelDoll could not finish loading your saved work.',
					'state.update.loadFailed'
				);
			});
		const r = this.recs.get(id);
		if (!r || (queuedOnly && r.state !== 'queued')) return;
		const stopping = this.stopping.get(id);
		if (stopping) return stopping;
		if (!queuedOnly) delete r.autoCanceledAttempts; // an explicit user cancellation is never reopened by recovery
		// The leader owns submission and the key: it stops what it is sending or running.
		if (this.role === 'follower' && (r.state === 'running' || r.state === 'submitting'))
			return this.relayStop(id);
		if (r.state === 'submitting' && !queuedOnly) {
			// Not sent yet: the last check before the request leaves sees this stop and sends nothing. Already sent: a stop
			// saved now would lose to the receipt, so it is stopped once it runs.
			this.userStops.add(id);
			try {
				await this.waitForStoredRecord(
					id,
					(record) => record.state !== 'submitting',
					AbortSignal.timeout(STOP_REPLY_MS)
				);
			} catch (error) {
				console.error('stop a starting job', error);
				throw new LocalizedError(
					'PixelLab did not confirm the stop, so it may still run and charge. Check Activity.',
					'activity.stopNotConfirmed'
				);
			}
			return this.cancel(id);
		}
		if (r.state === 'queued') {
			// Canceled in memory first: if the save fails this tab still never sends it, and the caller reports the failure.
			r.state = 'canceled';
			r.finishedAt = this.deps.now();
			// another tab may already have persisted `submitting` or a job receipt: never overwrite it with a stale cancel
			let stored: JobRec | null;
			try {
				stored = await this.saveIf(r, queuedOnly ? queuedWithoutJobs : unsentForExplicitStop);
			} catch (error) {
				// The leader still reads an unsaved cancel as waiting, and could start it in a slot another stop frees.
				if (queuedOnly || this.role !== 'follower' || !this.chan) throw error;
				console.error('save cancel', error);
				return this.relayStop(id);
			}
			if (stored) {
				this.recs.set(id, stored);
				this.emit();
				if (!queuedOnly && (stored.state === 'running' || stored.state === 'submitting'))
					await this.cancel(id);
				return;
			}
			this.submitScopes.delete(r.id);
			return;
		}
		if (r.state !== 'running') return this.save(r);
		const pending = Promise.resolve()
			.then(() => this.stopRunning(r))
			.finally(() => this.stopping.delete(id));
		this.stopping.set(id, pending);
		return pending;
	}
	/** A Stop that came while this tab was sending the record outlives any wait for it: once the submission settles, a
	 *  record put back in line or accepted by PixelLab is stopped too, so neither a later retry nor a late receipt escapes. */
	private settleUserStop(id: string) {
		if (!this.userStops.has(id)) return;
		const r = this.recs.get(id);
		if (r?.state === 'submitting') return;
		this.userStops.delete(id);
		if (r?.state === 'queued' || r?.state === 'running')
			void this.cancel(id).catch((error: unknown) => console.error('stop after sending', error));
	}
	/** Ask the leader, which owns submission, the job and the key that started it, to stop it; never write its record. */
	private async relayStop(id: string) {
		if (!this.chan)
			throw new LocalizedError(
				'Stop this job in the tab that is running it.',
				'activity.stopInRunningTab'
			);
		const reply = crypto.randomUUID();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const answer = await new Promise<boolean | undefined>((res) => {
			this.stopReplies.set(reply, res);
			timer = setTimeout(() => res(undefined), STOP_REPLY_MS);
			this.chan!.postMessage({ stop: id, stopReply: reply } satisfies Msg);
		}).finally(() => {
			clearTimeout(timer);
			this.stopReplies.delete(reply);
		});
		if (answer === undefined)
			throw new LocalizedError(
				'The tab running this job has not confirmed the stop yet. Check Activity in a moment; if it is still running, stop it in that tab.',
				'activity.stopNoAnswer'
			);
		if (!answer)
			throw new LocalizedError(
				'PixelLab did not confirm the stop, so it may still run and charge. Check Activity.',
				'activity.stopNotConfirmed'
			);
	}
	private async stopRunning(r: JobRec) {
		let unconfirmed = false;
		for (const s of r.jobs) {
			const finished = () => s.done || s.remoteDone || s.status === 'completed';
			if (finished()) continue;
			try {
				const stopped = await this.deps.api<{ usage?: Usage | null } | undefined>(
					this.key,
					'DELETE',
					`/background-jobs/${encodeURIComponent(s.id)}`,
					undefined,
					undefined,
					{
						queueId: r.id,
						queueTag: r.tag,
						activityScope: r.activityScope,
						label: `Stop ${r.label}`,
						background: false
					}
				);
				if (finished()) continue;
				s.done = true;
				s.status = 'cancelled';
				s.usage = stopped?.usage; // the cancel response is the job's final usage report
			} catch (e) {
				if (finished()) continue;
				s.error = (e as Error).message; // 400/409: already finished -> polling picks up the result
				// Any other refusal or no answer: the job may still run and charge, so the stop must not look done.
				if (!(e instanceof ApiError && (e.status === 400 || e.status === 409))) unconfirmed = true;
			}
		}
		this.settle(r);
		try {
			await this.save(r);
		} catch (error) {
			// The job may still run and charge: that warning must not give way to the save failure.
			if (!unconfirmed) throw error;
			console.error('save stop', error);
		}
		if (unconfirmed)
			throw new LocalizedError(
				'PixelLab did not confirm the stop, so it may still run and charge. Check Activity.',
				'activity.stopNotConfirmed'
			);
	}
	/** Save again a cancel whose save failed; meanwhile it stays canceled in this tab. A stopped running record is this tab's
	 *  own, already settled with the stop's usage: saved as is. A queued-only cancel still loses to another tab's submission
	 *  or receipt, which is adopted and, when running, stopped like any running cancel. */
	async retryCancelSave(id: string) {
		if (this.reloading) await this.reloading; // this tab is taking over leadership: its records are being read again
		const r = this.recs.get(id);
		if (!r) return;
		if (r.jobs.length) return this.save(r); // the save a running cancel ends with, whatever its jobs settled to
		if (r.state !== 'canceled') return;
		const stored = await this.saveIf(
			r,
			r.autoCanceledAttempts ? queuedWithoutJobs : unsentForExplicitStop
		);
		if (!stored) {
			this.submitScopes.delete(id);
			return;
		}
		this.recs.set(id, stored);
		this.emit();
		if (stored.state === 'running') await this.cancel(id);
	}
	/** Leader/solo: delete finished records unless `keep` says something still needs them (drafts re-read their calls, resumable
	 * creates/moves re-attach through the request cache: R6 P1-2). Returns the number deleted. */
	async clearFinished(keep: (r: JobRec) => boolean): Promise<number> {
		if (this.role === 'follower') return 0; // the leader owns the ledger
		let n = 0;
		const reconciled = new Map<string, boolean>();
		try {
			for (const r of [...this.recs.values()])
				if (!live(r) && !this.unsaved(r.id) && !keep(r)) {
					const scope = paidPostScope(r.method, r.activityScope);
					if (scope) {
						if (!reconciled.has(scope)) {
							const jobs = [...this.recs.values()].filter((job) => job.activityScope === scope);
							let saved = false;
							if (jobs.every((job) => !live(job) && !this.unsaved(job.id))) {
								const paid = await import('../../studio/automation/paid/index.ts').catch(
									(error: unknown) => {
										console.warn(
											'PixelDoll kept paid Activity while AI app tools were unavailable.',
											error
										);
									}
								);
								if (paid) saved = await paid.reconcilePaidActivity(scope, jobs);
							}
							reconciled.set(scope, saved);
						}
						if (!reconciled.get(scope)) continue;
					}
					await this.deps.del(r.id); // a failed delete stays listed and fails Clear finished, instead of returning on reload
					this.recs.delete(r.id);
					n++;
				}
		} finally {
			this.chan?.postMessage({ sync: true } satisfies Msg);
			this.emit();
		}
		return n;
	}
	/** No active work or queued work this tab can drive. This lets an idle leader hand over to the original account. */
	// A finished record not stored yet still holds work: its results must survive cleanup until it is saved.
	idle = () =>
		![...this.recs.values()].some(
			(r) =>
				live(r) &&
				(r.state !== 'queued' ||
					!r.submitCredential ||
					this.submitMatches.get(r.submitCredential) !== false)
		) && !this.holdsUnsaved();
}

export const queue = new Queue();

// Fake API + in-memory store: persist-before-submit, 429 backoff, poll -> save, resume without resubmit, cache.
export async function selfTest() {
	const store = new Map<string, JobRec>(),
		blobs = new Map<string, Uint8Array>();
	let t = 1000,
		submits = 0,
		polls = 0,
		fail429 = 1;
	const pngB64 = bytesToBase64(
		new Uint8Array([
			0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 64, 0, 0, 0, 64
		])
	);
	const deps: Partial<Deps> = {
		now: () => t,
		put: async (k, r) => void store.set(k, structuredClone(r)),
		get: async (k) => structuredClone(store.get(k)),
		del: async (k) => store.delete(k),
		all: async () => [...store.values()].map((r) => structuredClone(r)),
		putBlob: async (b) => {
			const k = await sha256(b);
			blobs.set(k, b);
			return k;
		},
		getBlob: async (k) =>
			blobs.has(k) ? new Blob([blobs.get(k) as Uint8Array<ArrayBuffer>]) : undefined,
		fetchBytes: async () => base64ToBytes(pngB64),
		api: async <T>(_k: string, method: string, path: string, body?: unknown): Promise<T> => {
			if (method === 'POST') {
				const persisted = [...store.values()].find((r) => r.endpoint === path);
				console.assert(persisted?.state === 'submitting', 'ledger persisted before submit');
				console.assert(
					(body as { image?: { base64?: string } }).image?.base64 === pngB64,
					'input image rehydrated'
				);
				if (fail429-- > 0) throw new ApiError(429, 'retry', 'busy');
				submits++;
				return { background_job_ids: ['j1', 'j2'] } as T;
			}
			polls++;
			const id = path.split('/').pop();
			if (polls < 3)
				return {
					id,
					status: 'processing',
					created_at: '',
					last_response: { queue_position: 2 }
				} as T;
			return (
				id === 'j1'
					? {
							id,
							status: 'completed',
							created_at: '',
							usage: { type: 'generations', generations: 1.5 },
							last_response: { direction: 'south', images: [{ type: 'base64', base64: pngB64 }] }
						}
					: {
							id,
							status: 'completed',
							created_at: '',
							usage: { type: 'generations', generations: 0.5 },
							last_response: { storage_urls: { east: 'https://x/e.png' } }
						}
			) as T;
		}
	};
	const q = new Queue(deps);
	q.key = 'k';
	const req = {
		method: 'POST' as const,
		path: '/x',
		body: { image: { type: 'base64', base64: pngB64 }, seed: 1 }
	};
	const rec = await q.enqueue(req);
	console.assert(
		!JSON.stringify(store.get(rec.id)).includes(pngB64),
		'ledger stores blob refs, not base64'
	);
	await q.tick();
	console.assert(
		store.get(rec.id)?.state === 'queued' && q.current === 1 && store.get(rec.id)!.nextAt > t,
		'429 -> requeue with shared backoff and single probes'
	);
	t += 60_000;
	await q.tick();
	console.assert(
		submits === 1 &&
			store
				.get(rec.id)
				?.jobs.map((s) => s.id)
				.join() === 'j1,j2',
		'job ids persisted after submit'
	);
	// reload mid-job: new queue resumes polling, never resubmits
	const q2 = new Queue(deps);
	q2.key = 'k';
	await q2.load();
	for (let i = 0; i < 4; i++) {
		t += POLL_MS;
		await q2.tick();
	}
	const done = store.get(rec.id)!;
	console.assert(submits === 1, 'resume did not resubmit');
	console.assert(
		done.state === 'done' && done.gens === 2,
		`done with summed usage (${done.state}, ${done.gens})`
	);
	console.assert(
		done.jobs[0].results[0]?.label === 'south/0' &&
			done.jobs[1].results[0]?.label === 'east' &&
			done.jobs[1].results[0]?.w === 64,
		'results saved (inline + url)'
	);
	const again = await q2.enqueue(req);
	console.assert(again.id === rec.id && submits === 1, 'request-hash cache hit');
	console.assert(
		backoff(1, 1) === 2000 && backoff(10, 1) === 60000 && backoff(2, 0) === 2000,
		'backoff'
	);
	await robustTest();
	await offlineTest();
	await notStartedTest();
	await handoffTest();
	await idleHandoffTest();
	await disconnectedLockTest();
	await lockTest();
}

// B15 live: POST /characters/animations -> 500 "Failed to start any animation jobs" is a refusal: resent, not lost.
async function notStartedTest() {
	const store = new Map<string, JobRec>();
	let t = 1000,
		posts = 0;
	const q = new Queue({
		now: () => t,
		online: () => true,
		put: async (k, r) => void store.set(k, structuredClone(r)),
		get: async (k) => structuredClone(store.get(k)),
		del: async (k) => store.delete(k),
		all: async () => [...store.values()].map((r) => structuredClone(r)),
		putBlob: async () => 'x',
		getBlob: async () => undefined,
		fetchBytes: async () => new Uint8Array(),
		api: async <T>(_k: string, method: string): Promise<T> => {
			if (method === 'POST' && ++posts === 1)
				throw new ApiError(
					500,
					'retry',
					'POST /characters/animations -> 500: Failed to start any animation jobs',
					{ detail: 'Failed to start any animation jobs' }
				);
			return (
				method === 'POST'
					? { background_job_ids: ['j'] }
					: { id: 'j', status: 'processing', created_at: '' }
			) as T;
		}
	});
	q.key = 'k';
	const r = await q.enqueue({ method: 'POST', path: '/characters/animations', body: { seed: 1 } });
	await q.tick();
	console.assert(
		store.get(r.id)?.state === 'queued',
		`not started: requeued (${store.get(r.id)?.state})`
	);
	t += 60_000;
	await q.tick();
	console.assert(
		store.get(r.id)?.state === 'running' && posts === 2,
		`then resent once (${store.get(r.id)?.state} ${posts})`
	);
}

// B15: offline -> nothing is sent (no paid POST can be lost), a request with no answer pauses the queue, a free GET /balance
// probe resumes it once PixelLab answers again.
async function offlineTest() {
	const store = new Map<string, JobRec>();
	let t = 1000,
		online = false,
		net = false,
		posts = 0,
		probes = 0;
	const q = new Queue({
		now: () => t,
		online: () => online,
		put: async (k, r) => void store.set(k, structuredClone(r)),
		get: async (k) => structuredClone(store.get(k)),
		del: async (k) => store.delete(k),
		all: async () => [...store.values()].map((r) => structuredClone(r)),
		putBlob: async () => 'x',
		getBlob: async () => undefined,
		fetchBytes: async () => new Uint8Array(),
		api: async <T>(_k: string, method: string, path: string): Promise<T> => {
			if (net) throw new ApiError(0, 'retry', 'network error: Failed to fetch', { network: true });
			if (path === '/balance') {
				probes++;
				return {} as T;
			}
			if (method === 'POST') {
				posts++;
				return { background_job_id: `j${posts}` } as T;
			}
			return { id: 'j', status: 'processing', created_at: '' } as T;
		}
	});
	q.key = 'k';
	const a = await q.enqueue({ method: 'POST', path: '/a', body: { seed: 1 } });
	await q.tick();
	console.assert(
		q.paused === 'offline' && posts === 0 && store.get(a.id)?.state === 'queued',
		'browser offline: paused, nothing sent'
	);
	online = true;
	t += 1000;
	await q.tick();
	console.assert(q.paused === 'offline' && probes === 0, 'probe waits a few seconds');
	t += 3000;
	await q.tick();
	console.assert(
		!q.paused && probes === 1 && posts === 1 && store.get(a.id)?.state === 'running',
		`online again: probe, resume, submit (${q.paused} ${probes} ${posts})`
	);
	net = true;
	t += POLL_MS;
	await q.tick(); // the poll gets no answer
	const b = await q.enqueue({ method: 'POST', path: '/b', body: { seed: 2 } });
	t += 1000;
	await q.tick();
	console.assert(
		q.paused === 'offline' &&
			posts === 1 &&
			store.get(b.id)?.state === 'queued' &&
			store.get(a.id)?.state === 'running',
		'no answer: paused, next job kept queued, running job kept'
	);
	t += PROBE_MS;
	await q.tick();
	console.assert(q.paused === 'offline', 'a probe without an answer stays offline');
	net = false;
	t += PROBE_MS;
	await q.tick();
	console.assert(!q.paused && posts === 2, `answer again: resumed (${q.paused} ${posts})`);
}

// B13 (R6 P1-2, P1-3, P2-9, P2-10, P2-11): uncertain POSTs are never resent, refusals are; a missing input fails at once;
// a failing download backs off and gives up; a malformed result never becomes done; Clear finished keeps what callers need.
async function robustTest() {
	const store = new Map<string, JobRec>(),
		blobs = new Map<string, Uint8Array>(),
		posts: Record<string, number> = {};
	let t = 1000,
		gets = 0,
		fetches = 0;
	const png = new Uint8Array([
		0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 64, 0, 0, 0, 64
	]);
	const q = new Queue({
		now: () => t,
		put: async (k, r) => void store.set(k, structuredClone(r)),
		get: async (k) => structuredClone(store.get(k)),
		del: async (k) => store.delete(k),
		all: async () => [...store.values()].map((r) => structuredClone(r)),
		putBlob: async (b) => {
			const k = await sha256(b);
			blobs.set(k, b);
			return k;
		},
		getBlob: async (k) =>
			blobs.has(k) ? new Blob([blobs.get(k) as Uint8Array<ArrayBuffer>]) : undefined,
		fetchBytes: async () => {
			fetches++;
			throw new Error('GET https://x/e.png -> 403');
		},
		api: async <T>(_k: string, method: string, path: string): Promise<T> => {
			if (method === 'GET' && path.startsWith('/characters/')) {
				gets++;
				if (gets === 1) throw new ApiError(0, 'retry', 'network error: reset');
				return {} as T;
			}
			if (method === 'GET') {
				// polls: j-url completes with a storage URL, j-bad with a broken inline image
				const id = path.split('/').pop();
				if (id === 'j') return { id, status: 'processing', created_at: '' } as T;
				return (
					id === 'j-url'
						? {
								id,
								status: 'completed',
								created_at: '',
								last_response: { storage_urls: { east: 'https://x/e.png' } }
							}
						: {
								id,
								status: 'completed',
								created_at: '',
								last_response: { images: [{ type: 'base64' }] }
							}
				) as T;
			}
			posts[path] = (posts[path] ?? 0) + 1;
			if (path === '/net') throw new ApiError(0, 'retry', 'network error: Failed to fetch');
			if (path === '/gw') throw new ApiError(502, 'retry', 'POST /gw -> 502');
			if (path === '/busy' && posts[path] === 1)
				throw new ApiError(503, 'retry', 'POST /busy -> 503');
			return {
				background_job_id: path === '/url' ? 'j-url' : path === '/bad' ? 'j-bad' : 'j'
			} as T;
		}
	});
	q.key = 'k';
	const run = async (n: number, dt = 1000) => {
		for (let i = 0; i < n; i++) {
			t += dt;
			await q.tick();
		}
	};
	const net = await q.enqueue({ method: 'POST', path: '/net', body: { seed: 1 } });
	const gw = await q.enqueue({ method: 'POST', path: '/gw', body: { seed: 1 } });
	const busy = await q.enqueue({ method: 'POST', path: '/busy', body: { seed: 1 } });
	const ch = await q.enqueue({ method: 'GET', path: '/characters/c1' });
	const img = await q.enqueue({
		method: 'POST',
		path: '/img',
		body: { image: { type: 'base64', base64: bytesToBase64(png) }, seed: 1 }
	});
	blobs.clear(); // the input image vanished (cleared site data, GC bug)
	await run(1);
	await run(70, 1000);
	const st = (r: JobRec) => store.get(r.id)!;
	console.assert(
		st(net).state === 'lost' &&
			st(gw).state === 'lost' &&
			posts['/net'] === 1 &&
			posts['/gw'] === 1,
		`network error / 502 on a paid POST: lost, sent once (${st(net).state} ${posts['/net']}, ${st(gw).state} ${posts['/gw']})`
	);
	console.assert(/may have run/.test(st(net).error ?? ''), 'lost says the job may have run');
	console.assert(
		st(busy).state === 'lost' && posts['/busy'] === 1,
		`generic 503 is uncertain and never resent (${st(busy).state} ${posts['/busy']})`
	);
	console.assert(
		st(ch).state === 'done' && gets === 2,
		`GET retries after a network error (${st(ch).state} ${gets})`
	);
	console.assert(
		st(img).state === 'failed' && !posts['/img'] && /missing/.test(st(img).error ?? ''),
		`missing input image: failed, nothing sent (${st(img).state})`
	);

	const url = await q.enqueue({ method: 'POST', path: '/url', body: { seed: 2 } });
	const bad = await q.enqueue({ method: 'POST', path: '/bad', body: { seed: 2 } });
	await run(600); // 10 minutes of 1 s ticks
	console.assert(
		st(url).state === 'failed' &&
			fetches === MAX_TRIES &&
			/Download manually: https:\/\/x\/e.png/.test(st(url).error ?? ''),
		`failing download backs off and gives up (${st(url).state}, ${fetches} GETs)`
	);
	console.assert(
		st(bad).state === 'failed' &&
			!st(bad).jobs[0].results.length &&
			/malformed/.test(st(bad).error ?? ''),
		`malformed result is not done (${st(bad).state})`
	);

	const keep = new Set([url.id]);
	const n = await q.clearFinished((r) => keep.has(r.id));
	console.assert(
		store.has(url.id) && !store.has(bad.id) && !store.has(busy.id) && n === 6,
		`clear finished keeps referenced records and removes terminal unknowns (${n})`
	);
}

/** Wait for cross-tab state (BroadcastChannel, lock handoff) instead of counting ticks. A 2 s wall-clock deadline fails
 *  the assertion with its own message well inside Vitest's 5 s test timeout; delivery normally takes milliseconds. */
async function until(ok: () => boolean, step?: () => Promise<unknown>) {
	const end = performance.now() + 2000;
	while (!ok() && performance.now() < end) {
		await new Promise((r) => setTimeout(r, 10));
		await step?.();
	}
}

/** Every message posted on `channel` so far has reached every same-page listener: posted-message tasks run in posting
 *  order, so once a fresh probe arrives the earlier deliveries are done. Unlike a sleep, it cannot end early under load,
 *  so a "nothing happened" assertion after it really saw the messages. */
async function delivered(channel: string) {
	const id = crypto.randomUUID(),
		rx = new BroadcastChannel(channel),
		tx = new BroadcastChannel(channel);
	let arrived = false;
	rx.onmessage = (e) => {
		if ((e.data as { probe?: string })?.probe === id) arrived = true;
	};
	tx.postMessage({ probe: id });
	await until(() => arrived);
	rx.close();
	tx.close();
}

/** A minimal Web Locks stand-in: one holder, FIFO waiters, ifAvailable. */
function fakeLocks(): Pick<LockManager, 'request'> {
	let held = false;
	const waiters: (() => void)[] = [];
	const grant = async (cb: LockGrantedCallback<unknown>) => {
		held = true;
		try {
			return await cb({ name: LOCK, mode: 'exclusive' });
		} finally {
			held = false;
			waiters.shift()?.();
		}
	};
	return {
		request: ((
			_name: string,
			a: LockOptions | LockGrantedCallback<unknown>,
			b?: LockGrantedCallback<unknown>
		) => {
			const [opts, cb] = typeof a === 'function' ? [{} as LockOptions, a] : [a, b!];
			if (opts.ifAvailable && opts.signal)
				return Promise.reject(
					new DOMException('signal and ifAvailable cannot be combined', 'NotSupportedError')
				);
			if (!held) return grant(cb);
			if (opts.ifAvailable) return Promise.resolve(cb(null));
			return new Promise<unknown>((res) => waiters.push(() => res(grant(cb))));
		}) as LockManager['request']
	};
}

// Two tabs on one ledger: one leader submits, the follower never submits, never marks the leader's in-flight jobs lost, and
// takes over (and only then cleans up orphans) when the leader's tab goes away.
async function lockTest() {
	const store = new Map<string, JobRec>(),
		locks = fakeLocks();
	let t = 1000,
		submits = 0;
	const deps: Partial<Deps> = {
		now: () => t,
		locks,
		channel: `${LOCK}-selftest-${crypto.randomUUID()}`,
		put: async (k, r) => void store.set(k, structuredClone(r)),
		get: async (k) => structuredClone(store.get(k)),
		del: async (k) => store.delete(k),
		all: async () => [...store.values()].map((r) => structuredClone(r)),
		putBlob: async () => 'x',
		getBlob: async () => undefined,
		fetchBytes: async () => new Uint8Array(),
		api: async <T>(_k: string, method: string, path: string): Promise<T> => {
			if (method === 'POST' && path === '/hang') return new Promise<T>(() => {}); // in flight forever
			if (method === 'POST') {
				submits++;
				return { background_job_id: `j${submits}` } as T;
			}
			return { id: 'j', status: 'processing', created_at: '' } as T;
		}
	};
	const a = new Queue(deps),
		b = new Queue(deps);
	await a.connect();
	await b.connect();
	console.assert(
		a.role === 'leader' && b.role === 'follower' && b.snapshot().role === 'follower',
		`roles ${a.role}/${b.role}`
	);
	const spy = new BroadcastChannel(deps.channel!),
		heard: unknown[] = [];
	spy.onmessage = (e) => heard.push(e.data);
	b.setKey('synthetic-follower-token');
	await delivered(deps.channel!);
	console.assert(
		a.key === '' && b.key === 'synthetic-follower-token',
		'typed key stays private to the connected tab'
	);
	console.assert(
		!JSON.stringify(heard).includes('synthetic-follower-token'),
		'an origin-wide listener never receives typed credentials'
	);
	spy.postMessage({ key: 'synthetic-injected-token' }); // old or malicious same-origin sender
	spy.postMessage({ ask: true });
	await delivered(deps.channel!);
	console.assert(
		a.key === '' && b.key === 'synthetic-follower-token',
		'credential injection and key requests are ignored'
	);
	a.setKey('k');
	a.paused = 'auth';
	b.setKey('synthetic-replacement-token');
	await delivered(deps.channel!);
	console.assert(
		a.key === 'k' && a.paused === 'auth',
		'a follower cannot replace a rejected leader credential'
	);
	console.assert(
		!JSON.stringify(heard).includes('synthetic-replacement-token'),
		'replacement credentials are never broadcast'
	);
	b.setKey('');
	await until(() => !a.key);
	console.assert(a.key === '', 'credential-free Forget signal stops the leader');
	console.assert(
		!heard.some((m) => typeof (m as Record<string, unknown>).key === 'string'),
		'queue notifications never contain a key'
	);
	spy.close();
	a.setKey('k');
	b.setKey('k');
	const hang = await a.enqueue({ method: 'POST', path: '/hang', body: { seed: 1 } });
	void a.tick();
	await until(() => store.get(hang.id)?.state === 'submitting');
	console.assert(store.get(hang.id)?.state === 'submitting', 'leader submit in flight');
	const c = new Queue(deps); // a third tab opening now must not rewrite it to lost
	await c.connect();
	console.assert(
		c.role === 'follower' && store.get(hang.id)?.state === 'submitting',
		'follower load keeps the in-flight record'
	);
	const fromB = await b.enqueue({ method: 'POST', path: '/x', body: { seed: 2 } });
	const dupB = await b.enqueue({ method: 'POST', path: '/x', body: { seed: 2 } });
	t += 60_000;
	await b.tick();
	console.assert(
		submits === 0 && dupB.id === fromB.id,
		'follower never submits; same request = same record'
	);
	await a.tick();
	console.assert(
		submits === 1 && store.get(fromB.id)?.state === 'running',
		`leader merged and submitted the follower's job once (${submits})`
	);
	await b.sync();
	console.assert(
		b.snapshot().jobs.find((r) => r.id === fromB.id)?.state === 'running',
		'follower mirror sees the state'
	);
	// R6 P1-1: the same seeded request from both tabs before either saw the other's record -> one POST
	const dupReq = { method: 'POST' as const, path: '/dup', body: { seed: 42 } };
	const mineA = await a.enqueue(dupReq),
		fromB2 = { ...structuredClone(store.get(mineA.id)!), id: 'twin' }; // B wrote its copy before it saw A's
	store.set(fromB2.id, fromB2);
	t += 31_000;
	await a.tick(); // full re-read fallback adopts the twin
	console.assert(
		mineA.id !== fromB2.id &&
			store.get(fromB2.id)?.state === 'canceled' &&
			/duplicate/.test(store.get(fromB2.id)?.error ?? '') &&
			submits === 2,
		`leader drops the other tab's duplicate (${store.get(fromB2.id)?.state}, ${submits} POSTs)`
	);
	await until(() => b.snapshot().jobs.find((r) => r.id === mineA.id)?.state === 'running');
	console.assert(
		b.snapshot().jobs.find((r) => r.id === mineA.id)?.state === 'running',
		'follower mirror follows the leader by record id (no full re-read)'
	);
	a.disconnect(); // leader tab closed
	await until(() => b.role === 'leader' && store.get(hang.id)?.state === 'lost');
	console.assert(
		b.role === 'leader' && c.role === 'follower',
		`next tab takes over (${b.role}, ${c.role})`
	);
	console.assert(
		store.get(hang.id)?.state === 'lost',
		'orphaned submit is marked lost only by the new leader'
	);
	b.disconnect();
	c.disconnect();
}

// A keyless leader yields automatically; the follower runs its work without sharing its key or extra user steps.
async function handoffTest() {
	const store = new Map<string, JobRec>(),
		locks = fakeLocks();
	let t = 1000,
		posts = 0,
		usedKey = '';
	const deps: Partial<Deps> = {
		locks,
		now: () => t,
		channel: `${LOCK}-selftest-${crypto.randomUUID()}`,
		put: async (k, r) => void store.set(k, structuredClone(r)),
		get: async (k) => structuredClone(store.get(k)),
		all: async () => [...store.values()].map((r) => structuredClone(r)),
		api: async <T>(key: string, _method: string, path: string): Promise<T> => {
			if (path === '/balance') return {} as T;
			posts++;
			usedKey = key;
			return { usage: { type: 'generations', generations: 0.1 } } as T;
		}
	};
	const a = new Queue(deps),
		b = new Queue(deps);
	let restoring = true;
	a.canYieldToConnected = () => !restoring;
	await a.connect();
	await b.connect();
	let finishBusy!: () => void;
	const busy = (
		a as unknown as { guard(id: string, run: () => Promise<void>): Promise<void> }
	).guard(
		'handoff-busy',
		() =>
			new Promise<void>((resolve) => {
				finishBusy = resolve;
			})
	);
	b.setKey('synthetic-private-handoff-key');
	const rec = await b.enqueue({ method: 'POST', path: '/handoff', body: { seed: 123 } });
	t += FULL_SYNC_MS + 1;
	await a.tick();
	await b.tick();
	await delivered(deps.channel!); // b's keyReady reached the busy leader
	console.assert(
		a.role === 'leader' && posts === 0,
		'a keyless leader does not hand off until its existing work settles'
	);
	console.assert(a.key === '', 'keyless leader never borrows the follower credential');
	finishBusy();
	await busy; // no ledger save: guard completion must still notify waiting followers
	await delivered(deps.channel!);
	console.assert(a.role === 'leader' && posts === 0, 'Studio recovery also keeps ownership');
	restoring = false;
	await a.tick(); // no save or capacity change to prompt the connected follower to ask again
	await until(
		() => store.get(rec.id)?.state === 'done',
		() => b.tick()
	);
	await b.tick(); // a later tick must not submit again
	console.assert(
		b.role === 'leader' &&
			posts === 1 &&
			usedKey === 'synthetic-private-handoff-key' &&
			store.get(rec.id)?.state === 'done',
		'connected follower takes over and submits its queued work exactly once with its own key'
	);
	a.disconnect();
	b.disconnect();
}

// A tab with a waiting click takes the jobs from an idle leader at once; never while the leader has a job in flight or
// the app says that tab is mid-generation. It keeps asking until it leads, and the old leader does not ask back.
async function idleHandoffTest() {
	const store = new Map<string, JobRec>(),
		locks = fakeLocks();
	const deps: Partial<Deps> = {
		locks,
		now: () => 1000,
		channel: `${LOCK}-selftest-${crypto.randomUUID()}`,
		put: async (k, r) => void store.set(k, structuredClone(r)),
		get: async (k) => structuredClone(store.get(k)),
		all: async () => [...store.values()].map((r) => structuredClone(r))
	};
	const a = new Queue(deps),
		b = new Queue(deps),
		emit = () => (a as unknown as { emit(): void }).emit();
	await a.connect();
	await b.connect();
	let finishBusy!: () => void,
		appBusy = false;
	a.canYield = () => !appBusy;
	const busy = (
		a as unknown as { guard(id: string, run: () => Promise<void>): Promise<void> }
	).guard(
		'idle-handoff-busy',
		() =>
			new Promise<void>((resolve) => {
				finishBusy = resolve;
			})
	);
	b.requestHandoff();
	await delivered(deps.channel!);
	console.assert(
		a.role === 'leader' && b.role === 'follower',
		'a leader with a job in flight keeps the jobs'
	);
	appBusy = true;
	finishBusy();
	await busy;
	emit();
	await delivered(deps.channel!);
	await delivered(deps.channel!);
	console.assert(
		a.role === 'leader' && b.role === 'follower',
		'a leader the app reports mid-generation keeps the jobs'
	);
	appBusy = false; // no queue update follows: the follower's re-ask finds the leader idle
	await until(() => b.role === 'leader');
	console.assert(
		b.role === 'leader' && a.role === 'follower',
		'an idle leader hands the jobs to the tab that asked'
	);
	(b as unknown as { emit(): void }).emit();
	await delivered(deps.channel!);
	await delivered(deps.channel!);
	console.assert(
		b.role === 'leader' && a.role === 'follower',
		'the former leader rejoins as a follower and does not ask back'
	);
	b.requestHandoff(false);
	a.requestHandoff(false);
	a.disconnect();
	b.disconnect();
}

// A follower disconnected while waiting for the Web Lock must never become an active queue later (HMR/remount).
async function disconnectedLockTest() {
	const locks = fakeLocks();
	const deps: Partial<Deps> = { locks, all: async () => [], put: async () => {}, now: () => 1000 };
	const a = new Queue(deps),
		b = new Queue(deps),
		c = new Queue(deps);
	await a.connect();
	await b.connect();
	await c.connect();
	b.disconnect();
	a.disconnect();
	await until(() => c.role === 'leader');
	console.assert(
		b.role === 'follower' && c.role === 'leader',
		'disconnected follower skips lock takeover; next live tab becomes leader'
	);
	c.disconnect();
	// Disconnect during the asynchronous ledger load must also prevent restarting the ticker.
	let finish!: () => void;
	const slow = new Queue({
		...deps,
		locks: null,
		all: () =>
			new Promise((res) => {
				finish = () => res([]);
			})
	});
	let starts = 0;
	slow.start = () => {
		starts++;
	};
	const pending = slow.connect();
	slow.disconnect();
	finish();
	await pending;
	console.assert(starts === 0, 'disconnect during ledger load never restarts the queue timer');
}
