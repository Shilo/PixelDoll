import { DIRECTIONS, type DirectionName } from '../../../lib/rig/rig.ts';
import { WORK_ADMISSION_ACTION, type Json, type WorkAdmissionReason } from '../contract.ts';

export const MAX_GENERATIONS = 500;
export const GRANT_DURATION_MS = 15 * 60_000;
const cents = (generations: number) => Math.ceil(generations * 100 - 1e-9);

export class Grant {
	readonly limit: number;
	#remaining: number;
	approvalId?: string;
	#expiresAt?: number;
	#deadline?: number;

	constructor(
		readonly revision: number,
		generations: number
	) {
		const amount = cents(generations);
		if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_GENERATIONS * 100)
			throw new RangeError('Invalid generation budget.');
		if (Math.abs(amount / 100 - generations) > 1e-9)
			throw new RangeError('Use at most two decimal places for a generation budget.');
		this.limit = this.#remaining = amount;
	}

	activate(approvalId?: string) {
		this.approvalId ??= approvalId;
		this.#expiresAt ??= Date.now() + GRANT_DURATION_MS;
		this.#deadline ??= performance.now() + GRANT_DURATION_MS;
	}

	get active() {
		return (
			this.#expiresAt !== undefined &&
			this.#deadline !== undefined &&
			Date.now() < this.#expiresAt &&
			performance.now() < this.#deadline
		);
	}

	reserve(maximum: number) {
		const debit = cents(maximum);
		if (!this.active || !Number.isSafeInteger(debit) || debit <= 0 || debit > this.#remaining)
			return;
		this.#remaining -= debit;
		let refunded = false;
		/** Returns the reservation except `kept` generations: what the operation was charged (0 returns all of it). */
		return (kept = 0) => {
			if (refunded) return;
			refunded = true;
			this.#remaining += debit - Math.min(debit, Math.max(0, cents(kept)));
		};
	}

	view() {
		if (!this.active) return { active: false, approved: 0, remaining: 0, expiresAt: null };
		return {
			active: true,
			approved: this.limit / 100,
			remaining: this.#remaining / 100,
			expiresAt: new Date(this.#expiresAt!).toISOString()
		};
	}
}

export type Kind =
	| 'character'
	| 'item'
	| 'move'
	| 'equipment'
	| 'variation'
	| 'variationFinish'
	| 'setup'
	| 'state'
	| 'stateFit'
	| 'appearance'
	| 'stow';
export type Outcome =
	| 'waiting_approval'
	| 'queued'
	| 'running'
	| 'review'
	| 'created'
	| 'saved'
	| 'discarded'
	| 'failed'
	| 'canceled'
	| 'stopped'
	| 'unknown'
	/** A queued start whose quote no longer held when its turn came: nothing was sent. */
	| 'quote_changed';

export interface Receipt {
	fingerprint: string;
	activityId: string;
	requestId?: string;
	kind: Kind;
	characterId: string;
	targetId?: string;
	moveId?: string;
	name: string;
	startedAt: string;
	started: boolean;
	outcome: Outcome;
	stopReason?: WorkAdmissionReason;
	error?: string;
	canceledBeforeSubmit?: true;
	remainingSubmissionsStopped?: true;
	dismissedStoppedMove?: true;
	keptReviewId?: string;
	mayHaveUnknownCharge?: boolean;
	reportedGenerations?: number;
	/** A joint fit that saved nothing: the local check that stopped each facing. */
	facingGates?: Partial<Record<DirectionName, string>>;
	/** A saved stowed look: the views that got no art, and those a redraw could not draw, which kept their earlier art. */
	stowViews?: { notDrawn?: DirectionName[]; keptEarlier?: DirectionName[] };
	price: Record<string, Json>;
	approvalAnswer?: string;
}

export type StoredReceipt = Receipt & { owner: string; replayByRequestId?: true };

export function isReceiptRecord(value: unknown): value is Record<string, unknown> {
	return (
		!!value &&
		typeof value === 'object' &&
		(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
	);
}

const kinds: readonly Kind[] = [
	'character',
	'item',
	'move',
	'equipment',
	'variation',
	'variationFinish',
	'setup',
	'state',
	'stateFit',
	'appearance',
	'stow'
];
const outcomes: readonly Outcome[] = [
	'waiting_approval',
	'queued',
	'running',
	'review',
	'created',
	'saved',
	'discarded',
	'failed',
	'canceled',
	'stopped',
	'unknown',
	'quote_changed'
];
const optionalString = (value: unknown) => value === undefined || typeof value === 'string';
const usage = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

function serializableReceipt(value: Record<string, unknown>) {
	// IndexedDB accepts values such as BigInt and cycles that MCP JSON cannot carry.
	try {
		return JSON.stringify(value) !== undefined;
	} catch {
		return false;
	}
}

export function isStoredReceipt(value: unknown): value is StoredReceipt {
	if (!isReceiptRecord(value) || !isReceiptRecord(value.price)) return false;
	const { directions } = value.price;
	return (
		typeof value.owner === 'string' &&
		typeof value.fingerprint === 'string' &&
		typeof value.activityId === 'string' &&
		value.activityId.startsWith('paid:') &&
		typeof value.characterId === 'string' &&
		typeof value.name === 'string' &&
		typeof value.startedAt === 'string' &&
		Number.isFinite(Date.parse(value.startedAt)) &&
		typeof value.started === 'boolean' &&
		kinds.includes(value.kind as Kind) &&
		outcomes.includes(value.outcome as Outcome) &&
		optionalString(value.requestId) &&
		optionalString(value.targetId) &&
		optionalString(value.moveId) &&
		optionalString(value.error) &&
		(value.stopReason === undefined ||
			(typeof value.stopReason === 'string' &&
				Object.hasOwn(WORK_ADMISSION_ACTION, value.stopReason))) &&
		(value.replayByRequestId === undefined || value.replayByRequestId === true) &&
		(value.canceledBeforeSubmit === undefined ||
			(value.canceledBeforeSubmit === true && value.outcome === 'canceled')) &&
		(value.remainingSubmissionsStopped === undefined ||
			(value.remainingSubmissionsStopped === true &&
				value.started === true &&
				value.canceledBeforeSubmit === undefined)) &&
		(value.dismissedStoppedMove === undefined ||
			(value.dismissedStoppedMove === true &&
				(value.kind === 'move' || value.kind === 'equipment' || value.kind === 'setup'))) &&
		(value.keptReviewId === undefined ||
			(value.kind === 'move' &&
				value.outcome === 'saved' &&
				typeof value.keptReviewId === 'string' &&
				/^[a-f0-9]{64}$/.test(value.keptReviewId))) &&
		(value.reportedGenerations === undefined || usage(value.reportedGenerations)) &&
		(value.mayHaveUnknownCharge === undefined || typeof value.mayHaveUnknownCharge === 'boolean') &&
		(value.facingGates === undefined ||
			(value.kind === 'stateFit' &&
				isReceiptRecord(value.facingGates) &&
				Object.entries(value.facingGates).every(
					([direction, gate]) =>
						DIRECTIONS.includes(direction as DirectionName) && typeof gate === 'string'
				))) &&
		(value.stowViews === undefined ||
			(value.kind === 'stow' &&
				isReceiptRecord(value.stowViews) &&
				Object.entries(value.stowViews).every(
					([key, views]) =>
						(key === 'notDrawn' || key === 'keptEarlier') &&
						Array.isArray(views) &&
						views.every((direction) => DIRECTIONS.includes(direction as DirectionName))
				))) &&
		(directions === undefined
			? value.kind !== 'equipment'
			: Array.isArray(directions) &&
				directions.every((direction) => DIRECTIONS.includes(direction as DirectionName))) &&
		serializableReceipt(value)
	);
}

export function receiptView(receipt: Receipt) {
	const { fingerprint: _fingerprint, targetId, price, ...summary } = receipt;
	return {
		...price,
		...summary,
		// A saved item has no draft left: name it by itemId so inspect_item finds it.
		...(receipt.kind === 'item' && targetId
			? receipt.outcome === 'saved'
				? { itemId: targetId }
				: { draftId: targetId }
			: {}),
		...(receipt.kind === 'variation' && targetId ? { batchId: targetId } : {})
	};
}

/** A stored key stays claimed even if its receipt is damaged. Keep the raw row for charge recovery. */
export function claimReceipt(
	receipts: Record<string, unknown>,
	key: string,
	receipt: StoredReceipt
) {
	return Object.hasOwn(receipts, key) ? receipts : { ...receipts, [key]: receipt };
}
