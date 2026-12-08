import { live, queue, type JobRec } from '../../lib/pixellab/queue.ts';
import { isBrowserToolSession } from '../../lib/renderer.ts';
import {
	creates,
	doc,
	genProgress,
	gens,
	moving,
	openingProjectId,
	paidStudioReady,
	moveWorkBlock,
	stoppedMoveDetails,
	store,
	type Gen
} from '../state.svelte.ts';
import {
	AgentError,
	checkAbort,
	MOVE_ADMISSION_ACTION,
	type Json,
	type ToolHandler
} from './contract.ts';
import { contextOf } from './callContext.ts';
import { jobError } from './jobError.ts';
import { pausedAction, waitCapSeconds } from './next.ts';
import { draftCandidateId } from './draftReview.ts';

export function pollDelay(ms: number, signal: AbortSignal) {
	if (signal.aborted) return Promise.resolve();
	return new Promise<void>((resolve) => {
		const done = () => {
			clearTimeout(timer);
			signal.removeEventListener('abort', done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal.addEventListener('abort', done, { once: true });
	});
}

export async function ready(signal: AbortSignal) {
	const loading = () => !paidStudioReady() || !!openingProjectId();
	for (let i = 0; i < 100 && loading(); i++) {
		await pollDelay(100, signal);
		checkAbort(signal);
	}
	checkAbort(signal);
	if (loading())
		throw new AgentError('PixelDoll is still loading. Try again shortly.', 'not_ready');
}

const draftOutcome = ({ phase, canceled, draft }: Gen) =>
	draft.acceptedAt ? 'saved' : canceled ? 'canceled' : phase;

export function draftSummary(g: Gen, jobs: JobRec[], includeScope = false) {
	const result = store.results[g.draft.spec.id];
	return {
		id: g.draft.spec.id,
		...(g.draft.acceptedAt ? { itemId: g.draft.spec.id } : {}),
		...(includeScope ? { activityId: g.draft.activityScope ?? null } : {}),
		characterId: g.draft.rigId,
		name: g.input.name,
		slot: g.input.slot,
		prompt: g.input.prompt,
		phase: g.phase,
		outcome: draftOutcome(g),
		percent: genProgress(g, jobs).pct,
		status: g.status,
		// The failing call's endpoint names the step the draft's own error leaves out.
		error: jobError(
			g.error,
			g.draft.calls
				?.map(({ recId }) => jobs.find((job) => job.id === recId))
				.find((job) => job?.error)?.endpoint
		),
		worn: doc.id === g.draft.rigId && doc.drafts[g.draft.spec.slot] === g.draft.spec.id,
		qaWarnings: result?.qa?.warnings ?? [],
		failedCalls: result?.qa ? [...result.qa.failCalls.values()].flat() : []
	};
}

type ActivityEntry = Record<string, Json>;
const isEntry = (value: Json): value is ActivityEntry =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const LIVE_OUTCOMES = new Set<Json>([
	'pending',
	'waiting_approval',
	'queued',
	'submitting',
	'running'
]);
const active = (entry: ActivityEntry) =>
	entry.running === true ||
	entry.hasPendingJobs === true ||
	entry.chargePending === true ||
	entry.answer === 'pending' ||
	[entry.outcome, entry.state].some((state) => state !== undefined && LIVE_OUTCOMES.has(state));
const outcomeRevision = (entries: ActivityEntry[]) =>
	JSON.stringify(
		entries.map((entry) => [
			entry.activityId ?? entry.id,
			LIVE_OUTCOMES.has(entry.outcome ?? entry.state ?? null)
				? 'pending'
				: (entry.outcome ?? entry.state),
			entry.answer,
			entry.error,
			entry.nextAction,
			entry.stopAction,
			entry.chargePending,
			entry.hasPendingJobs
		])
	);

export async function waitForDecision(
	waitSeconds: unknown,
	signal: AbortSignal,
	busy: () => boolean
) {
	const end = performance.now() + 1000 * Number(waitSeconds ?? 5);
	while (busy() && performance.now() < end) {
		checkAbort(signal);
		await pollDelay(Math.min(100, Math.max(0, end - performance.now())), signal);
	}
	checkAbort(signal);
}

const ACTIVITY_LIMIT = 30;
/** Another connection's queue jobs that show unasked: live ones, and lost ones whose charge is unknown. */
const SHOWN_EARLIER_JOB = new Set<JobRec['state']>(['queued', 'submitting', 'running', 'lost']);

/** Another connection's item draft: enough to wait for it, without its prompt, name, slot or review notes. */
function earlierDraft(g: Gen, jobs: JobRec[]): ActivityEntry {
	return {
		id: g.draft.spec.id,
		activityId: g.draft.activityScope ?? null,
		characterId: g.draft.rigId,
		kind: 'item',
		phase: g.phase,
		outcome: draftOutcome(g),
		percent: genProgress(g, jobs).pct,
		ownedByThisConnection: false
	};
}

async function activity(ids: string[], session?: string) {
	const { paidActivity } = await import('./paid/index.ts');
	const snapshot = queue.snapshot();
	const moveId = (characterId: string, id: string) => `move:${characterId}/${id}`;
	const targets: [string, string | undefined][] = [
		...snapshot.jobs.map((job): [string, string | undefined] => [job.id, job.activityScope]),
		...creates.map(({ id, spec }): [string, string | undefined] => [id, spec.activityScope]),
		...moving.queued.map(({ projectId, spec }): [string, string | undefined] => [
			moveId(projectId, spec.id),
			spec.activityScope
		])
	];
	if (moving.spec)
		targets.push([moveId(moving.projectId, moving.spec.id), moving.spec.activityScope]);
	const scopes = targets.flatMap(([target, scope]) =>
		scope && ids.includes(target) ? [scope] : []
	);
	const { agentWork, budget } = await paidActivity(session, [...new Set([...ids, ...scopes])], ids);
	const { interactionsFor } = await import('./interactions.ts');
	const interactions = interactionsFor(session);
	const workEntries = agentWork.filter(isEntry);
	const owned = new Set(
		workEntries
			.filter((entry) => entry.ownedByThisConnection !== false)
			.map((entry) => entry.activityId)
	);
	const earlier = (scope?: string) => !!scope?.startsWith('paid:') && !owned.has(scope);
	// Another connection's paid work shows only while it runs, so a reconnected AI app waits for it instead of buying it again.
	const visible = (scope: string | undefined, running: boolean) => running || !earlier(scope);
	const mark = (scope?: string): ActivityEntry =>
		earlier(scope) ? { ownedByThisConnection: false } : {};
	const matches = (...keys: (Json | undefined)[]) =>
		!ids.length || keys.some((key) => typeof key === 'string' && ids.includes(key));
	let truncated = false;
	const recent = <T>(entries: T[]) => {
		truncated ||= entries.length > ACTIVITY_LIMIT;
		return entries.slice(0, ACTIVITY_LIMIT);
	};
	const work = recent(
		workEntries.filter((entry) => matches(entry.id, entry.activityId, entry.targetId))
	);
	const itemDrafts = await Promise.all(
		recent(
			gens
				.filter(
					({ draft, phase }) =>
						visible(draft.activityScope, phase === 'running') &&
						matches(draft.spec.id, draft.activityScope)
				)
				.reverse()
		).map(async (g) =>
			earlier(g.draft.activityScope)
				? earlierDraft(g, snapshot.jobs)
				: {
						...draftSummary(g, snapshot.jobs, true),
						draftId: g.draft.spec.id,
						candidateId: (await draftCandidateId(g)) ?? null
					}
		)
	);
	const characterCreations = recent(
		creates
			.filter(
				({ id, spec, projectId, running }) =>
					visible(spec.activityScope, running) && matches(id, spec.activityScope, projectId)
			)
			.reverse()
	).map(({ id, spec, projectId, running, progress, error }) => ({
		id,
		activityId: spec.activityScope ?? null,
		characterId: projectId || null,
		...(!earlier(spec.activityScope) && { name: spec.name }),
		outcome: running ? 'running' : error ? 'failed' : projectId ? 'created' : 'stopped',
		step: progress?.step ?? null,
		error: jobError(error),
		...mark(spec.activityScope)
	}));
	const moveEntry = (projectId: string, spec: { id: string; activityScope?: string }) => ({
		id: moveId(projectId, spec.id),
		activityId: spec.activityScope ?? null,
		characterId: projectId,
		move: spec.id,
		moveId: spec.id,
		...mark(spec.activityScope)
	});
	const moveBlock = moveWorkBlock();
	const moveRunning = !moving.done && !moving.error && moveBlock !== 'stopped_work';
	const current =
		moving.spec && visible(moving.spec.activityScope, moveRunning)
			? moveEntry(moving.projectId, moving.spec)
			: null;
	const stopped =
		current && moveBlock === 'stopped_work' ? stoppedMoveDetails(snapshot.jobs) : undefined;
	const receipt =
		stopped && workEntries.find(({ activityId }) => activityId === current?.activityId);
	let recoveryAction: string = MOVE_ADMISSION_ACTION.stopped_work;
	if (stopped?.repairReviewPending) {
		recoveryAction = MOVE_ADMISSION_ACTION.move_review;
	} else if (stopped?.hasPendingJobs && snapshot.role === 'follower') {
		recoveryAction =
			'Ask the user to check the queue in the PixelDoll tab that runs generation before retrying.';
	} else if (stopped?.hasPendingJobs && snapshot.paused) {
		// The hint beside it checks what this connection lists; this sentence names the usual tool.
		recoveryAction = pausedAction(snapshot.paused, () => true);
	} else if (stopped?.hasPendingJobs === null) {
		recoveryAction =
			'Whether requests are still pending is unknown. Wait, then call get_activity again before retrying this Move.';
	} else if (
		stopped &&
		moving.queued.length &&
		!(
			receipt &&
			moving.queued.every(
				({ projectId, spec }) =>
					projectId === moving.projectId && owned.has(spec.activityScope ?? '')
			)
		)
	) {
		recoveryAction =
			'Ask the user to recover or dismiss this Move in PixelDoll and review the Moves waiting behind it.';
	} else if (stopped && snapshot.role === 'follower') {
		recoveryAction =
			'Ask the user to recover or dismiss this Move in the PixelDoll tab that runs generation.';
	} else if (stopped && receipt && !isBrowserToolSession(session)) {
		recoveryAction = 'Call review_paid_attempt with this activityId for recovery options.';
	} else if (stopped?.hasPendingJobs) {
		recoveryAction =
			'Wait for these jobs to settle and check get_activity again, or ask the user to dismiss this Move in Studio.';
	}
	const move =
		current && matches(current.id, current.activityId)
			? {
					...current,
					running: moveRunning,
					outcome: moveRunning ? 'running' : moving.error ? 'failed' : 'done',
					done: moving.done,
					...(stopped && {
						outcome: 'stopped',
						...stopped,
						mayHaveUnknownCharge:
							receipt?.mayHaveUnknownCharge === true ? true : stopped.mayHaveUnknownCharge,
						nextAction: recoveryAction
					}),
					step: moving.progress?.step ?? null,
					error: jobError(moving.error)
				}
			: null;
	const queuedMoves = recent(
		moving.queued
			// position 1 starts next
			.map(({ projectId, spec }, index) => ({
				...moveEntry(projectId, spec),
				state: 'queued',
				position: index + 1
			}))
			.filter(({ activityId }) => visible(activityId ?? undefined, true))
			.filter((entry) => matches(entry.id, entry.activityId))
	);
	const jobs = recent(
		snapshot.jobs
			.filter(
				(job) =>
					visible(job.activityScope, SHOWN_EARLIER_JOB.has(job.state)) &&
					matches(job.id, job.activityScope)
			)
			.sort(
				(a, b) =>
					Number(ids.includes(b.id)) - Number(ids.includes(a.id)) || b.createdAt - a.createdAt
			)
	).map(({ id, state, label, activityScope, gens, usd, costUnknown, error, jobs, endpoint }) => ({
		id,
		state,
		...(!earlier(activityScope) && { label }),
		activityId: activityScope ?? null,
		generations: gens,
		usd,
		costUnknown: !!costUnknown,
		error: jobError(jobs.find((job) => job.error)?.error ?? error, endpoint),
		...mark(activityScope)
	}));
	return {
		tabRole: snapshot.role,
		paused: snapshot.paused,
		jobs: snapshot.counts,
		session: {
			generations: snapshot.sessionGens,
			usd: snapshot.sessionUsd,
			unpricedCalls: snapshot.sessionUnknown,
			// Sent requests still running count in the totals only once PixelLab reports their usage.
			pendingCalls: snapshot.jobs.filter(
				(job) => job.method === 'POST' && job.submittedAt != null && live(job)
			).length
		},
		agentWork: work,
		budget,
		interactions,
		itemDrafts,
		characterCreations,
		move,
		...(moveBlock && {
			moveAdmission: {
				code: moveBlock === 'move_review' ? 'needs_user' : moveBlock,
				reason: moveBlock,
				nextAction: move?.nextAction ?? MOVE_ADMISSION_ACTION[moveBlock]
			}
		}),
		queuedMoves,
		queue: jobs,
		truncated
	};
}

function matching(
	state: Awaited<ReturnType<typeof activity>>,
	ids: string[],
	strict: boolean
): ActivityEntry[] {
	const entries = [
		...state.agentWork,
		...state.interactions,
		...state.itemDrafts,
		...state.characterCreations,
		...(state.move ? [state.move] : []),
		...state.queuedMoves,
		...state.queue
	];
	if (!ids.length) return entries;
	return ids.map((id) => {
		const entry = entries.find(
			(entry) =>
				entry.id === id || entry.activityId === id || ('targetId' in entry && entry.targetId === id)
		);
		if (!entry && strict)
			throw new AgentError(`No activity with id "${id}". Call get_activity.`, 'not_found');
		return entry ?? { activityId: id, outcome: 'not_found' };
	});
}

/** Keep work and its Studio status together. Individual provider calls are detail, except
 * when explicitly requested by job ID or when there is no parent activity to follow. */
function activityEntries(state: Awaited<ReturnType<typeof activity>>, ids: string[]) {
	const rows = [
		...state.agentWork,
		...state.interactions,
		...state.itemDrafts.map((draft) => ({ kind: 'item', draftId: draft.id, ...draft })),
		...state.characterCreations.map((creation) => ({ kind: 'character', ...creation })),
		...(state.move ? [{ kind: 'move', ...state.move }] : []),
		...state.queuedMoves.map((move) => ({ kind: 'move', ...move }))
	];
	const entries = new Map<Json, ActivityEntry>();
	for (const row of rows) {
		const entry: ActivityEntry = row;
		const key = entry.activityId ?? entry.id;
		entries.set(key, { ...entry, ...entries.get(key) });
	}
	for (const job of state.queue) {
		const explicit = ids.includes(job.id);
		const key = explicit ? job.id : (job.activityId ?? job.id);
		if (entries.has(key)) continue;
		if (explicit || ids.includes(String(key)) || (!ids.length && SHOWN_EARLIER_JOB.has(job.state)))
			entries.set(key, { ...job, kind: 'job' });
	}
	return [...entries.values()].filter(
		(entry) =>
			!ids.length ||
			[entry.id, entry.activityId, entry.targetId].some(
				(id) => typeof id === 'string' && ids.includes(id)
			)
	);
}

export const getActivity: ToolHandler = async (args, signal, session) => {
	// The AI app's reported name, which every desktop call carries; the catalog does not ask the broker to pass it.
	const cap = waitCapSeconds(contextOf(signal)?.client);
	const until = Date.now() + 1000 * Math.min(cap, Number(args.waitSeconds ?? cap));
	await ready(signal);
	const ids = (args.ids as string[] | undefined) ?? [];
	let state = await activity(ids, session);
	let entries = matching(state, ids, true);
	// Unlisted queue work (such as a Studio retry) still counts, so stillRunning agrees with jobs.
	const busy = () =>
		entries.some(active) || (!ids.length && state.jobs.running + state.jobs.pending > 0);
	// A plain lookup waits only for this connection's work. Pass ids or an explicit wait to follow other work.
	const ownWorkOnly = !ids.length && args.waitSeconds === undefined;
	const ownWork = () => [
		...state.agentWork.filter((entry) => entry.ownedByThisConnection !== false),
		...state.interactions
	];
	const waiting = () => (ownWorkOnly ? ownWork().some(active) : busy());
	const current = () =>
		outcomeRevision(ownWorkOnly ? ownWork() : activityEntries(state, ids)) +
		JSON.stringify([state.paused, state.moveAdmission]);
	const initial = current();
	let changed = false;
	while (!changed && waiting() && Date.now() < until) {
		await pollDelay(Math.min(1000, until - Date.now()), signal);
		checkAbort(signal);
		state = await activity(ids, session);
		entries = matching(state, ids, false);
		changed = current() !== initial;
	}
	checkAbort(signal);
	return {
		data: {
			...state,
			...(ids.length ? { matched: entries } : {}),
			...(args.detail !== 'full' && {
				activities: [
					...activityEntries(state, ids),
					...entries.filter((entry) => entry.outcome === 'not_found')
				]
			}),
			// The work this lookup follows: a plain lookup reports only this connection's own work.
			stillRunning: waiting(),
			changed
		} as Json
	};
};

const WORK_GROUPS: Record<string, 'running' | 'review' | 'approval' | 'stopped'> = {
	queued: 'running',
	running: 'running',
	review: 'review',
	waiting_approval: 'approval',
	stopped: 'stopped',
	unknown: 'stopped'
};

/** Work in progress in a few counts, so an agent that lost track (a new session or compaction) sees it in the
 *  overview. Earlier connections' running work counts too: it must be waited for, never bought again. */
export async function workSummary(session?: string): Promise<Record<string, Json>> {
	const state = await activity([], session);
	const counts: Record<string, number> = {};
	for (const { outcome } of activityEntries(state, [])) {
		const group = WORK_GROUPS[String(outcome)];
		if (group) counts[group] = (counts[group] ?? 0) + 1;
	}
	return { ...counts, ...(state.paused && { paused: state.paused }) };
}
