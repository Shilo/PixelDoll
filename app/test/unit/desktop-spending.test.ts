import { expect, test, vi } from 'vitest';
import { AutomaticGrant, chargedForOperation } from '../../src/desktop/spending.ts';
import type { JobRec } from '../../src/lib/pixellab/queue.ts';
import { Grant } from '../../src/studio/automation/paid/ledger.ts';

const submitted: JobRec = {
	id: 'mock-post',
	label: 'Mock generation',
	method: 'POST',
	endpoint: '/create-character-v3',
	params: {},
	inputs: [],
	requestHash: 'fixture',
	state: 'done',
	attempts: 1,
	nextAt: 0,
	createdAt: 0,
	submittedAt: 1,
	jobs: [],
	gens: 1.251,
	usd: 0
};

test('settles only accounted POSTs and rounds the aggregate charge up to hundredths', () => {
	const jobs: JobRec[] = [
		submitted,
		{ ...submitted, id: 'failed-post', state: 'failed', gens: 0.202 },
		{ ...submitted, id: 'read', method: 'GET', gens: 50 },
		{ ...submitted, id: 'queued', state: 'queued', submittedAt: undefined, gens: 0 }
	];
	expect(chargedForOperation(5, 2, jobs)).toBe(1.46);
	expect(chargedForOperation(1, 2, jobs)).toBe(1);
	expect(chargedForOperation(5, 0, jobs)).toBe(0);
	expect(
		chargedForOperation(5, 1, [{ ...submitted, state: 'failed', gens: 0, paidRefusal: true }])
	).toBe(0);
});

test('keeps the full charge bound when transport or usage is still uncertain', () => {
	expect(chargedForOperation(5, 2, [submitted])).toBe(5);
	for (const job of [
		{ ...submitted, state: 'running' },
		{ ...submitted, state: 'lost' },
		{ ...submitted, state: 'failed', costUnknown: true },
		{ ...submitted, state: 'failed', gens: 0 }
	] satisfies JobRec[]) {
		expect(chargedForOperation(5, 1, [job])).toBe(5);
	}
});

test('closing an automatic grant waits for both in-flight operations and settles once', async () => {
	let resolveVerification!: (value: boolean) => void;
	const verification = new Promise<boolean>((resolve) => {
		resolveVerification = resolve;
	});
	const settle = vi.fn(async (_used: number) => ({}));
	const automatic = new AutomaticGrant(
		{
			result: {
				automatic: true,
				enabled: true,
				limit: 100,
				usedToday: 5,
				approvedToday: 5,
				audit: []
			},
			approve: vi.fn(),
			cancel: vi.fn(),
			verify: () => verification,
			settle
		},
		new Grant(1, 5)
	);
	const first = automatic.begin()!;
	const second = automatic.begin()!;
	const pendingVerification = automatic.verify();
	automatic.close();
	resolveVerification(true);
	await expect(pendingVerification).resolves.toBe(false);
	expect(automatic.begin()).toBeUndefined();
	first(1.25);
	first(4);
	expect(settle).not.toHaveBeenCalled();
	second(2.4);
	automatic.close();
	expect(settle).toHaveBeenCalledExactlyOnceWith(3.65);
});
