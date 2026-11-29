import type { Json } from '../contract.ts';

export const MAX_GENERATIONS = 500;
export const GRANT_DURATION_MS = 15 * 60_000;
const cents = (generations: number) => Math.ceil(generations * 100 - 1e-9);

export class Grant {
	readonly limit: number;
	#remaining: number;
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

	activate() {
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
		return () => {
			if (refunded) return;
			refunded = true;
			this.#remaining += debit;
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

export type Kind = 'character' | 'item' | 'move' | 'equipment';
export type Outcome =
	| 'queued'
	| 'running'
	| 'review'
	| 'created'
	| 'saved'
	| 'discarded'
	| 'failed'
	| 'canceled'
	| 'stopped'
	| 'unknown';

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
	mayHaveUnknownCharge?: boolean;
	reportedGenerations?: number;
	price: Record<string, Json>;
}

export function receiptView(receipt: Receipt) {
	const { fingerprint: _fingerprint, targetId, price, ...summary } = receipt;
	return {
		...price,
		...summary,
		...(receipt.kind === 'item' && targetId ? { draftId: targetId } : {})
	};
}

/** The first admitted fingerprint owns this request id even after a crash or an uncertain send. */
export function claimReceipt<T extends Receipt>(
	receipts: Record<string, T>,
	key: string,
	receipt: T
): Record<string, T> {
	return Object.hasOwn(receipts, key) ? receipts : { ...receipts, [key]: receipt };
}
