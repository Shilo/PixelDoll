import { app, getKeyRevision } from '../../../lib/app.svelte.ts';
import { sha256, stableStringify } from '../../../lib/image/hash.ts';
import { LocalizedError, message, type Message } from '../../../lib/message.ts';
import {
	CREDIT_USD_PER_GENERATION,
	paysWithCredits,
	tierDecision
} from '../../../lib/pixellab/plans.ts';
import {
	authorizePaidScope,
	live,
	queue,
	stopPaidScopeSubmissions,
	type JobRec
} from '../../../lib/pixellab/queue.ts';
import { invoke } from '../../../desktop/native.ts';
import {
	isAssistantSession,
	isBrowserAutomation,
	isBrowserToolSession,
	isDesktop
} from '../../../lib/renderer.ts';
import * as db from '../../../lib/store/db.ts';
import {
	keptMoveReceiptKey,
	keptStateReceiptKey,
	type KeptMoveReceipt,
	type KeptStateReceipt,
	type StoredProject
} from '../../../lib/store/project.ts';
import { shopCandidateKey } from '../../../lib/store/shop-batches.ts';
import { hasCompleteCells, missingFrames } from '../../../lib/dress/dress.ts';
import { editedFrames } from '../../../lib/frames/history.ts';
import type { CellKey, DirectionName, Provenance } from '../../../lib/store/manifest.ts';
import type { MoveSpec } from '../../create.ts';
import {
	cancelQueuedPaidMoves,
	creates,
	dismissStoppedMove,
	dismissStoppedSetup,
	gens,
	moving,
	paidStudioReady,
	queueMoves,
	settingUp,
	stoppedMove,
	stoppedSetup,
	type PaidMoveWork
} from '../../state.svelte.ts';
import { PRESETS } from '../../characterConfig.ts';
import { jobError } from '../jobError.ts';
import { PAID_BY_KIND, WAIT_SECONDS, waitCapSeconds, type NextStep } from '../next.ts';
import { cancelInteractions, confirmationReply, routeAdvice } from '../interactions.ts';
import { aliasConfirmation } from '../confirmRequest.ts';
import {
	AgentError,
	NotConnectedError,
	checkAbort,
	ALREADY_FINISHED,
	LOST_EARLIER,
	cleanClientName,
	finishedOutcome,
	MoveAdmissionError,
	SENT_CHARGE_NOTE,
	WORK_ADMISSION_ACTION,
	WorkAdmissionError,
	UUID_V4,
	type Json,
	type ToolHandler,
	type ToolResult
} from '../contract.ts';
import {
	APPROVAL_UNAVAILABLE,
	askApproval,
	confirmIrreversible,
	requireApprovalSlot,
	type ApprovalAnswer
} from './approval.ts';
import { bindContext, contextOf, derive, type Route } from '../callContext.ts';
import {
	claimReceipt,
	Grant,
	GRANT_DURATION_MS,
	isReceiptRecord,
	isStoredReceipt,
	MAX_GENERATIONS,
	receiptView,
	type Receipt,
	type Outcome,
	type StoredReceipt
} from './ledger.ts';
import {
	characterPlan,
	equipmentPlan,
	itemPlan,
	importedMotionPlan,
	movePlan,
	type Plan,
	type Planned
} from './plans.ts';
import { accountUsd, modelGuidance, usdFields } from './modelGuidance.ts';
import { planQuote } from './quote.ts';
import type { EnhanceFailure, EnhanceKind, EnhanceRecovery } from './enhancePlan.ts';
import {
	paidStateAttempt,
	stateFitOutcome,
	stateOutcome,
	stoppedStateViews
} from './stateOutcome.ts';
import { candidateIdOf } from '../reviews.ts';
import { waitForDecision } from '../activity.ts';

import {
	AutomaticGrant,
	chargedForOperation,
	completeApprovedTotal,
	markSpendingAuditIncomplete,
	requestSpending,
	type SpendingRequest
} from '../../../desktop/spending.ts';

type Args = Record<string, unknown>;
type Request = {
	activityId: string;
	answer: ApprovalAnswer | 'pending' | 'failed';
	/** Set when the prompt never reached the user; not a refusal. */
	error?: { code: 'not_ready'; message: string };
	generations: number;
	/** The part of generations left from the budget it replaces. */
	carried?: number;
	approxUsd?: number;
	usdBasis: ReturnType<typeof accountUsd>['usdBasis'];
};
type Session = {
	admitting?: number;
	grant?: Grant;
	automatic?: AutomaticGrant;
	request?: Request;
	pending?: AbortController;
	pendingActivityId?: string;
	inlineStart?: string;
	refusals: number;
	inlineRefused?: boolean;
	/** Consecutive spending prompts that closed without an answer before notifications are quieted. */
	unanswered?: number;
	/** Declined control prompts, so one connection cannot ask the user forever. */
	controlRefusals: number;
};
const sessions = new Map<string, Session>();
/** Unanswered spending prompts in a row after which the next ones wait quietly in PixelDoll. */
const QUIET_AFTER_UNANSWERED = 2;
const active = new Set<string>();
// A one-start approval can cover a fitting step after review without exposing it as a general session budget.
type ReviewGrant = {
	grant: Grant;
	session: string;
	maximum: number;
	fit?: { kind: 'equipment' | 'stateFit'; args: Args };
	launching?: boolean;
};
const reviewGrants = new Map<string, ReviewGrant>();
function reviewApprovalActive({ grant, session }: ReviewGrant) {
	return (
		grant.active &&
		grant.revision === getKeyRevision() &&
		(isBrowserToolSession(session) || sessions.get(session)?.grant === grant)
	);
}
const RECEIPTS = 'studio-paid-receipts';

export function revokePaidSession(id: string) {
	for (const [activityId, approval] of reviewGrants)
		if (approval.session === id) reviewGrants.delete(activityId);
	cancelInteractions((session) => session === id);
	const session = sessions.get(id);
	sessions.delete(id);
	session?.pending?.abort();
	session?.automatic?.close();
}

export function revokeAllPaidSessions() {
	cancelInteractions((session) => !isAssistantSession(session));
	for (const id of sessions.keys()) if (!isAssistantSession(id)) revokePaidSession(id);
}

function sessionFor(id: string) {
	let session = sessions.get(id);
	if (!session) {
		session = { refusals: 0, controlRefusals: 0 };
		sessions.set(id, session);
	}
	return session;
}

function checkSpendingRefusals(scope: Session) {
	if (scope.refusals >= 2)
		throw new AgentError(
			'The user declined two spending requests, so this AI app connection cannot request spending again. Tell the user what was not made; spending can be requested again after they reconnect this AI app to PixelDoll.',
			'needs_user'
		);
}

function countUnanswered(scope: Session) {
	scope.unanswered = (scope.unanswered ?? 0) + 1;
}

function recordSpendingAnswer(scope: Session, answer: Request['answer']) {
	if (answer === 'denied') {
		scope.refusals++;
		scope.inlineRefused = true;
	}
	if (answer === 'timeout') countUnanswered(scope);
	else if (answer === 'allowed' || answer === 'denied') scope.unanswered = 0;
}

const BUDGET_NEXT: Partial<Record<Request['answer'], string>> = {
	pending:
		'Wait for the answer with get_activity and this activityId. Start nothing until it is allowed.',
	allowed:
		'The approved budget covers later starts until it runs out or expires. A later request adds to what is left.',
	denied:
		'The user declined. Stop, tell them what was not made, and ask before requesting spending again.',
	timeout:
		'The user did not answer in time. This is not a refusal: request it again when the user is back, or ask them in chat.'
};

/** A budget request with what the agent does next, so a denial reads as a stop and not as a retry. */
const requestView = (request: Request) => ({
	...request,
	...(BUDGET_NEXT[request.answer] && { nextAction: BUDGET_NEXT[request.answer] })
});

function budgetView(session?: Session) {
	const grant = session?.grant;
	return {
		...(grant &&
		!session?.automatic?.closed &&
		grant.revision === getKeyRevision() &&
		app.key &&
		!app.keyRejected
			? grant.view()
			: { active: false, approved: 0, remaining: 0, expiresAt: null }),
		request: session?.request ? requestView(session.request) : null
	};
}

function preflight(minimumTier: number) {
	if (!paidStudioReady())
		throw new AgentError('Studio is still loading or unavailable. Check PixelDoll.', 'not_ready');
	if (window.top !== window)
		throw new AgentError('Open PixelDoll in its own window for spending.', 'not_ready');
	if (!app.key || app.keyRejected || app.key !== queue.key) throw new NotConnectedError();
	if (queue.role === 'follower')
		throw new AgentError('Another PixelDoll tab runs generation jobs. Use that window.', 'busy');
	if (tierDecision(app.balance, { required: minimumTier }).kind === 'required')
		throw new AgentError(`This requires PixelLab Tier ${minimumTier} or higher.`, 'needs_user');
}

function approvalPurpose({
	purpose,
	maximum,
	checks
}: Pick<InlineBudget, 'purpose' | 'maximum' | 'checks'>) {
	const { usd, usdBasis } = accountUsd(maximum, checks);
	const formatted = usd === undefined ? '' : `$${usd.toFixed(usd > 0 && usd < 0.01 ? 4 : 2)}`;
	return message('desktop.generationPurpose.withEstimate', {
		work: purpose,
		cost: message('moves.estimate', { gens: maximum }),
		usd: formatted
			? message(usdBasis === 'credits' ? 'desktop.usdCreditEstimate' : 'desktop.usdEstimate', {
					usd: formatted
				})
			: ''
	});
}

type InlineBudget = {
	purpose: Message;
	details?: Plan['approvalDetails'];
	maximum: number;
	checks: number;
	target: number;
	approved(grant: Grant | undefined, answer: Request['answer'], error?: unknown): void;
};

async function requestBudget(
	args: Args,
	signal: AbortSignal,
	session?: string,
	clientName?: string,
	inline?: InlineBudget
): Promise<ToolResult> {
	const id = session;
	if (!id) throw new AgentError('Reconnect this AI app before requesting spending.', 'not_ready');
	if (isBrowserToolSession(id))
		throw new AgentError(
			'Browser assistants must approve each generation in PixelDoll.',
			'unsupported'
		);
	checkAbort(signal);
	preflight(0);
	const scope = sessionFor(id);
	// Only a new connection resets this, so the error names that instead of a retry that cannot work.
	checkSpendingRefusals(scope);
	if (scope.pending || (!inline && scope.inlineStart))
		throw new AgentError('A spending approval is already pending.', 'busy');
	if (scope.admitting)
		throw new AgentError(
			'A paid start is still being admitted. Check get_activity, then request the budget again.',
			'busy'
		);
	const requested = Number(args.generations);
	const purpose = inline
		? approvalPurpose(inline)
		: typeof args.purpose === 'string'
			? args.purpose.trim()
			: '';
	if (!purpose) throw new AgentError('Explain what the generations will be used for.');
	const revision = getKeyRevision();
	let grant: Grant | undefined;
	if (!inline)
		try {
			grant = new Grant(revision, requested);
		} catch {
			throw new AgentError(
				'Enter a budget from 0.01 to 500 generations, with up to two decimal places.'
			);
		}
	// What is left of the active budget carries into the new one, so asking again never drops money the user approved.
	// It is held out of the current budget while the user decides, so the total they see is never also spent meanwhile.
	const left = budgetView(scope);
	// Starts waiting in Studio's Move queue under the current budget keep their reservations: they move into the new one.
	const waiting = left.active
		? [...queuedStarts.values()].filter((start) => start.grant() === scope.grant)
		: [];
	const reservedForQueue =
		waiting.reduce((sum, start) => sum + Math.ceil(start.maximum * 100 - 1e-9), 0) / 100;
	if ((inline?.target ?? requested) + reservedForQueue > MAX_GENERATIONS)
		throw new AgentError(
			`Request at most ${Math.floor((MAX_GENERATIONS - reservedForQueue) * 100) / 100} generations: ${reservedForQueue} stay reserved for starts queued under the current budget, and a budget holds at most ${MAX_GENERATIONS}.`
		);
	const held = left.active
		? Math.floor(
				Math.min(left.remaining, MAX_GENERATIONS - reservedForQueue - (inline ? 0 : requested)) *
					100 +
					1e-6
			) / 100
		: 0;
	const release = held > 0 ? scope.grant?.reserve(held) : undefined;
	const remainder = release ? held : 0;
	const carried = Math.round((remainder + reservedForQueue) * 100) / 100;
	// The inline target is spendable after the queued reservations are carried over.
	const generations = inline ? Math.max(0, inline.target - remainder) : requested;
	const total = Math.round((generations + carried) * 100) / 100;
	const nextGrant = carried || !grant ? new Grant(revision, total) : grant;
	const exactScope = inline && !carried && inline.maximum === total;
	const { usd, usdBasis } = accountUsd(total, exactScope ? inline.checks : 0);
	// A flexible credit budget can pay for checks or generations at different prices.
	const estimate = usdBasis === 'credits' && !exactScope ? undefined : usd;
	const request: Request = {
		activityId: crypto.randomUUID(),
		answer: 'pending',
		generations: total,
		...(carried && { carried }),
		...(estimate !== undefined && { approxUsd: estimate }),
		usdBasis
	};
	const controller = new AbortController();
	const stopWatching = queue.subscribe(({ role }) => {
		if (role === 'follower' || nextGrant.revision !== getKeyRevision() || app.key !== queue.key)
			controller.abort();
	});
	scope.pending = controller;
	scope.pendingActivityId = request.activityId;
	const approvalSignal = derive(signal, controller.signal);
	// Where the prompt went, so the reply can tell the agent where the user answers.
	const caller = contextOf(approvalSignal);
	let reportRoute = (_route: Route) => {};
	const routed = new Promise<Route>((resolve) => (reportRoute = resolve));
	if (caller)
		bindContext(approvalSignal, {
			...caller,
			routed: (route) => {
				caller.routed?.(route);
				if (route.answer !== 'ai_app') reportRoute(route);
			}
		});
	const valid = () =>
		sessions.get(id) === scope &&
		!approvalSignal.aborted &&
		nextGrant.revision === getKeyRevision() &&
		!!app.key &&
		!app.keyRejected;
	const finish = () => {
		stopWatching();
		scope.pending = undefined;
		scope.pendingActivityId = undefined;
		// Allowed: the held part moved into the new budget, which replaced the old one. Otherwise it returns to it.
		release?.();
	};
	const activate = (automatic?: SpendingRequest) => {
		scope.automatic?.close();
		nextGrant.activate(request.activityId);
		// A start admitted meanwhile still holds its reservation on the old budget, so its share is not spendable twice.
		for (const start of waiting)
			if (start.rebind(nextGrant) === 'started') nextGrant.reserve(start.maximum);
		scope.automatic = automatic && new AutomaticGrant(automatic, nextGrant);
		scope.grant = nextGrant;
	};
	const clientLabel = cleanClientName(clientName) ?? 'AI app';
	const nativeSession = isDesktop() && !isAssistantSession(id);
	let spending: SpendingRequest | undefined;
	const cancelPending = () => {
		if (spending && !spending.result.automatic)
			void spending
				.cancel()
				.catch(() => console.warn('PixelDoll could not clear an unused approval.'));
	};
	let decisionError: unknown;
	const finishDecision = () => {
		try {
			finish();
		} finally {
			inline?.approved(
				scope.grant === nextGrant ? nextGrant : undefined,
				request.answer,
				decisionError
			);
		}
	};
	const failDecision = (error: unknown) => {
		if (request.answer !== 'allowed') request.answer = 'failed';
		request.error = { code: 'not_ready', message: paidStartError(error) };
		decisionError = error;
		cancelPending();
	};
	try {
		if (nativeSession) {
			try {
				spending = await requestSpending(
					id,
					request.activityId,
					total,
					clientLabel,
					nextGrant.revision,
					app.key,
					approvalSignal
				);
			} catch (error) {
				console.warn('PixelDoll could not check the automatic spending policy.', error);
			}
		}
		if (!valid() || spending?.result.automatic) {
			scope.request = request;
			request.answer = valid() ? 'allowed' : 'canceled';
			try {
				if (request.answer === 'allowed') activate(spending);
			} catch (error) {
				failDecision(error);
			} finally {
				if (spending && scope.grant !== nextGrant) {
					const cleanup = spending.result.automatic ? spending.settle(0) : spending.cancel();
					void cleanup.catch(() => console.warn('PixelDoll could not release an unused approval.'));
				}
				finishDecision();
			}
			return { data: { ...requestView(request), budget: budgetView(scope) } };
		}
		const pendingSpending = spending;
		let committed = false;
		// The AI app may ask only within its own daily allowance, which native spending checks again when recording.
		const hostRoom = pendingSpending
			? pendingSpending.result.hostLimit - pendingSpending.result.hostUsedToday
			: 0;
		const windowOnly = total > hostRoom;

		const decision = askApproval(
			{
				id: request.activityId,
				purpose,
				details: inline?.details,
				generations: total,
				...(carried && { carried }),
				usd: request.approxUsd,
				usdBasis: request.usdBasis,
				clientLabel,
				...(windowOnly && { windowOnly }),
				...((scope.unanswered ?? 0) >= QUIET_AFTER_UNANSWERED && { quiet: true }),
				...(pendingSpending && { chatRecordable: true }),
				...(pendingSpending && {
					autoApproval: {
						...pendingSpending.result,
						approvedToday: completeApprovedTotal(pendingSpending.result.approvedToday),
						blocked: pendingSpending.result.enabled
					}
				})
			},
			approvalSignal,
			pendingSpending &&
				(async (limit, answered, chat): Promise<ApprovalAnswer | void> => {
					if (!valid()) return 'canceled';
					if (chat) {
						// Confirmed in chat: it counts only once native spending records it within the chat allowance.
						try {
							await pendingSpending.approve(undefined, undefined, chat);
							committed = true;
							return;
						} catch (error) {
							if (error === 'spending_approval_expired') return 'timeout';
							console.warn('PixelDoll could not record an approval confirmed in chat.', error);
							return error === 'spending_chat_limit' ? 'unavailable' : 'canceled';
						}
					}
					if (answered) {
						// Approved in the AI app: it counts only once native spending records it.
						try {
							await pendingSpending.approve(undefined, answered);
							committed = true;
							return;
						} catch (error) {
							if (error === 'spending_approval_expired') return 'timeout';
							console.warn('PixelDoll could not record an approval made in the AI app.', error);
							return error === 'spending_host_limit' ? 'unavailable' : 'canceled';
						}
					}
					try {
						const result = await pendingSpending.approve(limit);
						committed = true;
						if (limit !== undefined && !result.policySaved)
							throw new Error('The spending policy changed.');
					} catch (error) {
						if (error === 'spending_approval_expired') return 'timeout';
						if (error === 'spending_invalid_request') return 'canceled';
						console.warn('PixelDoll could not save AI spending policy or activity.', error);
						if (limit !== undefined && valid()) {
							void import('../../state.svelte.ts')
								.then(({ toast }) =>
									toast(message('desktop.autoApprovalSaveFailed'), {
										tone: 'warning',
										report: false
									})
								)
								.catch(() => console.warn('PixelDoll could not show the auto-approval notice.'));
						}
						if (!committed) throw error;
					}
				}),
			cancelPending,
			() => countUnanswered(scope)
		);
		scope.request = request;
		const decided = decision
			.then((answer) => {
				request.answer = committed || valid() || answer === 'timeout' ? answer : 'canceled';
				if (request.answer === 'unavailable')
					request.error = { code: 'not_ready', message: APPROVAL_UNAVAILABLE };
				if (request.answer === 'allowed') {
					if (nativeSession && !pendingSpending) markSpendingAuditIncomplete();
					if (valid()) activate();
				} else cancelPending();
				// Only the user's own no counts: an unanswered or closed prompt never locks an unattended agent out.
				recordSpendingAnswer(scope, request.answer);
			})
			.catch(failDecision)
			.finally(finishDecision);
		// Asked in the AI app, the call stays open until the user answers there, so it returns the decision itself.
		const route =
			caller?.preferences || caller?.raise
				? await Promise.race([routed, decided.then(() => undefined)])
				: undefined;
		if (route?.answer === 'chat')
			return {
				data: confirmationReply(request.activityId, route, {
					...requestView(request),
					budget: budgetView(scope)
				} as Record<string, Json>)
			};
		// Users mostly answer within seconds, so a named AI app's call waits for the answer instead of a get_activity
		// follow-up, within the time the app keeps a call open. Past it, the prompt stays open for get_activity. A user
		// who expects the question in chat hears at once why it went to PixelDoll instead.
		const refused = route && 'refused' in route && route.refused;
		if (clientName && !inline && !refused)
			await settles(decided, waitCapSeconds(clientName), signal);
		const view = { ...requestView(request), budget: budgetView(scope) };
		if (request.answer !== 'pending') return { data: view };
		if (route?.answer === 'notification' || route?.answer === 'window')
			return {
				data: {
					...view,
					...(route.answer === 'notification' ? { askedIn: 'notification' } : {}),
					...routeAdvice(route)
				}
			};
		return { data: view };
	} catch (error) {
		finish();
		cancelPending();
		if (error instanceof AgentError) throw error;
		throw new AgentError('A spending prompt could not open. Check PixelDoll.', 'needs_user');
	}
}

/** Waits for `work` up to `seconds`, or until the caller stops waiting; never throws. */
async function settles(work: Promise<unknown>, seconds: number, signal: AbortSignal) {
	let stop = () => {};
	await Promise.race([
		work,
		new Promise<void>((resolve) => {
			const timer = setTimeout(resolve, seconds * 1000);
			const abort = () => resolve();
			signal.addEventListener('abort', abort, { once: true });
			stop = () => {
				clearTimeout(timer);
				signal.removeEventListener('abort', abort);
			};
		})
	]);
	stop();
}

const ask: ToolHandler = (args, signal, session, clientName) =>
	requestBudget(args, signal, session, clientName);

const readReceipts = () => db.get<unknown>('projects', RECEIPTS);
const damagedReceipt = () =>
	new AgentError(
		'PixelDoll found a damaged receipt. Call get_activity for submitted jobs before requesting this work again.',
		'needs_user'
	);

function requireReceipt(row: unknown) {
	if (!isStoredReceipt(row)) throw damagedReceipt();
	return row;
}

function requireReceiptRecords(value: unknown = {}) {
	if (!isReceiptRecord(value)) throw damagedReceipt();
	return value;
}

async function saveReceipt(key: string, receipt: StoredReceipt, patch: Partial<Receipt>) {
	const { reportedGenerations, mayHaveUnknownCharge, ...status } = patch;
	const saved = await db.update<Record<string, unknown>>('projects', RECEIPTS, (value) => {
		const rows = requireReceiptRecords(value);
		const current = rows[key];
		if (!isStoredReceipt(current) || current.activityId !== receipt.activityId) return rows;
		const restoreVariation =
			discardedVariation(current) &&
			discardedVariation(receipt) &&
			(status.outcome === 'review' || status.outcome === 'saved');
		const keepOutcome =
			terminal(current.outcome) &&
			status.outcome &&
			status.outcome !== current.outcome &&
			!restoreVariation;
		const firstSettlement =
			!keepOutcome &&
			!current.settledAt &&
			status.outcome &&
			protectsCompletedStart(status.outcome);
		return {
			...rows,
			[key]: {
				...current,
				...(keepOutcome ? {} : status),
				...(firstSettlement && { settledAt: new Date().toISOString() }),
				...(reportedGenerations === undefined
					? {}
					: {
							reportedGenerations: Math.max(current.reportedGenerations ?? 0, reportedGenerations)
						}),
				...(mayHaveUnknownCharge === undefined
					? {}
					: { mayHaveUnknownCharge: current.mayHaveUnknownCharge === true || mayHaveUnknownCharge })
			}
		};
	});
	const current = saved[key];
	return isStoredReceipt(current) && current.activityId === receipt.activityId
		? current
		: undefined;
}

const terminal = (state: Outcome) =>
	state === 'created' ||
	state === 'saved' ||
	state === 'discarded' ||
	state === 'canceled' ||
	state === 'quote_changed';
const discardedVariation = (receipt: Receipt) =>
	receipt.kind === 'variation' && receipt.outcome === 'discarded';

function observedCharge(receipt: StoredReceipt, submitted: readonly JobRec[]) {
	return {
		mayHaveUnknownCharge:
			receipt.mayHaveUnknownCharge === true ||
			submitted.some((job) => job.costUnknown || job.state === 'lost'),
		reportedGenerations: Math.max(
			receipt.reportedGenerations ?? 0,
			submitted.reduce((sum, job) => sum + job.gens, 0)
		)
	};
}

function provenanceRecorded(jobs: readonly JobRec[], { requestHash, jobId }: Provenance) {
	return jobs.some(
		(job) =>
			`sha256:${job.requestHash}` === requestHash &&
			(!jobId || job.jobs.some(({ id }) => id === jobId))
	);
}

/** Resolve outputs from Studio's durable data and its queue ledger. Never expose API bodies or errors. */
async function observed(
	receipt: StoredReceipt,
	finishedHere: boolean,
	jobs: readonly JobRec[],
	loadedProject?: StoredProject | null
) {
	if (receipt.outcome === 'waiting_approval' && !hasLiveApproval(receipt.activityId))
		return { ...receipt, ...UNSENT };
	if (receipt.started === false)
		return active.has(receipt.activityId) || receipt.outcome === 'quote_changed'
			? receipt
			: { ...receipt, outcome: 'canceled' as const };
	const submitted = jobs.filter((job) => job.method === 'POST');
	const charge = observedCharge(receipt, submitted);
	if (terminal(receipt.outcome) && !discardedVariation(receipt)) return { ...receipt, ...charge };
	const { characterId, activityId, kind, moveId } = receipt;
	if (kind === 'move') {
		const kept = await db.get<KeptMoveReceipt>('projects', keptMoveReceiptKey(activityId));
		if (
			kept?.characterId === characterId &&
			kept.moveId === moveId &&
			/^[a-f0-9]{64}$/.test(kept.reviewId)
		)
			return { ...receipt, ...charge, outcome: 'saved' as const, keptReviewId: kept.reviewId };
	}
	const stateActivity = stateStartId(receipt);
	if (kind === 'state') {
		const kept = await db.get<KeptStateReceipt>('projects', keptStateReceiptKey(stateActivity));
		if (kept?.characterId === characterId && kept.stateId === receipt.targetId)
			return { ...receipt, ...charge, outcome: 'saved' as const };
	}
	const rec =
		loadedProject === undefined
			? await db.get<StoredProject>('projects', characterId)
			: loadedProject;
	const m = rec?.manifest;
	const draft =
		kind === 'item'
			? gens.find(
					({ draft }) =>
						draft.rigId === characterId &&
						(draft.activityScope === activityId || draft.spec.id === receipt.targetId)
				)
			: undefined;
	const targetId = draft?.draft.spec.id ?? receipt.targetId;
	const item = targetId && m?.items.find((item) => item.id === targetId);
	const review = moveId && rec?.moveReviews?.[moveId];
	const variation =
		kind === 'variation' && receipt.targetId ? rec?.itemVariations?.[receipt.targetId] : undefined;
	const previewCount = receipt.price.count;
	const keptVariation =
		kind === 'variation' &&
		!variation &&
		targetId &&
		typeof previewCount === 'number' &&
		m?.items.some(({ id }) => {
			const index = Number(id.split('_').at(-1));
			return (
				Number.isSafeInteger(index) &&
				index >= 0 &&
				index < previewCount &&
				id === shopCandidateKey(targetId, index)
			);
		});
	// A restored batch already reached review before it was discarded. The queue may have
	// dropped the original jobs after reconciliation, while Trash still held the artwork.
	if (discardedVariation(receipt))
		return {
			...receipt,
			...charge,
			outcome: keptVariation ? 'saved' : variation ? 'review' : receipt.outcome
		};
	// A finish is recorded on its batch once its first call is admitted; its candidate id is the receipt target.
	const finish =
		kind === 'variationFinish' && targetId
			? Object.values(rec?.itemVariations ?? {})
					.map((batch) => batch.finishes[targetId]?.draft)
					.find((draft) => draft?.activityScope === activityId)
			: undefined;
	const body = m?.items.find((item) => item.id === m.rig.baseItem);
	const recorded = (source: Provenance) => provenanceRecorded(jobs, source);
	const directions = (receipt.price.directions ?? []) as DirectionName[];
	// A State's batches can be billed to its start and its continue_state starts, so it reads every job.
	const ledger = kind === 'state' ? queue.snapshot().jobs : jobs;
	const state =
		kind === 'state'
			? stateOutcome(rec, stateActivity, ledger, active.has(activityId), receipt.outcome)
			: kind === 'stateFit'
				? stateFitOutcome(rec, receipt.targetId, directions, jobs, active.has(activityId))
				: kind === 'appearance'
					? await (
							await import('./appearancePlans.ts')
						).appearanceOutcome(rec, activityId, receipt.targetId, jobs, active.has(activityId))
					: kind === 'stow'
						? (await import('./stowPlan.ts')).stowOutcome(
								rec,
								receipt.targetId,
								jobs,
								active.has(activityId),
								finishedHere,
								recorded
							)
						: undefined;
	// Each fitted item is saved once every priced facing has its frames from this activity's requests.
	const fitted = (receipt.price.items as {
		itemId: string;
		moveId?: string;
		directions: DirectionName[];
	}[]) ?? [{ itemId: targetId, directions }];
	const equipment =
		kind === 'equipment' && m
			? fitted.map(({ itemId, moveId: targetMove = moveId, directions }) => {
					const fit = m.items.find(({ id }) => id === itemId);
					return {
						itemId,
						...(targetMove && { moveId: targetMove }),
						saved:
							!!targetMove &&
							!!fit &&
							directions.length > 0 &&
							directions.every(
								(dir) =>
									hasCompleteCells(m, fit, targetMove, dir) &&
									fit.provenance.some(
										(p) =>
											!p.replaced &&
											p.produced.some((cell) => cell.startsWith(`${targetMove}/${dir}/`)) &&
											recorded(p)
									)
							)
					};
				})
			: undefined;
	let outcome: Outcome = receipt.outcome;
	if (state) outcome = state;
	else if (kind === 'character' && m) outcome = 'created';
	else if (kind === 'setup' && rec?.setupReceipt === activityId) outcome = 'saved';
	else if (keptVariation) outcome = 'saved';
	else if (
		item &&
		(kind === 'item' || (kind === 'variationFinish' && item.provenance.some(recorded)))
	)
		outcome = 'saved';
	else if (kind === 'move' && review && review.spec.activityScope === activityId)
		outcome = 'review';
	else if (
		kind === 'move' &&
		moveId &&
		body?.provenance.some(
			(p) => p.produced.some((cell) => cell.startsWith(`${moveId}/`)) && recorded(p)
		)
	)
		outcome = 'saved';
	else if (kind === 'equipment' && equipment?.every(({ saved }) => saved)) outcome = 'saved';
	else if (jobs.some((job) => job.state === 'lost')) outcome = 'unknown';
	else if (
		kind === 'variation' &&
		variation &&
		(receipt.outcome === 'review' || jobs.some((job) => job.state === 'done'))
	)
		outcome = 'review';
	else if (
		finish &&
		submitted.length &&
		submitted.every((job) => job.state === 'done') &&
		!active.has(activityId)
	) {
		const { itemVariantWork } = await import('../../../lib/items/run.ts');
		const byId = new Map([...queue.snapshot().jobs, ...submitted].map((job) => [job.id, job]));
		outcome = itemVariantWork(finish).every(
			(call) => (call.savedResult ?? byId.get(call.recId ?? ''))?.state === 'done'
		)
			? 'review'
			: 'stopped';
	} else if (
		(kind === 'variation' || kind === 'variationFinish') &&
		!active.has(activityId) &&
		jobs.length &&
		jobs.every((job) => job.state === 'failed')
	)
		outcome = 'failed';
	else if (
		(kind === 'variation' || kind === 'variationFinish') &&
		!active.has(activityId) &&
		jobs.length &&
		jobs.every((job) => job.state === 'canceled')
	)
		outcome = 'canceled';
	else if (draft?.canceled) outcome = jobs.some(live) ? 'running' : 'canceled';
	// A clean draft saves itself after its review phase begins: until its run ends, review would offer a draftId that
	// is about to become a saved item, so the work still reads as running.
	else if (kind === 'item' && draft?.phase === 'review' && active.has(activityId) && !finishedHere)
		outcome = 'running';
	else if (
		draft?.phase === 'review' ||
		(moving.spec?.activityScope === activityId && moving.repairReview)
	)
		outcome = 'review';
	else if (
		draft?.phase === 'failed' ||
		creates.some((run) => run.spec.activityScope === activityId && run.error) ||
		(moving.spec?.activityScope === activityId && moving.error) ||
		((kind === 'setup' || receipt.price.rigSetupFirst) &&
			settingUp.spec?.activityScope === activityId &&
			settingUp.error)
	)
		outcome = 'failed';
	else if (draft?.phase === 'running') outcome = 'running';
	else if (jobs.some(live) || (!finishedHere && active.has(activityId)))
		outcome = jobs.length ? 'running' : outcome;
	else if (outcome === 'review') outcome = 'discarded';
	else if (finishedHere || outcome === 'queued' || outcome === 'running') outcome = 'stopped';
	const stoppedState =
		kind === 'state' && outcome === 'stopped'
			? stoppedStateViews(rec, stateActivity, ledger)
			: undefined;
	return {
		...receipt,
		targetId,
		outcome,
		...charge,
		// What a State that stopped kept, and the views continue_state can still buy. Read each time, never stored.
		...(stoppedState && { stoppedState }),
		// Several items fitted in one start: what became of each, so a stopped run names the items still to fit.
		...(equipment &&
			fitted.length > 1 && {
				itemOutcomes: equipment.map(({ itemId, moveId, saved }) => ({
					itemId,
					...(receipt.price.priced && moveId && { moveId }),
					outcome: saved ? ('saved' as const) : outcome
				}))
			})
	};
}

/** A settled operation can still have requests running at PixelLab (a stopped Move leaves its late jobs running): their
 *  charge arrives later, so the receipt's reported amount is not its final cost yet. */
const CHARGE_PENDING_NOTE =
	'Some of its paid requests are still running at PixelLab, so reportedGenerations and the queue amounts are not its final cost. Do not tell the user what it cost yet; check get_activity again.';
const chargePending = (receipt: StoredReceipt) =>
	!['queued', 'running'].includes(receipt.outcome) &&
	scopeJobs(receipt.activityId).some(
		(job) => job.method === 'POST' && job.submittedAt != null && live(job)
	);

function publicReceipt(receipt: StoredReceipt) {
	const { owner: _owner, replayByRequestId: _replayByRequestId, ...safe } = receipt;
	const answer = receipt.approvalAnswer as Request['answer'] | undefined;
	return {
		...receiptView(safe),
		...(receipt.kind === 'equipment' &&
			Array.isArray(receipt.price.skipped) && { priced: receipt.price.items }),
		...(receipt.stopReason && { stopAction: WORK_ADMISSION_ACTION[receipt.stopReason] }),
		...(chargePending(receipt) && { chargePending: true, chargeNote: CHARGE_PENDING_NOTE }),
		...stoppedSetupView(receipt),
		...queuedView(receipt),
		...(receipt.outcome === 'waiting_approval' && {
			nextAction: 'Wait for spending approval. The start runs by itself if approved.'
		}),
		...(answer &&
			receipt.outcome === 'canceled' && {
				nextAction:
					(receipt.stopReason && WORK_ADMISSION_ACTION[receipt.stopReason]) ||
					(answer !== 'allowed' && BUDGET_NEXT[answer]) ||
					'Nothing was sent. Check PixelDoll before trying again.'
			}),
		...(receipt.outcome === 'quote_changed' && { nextAction: QUOTE_CHANGED_AT_TURN })
	};
}

const QUOTE_CHANGED_AT_TURN =
	'The plan changed before it could start. Nothing was sent or charged. Review the updated estimate with dryRun.';
const QUEUE_HELD =
	'The Move ahead stopped and holds the queue, as in Studio. Resolve it first: review_paid_attempt for its ways on, or resolve_stopped_move action dismiss, which also cancels the Moves this connection queued behind it for that character. Or cancel_operation this start to release its budget.';

/** Where a queued start waits in Studio's Move queue (1 starts next), and the stopped Move that holds it, if any. */
function queuedView({ outcome, activityId, kind }: StoredReceipt) {
	if (outcome !== 'queued' || (kind !== 'move' && kind !== 'equipment')) return undefined;
	const index = moving.queued.findIndex((q) => q.spec.activityScope === activityId);
	if (index < 0) return undefined;
	return {
		queuePosition: index + 1,
		...(stoppedMove() && {
			heldBy: moving.spec?.activityScope ?? null,
			nextAction: QUEUE_HELD
		})
	};
}

/** A failed setup still held in Studio blocks its character, so say why it failed and what clears it. */
function stoppedSetupView({ kind, activityId, price }: StoredReceipt) {
	if ((kind !== 'setup' && !price.rigSetupFirst) || stoppedSetup()?.activityScope !== activityId)
		return undefined;
	return {
		holdsCharacter: true,
		error: jobError(settingUp.error),
		nextAction:
			kind === 'setup'
				? WORK_ADMISSION_ACTION.setup_stopped
				: 'Rig setup stopped before the item could start. Use review_paid_attempt for recovery options.'
	};
}

async function refreshReceipt(
	key: string,
	receipt: StoredReceipt,
	finishedHere = false,
	jobs = queue.snapshot().jobs.filter((job) => job.activityScope === receipt.activityId)
) {
	const updated = await observed(receipt, finishedHere, jobs);
	if (
		!active.has(receipt.activityId) &&
		(updated.outcome !== receipt.outcome ||
			updated.targetId !== receipt.targetId ||
			updated.keptReviewId !== receipt.keptReviewId ||
			updated.canceledBeforeSubmit !== receipt.canceledBeforeSubmit ||
			updated.reportedGenerations !== receipt.reportedGenerations ||
			updated.mayHaveUnknownCharge !== receipt.mayHaveUnknownCharge)
	) {
		const { outcome, targetId, keptReviewId, reportedGenerations, mayHaveUnknownCharge } = updated;
		const saved = await saveReceipt(key, receipt, {
			outcome,
			targetId,
			...(keptReviewId && { keptReviewId }),
			...(updated.canceledBeforeSubmit && { canceledBeforeSubmit: true }),
			reportedGenerations,
			mayHaveUnknownCharge
		});
		// Per-item outcomes and a stopped State's views are read each time, never stored.
		return saved && ('itemOutcomes' in updated || 'stoppedState' in updated)
			? {
					...saved,
					...('itemOutcomes' in updated && { itemOutcomes: updated.itemOutcomes }),
					...('stoppedState' in updated && { stoppedState: updated.stoppedState })
				}
			: saved;
	}
	return updated;
}

/** Cleanup supplies the whole settled scope so saving the receipt can precede deleting any of its jobs. */
export async function reconcilePaidActivity(activityId: string, jobs: JobRec[]): Promise<boolean> {
	if (active.has(activityId)) return false;
	const rows = await readReceipts();
	if (!isReceiptRecord(rows)) return false;
	const entries = Object.entries(rows).filter(
		([, row]) => isReceiptRecord(row) && row.activityId === activityId
	);
	// Keep the queue's charge evidence when the receipt is missing, damaged, or ambiguous.
	if (entries.length !== 1) return false;
	const [[key, row]] = entries;
	if (!isStoredReceipt(row) || (!row.started && jobs.some((job) => job.method === 'POST')))
		return false;
	const receipt = await refreshReceipt(key, row, false, jobs);
	return !!receipt && receipt.outcome !== 'review';
}

async function checkedSession(id?: string) {
	const scope = id ? sessions.get(id) : undefined;
	if (scope?.automatic && scope.grant?.active) await scope.automatic.verify();
	return scope;
}

export async function paidBudget(session?: string) {
	return budgetView(await checkedSession(session));
}

export async function paidActivity(
	session?: string,
	activityIds: readonly string[] = [],
	presentedIds: readonly string[] = []
): Promise<{ agentWork: Json[]; budget: Json }> {
	const id = session;
	if (!id) return { agentWork: [], budget: budgetView() };
	const scope = await checkedSession(id);
	const owner = await sha256(id);
	const asked = (row: StoredReceipt) =>
		!activityIds.length ||
		activityIds.includes(row.activityId) ||
		(!!row.targetId && activityIds.includes(row.targetId));
	// Filter for presentation only. The stored keys still prevent duplicate paid requests.
	const records = Object.entries(requireReceiptRecords(await readReceipts())).filter(
		(entry): entry is [string, StoredReceipt] => isStoredReceipt(entry[1])
	);
	const byActivity = new Map(records.map(([, row]) => [row.activityId, row]));
	const stateControl = (
		row: StoredReceipt
	): {
		stateControl?: { activityId: string; ownedByThisConnection: boolean };
	} => {
		const activityId = stateStartId(row);
		if (activityId === row.activityId) return {};
		const original = byActivity.get(activityId);
		return original?.kind === 'state' && original.characterId === row.characterId
			? { stateControl: { activityId, ownedByThisConnection: original.owner === owner } }
			: {};
	};
	const rows = records
		.filter(([, row]) => {
			if (row.owner === owner) return asked(row);
			// Target IDs and IDs derived from them cannot recover another connection's receipt.
			return presentedIds.includes(row.activityId) || (asked(row) && mayBeEarlier(row));
		})
		.sort(([, a], [, b]) => b.startedAt.localeCompare(a.startedAt))
		.slice(0, 30);
	const receipts = await Promise.all(
		rows.map(async ([key, row]) => {
			if (row.owner === owner || presentedIds.includes(row.activityId)) {
				const current = await refreshReceipt(key, row);
				// A presented activityId still reports its settled outcome, so a waiting connection learns the work finished.
				if (!current) return;
				if (row.owner !== owner) return { ...earlierView(current), ...stateControl(current) };
				const control = stateControl(current);
				const view = { ...publicReceipt(current), ...control };
				if (current.outcome !== 'review') return view;
				if (current.kind === 'move' && current.moveId) {
					const rec = await db.get<StoredProject>('projects', current.characterId);
					const candidate = rec?.moveReviews?.[current.moveId];
					if (candidate?.spec.activityScope === current.activityId)
						return { ...view, candidateId: await candidateIdOf(candidate) };
				}
				if (
					current.kind === 'state' &&
					current.targetId &&
					(stateStartId(current) === current.activityId ||
						control.stateControl?.ownedByThisConnection)
				) {
					const rec = await db.get<StoredProject>('projects', current.characterId);
					const attempt = paidStateAttempt(rec, stateStartId(current));
					if (attempt) {
						const { stateActivityCandidate } = await import('../stateTools.ts');
						const candidateId = await stateActivityCandidate(current.characterId, attempt);
						if (candidateId) return { ...view, candidateId };
					}
				}
				return view;
			}
			const current = await observed(row, false, scopeJobs(row.activityId));
			return mayBeEarlier(current)
				? { ...earlierView(current), ...stateControl(current) }
				: undefined;
		})
	);
	const enhancements = activityIds.some((id) => id.startsWith('enhance:'))
		? Object.values(await readEnhanceReceipts())
				.filter((row) =>
					row.owner === owner
						? activityIds.includes(row.activityId)
						: presentedIds.includes(row.activityId)
				)
				.map((row) => {
					const current = currentEnhance(row);
					if (row.owner === owner) return enhanceView(current, scope, {}).data;
					// Only the original connection can recover enhanced text or replay the request.
					return {
						activityId: current.activityId,
						outcome: current.outcome,
						ownedByThisConnection: false
					};
				})
		: [];
	return {
		agentWork: [
			...enhancements,
			...(scope?.request ? [{ kind: 'budget', ...requestView(scope.request) }] : []),
			...receipts.filter((row) => row !== undefined)
		],
		budget: budgetView(scope)
	};
}

const scopeJobs = (activityId: string) =>
	queue.snapshot().jobs.filter((job) => job.activityScope === activityId);
const EARLIER_UNKNOWN_MS = 24 * 60 * 60_000;
/** Another connection's work worth showing unasked: running, lost within a day (it may have been charged), or waiting
 *  for a free review decision that a reconnected app may take over. */
const mayBeEarlier = (row: StoredReceipt) =>
	inProgress(row) ||
	((row.outcome === 'unknown' || row.outcome === 'review') &&
		Date.now() - Date.parse(row.startedAt) < EARLIER_UNKNOWN_MS);

/** Another connection's work, read-only: no requestId (a replay capability), name or price, so a reconnected AI app
 *  waits for it instead of buying it again without learning what another connection asked for. */
function earlierView(current: StoredReceipt) {
	const { activityId, kind, characterId, targetId, moveId, startedAt, outcome } = current;
	const unknown = outcome === 'unknown';
	return {
		activityId,
		kind,
		characterId,
		...(kind === 'item' && targetId
			? outcome === 'saved'
				? { itemId: targetId }
				: { draftId: targetId }
			: {}),
		...(moveId ? { moveId } : {}),
		startedAt,
		outcome,
		...(current.reportedGenerations !== undefined && {
			reportedGenerations: current.reportedGenerations
		}),
		...((unknown || current.mayHaveUnknownCharge !== undefined) && {
			mayHaveUnknownCharge: unknown || current.mayHaveUnknownCharge === true
		}),
		ownedByThisConnection: false,
		controlAction: controlHint(current)
	} satisfies Record<string, Json>;
}

const startView = async (
	key: string,
	row: StoredReceipt,
	scope?: Session
): Promise<ToolResult> => ({
	data: {
		...publicReceipt(requireReceipt(await refreshReceipt(key, row))),
		budget: budgetView(scope),
		repeated: true
	}
});

const RECENT_START_MS = 30 * 60_000;
const protectsCompletedStart = (outcome: Outcome) =>
	outcome === 'created' || outcome === 'saved' || outcome === 'review' || outcome === 'stopped';
// Agents ended turns with work at 13%: the start is not the result.
const KEEP_FOLLOWING =
	'Started, not finished. Keep calling get_activity with this activityId until its outcome settles (created, saved, review, failed, canceled or stopped). Do not end your turn or tell the user it is done while it runs.';
const waitingApprovals = new Map<
	string,
	{
		owner: string;
		cancel(): void;
		done: Promise<ToolResult>;
		reply?: ToolResult;
	}
>();

const hasLiveApproval = (activityId: string) =>
	waitingApprovals.has(activityId) || active.has(activityId);

function startRefusal(status: string, price: Record<string, Json>, nextAction: string) {
	return { data: { started: false, status, ...price, nextAction } };
}

function priceRefusal(args: Args, price: Record<string, Json>, maximum: number, scope?: Session) {
	if (args.expectedQuote !== undefined && args.expectedQuote !== price.quote)
		return startRefusal(
			'quote_changed',
			{ ...price, budget: budgetView(scope) },
			'The plan or price changed. Review the new quote before starting with it as expectedQuote.'
		);
	if (args.maxGenerations !== undefined) {
		const cap = args.maxGenerations;
		if (typeof cap !== 'number' || !Number.isFinite(cap) || cap < 0)
			throw new AgentError('maxGenerations must be a finite nonnegative number.');
		if (maximum > cap)
			return startRefusal(
				'price_above_cap',
				{ ...price, budget: budgetView(scope) },
				'Show the new estimate. Choose a higher cap or use expectedQuote only if the user agrees to the higher price.'
			);
	}
}

function paidStartError(error: unknown) {
	return error instanceof AgentError
		? error.message
		: 'PixelDoll could not finish preparing this start. Check PixelDoll before trying again.';
}

function hasCoverage(scope: Session | undefined, maximum: number) {
	const budget = budgetView(scope);
	return budget.active && budget.remaining >= maximum;
}

function newBudgetTarget(args: Args, scope: Session | undefined, maximum: number) {
	if (scope?.refusals && scope.refusals >= 2)
		throw new AgentError(
			'The user declined two spending requests. Reconnect this AI app to request spending again.',
			'needs_user'
		);
	if (scope?.inlineRefused && args.budgetGenerations === undefined) {
		const refusal = new AgentError(
			'The user declined an earlier approval. Ask the user before using request_budget or choosing a new budget.',
			'budget'
		);
		refusal.stopAction =
			'Ask the user first. If they agree, use request_budget or pass budgetGenerations explicitly.';
		throw refusal;
	}
	const rounded = Math.ceil(maximum * 100 - 1e-9) / 100;
	if (rounded > MAX_GENERATIONS)
		throw new AgentError('This work exceeds the maximum spending approval.', 'budget');
	requireApprovalSlot();
	if (args.budgetGenerations !== undefined) {
		const amount = args.budgetGenerations;
		if (
			typeof amount !== 'number' ||
			!Number.isFinite(amount) ||
			amount < rounded ||
			amount > MAX_GENERATIONS ||
			Math.abs(Math.round(amount * 100) - amount * 100) > 1e-9
		)
			throw new AgentError(
				`Enter budgetGenerations from ${rounded} to ${MAX_GENERATIONS}, with up to two decimal places.`
			);
		return amount;
	}
	return rounded;
}

function pendingBudget(scope?: Session): ToolResult | undefined {
	const id = scope?.inlineStart ?? scope?.pendingActivityId;
	if (!id) return;
	return {
		data: {
			started: false,
			status: 'budget_pending',
			budgetActivityId: id,
			nextAction: scope?.inlineStart
				? 'Follow the existing start until its spending approval settles.'
				: 'Wait for this approval with get_activity before starting other work.'
		}
	};
}

/** Owns the waiting start until the prompt resolves, including after a pending reply leaves the MCP call. */
async function waitForStart(options: {
	id: string;
	owner: string;
	scope: Session;
	claim(): Promise<ToolResult | undefined>;
	activityId: string;
	clientName?: string;
	signal: AbortSignal;
	target: number;
	keepBudget: boolean;
	repeatGrant?: Grant;
	plan: Pick<Plan, 'purpose' | 'approvalDetails' | 'maximum' | 'checks'>;
	view: () => Record<string, Json>;
	resume: (
		signal: AbortSignal,
		grant: Grant | undefined,
		answer: Request['answer'],
		error?: unknown
	) => Promise<ToolResult>;
}) {
	const {
		id,
		scope,
		claim,
		activityId,
		clientName,
		signal,
		target,
		keepBudget,
		repeatGrant,
		plan,
		view,
		resume
	} = options;
	scope.inlineStart = activityId;
	const clear = () => {
		if (scope.inlineStart === activityId) scope.inlineStart = undefined;
	};
	active.add(activityId);
	try {
		const earlier = await claim();
		if (earlier) {
			clear();
			active.delete(activityId);
			return earlier;
		}
	} catch (error) {
		clear();
		active.delete(activityId);
		throw error;
	}
	const controller = new AbortController();
	const approval = new AbortController();
	const context = contextOf(signal);
	if (context) bindContext(approval.signal, context);
	const stop = () => {
		controller.abort();
		approval.abort();
	};
	if (signal.aborted || sessions.get(id) !== scope) stop();
	signal.addEventListener('abort', stop, { once: true });
	let decide!: InlineBudget['approved'];
	const decision = new Promise<{
		grant: Grant | undefined;
		answer: Request['answer'];
		error?: unknown;
	}>((resolve) => {
		decide = (grant, answer, error) => resolve({ grant, answer, error });
	});
	const asked: Promise<ToolResult> = repeatGrant
		? askRepeatApproval(activityId, plan, clientName, approval.signal, scope).then((answer) => {
				decide(answer === 'allowed' ? repeatGrant : undefined, answer);
				return { data: { answer } };
			})
		: requestBudget({}, approval.signal, id, clientName, {
				target,
				purpose: plan.purpose,
				details: plan.approvalDetails,
				maximum: plan.maximum,
				checks: plan.checks,
				approved: decide
			});
	const done = Promise.all([asked, decision])
		.then(
			([, { grant, answer, error }]) => resume(controller.signal, grant, answer, error),
			async (error: unknown) => {
				await resume(controller.signal, undefined, 'failed', error);
				throw error;
			}
		)
		.finally(() => {
			clear();
			waitingApprovals.delete(activityId);
		});
	const waiting = {
		owner: options.owner,
		cancel() {
			controller.abort();
			if (keepBudget) clear();
			else approval.abort();
			waiting.reply = undefined;
		},
		done,
		reply: undefined as ToolResult | undefined
	};
	waitingApprovals.set(activityId, waiting);
	// Pending calls report their stored outcomes in Activity. Keep a failure visible if completion itself fails.
	void done.catch((error: unknown) =>
		console.warn('PixelDoll could not complete the waiting paid start.', error)
	);
	try {
		const { data } = await asked;
		if (!isReceiptRecord(data) || data.answer !== 'pending') return await done;
		const fields = view();
		if (data.outcome === 'needs_confirmation' && typeof data.activityId === 'string') {
			aliasConfirmation(data.activityId, activityId, done);
			waiting.reply = { data: { ...fields, ...data, activityId } as Json };
		} else {
			waiting.reply = {
				data: {
					...fields,
					outcome: 'waiting_approval',
					...(data.askedIn === 'notification' && { askedIn: 'notification' }),
					...(typeof data.stopAction === 'string' && { stopAction: data.stopAction }),
					nextAction:
						data.askedIn === 'notification'
							? 'Ask the user to answer the PixelDoll notification, then follow this activity.'
							: 'Ask the user to answer in PixelDoll, then follow this activity. It starts by itself if approved.'
				}
			};
		}
		return waiting.reply;
	} finally {
		signal.removeEventListener('abort', stop);
	}
}

async function askRepeatApproval(
	activityId: string,
	plan: Pick<Plan, 'purpose' | 'approvalDetails' | 'maximum' | 'checks'>,
	clientName: string | undefined,
	signal: AbortSignal,
	scope: Session
) {
	checkSpendingRefusals(scope);
	const answer = await askApproval(
		{
			id: activityId,
			purpose: plan.purpose,
			details: plan.approvalDetails,
			generations: plan.maximum,
			...accountUsd(plan.maximum, plan.checks),
			clientLabel: cleanClientName(clientName) ?? 'AI app',
			...((scope.unanswered ?? 0) >= QUIET_AFTER_UNANSWERED && { quiet: true }),
			singleUse: true,
			windowOnly: true
		},
		signal,
		undefined,
		undefined,
		() => countUnanswered(scope)
	);
	recordSpendingAnswer(scope, answer);
	return answer;
}

const priorChargeWarning = () => message('itemMenu.generationsAlreadyUsedAreNotRefundedAnd');

const ALREADY_STARTED =
	'This exact request already started. Follow it with get_activity and existingActivityId; to buy another copy, wait until this one finishes.';

const matchingStarts = (records: Record<string, unknown>, fingerprint: string) =>
	Object.values(records)
		.filter((row): row is StoredReceipt => isStoredReceipt(row) && row.fingerprint === fingerprint)
		.sort((a, b) => b.startedAt.localeCompare(a.startedAt));

type EarlierStart = {
	existingActivityId: string;
	pendingReceipt: { outcome: Outcome; startedAt: string };
	mayHaveUnknownCharge?: true;
	requestId?: string;
	status: 'already_started' | 'already_finished' | 'lost';
	nextAction: string;
};

/** The newest receipt for the same kind and arguments (from any connection) that is running, lost, or finished in the
 *  last 30 minutes. Only running work refuses a reviewed quote; lost or finished work allows another copy. Its replay ID
 *  is disclosed only to its owner. A reconnect that already knows that ID can still replay its exact call. */
async function startedEarlier(
	rows: StoredReceipt[],
	owner: string
): Promise<EarlierStart | undefined> {
	let previous: EarlierStart | undefined;
	for (const row of rows) {
		const current = await observed(row, false, scopeJobs(row.activityId));
		const recent =
			current.outcome !== row.outcome ||
			Date.now() - Date.parse(current.settledAt ?? current.startedAt) < RECENT_START_MS;
		const live = inProgress(current) || chargePending(current);
		const unresolved =
			live || current.outcome === 'unknown' || current.mayHaveUnknownCharge === true;
		if (!unresolved && !(recent && protectsCompletedStart(current.outcome))) continue;
		const pendingReceipt = { outcome: current.outcome, startedAt: current.startedAt };
		// Lost work never finishes, so waiting for it is a dead end: the user decides whether to buy another copy.
		if (!live) {
			previous ??= {
				existingActivityId: current.activityId,
				pendingReceipt,
				status: unresolved ? 'lost' : 'already_finished',
				...(unresolved && { mayHaveUnknownCharge: true }),
				nextAction: unresolved ? LOST_EARLIER : ALREADY_FINISHED
			};
			continue;
		}
		return {
			existingActivityId: current.activityId,
			pendingReceipt,
			...(row.owner === owner && row.requestId && { requestId: row.requestId }),
			status: 'already_started',
			nextAction: ALREADY_STARTED
		};
	}
	return previous;
}

function verifyReplay(
	row: StoredReceipt,
	owner: string,
	fingerprint: string,
	tool: string,
	input: Args
) {
	// Repeating the start with this id can never succeed, so the way forward is a start without it. A paid option
	// without requestId runs its free path instead, so it is priced again.
	const option = tool === 'choose_paid_option';
	const fresh: NextStep[] = [
		{
			tool,
			why: option
				? 'This requestId belongs to another start. Price this option again and start with the new requestId the dry run returns.'
				: 'This requestId belongs to another start. For new work, start again without requestId.',
			args: { ...(input as Record<string, Json>), ...(option && { dryRun: true }) }
		}
	];
	// A newly admitted random request ID can act as a receipt capability across connections.
	if (row.owner !== owner && !(row.replayByRequestId && row.fingerprint === fingerprint))
		throw new AgentError(
			'This requestId already has a receipt from another connection, so this start cannot use it. Follow next for new work.',
			'busy',
			fresh
		);
	if (row.fingerprint !== fingerprint)
		throw new AgentError(
			'This requestId is bound to different arguments. Follow next for new work.',
			'invalid',
			fresh
		);
}

async function confirmOperationStop(
	key: string,
	receipt: StoredReceipt,
	stop: 'canceled' | 'remaining',
	signal?: AbortSignal
) {
	if (stop === 'remaining' ? receipt.remainingSubmissionsStopped : receipt.canceledBeforeSubmit)
		return receipt;
	await queue.cancelQueuedPaidScope(receipt.activityId, stop, signal);
	if (signal) checkAbort(signal);
	return requireReceipt(
		await saveReceipt(
			key,
			receipt,
			stop === 'remaining'
				? { remainingSubmissionsStopped: true }
				: { outcome: 'canceled', canceledBeforeSubmit: true }
		)
	);
}

/** The budget a paid start spends from: the connection's approved budget, or on a browser tool session a one-call
 *  approval asked now. Refuses an expired, missing or replaced budget before anything is reserved. */
async function spendingGrant(
	scope: Session | undefined,
	singleUse: boolean,
	plan: Pick<Plan, 'purpose' | 'approvalDetails' | 'maximum' | 'checks' | 'tier'>,
	revision: number,
	signal: AbortSignal
) {
	let grant = scope?.grant;
	if (singleUse) {
		if (!isBrowserAutomation()) throw new AgentError('Browser AI access is off.', 'canceled');
		const maximum = Math.ceil(plan.maximum * 100 - 1e-9) / 100;
		if (maximum > MAX_GENERATIONS)
			throw new AgentError('This generation exceeds the approval maximum.', 'budget');
		const approvalId = crypto.randomUUID();
		const { usd, usdBasis } = accountUsd(maximum, plan.checks);
		const answer = await askApproval(
			{
				id: approvalId,
				purpose: plan.purpose,
				details: plan.approvalDetails,
				generations: maximum,
				usd,
				usdBasis,
				clientLabel: 'AI app',
				singleUse: true
			},
			signal
		);
		checkAbort(signal);
		if (answer === 'unavailable') throw new AgentError(APPROVAL_UNAVAILABLE, 'not_ready');
		if (answer !== 'allowed')
			throw new AgentError('PixelDoll did not approve this generation.', 'canceled');
		preflight(plan.tier);
		grant = new Grant(revision, maximum);
		grant.activate(approvalId);
	}
	// Only an activated grant is kept, so an inactive one has run past its time.
	if (grant && !grant.active && !singleUse)
		throw new AgentError(
			`The budget expired (budgets last ${GRANT_DURATION_MS / 60_000} minutes). This start needs up to ${plan.maximum} generations. Request a new budget for the remaining work; nothing started.`,
			'budget'
		);
	if (!grant?.active || grant.revision !== revision || getKeyRevision() !== revision)
		throw new AgentError('Call request_budget and wait for approval before starting.', 'budget');
	const automatic = scope?.automatic;
	if (automatic && !(await automatic.verify()))
		throw new AgentError('Automatic approval ended. Request a new budget.', 'budget');
	checkAbort(signal);
	return grant;
}

/** Holds `maximum` on the budget; returns how to give back all but the charged part. */
function reserveOrRefuse(grant: Grant, maximum: number) {
	const left = grant.view().remaining;
	const reserved = grant.reserve(maximum);
	if (!reserved)
		throw new AgentError(
			`This start needs up to ${maximum} generations. The budget has ${left} left, short by ${Math.round((maximum - left) * 100) / 100}. Request a budget for this and the remaining work; it adds to what is left. Nothing started.`,
			'budget'
		);
	return reserved;
}

/** On Desktop, whether this AI app's connection is still active, checked before each paid submission. */
const sessionVerifier = (id: string | undefined, automatic?: AutomaticGrant) =>
	id && isDesktop() && !isAssistantSession(id)
		? (automatic?.verify ??
			(() => invoke<boolean>('desktop_session_active', { session: id }).catch(() => false)))
		: undefined;

function choiceMismatch(args: Args, plan: Plan) {
	const { directions, frames, model } = plan.price;
	const requested =
		typeof args.directions === 'string'
			? PRESETS.find(({ id }) => id === args.directions)?.selected
			: (args.facings ?? args.directions);
	return (
		(typeof args.model === 'string' &&
			args.model !== 'automatic' &&
			model !== undefined &&
			args.model !== model) ||
		(typeof args.frames === 'number' && frames !== undefined && args.frames !== frames) ||
		(typeof requested === 'number' && typeof directions === 'number' && requested !== directions) ||
		(Array.isArray(requested) &&
			requested.length > 0 &&
			Array.isArray(directions) &&
			(requested.some((direction) => !directions.includes(direction)) ||
				directions.some((direction) => !requested.includes(direction))))
	);
}

function pricingAudit(args: Args, bought: string, clientName?: string) {
	return {
		bought,
		clientName: cleanClientName(clientName) ?? 'AI app',
		priced:
			typeof args.expectedQuote === 'string'
				? 'quote'
				: typeof args.maxGenerations === 'number'
					? 'cap'
					: 'current',
		...(typeof args.maxGenerations === 'number' && { cap: args.maxGenerations })
	};
}

function purchaseSummary(plan: Plan) {
	const { model, directions, frames } = plan.price;
	const purpose =
		plan.purpose.key === 'desktop.generationPurpose.chained'
			? (plan.purpose.vars as { work: Message }).work
			: plan.purpose;
	const target = purpose.vars && 'character' in purpose.vars ? purpose.vars.character : undefined;
	return [
		plan.name.trim(),
		typeof target === 'string' && target !== plan.name && target,

		typeof model === 'string' && model,
		typeof directions === 'number'
			? `${directions} directions`
			: Array.isArray(directions) && directions.join(', '),
		typeof frames === 'number' && `${frames} frames`
	]
		.filter(Boolean)
		.join(' · ')
		.replace(/\s+/g, ' ')
		.trim();
}

function handler(
	kind: Receipt['kind'],
	prepare: (args: Args, signal: AbortSignal) => Promise<Planned> | Planned,
	/** The calling tool when it is not the kind's own start tool: a recovery choice of earlier work, which gets no model
	 *  guidance since that describes new work. */
	choiceTool?: string,
	reviewGrant?: Grant
): ToolHandler {
	const tool = choiceTool ?? PAID_BY_KIND[kind];
	const guidance = !choiceTool;
	return async (args, signal, session, clientName): Promise<ToolResult> => {
		checkAbort(signal);
		const id = session;
		const singleUse = isBrowserToolSession(id);
		const scope = id && !singleUse ? (args.dryRun ? sessions.get(id) : sessionFor(id)) : undefined;
		// The quote only guards the start, so a re-priced retry of the same request still replays its receipt.
		const {
			dryRun,
			requestId: rawId,
			expectedQuote: _quote,
			maxGenerations: _cap,
			budgetGenerations: _budget,
			...input
		} = args;
		// A start without requestId gets a fresh one, so one call starts the work. An identical start is still guarded by
		// its fingerprint (startedEarlier, claim); only replaying a reply lost over 30 minutes after it settled needs an
		// explicit id.
		const requestId =
			typeof rawId === 'string'
				? rawId.toLowerCase()
				: rawId === undefined && !dryRun
					? crypto.randomUUID()
					: '';
		const fingerprint = await sha256(stableStringify({ kind, input }));
		const key = `id:${await sha256(requestId)}`;
		const owner = id ? await sha256(id) : '';
		if (!dryRun) {
			if (!UUID_V4.test(requestId))
				throw new AgentError(
					"requestId must be a UUID v4. Omit it for new work; repeat the same id only to recover this start's lost reply."
				);
			if (!id) throw new AgentError('Reconnect this AI app to start work.', 'not_ready');
			const records = requireReceiptRecords(await readReceipts());
			if (Object.hasOwn(records, key)) {
				const earlier = requireReceipt(records[key]);
				verifyReplay(earlier, owner, fingerprint, tool, input);
				return (
					(earlier.outcome === 'waiting_approval' &&
						waitingApprovals.get(earlier.activityId)?.reply) ||
					startView(key, earlier, scope)
				);
			}
		}
		if (!paidStudioReady())
			throw new AgentError('Studio is still loading or unavailable.', 'not_ready');
		// A client that lost a start reply and prices the same request again must follow that start, not buy it twice.
		const readMatchingStarts = async () =>
			matchingStarts(requireReceiptRecords(await readReceipts()), fingerprint);
		let matches = await readMatchingStarts();
		const earlierStart = await startedEarlier(matches, owner);
		const { status: duplicateStatus, ...pending } = earlierStart ?? {};
		// An identical start is still running, often one whose reply was lost or that a reconnect cannot replay: a quote
		// would let a new requestId buy it again, so a second copy waits until it finishes.
		const running = duplicateStatus === 'already_started';
		checkAbort(signal);
		const revision = getKeyRevision();
		const result = await prepare(args, signal);
		checkAbort(signal);
		if ('blocked' in result)
			return {
				data: {
					started: false,
					...result.blocked,
					...(dryRun === true && {
						dryRun: true,
						...pending,
						...(guidance && {
							modelGuidance: modelGuidance(kind, result.blocked, singleUse, result)
						})
					})
				}
			};
		const { plan } = result;
		if (!Number.isFinite(plan.maximum) || plan.maximum <= 0)
			throw new AgentError('A maximum generation estimate is unavailable for this work.', 'budget');
		const planned = await planQuote(plan);
		// With an earlier identical start, only a quote from a dry run that reported it proves the agent saw that start:
		// a quote from before it would otherwise buy a second copy after a lost reply.
		const quote = earlierStart
			? await sha256(`${planned}:${earlierStart.existingActivityId}:${earlierStart.status}`)
			: planned;
		checkAbort(signal);
		const estimate = {
			...plan.price,
			maxGenerations: plan.maximum,
			...usdFields(plan.maximum, 'approxMaxUsd', plan.checks)
		};
		const price = { ...estimate, quote };
		// A fresh server-made id for this start, so small models never invent sequential ones. Starts still accept any v4 id.
		if (dryRun) {
			// The current budget, so a dry run it already covers starts without asking the user again.
			const { request: _request, ...budget } = budgetView(scope);
			// An inactive budget reads as a step to take first; a start asks by itself.
			return {
				data: {
					started: false,
					dryRun: true,
					...(running ? estimate : price),
					...pending,
					...(!running && { requestId: crypto.randomUUID() }),
					...(!singleUse && budget.active && { budget }),
					...(guidance && { modelGuidance: modelGuidance(kind, plan.price, singleUse, result) })
				}
			};
		}
		if (earlierStart?.requestId === requestId) {
			const earlier = requireReceiptRecords(await readReceipts())[key];
			if (earlier !== undefined) {
				const row = requireReceipt(earlier);
				verifyReplay(row, owner, fingerprint, tool, input);
				return waitingApprovals.get(row.activityId)?.reply ?? startView(key, row, scope);
			}
		}
		const reviewed = args.expectedQuote === quote;
		if (duplicateStatus && (!reviewed || running))
			return { data: { ...estimate, started: false, status: duplicateStatus, ...pending } };
		const lost = duplicateStatus === 'lost';
		if (lost && scope) checkSpendingRefusals(scope);
		const approvalPlan = lost
			? { ...plan, approvalDetails: [...(plan.approvalDetails ?? []), priorChargeWarning()] }
			: plan;
		const refused = priceRefusal(args, price, plan.maximum, scope);
		if (refused) return refused;
		if (choiceMismatch(args, plan))
			return startRefusal(
				'choice_changed',
				price,
				'Review the current model, directions and frames before choosing work again.'
			);
		if (
			result.unacceptedWarnings ||
			('unacceptedWarnings' in result &&
				args.expectedQuote === undefined &&
				Array.isArray(plan.price.warnings) &&
				plan.price.warnings.length)
		)
			return startRefusal(
				'warnings_required',
				price,
				'Review the warnings with the user, then start with acceptWarnings true and this quote as expectedQuote.'
			);
		const asking = pendingBudget(scope);
		if (asking) return asking;
		preflight(plan.tier);
		const verifyConnection = sessionVerifier(id);
		if ((verifyConnection && !(await verifyConnection())) || revision !== getKeyRevision())
			throw new AgentError('The connection or PixelLab key changed before starting.', 'canceled');
		const receipt: StoredReceipt = {
			owner,
			fingerprint,
			kind,
			price: {
				...price,
				...pricingAudit(args, purchaseSummary(plan), clientName ?? contextOf(signal)?.client),
				...(reviewGrant &&
					typeof args.afterReview === 'string' && { afterReview: args.afterReview })
			},
			activityId: `paid:${crypto.randomUUID()}`,
			requestId,
			replayByRequestId: true,
			characterId: plan.characterId,
			name: plan.name,
			targetId: plan.targetId,
			moveId: plan.moveId,
			startedAt: new Date().toISOString(),
			started: false,
			outcome: 'queued'
		};
		const claim = async (admit?: () => void) => {
			for (;;) {
				checkAbort(signal);
				const snapshot = stableStringify(matches);
				const rows = await db.update<Record<string, unknown>>('projects', RECEIPTS, (current) => {
					const records = requireReceiptRecords(current);
					if (Object.hasOwn(records, key)) return records;
					// Observing a receipt can read the project and queue. If another call changed the matching receipts,
					// leave this transaction without admitting work and observe the newer snapshot before trying again.
					const currentMatches = matchingStarts(records, fingerprint);
					if (
						stableStringify(currentMatches) !== snapshot ||
						currentMatches.some((row) => active.has(row.activityId) || chargePending(row))
					)
						return records;
					admit?.();
					return claimReceipt(records, key, receipt);
				});
				if (Object.hasOwn(rows, key)) {
					const claimed = requireReceipt(rows[key]);
					if (claimed.activityId === receipt.activityId) return;
					verifyReplay(claimed, owner, fingerprint, tool, input);
					return startView(key, claimed, scope);
				}
				matches = matchingStarts(rows, fingerprint);
				const duplicate = await startedEarlier(matches, owner);
				if (
					duplicate &&
					(duplicate.status === 'already_started' ||
						!reviewed ||
						duplicate.existingActivityId !== earlierStart?.existingActivityId ||
						duplicate.status !== duplicateStatus)
				)
					return { data: { ...estimate, started: false, ...duplicate } };
			}
		};
		const afterApproval = async (resumeSignal: AbortSignal) => {
			checkAbort(resumeSignal);
			preflight(plan.tier);
			const next = await prepare(args, resumeSignal);
			if (
				'blocked' in next ||
				next.unacceptedWarnings ||
				choiceMismatch(args, next.plan) ||
				(await planQuote(next.plan)) !== planned
			)
				return;
			return next.plan;
		};
		if (scope?.automatic && hasCoverage(scope, plan.maximum)) await scope.automatic.verify();
		if (reviewGrant && !lost) return launch(plan, signal, reviewGrant);
		if (!singleUse && (lost || !hasCoverage(scope, plan.maximum))) {
			const waiting = pendingBudget(scope);
			if (waiting) return waiting;
			const repeatGrant = lost
				? (reviewGrant ?? (hasCoverage(scope, plan.maximum) ? scope?.grant : undefined))
				: undefined;
			const target = repeatGrant ? plan.maximum : newBudgetTarget(args, scope, plan.maximum);
			const caller = clientName ?? contextOf(signal)?.client;
			receipt.outcome = 'waiting_approval';
			return waitForStart({
				id: id!,
				scope: scope!,
				claim,
				owner,
				activityId: receipt.activityId,
				target,
				repeatGrant,
				keepBudget:
					!repeatGrant &&
					typeof args.budgetGenerations === 'number' &&
					args.budgetGenerations > plan.maximum,
				clientName: caller,
				signal,
				plan: approvalPlan,
				view: () => ({ ...publicReceipt(receipt), budget: budgetView(scope) }),
				resume: async (resumeSignal, grant, answer, approvalError) => {
					const end = async (patch: Partial<Receipt>) => {
						try {
							return {
								data: {
									...publicReceipt(requireReceipt(await saveReceipt(key, receipt, patch))),
									budget: budgetView(scope)
								}
							};
						} finally {
							active.delete(receipt.activityId);
						}
					};
					try {
						if (approvalError) throw approvalError;
						if (lost && grant && !repeatGrant && scope?.automatic && !resumeSignal.aborted) {
							answer = await askRepeatApproval(
								receipt.activityId,
								approvalPlan,
								caller,
								resumeSignal,
								scope
							);
							if (answer !== 'allowed') grant = undefined;
						}
						if (!grant || resumeSignal.aborted)
							return await end({
								outcome: 'canceled',
								canceledBeforeSubmit: true,
								approvalAnswer: resumeSignal.aborted ? 'canceled' : answer
							});
						const repriced = await afterApproval(resumeSignal);
						if (!repriced) return await end({ outcome: 'quote_changed' });
						return await launch(repriced, resumeSignal, grant, true);
					} catch (error) {
						return end({
							...UNSENT,
							started: false,
							approvalAnswer: resumeSignal.aborted ? 'canceled' : answer,
							...(error instanceof WorkAdmissionError && { stopReason: error.reason }),
							error: paidStartError(error)
						});
					}
				}
			});
		}
		const grant = await spendingGrant(scope, singleUse, approvalPlan, revision, signal);
		if (singleUse) {
			const repriced = await afterApproval(signal);
			if (!repriced)
				return startRefusal(
					'quote_changed',
					price,
					'The plan changed while awaiting approval. Nothing was sent.'
				);
			return launch(repriced, signal, grant);
		}
		return launch(plan, signal, grant);

		async function launch(
			plan: Plan,
			signal: AbortSignal,
			grant: Grant,
			waiting = false
		): Promise<ToolResult> {
			if (!waiting && !reviewGrant) {
				const asking = pendingBudget(scope);
				if (asking) return asking;
			}
			const automatic = scope?.automatic;
			/** The grant this start's reservation is held on: a queued start moves onto the budget that replaces it. */
			let bound = grant;
			let closeScope: ReturnType<typeof authorizePaidScope> | undefined;
			// Work already sending keeps the budget it reserved on when a newer one replaces it (request_budget while it runs);
			// a start that has not begun must be on the current budget. Revoking the session stops both.
			const authorized = () =>
				singleUse
					? isBrowserAutomation()
					: sessions.get(id!) === scope && (scope?.grant === bound || closeScope !== undefined);
			if (!authorized() || bound.revision !== revision || getKeyRevision() !== revision)
				throw new AgentError('The spending budget changed. Request a new budget.', 'budget');
			// Reserve against the current balance after any approval and repricing awaits.
			let refund = reserveOrRefuse(grant, plan.maximum);
			const finishAutomatic = automatic?.begin();
			if (automatic && !finishAutomatic) {
				refund();
				throw new AgentError('Automatic approval ended. Request a new budget.', 'budget');
			}
			receipt.price = {
				...receipt.price,
				...(grant.approvalId && { approvalId: grant.approvalId })
			};
			receipt.outcome = 'queued';
			active.add(receipt.activityId);
			let queueBehind = false;
			if (scope) scope.admitting = (scope.admitting ?? 0) + 1;
			try {
				const admit = () => {
					queueBehind = admitOrQueue(plan);
				};
				const earlier = waiting ? undefined : await claim(admit);
				if (earlier) {
					active.delete(receipt.activityId);
					refund();
					finishAutomatic?.();
					return earlier;
				}
				if (waiting) {
					admit();
					requireReceipt(
						await saveReceipt(key, receipt, { outcome: 'queued', price: receipt.price })
					);
				}
			} catch (error) {
				active.delete(receipt.activityId);
				refund();
				finishAutomatic?.();
				throw error;
			} finally {
				if (scope) scope.admitting = (scope.admitting ?? 1) - 1;
			}
			const approved = () =>
				authorized() &&
				bound.active &&
				!signal.aborted &&
				getKeyRevision() === revision &&
				!!app.key &&
				app.key === queue.key &&
				!app.keyRejected &&
				queue.role !== 'follower';
			const verify = sessionVerifier(id, automatic);
			const estimate = { clientName: String(receipt.price.clientName), maximum: plan.maximum };
			let released = false;
			const release = () => {
				if (released) return;
				released = true;
				active.delete(receipt.activityId);
				refund();
				finishAutomatic?.();
			};
			/** Ends a start that sent nothing: its whole reservation returns. */
			const unstarted = async (patch: Partial<Receipt>) => {
				try {
					return requireReceipt(await saveReceipt(key, receipt, patch));
				} finally {
					release();
				}
			};
			const canceledView = (canceled: StoredReceipt) => ({
				data: { ...publicReceipt(canceled), budget: budgetView(scope) }
			});
			/** The settled operation keeps only what it was charged; an unknown or unfinished charge keeps the maximum. */
			const settle = async () => {
				const { postCount, canceledBeforeSubmit, remainingSubmissionsStopped } = closeScope!();
				const jobs = queue
					.snapshot()
					.jobs.filter((job) => job.activityScope === receipt.activityId);
				const charged = chargedForOperation(plan.maximum, postCount, jobs);
				refund(charged);
				const fitting = plan.price.itemsAfterReview ?? plan.price.jointsAfterReview;
				if (
					id &&
					!canceledBeforeSubmit &&
					!remainingSubmissionsStopped &&
					typeof fitting === 'object' &&
					fitting &&
					!Array.isArray(fitting) &&
					typeof fitting.generations === 'number' &&
					fitting.generations > 0
				) {
					for (const [activityId, { grant }] of reviewGrants)
						if (!grant.active) reviewGrants.delete(activityId);
					const maximum = Math.min(fitting.generations, +(plan.maximum - charged).toFixed(2));
					if (maximum > 0)
						reviewGrants.set(receipt.activityId, { grant: bound, session: id, maximum });
				}
				let current: StoredReceipt;
				try {
					finishAutomatic?.(charged);
					const records = requireReceiptRecords(await readReceipts());
					current = requireReceipt(records[key]);
					if (current.activityId !== receipt.activityId) throw damagedReceipt();
					if (remainingSubmissionsStopped || canceledBeforeSubmit) {
						try {
							current = await confirmOperationStop(
								key,
								current,
								remainingSubmissionsStopped ? 'remaining' : 'canceled',
								AbortSignal.timeout(10_000)
							);
						} catch {
							console.warn('PixelDoll could not confirm the saved operation stop at completion.');
						}
					}
				} finally {
					active.delete(receipt.activityId);
				}
				requireReceipt(await refreshReceipt(key, current, true));
			};
			if (queueBehind)
				return queueStart({
					activityId: receipt.activityId,
					owner,
					characterId: plan.characterId,
					specs: plan.moveSpecs!(receipt.activityId),
					maximum: plan.maximum,
					grant: () => bound,
					approved,
					refused: () => (bound.active ? UNSENT : BUDGET_EXPIRED),
					rebind: (next) => {
						if (released) return 'ended';
						if (closeScope) return 'started';
						if (reviewGrant) return 'ended';
						const moved = next.reserve(plan.maximum);
						// Unreachable while the new budget includes this reservation; the old binding then ends it unsent.
						if (!moved) return 'ended';
						refund();
						refund = moved;
						bound = next;
						return 'moved';
					},
					unstarted,
					settle,
					view: canceledView,
					/** Admits the queued start at the front of the queue: its quote must still hold, as at a new start. */
					admit: async () => {
						const again = await afterApproval(signal).catch(() => undefined);
						if (!approved()) return bound.active ? UNSENT : BUDGET_EXPIRED;
						if (!again) return { outcome: 'quote_changed' } as const;
						try {
							plan.admit?.();
						} catch (error) {
							if (!(error instanceof WorkAdmissionError)) throw error;
							return { ...UNSENT, stopReason: error.reason };
						}
						if (!approved()) return bound.active ? UNSENT : BUDGET_EXPIRED;
						if (bound.approvalId)
							receipt.price = { ...receipt.price, approvalId: bound.approvalId };
						requireReceipt(
							await saveReceipt(key, receipt, {
								started: true,
								outcome: 'running',
								price: receipt.price
							})
						);
						receipt.started = true;
						receipt.outcome = 'running';
						return undefined;
					},
					authorize: () => {
						closeScope = authorizePaidScope(receipt.activityId, approved, verify, estimate);
					},
					done: () =>
						({
							data: {
								...publicReceipt(receipt),
								budget: budgetView(scope),
								nextAction: QUEUED_FOLLOW
							}
						}) satisfies ToolResult
				});
			try {
				if (approved()) {
					requireReceipt(await saveReceipt(key, receipt, { started: true }));
					receipt.started = true;
				}
				if (!receipt.started || !approved()) {
					if (waiting && !signal.aborted)
						throw new AgentError(
							'The approval or PixelLab connection changed before starting.',
							'canceled'
						);
					return canceledView(await unstarted({ outcome: 'canceled', started: false }));
				}
				closeScope = authorizePaidScope(receipt.activityId, approved, verify, estimate);
			} catch (error) {
				release();
				throw error;
			}
			const complete = async () => {
				try {
					await plan.start({
						receipt,
						revision,
						setTarget: async (targetId) => {
							receipt.targetId = targetId;
							requireReceipt(await saveReceipt(key, receipt, { targetId }));
						}
					});
				} catch (error) {
					if (error instanceof WorkAdmissionError)
						requireReceipt(await saveReceipt(key, receipt, { stopReason: error.reason }));
					else {
						// A fit that saved nothing keeps why per facing, so the agent can tell the user instead of resending it.
						if (
							receipt.kind === 'stateFit' &&
							error instanceof (await import('../../stateJointFit.ts')).StateJointsUnusable
						)
							requireReceipt(await saveReceipt(key, receipt, { facingGates: error.gates }));
						// Studio's own stop of a stowed look says whether anything was sent, and how a drawn look is still saved free.
						if (receipt.kind === 'stow' && error instanceof AgentError)
							requireReceipt(await saveReceipt(key, receipt, { error: error.message }));
						throw error;
					}
				} finally {
					await settle();
				}
			};
			void complete().catch(() =>
				console.error('PixelDoll paid work stopped. Check its activity receipt.')
			);
			return {
				data: {
					...publicReceipt(receipt),
					budget: budgetView(scope),
					nextAction: KEEP_FOLLOWING
				}
			};
		}
	};
}

export async function startReviewedFit(
	activityId: string | undefined,
	kind: 'equipment' | 'stateFit',
	target: Args,
	signal: AbortSignal,
	session?: string,
	clientName?: string
) {
	if (!activityId?.startsWith('paid:') || !session) return;
	try {
		if (active.has(activityId))
			await waitForDecision(undefined, signal, () => active.has(activityId));
		const approval = reviewGrants.get(activityId);
		if (
			!approval ||
			approval.session !== session ||
			!reviewApprovalActive(approval) ||
			approval.fit
		)
			return;
		const found = await operation(activityId);
		if (!found || found[1].owner !== (await sha256(session))) return;
		const receipt = found[1];
		if (
			reviewGrants.get(activityId) !== approval ||
			approval.fit ||
			receipt.characterId !== target.characterId
		)
			return;
		const items = receipt.price.itemsAfterReview;
		const itemFit = items && typeof items === 'object' && !Array.isArray(items) ? items : undefined;
		let args = target;
		if (kind === 'equipment') {
			if (!itemFit) return;
			if (receipt.kind === 'item' && receipt.targetId === target.itemId)
				args = { ...target, moveIds: itemFit.moveIds };
			else if (receipt.kind === 'move' && receipt.moveId === target.moveId)
				args = { ...target, itemIds: itemFit.itemIds };
			else return;
		} else if (receipt.kind !== 'state' || receipt.targetId !== target.stateId) return;
		approval.fit = { kind, args };
		return await launchReviewedFit(activityId, approval, {}, signal, clientName);
	} catch (error) {
		return { started: false, error: paidStartError(error) };
	}
}

async function launchReviewedFit(
	activityId: string,
	approval: ReviewGrant,
	args: Args,
	signal: AbortSignal,
	clientName?: string
) {
	const fit = approval.fit!;
	const requestId = args.requestId ?? crypto.randomUUID();
	const retry = {
		characterId: fit.args.characterId as string,
		afterReview: activityId,
		requestId: String(requestId)
	};
	if (approval.launching) return { started: false, status: 'fitting_pending' };
	approval.launching = true;
	try {
		const prepare =
			fit.kind === 'equipment' ? equipmentPlan : (await import('./stateFitPlan.ts')).stateFitPlan;
		const { data } = await handler(fit.kind, prepare, undefined, approval.grant)(
			{
				...fit.args,
				afterReview: activityId,
				maxGenerations: approval.maximum,
				requestId,
				acceptWarnings: args.acceptWarnings,
				expectedQuote: args.expectedQuote
			},
			signal,
			approval.session,
			clientName
		);
		const result = data as Record<string, Json>;
		if (result.started === true || result.outcome === 'queued') {
			reviewGrants.delete(activityId);
			return result;
		}
		if (
			fit.kind === 'equipment' &&
			(result.status === 'warnings_required' || result.status === 'quote_changed') &&
			typeof result.quote === 'string'
		)
			return {
				...result,
				retry: { ...retry, expectedQuote: result.quote }
			};
		if (result.status === 'price_above_cap')
			return {
				...result,
				nextAction:
					fit.kind === 'equipment'
						? 'This fit exceeds the original approval. Run a fresh pose_equipment quote if the user still wants fitting.'
						: 'This fit exceeds the original approval. Run a fresh fit_state_joints quote if the user still wants fitting.'
			};
		return result;
	} catch (error) {
		return {
			started: false,
			error: paidStartError(error),
			...(fit.kind === 'equipment' && reviewApprovalActive(approval) && { retry })
		};
	} finally {
		approval.launching = false;
	}
}

const poseEquipment = handler('equipment', equipmentPlan);
const poseStowed = handler('stow', async (args) => (await import('./stowPlan.ts')).stowPlan(args));
const poseEquipmentTool: ToolHandler = async (args, signal, session, clientName) => {
	if (args.afterReview === undefined) return poseEquipment(args, signal, session, clientName);
	const activityId = String(args.afterReview);
	if (args.dryRun === true)
		throw new AgentError(
			'Use fitting.retry from the keep reply, or omit afterReview to price a new fit.'
		);
	if (session && typeof args.requestId === 'string' && UUID_V4.test(args.requestId)) {
		const key = 'id:' + (await sha256(args.requestId.toLowerCase()));
		const stored = requireReceiptRecords(await readReceipts())[key];
		if (stored !== undefined) {
			const receipt = requireReceipt(stored);
			if (
				receipt.kind !== 'equipment' ||
				receipt.price.afterReview !== activityId ||
				receipt.characterId !== args.characterId ||
				receipt.owner !== (await sha256(session))
			)
				throw new AgentError('This requestId belongs to a different paid start.', 'invalid');
			return startView(key, receipt, sessions.get(session));
		}
	}
	const approval = reviewGrants.get(activityId);
	if (
		!approval ||
		approval.session !== session ||
		!reviewApprovalActive(approval) ||
		approval.fit?.kind !== 'equipment' ||
		approval.fit.args.characterId !== args.characterId
	)
		throw new AgentError('No approved fitting is pending after that review.', 'not_ready');
	const data = await launchReviewedFit(activityId, approval, args, signal, clientName);
	return { data };
};

/** A move or pose start finds Studio's move flow busy: it queues behind the running work instead, as Studio does. Every
 *  other refusal stays one. Runs inside the receipt claim, so it is synchronous. */
function admitOrQueue(plan: Plan) {
	try {
		plan.admit?.();
		return false;
	} catch (error) {
		if (plan.moveSpecs && error instanceof MoveAdmissionError && error.reason === 'busy')
			return true;
		throw error;
	}
}

const UNSENT = { outcome: 'canceled', canceledBeforeSubmit: true } as const;
/** A queued start whose budget expired before its turn: nothing was sent. */
const BUDGET_EXPIRED = { ...UNSENT, stopReason: 'budget_expired' } as const;
const QUEUED_FOLLOW =
	'Queued behind the move or pose running now; it starts by itself when that settles, in queuePosition order. Its budget stays reserved (a new request_budget carries it), and nothing is charged until it starts. If the budget expires before its turn, it ends canceled with nothing sent: request a budget and start it again. Keep calling get_activity with this activityId until its outcome settles; cancel_operation takes it out of the queue and releases its budget.';

/** What became of a queued start when a new budget replaced the one it waits under. */
type Rebound = 'moved' | 'started' | 'ended';

/** Paid starts waiting in Studio's Move queue, by activityId: cancel_operation and a dismissal take them out, and a new
 *  budget moves their reservations onto itself. */
const queuedStarts = new Map<
	string,
	{
		owner: string;
		characterId: string;
		maximum: number;
		grant: () => Grant;
		rebind: (next: Grant) => Rebound;
		cancel: () => Promise<StoredReceipt | undefined>;
	}
>();

/** Queues a paid move or pose start behind running move work. Its budget stays reserved and nothing is sent until its turn,
 *  when its quote must still hold (otherwise it ends quote_changed) and its approval must still be live. */
async function queueStart(start: {
	activityId: string;
	owner: string;
	characterId: string;
	specs: MoveSpec[];
	maximum: number;
	grant: () => Grant;
	approved: () => boolean;
	/** Why an unapproved start ends: an expired budget says so, so the agent requests one and starts again. */
	refused: () => Partial<Receipt>;
	rebind: (next: Grant) => Rebound;
	unstarted: (patch: Partial<Receipt>) => Promise<StoredReceipt>;
	settle: () => Promise<void>;
	view: (receipt: StoredReceipt) => ToolResult;
	admit: () => Promise<Partial<Receipt> | undefined>;
	authorize: () => void;
	done: () => ToolResult;
}): Promise<ToolResult> {
	const { activityId } = start;
	if (!start.approved()) return start.view(await start.unstarted({ ...UNSENT, started: false }));
	let ending: Promise<StoredReceipt> | undefined,
		admitted = false,
		canceling = false,
		markEnded: (receipt?: StoredReceipt) => void = () => {};
	const ended = new Promise<StoredReceipt | undefined>((resolve) => (markEnded = resolve));
	/** Ends it before it sent anything, once. */
	const end = (patch: Partial<Receipt>) => {
		queuedStarts.delete(activityId);
		ending ??= start.unstarted(patch).then(
			(receipt) => (markEnded(receipt), receipt),
			(error: unknown) => {
				markEnded();
				throw error;
			}
		);
		return ending;
	};
	const failed = () =>
		console.error('PixelDoll could not end a queued paid start. Check its activity receipt.');
	const work: PaidMoveWork = {
		async turn() {
			try {
				if (ending) return false;
				const stop = canceling ? UNSENT : !start.approved() ? start.refused() : await start.admit();
				if (ending) return false;
				if (stop || canceling || !start.approved()) {
					await end(stop ?? (canceling ? UNSENT : start.refused()));
					return false;
				}
				start.authorize();
				admitted = true;
				queuedStarts.delete(activityId);
				markEnded();
				return true;
			} catch {
				await end(UNSENT).catch(failed);
				return false;
			}
		},
		settled() {
			if (admitted) void start.settle().catch(failed);
			else void end(UNSENT).catch(failed);
		}
	};
	queuedStarts.set(activityId, {
		owner: start.owner,
		characterId: start.characterId,
		maximum: start.maximum,
		grant: start.grant,
		rebind: start.rebind,
		async cancel() {
			canceling = true;
			// At its turn the check sees canceling and ends it; while it waits, it leaves the queue now.
			await cancelQueuedPaidMoves(activityId);
			return ended;
		}
	});
	try {
		if (!(await queueMoves(start.characterId, start.specs, work)))
			return start.view(await end({ ...UNSENT, started: false }));
	} catch (error) {
		await end({ ...UNSENT, started: false }).catch(failed);
		throw error;
	}
	return start.done();
}

/** Only stopped work changes connections: running work would keep spending under a budget the new connection never saw. */
const controllable = (receipt: StoredReceipt) =>
	!active.has(receipt.activityId) &&
	!receipt.dismissedStoppedMove &&
	(receipt.outcome === 'stopped' ||
		receipt.outcome === 'failed' ||
		receipt.outcome === 'unknown' ||
		// A review only needs a free decision: the reconnected app may make it once the user approves.
		receipt.outcome === 'review');
const inProgress = (receipt: StoredReceipt) =>
	active.has(receipt.activityId) ||
	(receipt.outcome === 'waiting_approval' && hasLiveApproval(receipt.activityId)) ||
	receipt.outcome === 'queued' ||
	receipt.outcome === 'running';
const FOLLOW_UNTIL_STOPPED =
	'This operation is still running. Follow it with get_activity until it stops.';
/** Work that is neither running nor stopped has ended, so no connection can take it over. */
const notControllable = (receipt: StoredReceipt) =>
	`This operation already ended (${receipt.dismissedStoppedMove ? 'dismissed' : receipt.outcome}), so there is nothing to take over. Read its receipt with get_activity.`;

const UNKNOWN_EARLIER =
	'This work was lost while running, so its outcome is unknown and it may have been charged (mayHaveUnknownCharge). Never restart it; ask the user to check PixelDoll Activity, or request_operation_control if this AI app started it.';
const ASKS_FREE = 'It asks the user in PixelDoll and spends nothing.';
/** The free decision for each kind of work that can wait in review. */
const REVIEW_NEXT: Partial<Record<StoredReceipt['kind'], string>> = {
	item: 'Review the draft with inspect_item, then accept_draft or delete_result with its candidateId.',
	move: 'Review the move with render_frames review true, then accept_new_move or delete_result with its candidateId.',
	state: 'Use review_new_state, then accept_new_state with its candidateId, or delete_result.',
	appearance:
		'Use review_appearance_edit, then accept_appearance_edit with its candidateId, or delete_result.',
	equipment: 'Use review_item_fix, then accept_item_fix or delete_result with its candidateId.',
	variation:
		'Compare the looks with list_try_on_looks and inspect_try_on_look, then accept_try_on_look for a finished look.',
	variationFinish: 'Inspect the finished look with inspect_try_on_look, then accept_try_on_look.'
};

function controlHint(receipt: StoredReceipt) {
	if (receipt.outcome === 'unknown' && controllable(receipt)) return UNKNOWN_EARLIER;
	const call = `call request_operation_control with activityId ${receipt.activityId} and characterId ${receipt.characterId}`;
	if (controllable(receipt) && receipt.outcome === 'review')
		return `It waits for review under the connection that started it. If this AI app started it before reconnecting, ${call} to decide it from this connection. ${ASKS_FREE}`;
	if (controllable(receipt))
		return `If this AI app started this work before reconnecting, ${call} to manage it from this connection. ${ASKS_FREE}`;
	// The hint follows the reported outcome: work shown as review is never described as still running.
	return inProgress(receipt) && receipt.outcome !== 'review'
		? FOLLOW_UNTIL_STOPPED
		: notControllable(receipt);
}

async function operation(activityId: unknown) {
	const entries = Object.entries(requireReceiptRecords(await readReceipts())).filter(
		([, value]) => isStoredReceipt(value) && value.activityId === activityId
	);
	if (entries.length !== 1) return undefined;
	const [[key, value]] = entries;
	return [key, requireReceipt(value)] as const;
}

/** Continuations have separate charges and receipts, but the original attempt owns the review. */
const stateStartId = (receipt: StoredReceipt) =>
	receipt.kind === 'state' && typeof receipt.price.continuationOf === 'string'
		? receipt.price.continuationOf
		: receipt.activityId;

async function ownedOperation(activityId: unknown, session: string) {
	const owner = await sha256(session);
	const found = await operation(activityId);
	if (found?.[1].owner === owner) return found;
	// Read-only: a refusal to another connection must not rewrite its receipt.
	const refreshed =
		found &&
		(await observed(
			found[1],
			false,
			queue.snapshot().jobs.filter((job) => job.activityScope === found[1].activityId)
		));
	throw new AgentError(
		`No matching operation owned by this connection.${refreshed ? ` ${controlHint(refreshed)}` : ''}`,
		'not_found',
		refreshed && controllable(refreshed) && !isBrowserToolSession(session)
			? [controlStep(refreshed)]
			: undefined
	);
}

/** An item draft from paid work stays with the connection that started it: another connection cannot cancel, accept or
 *  discard work spent under a budget it never saw. Drafts Studio started carry no paid scope and stay open to all.
 *  Returns the receipt's charge evidence, so a stop can say what was already sent. */
export async function requireDraftOwner(activityId: string | undefined, session?: string) {
	if (!activityId?.startsWith('paid:')) return undefined;
	const found = await operation(activityId);
	// Read-only: a refusal to another connection must not rewrite its receipt.
	const current = found && (await observed(found[1], false, scopeJobs(activityId)));
	if (current && session && current.owner === (await sha256(session)))
		return {
			reportedGenerations: current.reportedGenerations ?? 0,
			mayHaveUnknownCharge: current.mayHaveUnknownCharge === true
		};
	const studio = session && isBrowserToolSession(session);
	const advice =
		current && !studio
			? controlHint(current)
			: 'Ask the user to review or recover the work in PixelDoll Studio.';
	throw new AgentError(
		`This draft belongs to paid work another connection started (activityId ${activityId}). ${advice}`,
		current && inProgress(current) ? 'not_ready' : 'needs_user',
		current && controllable(current) && session && !studio ? [controlStep(current)] : undefined
	);
}

/** The step that moves another connection's settled work here, with the user's approval and no spending. */
function controlStep({ activityId, characterId, outcome }: StoredReceipt): NextStep {
	return {
		tool: 'request_operation_control',
		why: `${outcome === 'review' ? 'This review belongs to the connection that started it.' : 'An earlier connection started this and it stopped.'} If this AI app started it, ask for control. ${ASKS_FREE}`,
		args: { activityId, characterId }
	};
}

/** A decided item fix review is its receipt's outcome: a keep may publish only the views that passed, which the
 *  every-priced-facing saved rule would read as discarded once the review is gone. */
export async function recordFixDecision(activityId: string, outcome: 'saved' | 'discarded') {
	await db.update<Record<string, unknown>>('projects', RECEIPTS, (value) => {
		const rows = requireReceiptRecords(value);
		const entry = Object.entries(rows).find(
			([, row]) => isStoredReceipt(row) && row.activityId === activityId
		);
		if (!entry || (entry[1] as StoredReceipt).kind !== 'equipment') return rows;
		return { ...rows, [entry[0]]: { ...(entry[1] as StoredReceipt), outcome } };
	});
}

/** Activity IDs with an open control prompt, so one operation never shows two. */
const controlPrompts = new Set<string>();

/** A reconnected AI app gets a new session, so it no longer owns the work it started. With the user's approval in PixelDoll,
 *  this moves that one receipt to the new connection. It grants no budget and sends nothing: keeping cached frames stays
 *  free, and buying the remaining work needs a new budget and a new start. */
const requestOperationControl: ToolHandler = async (args, signal, session, clientName) => {
	if (!session) throw new AgentError('Reconnect this AI app to request control.', 'not_ready');
	if (isBrowserToolSession(session))
		throw new AgentError('Browser assistants cannot take over earlier work.', 'unsupported');
	const owner = await sha256(session);
	const requested = await operation(args.activityId);
	const receiptOf = requested?.[1];
	const found =
		receiptOf && stateStartId(receiptOf) !== receiptOf.activityId
			? await operation(stateStartId(receiptOf))
			: requested;
	if (!found || found[1].characterId !== args.characterId)
		throw new AgentError('No matching operation for that character.', 'not_found');
	const [key, stored] = found;
	const receipt = requireReceipt(await refreshReceipt(key, stored));
	const { activityId } = receipt;
	const granted = (control: 'already_owned' | 'granted', current: StoredReceipt) => ({
		data: {
			...publicReceipt(current),
			control,
			budget: budgetView(sessions.get(session)),
			nextAction:
				current.outcome === 'review'
					? `${REVIEW_NEXT[current.kind] ?? 'Check get_activity for this review.'} Deciding is free; new paid work is a new start.`
					: current.kind === 'move' || current.kind === 'equipment'
						? 'Use review_paid_attempt for the cached frames and every way on, then resolve_stopped_move to keep cached frames with no new charge or dismiss the run, or choose_paid_option for a priced way on. Use cancel_operation for remaining requests. Buying more is a new paid start.'
						: current.kind === 'setup'
							? `${WORK_ADMISSION_ACTION.setup_stopped} New paid work is a new start.`
							: 'Use get_activity and cancel_operation for this work. New paid work is a new start.'
		}
	});
	if (receipt.owner === owner) return granted('already_owned', receipt);
	if (inProgress(receipt))
		throw new AgentError(FOLLOW_UNTIL_STOPPED, 'not_ready', [
			{
				tool: 'get_activity',
				why: 'Wait for it to stop, then ask for control again.',
				args: { ids: [receipt.activityId], waitSeconds: WAIT_SECONDS }
			}
		]);
	if (!controllable(receipt))
		throw new AgentError(notControllable(receipt), 'not_ready', [
			{
				tool: 'get_activity',
				why: 'Read the ended operation’s receipt.',
				args: { ids: [receipt.activityId] }
			}
		]);
	const scope = sessionFor(session);
	if (scope.controlRefusals >= 2)
		throw new AgentError(
			'The user declined control twice. Ask the user before requesting control again.',
			'needs_user'
		);
	if (controlPrompts.has(activityId))
		throw new AgentError('PixelDoll is already asking the user about this operation.', 'busy');
	checkAbort(signal);
	controlPrompts.add(activityId);
	try {
		let answer: ApprovalAnswer;
		try {
			answer = await askApproval(
				{
					id: crypto.randomUUID(),
					// The receipt name came from an agent: strip controls and bidi overrides before the user reads it.
					purpose: message(
						receipt.outcome === 'review' ? 'desktop.controlReview' : 'desktop.controlWork',
						{
							name: cleanClientName(receipt.name) ?? receipt.kind
						}
					),
					generations: 0,
					clientLabel: cleanClientName(clientName) ?? 'AI app',
					kind: 'control'
				},
				signal
			);
		} catch (error) {
			if (error instanceof AgentError) throw error;
			throw new AgentError('The control prompt could not open. Check PixelDoll.', 'needs_user');
		}
		if (answer === 'canceled') checkAbort(signal);
		if (answer === 'unavailable') throw new AgentError(APPROVAL_UNAVAILABLE, 'not_ready');
		if (answer === 'denied') scope.controlRefusals++;
		if (answer !== 'allowed')
			throw new AgentError(
				answer === 'denied'
					? 'The user declined. The operation stays with the connection that started it; ask the user to manage it in Studio.'
					: 'The user did not answer in time. Ask before requesting control again.',
				answer === 'canceled' ? 'canceled' : 'needs_user'
			);
		const changed = new AgentError(
			'This operation changed while the user decided. Check get_activity before asking again.',
			'busy'
		);
		const transfer = () =>
			db.update<Record<string, unknown>>('projects', RECEIPTS, (value) => {
				const rows = requireReceiptRecords(value);
				const current = requireReceipt(rows[key]);
				if (
					current.activityId !== activityId ||
					current.owner !== receipt.owner ||
					!controllable(current)
				)
					throw changed;
				return { ...rows, [key]: { ...current, owner } };
			});
		if (receipt.kind === 'state') {
			const attempt = async () =>
				paidStateAttempt(await db.get<StoredProject>('projects', receipt.characterId), activityId);
			const initial = await attempt();
			if (!initial) throw changed;
			const { withStateLock } = await import('../../stateGeneration.ts');
			try {
				const saved = await withStateLock(initial.token, async () => {
					checkAbort(signal);
					if ((await attempt())?.token !== initial.token) throw changed;
					return transfer();
				});
				return granted('granted', requireReceipt(saved[key]));
			} catch (error) {
				if (
					error instanceof LocalizedError &&
					error.translation.key === 'stateGeneration.unfinished'
				)
					throw new AgentError(
						'This State is in use. Follow get_activity until the review or requests settle, then ask again.',
						'busy'
					);
				throw error;
			}
		}
		return granted('granted', requireReceipt((await transfer())[key]));
	} finally {
		controlPrompts.delete(activityId);
	}
};

/** Work this connection does not own (another connection's, or Studio's) stops only after the user confirms it, the same
 *  way Activity's Cancel stops it: queued requests are never sent, and sent ones may still charge. */
async function cancelOthersWork(
	id: unknown,
	refusal: unknown,
	signal: AbortSignal,
	clientName?: string
) {
	const jobs = queue
		.snapshot()
		.jobs.filter((job) => live(job) && (job.id === id || job.activityScope === id));
	if (!jobs.length) throw refusal;
	checkAbort(signal);
	await confirmIrreversible(
		message('desktop.cancelWork', { work: jobs[0].label }),
		clientName,
		signal
	);
	const sent = jobs.some((job) => job.state !== 'queued' || job.submittedAt !== undefined);
	await Promise.all(jobs.map((job) => queue.cancel(job.id)));
	return {
		data: {
			activityId: String(id),
			canceled: jobs.length,
			providerRequestSent: sent,
			...(sent && { charge: SENT_CHARGE_NOTE })
		}
	};
}

const cancelOperation: ToolHandler = async (args, signal, session, clientName) => {
	if (!session) throw new AgentError('Reconnect this AI app to cancel its work.', 'not_ready');
	if (typeof args.activityId === 'string' && args.activityId.startsWith('enhance:')) {
		const approval = waitingApprovals.get(args.activityId);
		if (
			approval?.owner === (await sha256(session)) &&
			sessions.get(session)?.inlineStart === args.activityId
		) {
			approval.cancel();
			const saved = Object.entries(await readEnhanceReceipts()).find(
				([, row]) => row.activityId === args.activityId
			);
			if (saved)
				await saveEnhanceReceipt(saved[0], {
					...saved[1],
					outcome: 'canceled',
					approvalAnswer: 'canceled'
				});
			active.delete(args.activityId);
			return { data: { activityId: args.activityId, canceled: true, providerRequestSent: false } };
		}
	}
	let owned;
	try {
		owned = await ownedOperation(args.activityId, session);
	} catch (error) {
		if (!(error instanceof AgentError) || error.code !== 'not_found') throw error;
		return cancelOthersWork(args.activityId, error, signal, clientName);
	}
	const [key, receipt] = owned;
	checkAbort(signal);
	const stopped = {
		data: {
			activityId: receipt.activityId,
			remainingSubmissionsStopped: true,
			providerRequestSent: true,
			charge: SENT_CHARGE_NOTE
		}
	};
	if (
		receipt.canceledBeforeSubmit ||
		(receipt.outcome === 'waiting_approval' && !hasLiveApproval(receipt.activityId))
	) {
		if (!receipt.canceledBeforeSubmit) requireReceipt(await refreshReceipt(key, receipt));
		return { data: { activityId: receipt.activityId, canceled: true, providerRequestSent: false } };
	}
	if (receipt.remainingSubmissionsStopped) return stopped;
	if (queue.role === 'follower')
		throw new AgentError('Another PixelDoll tab runs generation jobs. Use that window.', 'busy');
	// A start still waiting in the queue leaves it: nothing was sent and its whole budget returns.
	const approval = waitingApprovals.get(receipt.activityId);
	if (
		approval &&
		sessions.get(session)?.inlineStart === receipt.activityId &&
		receipt.outcome === 'waiting_approval'
	) {
		approval.cancel();
		requireReceipt(
			await saveReceipt(key, receipt, {
				outcome: 'canceled',
				canceledBeforeSubmit: true,
				approvalAnswer: 'canceled'
			})
		);
		active.delete(receipt.activityId);
		return { data: { activityId: receipt.activityId, canceled: true, providerRequestSent: false } };
	}
	const waiting = queuedStarts.get(receipt.activityId);
	if (waiting) {
		const ended = await waiting.cancel();
		if (ended)
			return {
				data: {
					activityId: receipt.activityId,
					canceled: true,
					providerRequestSent: false
				}
			};
		if (queuedStarts.has(receipt.activityId))
			throw new AgentError(
				'PixelDoll could not confirm the saved cancellation of this queued start. Check get_activity before retrying.',
				'busy'
			);
	}
	const result = stopPaidScopeSubmissions(receipt.activityId);
	if (result === 'reused')
		throw new AgentError(
			'This operation is already using existing provider work. Check get_activity for its outcome.',
			'not_ready'
		);
	if (result === 'inactive' && active.has(receipt.activityId))
		throw new AgentError(
			'PixelDoll is settling this operation. Check get_activity and retry.',
			'busy'
		);
	if (result === 'inactive')
		throw new AgentError(
			'This operation no longer has active work to cancel. Check get_activity.',
			'not_ready'
		);
	// An admitted start whose Moves wait behind other work sent nothing: they leave the queue now, or they would start
	// later, fail every request and hold the queue.
	if (result === 'canceled') await cancelQueuedPaidMoves(receipt.activityId);
	const late = result === 'remaining';
	let canceled: StoredReceipt;
	try {
		canceled = await confirmOperationStop(key, receipt, result, signal);
	} catch {
		throw new AgentError(
			'PixelDoll blocked further requests but could not confirm the saved cancellation. Check get_activity before retrying.',
			'busy'
		);
	}
	if (late ? !canceled.remainingSubmissionsStopped : !canceled.canceledBeforeSubmit)
		throw new AgentError(
			'The operation finished before cancellation was saved. Check get_activity.',
			'not_ready'
		);
	return late
		? stopped
		: { data: { activityId: receipt.activityId, canceled: true, providerRequestSent: false } };
};

/** Activity's Resume: sends the queued requests the pause held back, which were approved when they were queued. */
const resumeQueue: ToolHandler = async (_args, signal): Promise<ToolResult> => {
	checkAbort(signal);
	const { paused } = queue.snapshot();
	if (!paused) return { data: { resumed: false, paused: null } };
	if (paused === 'auth')
		throw new AgentError(
			'PixelLab rejected the saved key. Ask the user to reconnect in PixelDoll; the queue resumes then.',
			'needs_user'
		);
	if (queue.role === 'follower')
		throw new AgentError('Another PixelDoll tab runs generation jobs. Use that window.', 'busy');
	queue.resume();
	return { data: { resumed: true, was: paused } };
};

const dismissStoppedOperation: ToolHandler = async (args, signal, session) => {
	if (!session) throw new AgentError('Reconnect this AI app to dismiss its work.', 'not_ready');
	const [key, receipt] = await ownedOperation(args.activityId, session);
	const { activityId, characterId, kind } = receipt;
	const setup = kind === 'setup' || settingUp.spec?.activityScope === activityId;
	if (characterId !== args.characterId || (kind !== 'move' && kind !== 'equipment' && !setup))
		throw new AgentError(
			'No matching Move, equipment or rig setup run for that character.',
			'not_found'
		);
	checkAbort(signal);
	const repeat = () => ({ data: { characterId, activityId, dismissed: true, repeated: true } });
	if (receipt.dismissedStoppedMove) return repeat();
	if (setup) return dismissOwnedSetup(key, receipt, signal);
	const blocked = new AgentError(
		'Check get_activity for this run. Studio may have cleared it already. Resolve a repair review, and use Studio when other Moves are queued or the saved run cannot be confirmed.',
		'not_ready'
	);
	if (active.has(activityId)) throw blocked;
	const canceledQueued = await cancelQueuedBehind(receipt);
	const dismissed = await dismissStoppedMove(characterId, activityId, async (flowKey, matches) => {
		await db.update<Record<string, unknown>>(
			'projects',
			RECEIPTS,
			(value, related) => {
				checkAbort(signal);
				const rows = requireReceiptRecords(value);
				const saved = requireReceipt(rows[key]);
				if (
					saved.owner !== receipt.owner ||
					saved.activityId !== activityId ||
					saved.characterId !== characterId ||
					saved.kind !== kind ||
					saved.dismissedStoppedMove ||
					active.has(activityId) ||
					!matches(related(flowKey))
				)
					throw blocked;
				return { ...rows, [key]: { ...saved, dismissedStoppedMove: true } };
			},
			[flowKey],
			undefined,
			[flowKey]
		);
	}).catch((error: unknown) => {
		if (error === blocked) return false;
		throw error;
	});
	if (!dismissed) {
		checkAbort(signal);
		const [, latest] = await ownedOperation(activityId, session);
		if (latest.dismissedStoppedMove && latest.characterId === characterId && latest.kind === kind)
			return repeat();
		throw blocked;
	}
	return {
		data: {
			characterId,
			activityId,
			dismissed: true,
			...(canceledQueued.length && { canceledQueued })
		}
	};
};

/** Studio's dismissal drops the Moves queued behind a stopped Move for its character. When every Move waiting behind this
 *  connection's stopped Move is a start this connection queued for that character, those starts are canceled first (nothing
 *  was sent, so nothing is charged) and the dismissal goes on; anything else queued still needs Studio. */
async function cancelQueuedBehind({ activityId, characterId, owner }: StoredReceipt) {
	if (!moving.queued.length || !stoppedMove() || moving.spec?.activityScope !== activityId)
		return [];
	const scopes = [...new Set(moving.queued.map(({ spec }) => spec.activityScope ?? ''))];
	const starts = scopes.map((scope) => queuedStarts.get(scope));
	if (!starts.every((start) => start && start.owner === owner && start.characterId === characterId))
		return [];
	const ended = await Promise.all(starts.map((start) => start!.cancel()));
	return scopes.filter((_, index) => ended[index]);
}

/** A stopped rig setup holds its character (move reviews, new setups, Trash) until it is cleared, so the AI app that owns
 *  its receipt clears it here instead of waiting for the user in Studio. Its receipt and charge history stay. */
async function dismissOwnedSetup(key: string, receipt: StoredReceipt, signal: AbortSignal) {
	const { activityId, characterId } = receipt;
	if (active.has(activityId) || !(await dismissStoppedSetup(characterId, activityId)))
		throw new AgentError(
			'This rig setup is not stopped here: it may still be settling, or Studio cleared it already. Check get_activity, then price setup_character_rig again.',
			'not_ready'
		);
	checkAbort(signal);
	await db.update<Record<string, unknown>>('projects', RECEIPTS, (value) => {
		const rows = requireReceiptRecords(value);
		const saved = requireReceipt(rows[key]);
		return saved.activityId === activityId
			? { ...rows, [key]: { ...saved, dismissedStoppedMove: true } }
			: rows;
	});
	return {
		data: {
			characterId,
			activityId,
			dismissed: true,
			nextAction:
				'The character is free again. Price setup_character_rig again with dryRun: it reuses paid checks that finished.'
		}
	};
}

async function ownedMove(
	args: Args,
	signal: AbortSignal,
	session?: string,
	includeEquipment = false
) {
	if (!session) throw new AgentError('Reconnect this AI app to recover its work.', 'not_ready');
	const [key, receipt] = await ownedOperation(args.activityId, session);
	if (
		(receipt.kind !== 'move' && !(includeEquipment && receipt.kind === 'equipment')) ||
		receipt.characterId !== args.characterId
	)
		throw new AgentError('No matching Move run for that character.', 'not_found');
	if (receipt.dismissedStoppedMove || active.has(receipt.activityId))
		throw new AgentError(
			receipt.kind === 'equipment'
				? 'No stopped equipment run is ready. Check get_activity.'
				: 'No stopped Move is ready. Check get_activity.',
			'not_ready'
		);
	checkAbort(signal);
	return [key, receipt] as const;
}

async function reviewStoppedEquipment(
	receipt: StoredReceipt,
	args: Args,
	signal: AbortSignal
): Promise<ToolResult> {
	const { activityId, characterId, targetId } = receipt;
	if (!receipt.started)
		throw new AgentError('No stopped equipment run is ready. Check get_activity.', 'not_ready');
	if (args.frameOffset !== undefined)
		throw new AgentError(
			'Omit frameOffset for equipment review. Use inspect_item or render_frames to see frames.'
		);
	const pairs = (receipt.price.items as
		| {
				itemId: string;
				moveId?: string;
				directions: DirectionName[];
		  }[]
		| undefined) ?? [
		{
			itemId: targetId ?? '',
			directions: (receipt.price.directions as DirectionName[] | undefined) ?? []
		}
	];
	const fitted = pairs
		.map((pair) => ({
			...pair,
			moveId: pair.moveId || receipt.moveId || String(receipt.price.moveId ?? '')
		}))
		.filter(
			({ moveId, itemId, directions }) =>
				(args.moveId === undefined || moveId === args.moveId) &&
				(args.itemId === undefined || itemId === args.itemId) &&
				(args.direction === undefined || directions.some((dir) => dir === args.direction))
		);
	if (!fitted.length)
		throw new AgentError(
			'Choose a Move, item or facing priced by this equipment run.',
			'not_found'
		);
	const moves = new Set(fitted.map(({ moveId }) => moveId));
	const record = await db.get<StoredProject>('projects', characterId);
	checkAbort(signal);
	const jobs = queue.snapshot().jobs.filter((job) => job.activityScope === activityId);
	if (active.has(activityId) || jobs.some(live))
		throw new AgentError(
			'Wait for this equipment run to finish its pending jobs. Check get_activity.',
			'busy'
		);
	const current = await observed(receipt, false, jobs, record ?? null);
	checkAbort(signal);
	const { outcome } = current;
	if (outcome !== 'stopped' && outcome !== 'failed' && outcome !== 'unknown')
		throw new AgentError('No stopped equipment run is ready. Check get_activity.', 'not_ready');
	const submitted = jobs.filter((job) => job.method === 'POST');
	const manifest = record?.manifest;
	const completedPosts = submitted.filter((job) => job.state === 'done');
	/** One posed item's saved frames on a priced Move, by facing. */
	const itemReview = (itemId: string, moveId: string, itemDirections: readonly DirectionName[]) => {
		const clip = manifest?.rig.animations.find((clip) => clip.id === moveId);
		const item =
			manifest &&
			manifest.items.find((item) => item.id === itemId && item.id !== manifest.rig.baseItem);
		const withSavedItemProvenance = completedPosts.filter((job) =>
			item?.provenance.some((source) => provenanceRecorded([job], source))
		).length;
		const unavailable =
			!itemId || !moveId
				? 'The receipt does not identify an item and Move.'
				: !manifest
					? 'The saved character is unavailable.'
					: !item
						? 'The saved item is unavailable.'
						: !clip
							? 'The saved Move is unavailable.'
							: null;
		const edited = manifest && item && clip ? editedFrames(manifest, item, clip.id) : undefined;
		const directions = itemDirections.filter(
			(dir) => args.direction === undefined || dir === args.direction
		);
		const savedCoverage = directions.map((direction) => {
			const facing = manifest?.rig.directions.find(({ id }) => id === direction);
			if (!manifest || !item || !clip || !facing) return { direction, coverage: null };
			const { id, cells } = clip;
			const complete = hasCompleteCells(manifest, item, id, direction);
			const missing = new Set(complete ? [] : missingFrames(manifest, item, id, direction));
			const storedCells = item.layers.reduce(
				(count, { cells: layers }) => {
					const rows = layers?.[id];
					const row = rows?.[direction] ?? (facing.mirrorOf && rows?.[facing.mirrorOf]);
					return Math.min(count, row?.length ?? 0);
				},
				item.layers.length ? cells : 0
			);
			let verified = 0;
			for (let frame = 0; frame < cells; frame++) {
				if (frame >= storedCells) missing.add(frame);
				const key: CellKey = `${id}/${direction}/${frame}`;
				if (missing.has(frame) || edited?.has(`${direction}/${frame}`)) continue;
				// Regeneration appends provenance. The per-frame QA link selects the current source.
				const index = item.qa?.cells[key]?.provenance;
				const source = index === undefined ? undefined : item.provenance[index];
				if (
					source &&
					!source.replaced &&
					source.produced.includes(key) &&
					provenanceRecorded(submitted, source)
				)
					verified++;
			}
			return {
				direction,
				coverage: {
					frameCount: cells,
					complete,
					...(!complete && !missing.size && { inconsistentLayerRows: true }),
					verifiedFrames: verified,
					unverifiedSavedFrames: cells - missing.size - verified,
					missingFrames: missing.size
				}
			};
		});
		return { unavailable, withSavedItemProvenance, savedCoverage };
	};
	const common = {
		characterId,
		activityId,
		moveId: moves.size === 1 ? fitted[0].moveId || null : null,
		outcome,
		reportedGenerations:
			submitted.length || receipt.reportedGenerations !== undefined
				? (current.reportedGenerations ?? null)
				: null,
		mayHaveUnknownCharge:
			submitted.length || receipt.mayHaveUnknownCharge !== undefined
				? (current.mayHaveUnknownCharge ?? null)
				: null
	};
	const provenanceNote =
		'Counts cover retained POST records in this activity, including matches to replaced item sources. Use them only to compare those records with saved item provenance. Pixel coverage, output validity, recoverability, exact price, and spending approval require separate evidence. Counts can change with cleanup, and original cached results may disappear after dismissal.';
	if (fitted.length > 1) {
		const items = fitted.map(({ itemId, moveId, directions }) => {
			const { unavailable, withSavedItemProvenance, savedCoverage } = itemReview(
				itemId,
				moveId,
				directions
			);
			const total = (field: 'verifiedFrames' | 'unverifiedSavedFrames' | 'missingFrames') =>
				savedCoverage.reduce((sum, { coverage }) => sum + (coverage?.[field] ?? 0), 0);
			return {
				itemId,
				...(moves.size > 1 && { moveId }),
				unavailable,
				directions: savedCoverage.map(({ direction }) => direction),
				complete: savedCoverage.every(({ coverage }) => coverage?.complete),
				verifiedFrames: total('verifiedFrames'),
				unverifiedSavedFrames: total('unverifiedSavedFrames'),
				missingFrames: total('missingFrames'),
				postsWithSavedItemProvenance: withSavedItemProvenance
			};
		});
		return {
			data: {
				...common,
				retainedCompletedPosts: completedPosts.length,
				items,
				note: provenanceNote,
				nextAction:
					'Pass itemId and moveId for coverage by facing. Use inspect_item or render_frames to see the saved artwork.'
			}
		};
	}
	const { itemId, moveId, directions } = fitted[0];
	const { unavailable, withSavedItemProvenance, savedCoverage } = itemReview(
		itemId,
		moveId,
		directions
	);
	return {
		data: {
			...common,
			itemId: itemId || null,
			unavailable,
			retainedCompletedPosts: {
				total: completedPosts.length,
				withSavedItemProvenance,
				withoutMatchingSavedItemProvenance: completedPosts.length - withSavedItemProvenance,
				note: provenanceNote
			},
			savedCoverage,
			nextAction: unavailable
				? 'Check the saved character and item in Studio. Use get_activity for this run.'
				: 'Use inspect_item for this item and Move, or render_frames to see the saved outfit. Saved frames with unverified origin may include work from this run.'
		}
	};
}

const keepStoppedBody: ToolHandler = async (args, signal, session) => {
	const [key, receipt] = await ownedMove(args, signal, session);
	const reviewId = String(args.reviewId ?? '');
	if (!/^[a-f0-9]{64}$/.test(reviewId))
		throw new AgentError('Pass reviewId from review_paid_attempt.');
	const latest = requireReceipt(await refreshReceipt(key, receipt));
	const stillStopped = () => moving.spec?.activityScope === receipt.activityId && stoppedMove();
	if (latest.outcome === 'saved')
		return {
			data: {
				...publicReceipt(latest),
				stoppedWorkPending: stillStopped(),
				...(latest.keptReviewId === reviewId
					? { result: 'saved', repeated: true }
					: { result: 'already_saved' })
			}
		};
	if (terminal(latest.outcome))
		throw new AgentError('This operation has ended. Check get_activity.', 'not_ready');
	const { keepStoppedMove } = await import('./stoppedMoveReview.ts');
	try {
		await keepStoppedMove(latest, reviewId, signal);
	} catch (error) {
		if (error instanceof LocalizedError) throw new AgentError(error.message, 'not_ready');
		throw error;
	}
	const result = requireReceipt(await refreshReceipt(key, latest));
	if (result.outcome !== 'saved')
		throw new AgentError(
			(stillStopped() && jobError(moving.error)) ||
				'PixelDoll could not confirm the saved body. Check get_activity and review the cached frames again.',
			'not_ready'
		);
	return {
		data: {
			...publicReceipt(result),
			result: result.keptReviewId === reviewId ? 'saved' : 'already_saved'
		}
	};
};

/** Finishes a stopped equipment run from the frames it already paid for, as Studio's Use saved frames does. */
const reuseSavedFrames: ToolHandler = async (args, signal, session) => {
	const [, receipt] = await ownedMove(args, signal, session, true);
	const { reuseSavedItemFrames } = await import('./stoppedMoveReview.ts');
	const current = moving.spec;
	return reuseSavedItemFrames(
		current?.activityScope === receipt.activityId ? { ...receipt, moveId: current.id } : receipt,
		signal
	);
};

const STOPPED_MOVE_ACTIONS: Record<string, ToolHandler> = {
	keep: keepStoppedBody,
	dismiss: dismissStoppedOperation,
	reuse_saved_frames: reuseSavedFrames
};

/** This connection's settled paid work with a paid review. */
async function reviewedOperation(args: Args, session?: string) {
	if (!session) throw new AgentError('Reconnect this AI app to manage its work.', 'not_ready');
	const [key, stored] = await ownedOperation(args.activityId, session);
	const receipt = requireReceipt(await refreshReceipt(key, stored));
	if (active.has(receipt.activityId) || inProgress(receipt))
		throw new AgentError(FOLLOW_UNTIL_STOPPED, 'not_ready', [
			{
				tool: 'get_activity',
				why: 'Wait for it to stop, then review it.',
				args: { ids: [receipt.activityId], waitSeconds: WAIT_SECONDS }
			}
		]);
	return receipt;
}

/** One measured character call used 0.05 plan generations. For unmeasured routes and credit billing, round
 *  PixelLab's $0.002 example up to a hundredth of a generation at the credit rate. See cost-model.md. */
const ENHANCE_CREDIT_EQUIVALENT = Math.ceil((0.002 / CREDIT_USD_PER_GENERATION) * 100) / 100;
const ENHANCE_RECEIPTS = 'studio-enhance-receipts';
/** Keep rewritten text available for a day and retain the request ID to prevent another submission. */
const ENHANCE_TEXT_MS = 24 * 60 * 60_000;
const ENHANCE_LOST_MS = 150_000;
type EnhanceOutcome =
	| 'waiting_approval'
	| 'quote_changed'
	| 'running'
	| 'enhanced'
	| 'expired'
	| 'canceled'
	| EnhanceFailure['outcome'];
type EnhanceReceipt = {
	owner: string;
	fingerprint: string;
	at: string;
	activityId: string;
	outcome: EnhanceOutcome;
	kind: EnhanceKind;
	inputLimit: number;
	usedFor: { tool: string; field: string };
	price?: Record<string, Json>;
	approvalAnswer?: Request['answer'];
	enhancedText?: string;
	recovery?: EnhanceRecovery;
	receiptSaved?: false;
	reason?: string;
};
const unsettledEnhanceStorage = new Map<string, EnhanceReceipt>();
const ENHANCE_NEXT: Record<EnhanceOutcome, string> = {
	waiting_approval: 'Wait for spending approval. Enhance runs by itself if approved.',
	quote_changed: QUOTE_CHANGED_AT_TURN,
	running:
		'This exact call is still waiting for PixelLab. Repeat it with the same requestId shortly; never start it with a new one.',
	enhanced:
		'Show the user the enhanced text. If they want it, pass it unchanged to the tool in usedFor; that call prices and starts the generation separately.',
	expired:
		'PixelLab charged for this reply. The saved text has expired. Do not resend this requestId.',
	canceled: 'PixelDoll stopped before contacting PixelLab. No budget was spent.',
	rejected:
		'PixelLab answered and the call was charged, but the answer could not be used. Keep the original text or edit it by hand; do not enhance it again without asking the user.',
	failed:
		'PixelLab refused this request, so it was not charged. Tell the user why; their text is unchanged.',
	unknown:
		'The answer was lost, so the call may have been charged. Do not resend it; keep the original text or ask the user.'
};

const readEnhanceReceipts = async () => {
	const rows = (await db.get<unknown>('projects', ENHANCE_RECEIPTS)) ?? {};
	if (!isReceiptRecord(rows)) throw damagedReceipt();
	const receipts = { ...rows } as Record<string, EnhanceReceipt>;
	for (const [key, fallback] of unsettledEnhanceStorage) {
		const stored = receipts[key];
		// A removed or replaced receipt cannot authorize access to text still in this tab.
		if (
			stored?.outcome === 'running' &&
			stored.activityId === fallback.activityId &&
			stored.owner === fallback.owner &&
			stored.fingerprint === fallback.fingerprint
		) {
			const current = expireEnhanceText(fallback, Date.now());
			receipts[key] = current;
			if (current !== fallback) unsettledEnhanceStorage.set(key, current);
		} else unsettledEnhanceStorage.delete(key);
	}
	return receipts;
};
function expireEnhanceText(row: EnhanceReceipt, now: number): EnhanceReceipt {
	if ((row.outcome !== 'enhanced' && !row.recovery) || now - Date.parse(row.at) < ENHANCE_TEXT_MS)
		return row;
	const { enhancedText: _text, recovery: _recovery, ...rest } = row;
	return { ...rest, outcome: 'expired' };
}

/** Returns the row already stored under `key` when `claim` is set. */
function currentEnhance(row: EnhanceReceipt) {
	const now = Date.now();
	if (
		row.outcome === 'running' &&
		!active.has(row.activityId) &&
		now - Date.parse(row.at) > ENHANCE_LOST_MS
	)
		return { ...row, outcome: 'unknown' } as const;
	if (row.outcome === 'waiting_approval' && !hasLiveApproval(row.activityId))
		return { ...row, outcome: 'canceled' } as const;
	return expireEnhanceText(row, now);
}

function findDuplicateEnhance(
	rows: Record<string, EnhanceReceipt>,
	fingerprint: string,
	reviewed?: EnhanceDuplicate
) {
	let previous: EnhanceDuplicate | undefined;
	for (const row of Object.values(rows).reverse()) {
		if (row.fingerprint !== fingerprint) continue;
		const { outcome, at, activityId } = currentEnhance(row);
		if (outcome === 'running' || outcome === 'waiting_approval')
			return { activityId, status: 'already_started' } as const;
		if (previous) continue;
		if (outcome === 'unknown') previous = { activityId, status: 'lost' };
		else if (
			(outcome === 'enhanced' || outcome === 'rejected') &&
			Date.now() - Date.parse(at) < RECENT_START_MS
		)
			previous = { activityId, status: 'already_finished' };
	}
	return previous?.activityId === reviewed?.activityId && previous?.status === reviewed?.status
		? undefined
		: previous;
}

type EnhanceDuplicate = {
	activityId: string;
	status: 'already_started' | 'already_finished' | 'lost';
};

async function saveEnhanceReceipt(
	key: string,
	row: EnhanceReceipt,
	claim?: { reviewed?: EnhanceDuplicate }
) {
	let replay: EnhanceReceipt | undefined;
	let duplicate: EnhanceDuplicate | undefined;
	await db.update<Record<string, unknown>>('projects', ENHANCE_RECEIPTS, (value = {}) => {
		if (!isReceiptRecord(value)) throw damagedReceipt();
		const rows = value as Record<string, EnhanceReceipt>;
		if (claim) {
			replay = rows[key];
			if (replay) return rows;
			duplicate = findDuplicateEnhance(rows, row.fingerprint, claim.reviewed);
			if (duplicate) return rows;
		}
		const now = Date.now();
		return {
			...Object.fromEntries(
				Object.entries(rows).map(([key, row]) => [key, expireEnhanceText(row, now)])
			),
			[key]: row
		};
	});
	return { replay, duplicate };
}

const enhanceView = (
	row: EnhanceReceipt,
	scope: Session | undefined,
	extra: Record<string, Json>
): ToolResult => ({
	data: {
		...row.price,
		activityId: row.activityId,
		started: !['waiting_approval', 'canceled', 'quote_changed'].includes(row.outcome),
		outcome: row.outcome,
		kind: row.kind,
		inputLimit: row.inputLimit,
		usedFor: row.usedFor,
		...(row.enhancedText !== undefined && { enhancedText: row.enhancedText }),
		...row.recovery,
		...(row.receiptSaved === false && { receiptSaved: false }),
		...(row.outcome === 'unknown' && { mayHaveUnknownCharge: true }),
		...(row.reason && { reason: row.reason }),
		...(row.outcome === 'canceled' && row.reason && { error: row.reason }),
		...extra,
		budget: budgetView(scope),
		...(row.approvalAnswer && { approvalAnswer: row.approvalAnswer }),
		nextAction:
			(row.approvalAnswer && row.approvalAnswer !== 'allowed' && BUDGET_NEXT[row.approvalAnswer]) ||
			(row.recovery?.shortenedText
				? 'PixelLab charged for this reply. Show the available text and ask the user whether to use shortenedText. Ask before starting another enhancement.'
				: row.recovery?.returnedText
					? 'PixelLab charged for this reply. Show returnedText so the user can edit it to fit. Ask before starting another enhancement.'
					: row.recovery
						? 'PixelLab charged for this reply. It is too large to return and could not be shortened. Keep the original text. Ask before starting another enhancement.'
						: ENHANCE_NEXT[row.outcome])
	}
});

/** Studio's Enhance button for an AI app: one foreground call that returns improved text and never starts generation.
 *  Paid like any start (a budget and requestId), but answered in the same call, so a lost reply
 *  is recovered by repeating the start with its requestId, which returns the saved answer instead of sending again. */
const enhancePromptTool: ToolHandler = async (
	args,
	signal,
	session,
	clientName
): Promise<ToolResult> => {
	checkAbort(signal);
	const id = session;
	const singleUse = isBrowserToolSession(id);
	const scope = id && !singleUse ? (args.dryRun ? sessions.get(id) : sessionFor(id)) : undefined;
	const {
		dryRun,
		requestId: rawId,
		expectedQuote: _quote,
		maxGenerations: _cap,
		budgetGenerations: _budget,
		...input
	} = args;
	const requestId = typeof rawId === 'string' ? rawId.toLowerCase() : '';
	const fingerprint = await sha256(stableStringify({ tool: 'enhance_prompt', input }));
	const owner = id ? await sha256(id) : '';
	const key = `id:${await sha256(requestId)}`;
	const replay = (row: EnhanceReceipt) => {
		if (row.owner !== owner || row.fingerprint !== fingerprint)
			throw new AgentError(
				'This requestId belongs to another call. Use a new requestId from a new dry run for new work.',
				'invalid'
			);
		return (
			(row.outcome === 'waiting_approval' && waitingApprovals.get(row.activityId)?.reply) ||
			enhanceView(currentEnhance(row), scope, { repeated: true })
		);
	};
	if (!dryRun) {
		if (!UUID_V4.test(requestId))
			throw new AgentError(
				"A paid start needs requestId: a fresh UUID v4 you generate or received from dryRun. Repeat the same id only to recover this start's lost reply."
			);
		if (!id) throw new AgentError('Reconnect this AI app to start work.', 'not_ready');
		const earlier = (await readEnhanceReceipts())[key];
		if (earlier) return replay(earlier);
		if (import.meta.env.DEV && import.meta.env.MODE === 'agent')
			throw new AgentError(
				'Enhancing through an AI app is unavailable in Agent mode.',
				'unsupported'
			);
	}
	if (!paidStudioReady())
		throw new AgentError('Studio is still loading or unavailable.', 'not_ready');
	const revision = getKeyRevision();
	const [
		{ enhancePlan, enhanceFailure, enhanceRecovery, ENHANCE_TARGET, enhanceInputLimit },
		enhancer
	] = await Promise.all([import('./enhancePlan.ts'), import('../../promptEnhance.ts')]);
	const prepare = async (signal: AbortSignal) => {
		const plan = await enhancePlan(input, signal);
		const request = await enhancer.encodedRequest(plan.spec, plan.text);
		const maximum =
			plan.kind === 'character' && !paysWithCredits(app.balance) ? 0.05 : ENHANCE_CREDIT_EQUIVALENT;
		const quote = await sha256(
			stableStringify({ kind: 'enhance', path: request.path, body: request.body, maximum })
		);
		checkAbort(signal);
		return { plan, request, maximum, quote };
	};
	const initial = await prepare(signal);
	const { plan, request, maximum } = initial;
	const previous = await readEnhanceReceipts();
	if (!dryRun && previous[key]) return replay(previous[key]);
	const earlier = findDuplicateEnhance(previous, fingerprint);
	const quote = earlier
		? await sha256(`${initial.quote}:${earlier.activityId}:${earlier.status}`)
		: initial.quote;
	const estimate = {
		kind: plan.kind,
		endpoint: request.path,
		generations: maximum,
		maxGenerations: maximum,
		...usdFields(maximum, 'approxMaxUsd'),
		inputLimit: enhanceInputLimit(plan.kind),
		outputLimit: plan.outputLimit,
		usedFor: ENHANCE_TARGET[plan.kind]
	};
	const price = { ...estimate, quote };
	const duplicateView = ({ activityId, status }: EnhanceDuplicate) => ({
		status,
		existingActivityId: activityId,
		...(status === 'lost' && { mayHaveUnknownCharge: true }),
		nextAction:
			status === 'lost'
				? LOST_EARLIER
				: status === 'already_finished'
					? ALREADY_FINISHED
					: ALREADY_STARTED
	});
	const duplicate = (earlier: EnhanceDuplicate): ToolResult => ({
		data: { ...estimate, started: false, ...duplicateView(earlier) }
	});
	if (dryRun) {
		const { request: _request, ...budget } = budgetView(scope);
		const pending = earlier?.status === 'already_started';
		return {
			data: {
				started: false,
				dryRun: true,
				...(pending ? estimate : { ...price, requestId: crypto.randomUUID() }),
				...(earlier && duplicateView(earlier)),
				...(!singleUse && { budget })
			}
		};
	}
	const reviewed = args.expectedQuote === quote ? earlier : undefined;
	const existing = findDuplicateEnhance(previous, fingerprint, reviewed);
	if (existing) return duplicate(existing);
	const refused = priceRefusal(args, price, maximum, scope);
	if (refused) return refused;
	const asking = pendingBudget(scope);
	if (asking) return asking;
	preflight(0);
	const verifyConnection = sessionVerifier(id);
	if ((verifyConnection && !(await verifyConnection())) || revision !== getKeyRevision())
		throw new AgentError('The connection or PixelLab key changed before starting.', 'canceled');
	const purpose = message('desktop.generationPurpose.enhance');
	const lost = reviewed?.status === 'lost';
	if (lost && scope) checkSpendingRefusals(scope);
	const details = lost ? [priorChargeWarning()] : undefined;
	const cost = { purpose, approvalDetails: details, maximum, checks: 0, tier: 0 };
	const row: EnhanceReceipt = {
		owner,
		fingerprint,
		at: new Date().toISOString(),
		activityId: `enhance:${crypto.randomUUID()}`,
		outcome: 'waiting_approval',
		kind: price.kind,
		inputLimit: price.inputLimit,
		usedFor: price.usedFor,
		price: {
			...price,
			...pricingAudit(args, plan.label, clientName ?? contextOf(signal)?.client)
		}
	};
	let providerRequestSent = false;
	const claim = async () => {
		const earlier = await saveEnhanceReceipt(key, row, { reviewed });
		if (earlier.replay) return replay(earlier.replay);
		if (earlier.duplicate) return duplicate(earlier.duplicate);
	};
	const afterApproval = async (signal: AbortSignal) => {
		preflight(0);
		return (await prepare(signal)).quote === initial.quote;
	};
	if (scope?.automatic && hasCoverage(scope, maximum)) await scope.automatic.verify();
	if (!singleUse && !hasCoverage(scope, maximum)) {
		const waiting = pendingBudget(scope);
		if (waiting) return waiting;
		const target = newBudgetTarget(args, scope, maximum);
		return waitForStart({
			id: id!,
			scope: scope!,
			claim,
			owner,
			activityId: row.activityId,
			target,
			keepBudget: typeof args.budgetGenerations === 'number' && args.budgetGenerations > maximum,
			clientName: clientName ?? contextOf(signal)?.client,
			signal,
			plan: cost,
			view: () => enhanceView(row, scope, {}).data as Record<string, Json>,
			resume: async (resumeSignal, grant, answer, approvalError) => {
				try {
					if (approvalError) throw approvalError;
					if (!grant || resumeSignal.aborted) {
						row.outcome = 'canceled';
						row.approvalAnswer = resumeSignal.aborted ? 'canceled' : answer;
					} else if (!(await afterApproval(resumeSignal))) row.outcome = 'quote_changed';
					else return await launch(resumeSignal, grant, true);
					await saveEnhanceReceipt(key, row);
					return enhanceView(row, scope, {});
				} catch (error) {
					if (providerRequestSent) throw error;
					row.outcome = 'canceled';
					row.approvalAnswer = resumeSignal.aborted ? 'canceled' : answer;
					row.reason = paidStartError(error);
					await saveEnhanceReceipt(key, row);
					return enhanceView(row, scope, {});
				} finally {
					active.delete(row.activityId);
				}
			}
		});
	}
	const grant = await spendingGrant(scope, singleUse, cost, revision, signal);
	if (singleUse && !(await afterApproval(signal)))
		return startRefusal(
			'quote_changed',
			price,
			'The plan changed while awaiting approval. Nothing was sent.'
		);
	active.add(row.activityId);
	try {
		return await launch(signal, grant);
	} finally {
		active.delete(row.activityId);
	}

	async function launch(signal: AbortSignal, grant: Grant, waiting = false): Promise<ToolResult> {
		const paidEstimate = { clientName: String(row.price?.clientName), maximum };
		const automatic = scope?.automatic;
		const verify = sessionVerifier(id, automatic);
		const authorized = () =>
			(singleUse ? isBrowserAutomation() : sessions.get(id!) === scope && scope?.grant === grant) &&
			grant.active &&
			!signal.aborted &&
			getKeyRevision() === revision &&
			!!app.key &&
			!app.keyRejected &&
			app.key === queue.key &&
			queue.role !== 'follower';
		if (!authorized())
			throw new AgentError('The spending budget changed. Request a new budget.', 'budget');
		const refund = reserveOrRefuse(grant, maximum);
		const finishAutomatic = automatic?.begin();
		if (automatic && !finishAutomatic) {
			refund();
			throw new AgentError('Automatic approval ended. Request a new budget.', 'budget');
		}
		// Claim the ID before asking for consent, with a receipt that still means nothing has been sent.
		try {
			if (grant.approvalId) row.price = { ...row.price, approvalId: grant.approvalId };
			const earlier = waiting ? undefined : await claim();
			if (earlier) {
				refund();
				finishAutomatic?.();
				return earlier;
			}
		} catch (error) {
			refund();
			finishAutomatic?.();
			throw error;
		}
		let charged = 0;
		try {
			// A reviewed quote names the prior charge risk. A budget obtained earlier or automatically cannot consent to it.
			if (lost && !singleUse && (!waiting || automatic)) {
				row.approvalAnswer = await askRepeatApproval(
					row.activityId,
					cost,
					clientName ?? contextOf(signal)?.client,
					signal,
					scope!
				);
				if (row.approvalAnswer !== 'allowed') row.outcome = 'canceled';
				else if (!(await afterApproval(signal))) row.outcome = 'quote_changed';
			}
			if (row.outcome === 'waiting_approval' && ((verify && !(await verify())) || !authorized())) {
				row.outcome = 'canceled';
				if (waiting && !signal.aborted)
					row.reason = 'The approval or PixelLab connection changed before starting.';
			}
			if (row.outcome === 'waiting_approval') {
				// Save the dispatch boundary after all approvals, so a crash during a prompt cannot imply a charge.
				row.outcome = 'running';
				row.at = new Date().toISOString();
				await saveEnhanceReceipt(key, row);
			}
			if (row.outcome === 'running' && !authorized()) row.outcome = 'canceled';
			if (row.outcome === 'running') {
				providerRequestSent = true;
				charged = maximum;
				const enhanced = await enhancer.submitEnhancement(
					app.key,
					plan.spec.kind,
					request,
					plan.outputLimit,
					signal,
					{ scope: row.activityId, label: plan.label, title: purpose, paidEstimate }
				);
				const accepted = plan.accept(enhanced);
				if (typeof accepted === 'string') {
					row.outcome = 'enhanced';
					row.enhancedText = accepted;
				} else {
					row.outcome = 'rejected';
					row.reason = accepted.rejected;
					if (accepted.tooLong) row.recovery = enhanceRecovery(plan, enhanced);
				}
			}
		} catch (error) {
			if (!providerRequestSent) {
				row.outcome = 'canceled';
				row.reason = paidStartError(error);
			} else {
				const failure = enhanceFailure(error, request.path);
				row.outcome = failure.outcome;
				row.reason = failure.reason;
				if (failure.returned !== undefined) row.recovery = enhanceRecovery(plan, failure.returned);
				if (failure.outcome === 'failed') charged = 0;
			}
		} finally {
			// What PixelLab charged is in Studio's Activity; the budget keeps the quoted amount unless the call was refused.
			refund(charged);
			finishAutomatic?.(charged);
		}
		row.at = new Date().toISOString();
		try {
			await saveEnhanceReceipt(key, row);
		} catch (error) {
			if (!providerRequestSent) throw error;
			// Retry only the receipt write. The paid reply is already settled in memory.
			try {
				await saveEnhanceReceipt(key, row);
			} catch {
				row.receiptSaved = false;
				unsettledEnhanceStorage.set(key, row);
				setTimeout(() => {
					if (unsettledEnhanceStorage.get(key) === row)
						unsettledEnhanceStorage.set(key, expireEnhanceText(row, Infinity));
				}, ENHANCE_TEXT_MS);
			}
		}
		return enhanceView(row, scope, {});
	}
};

export const paidTools = {
	cancel_operation: cancelOperation,
	resume_queue: resumeQueue,
	async review_stopped_move(args, signal, session) {
		const [, receipt] = await ownedMove(args, signal, session, true);
		if (receipt.kind === 'equipment') return reviewStoppedEquipment(receipt, args, signal);
		const { reviewStoppedMove } = await import('./stoppedMoveReview.ts');
		return reviewStoppedMove(receipt, args, signal);
	},
	async resolve_stopped_move(args, signal, session) {
		const run = STOPPED_MOVE_ACTIONS[String(args.action)];
		if (!run) throw new AgentError('Choose action keep, dismiss or reuse_saved_frames.');
		return run(args, signal, session);
	},
	async review_paid_attempt(args, signal, session) {
		const receipt = await reviewedOperation(args, session);
		const stoppedHere = stoppedMove() && moving.spec?.activityScope === receipt.activityId;
		const setup = settingUp.spec?.activityScope === receipt.activityId && stoppedSetup();
		const options: { id: string; label: string; paid: false; generations: 0; reviewId?: string }[] =
			[];
		if (stoppedHere || setup)
			options.push({
				id: 'dismiss_stopped_work',
				label: 'Dismiss stopped work',
				paid: false,
				generations: 0
			});
		const read = async (readReview: () => Promise<ToolResult>) => {
			try {
				return await readReview();
			} catch (error) {
				if (!(error instanceof AgentError) || error.code !== 'not_ready') throw error;
				return { data: { reviewUnavailable: error.message } } satisfies ToolResult;
			}
		};
		const general = setup
			? {
					data: {
						activityId: receipt.activityId,
						characterId: receipt.characterId,
						kind: receipt.kind
					}
				}
			: await read(async () =>
					(await import('./paidReview.ts')).reviewPaidAttempt(receipt, signal)
				);
		// Cached Move frames are readable only while that Move is the stopped one Studio holds (review_stopped_move had the
		// same limit), so any other Move gives its options alone.
		if (!options.length && !stoppedHere && receipt.kind !== 'equipment') return general;
		const cached =
			stoppedHere && receipt.kind === 'move'
				? await read(async () =>
						(await import('./stoppedMoveReview.ts')).reviewStoppedMove(receipt, args, signal)
					)
				: receipt.kind === 'equipment' && !scopeJobs(receipt.activityId).some(live)
					? await read(() => reviewStoppedEquipment(receipt, args, signal))
					: undefined;
		const info = (cached?.data ?? {}) as Record<string, Json>;
		if (typeof info.reviewId === 'string' && !moving.queued.length)
			options.push({
				id: 'keep_cached_body',
				label: 'Keep cached body frames',
				paid: false,
				generations: 0,
				reviewId: info.reviewId
			});
		if (
			stoppedHere &&
			receipt.kind === 'equipment' &&
			moving.spec &&
			(await import('../../create.ts')).savedItemFramesUsable(
				moving.spec,
				moving.error,
				queue.snapshot().jobs
			)
		)
			options.push({
				id: 'reuse_saved_equipment',
				label: 'Use saved equipment frames',
				paid: false,
				generations: 0
			});
		const data = general.data as Record<string, Json>;
		const { nextAction: _next, ...cachedData } = info;
		return {
			...general,
			...cached,
			data: {
				...data,
				...cachedData,
				activityId: receipt.activityId,
				characterId: receipt.characterId,
				options: [...(Array.isArray(data.options) ? data.options : []), ...options]
			}
		};
	},
	async choose_paid_option(args, signal, session, clientName?: string) {
		const actions: Record<string, ToolHandler> = {
			keep_cached_body: keepStoppedBody,
			reuse_saved_equipment: reuseSavedFrames,
			dismiss_stopped_work: dismissStoppedOperation
		};
		const action = String(args.optionId);
		if (Object.hasOwn(actions, action)) {
			if (!session) throw new AgentError('Reconnect this AI app to recover its work.', 'not_ready');
			const [, receipt] = await ownedOperation(args.activityId, session);
			return actions[action]({ ...args, characterId: receipt.characterId }, signal, session);
		}
		const receipt = await reviewedOperation(args, session);
		const review = await import('./paidReview.ts');
		if (args.optionId === 'download')
			return review.downloadPaidChoice(receipt, args, signal, clientName);
		if (args.dryRun === undefined && args.requestId === undefined)
			return review.runFreeChoice(receipt, args, signal);
		const { delivery: _delivery, ...input } = args;
		return handler(
			receipt.kind,
			(choice) => review.paidChoicePlan(receipt, choice),
			'choose_paid_option'
		)(input, signal, session, clientName);
	},
	async delete_failed_character(args, signal, session) {
		const receipt = await reviewedOperation(args, session);
		return (await import('./paidReview.ts')).discardFailedCreate(receipt, signal);
	},
	request_budget: ask,
	enhance_prompt: enhancePromptTool,
	request_operation_control: requestOperationControl,
	create_character: handler('character', characterPlan),
	create_item: handler('item', itemPlan),
	add_move: handler('move', (args, signal) =>
		args.importedMotion === undefined ? movePlan(args, signal) : importedMotionPlan(args, signal)
	),
	// stowed true is its own paid kind: a held item's stowed look, not frames on a Move.
	async pose_equipment(args, ...rest) {
		if (args.stowed === true) return poseStowed(args, ...rest);
		if (args.keptLook !== undefined) throw new AgentError('keptLook needs stowed true.');
		return poseEquipmentTool(args, ...rest);
	},
	setup_character_rig: handler('setup', async (args, signal) =>
		(await import('./setupPlan.ts')).setupRigPlan(args, signal)
	),
	// Loaded on demand: Try On's Studio module is only needed when its tool runs.
	create_try_on_looks: handler('variation', async (args, signal) =>
		(await import('./variationPlans.ts')).variationPlan(args, signal)
	),
	finish_try_on_look: handler('variationFinish', async (args) =>
		(await import('./variationPlans.ts')).finishPlan(args)
	),
	create_state: handler('state', async (args, signal) =>
		(await import('./statePlans.ts')).statePlan(args, signal)
	),
	async continue_state(args, signal, session, clientName?: string) {
		const plans = await import('./statePlans.ts');
		return handler('state', (input) => plans.continueStatePlan(input, session), 'continue_state')(
			args,
			signal,
			session,
			clientName
		);
	},
	fit_state_joints: handler('stateFit', async (args) =>
		(await import('./stateFitPlan.ts')).stateFitPlan(args)
	),
	edit_appearance: handler('appearance', async (args, signal) =>
		(await import('./appearancePlans.ts')).appearancePlan(args, signal)
	)
} satisfies Record<string, ToolHandler>;
