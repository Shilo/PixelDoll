import { beforeEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
	doc: { id: 'mine' },
	gens: [] as unknown[],
	batches: [] as unknown[],
	jobs: [] as unknown[]
}));
vi.hoisted(() => Object.assign(globalThis, { $state: <T>(value: T) => value }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: h.doc,
	gens: h.gens,
	creates: [],
	moving: { queued: [] },
	settingUp: {},
	stoppedMove: () => false,
	stoppedWork: () => h.gens.filter((g) => (g as { phase: string }).phase === 'failed').length,
	store: { project: undefined, moveReviews: {}, stateAttempts: {} }
}));
vi.mock('../../src/studio/stateJobs.svelte.ts', () => ({ stateRuns: {}, stateProgress: vi.fn() }));
vi.mock('../../src/studio/itemVariations.svelte.ts', () => ({
	itemVariationBatches: () => h.batches,
	itemVariationScope: (id: string) => (id === 'look' ? 'item-variation:look' : undefined)
}));
vi.mock('../../src/lib/pixellab/queue.ts', () => ({
	queue: {
		subscribe(run: (value: unknown) => void) {
			run({ jobs: h.jobs, counts: { running: 0, pending: 0 } });
			return () => {};
		}
	}
}));

import {
	activityStatus,
	draftActivity,
	tabActivity,
	tryOnActivity,
	workTabs
} from '../../src/studio/activityStatus.svelte.ts';

const draft = (slot: string, phase = 'running', rigId = 'mine') => ({
	phase,
	draft: { rigId, calls: [] },
	input: { slot }
});
const batch = (status: string, phase = 'preview', originalPose = false) => ({
	receiptId: 'receipt',
	originalPose,
	status,
	candidates: status === 'ready' ? [{ id: 'look', phase }] : []
});
beforeEach(() => {
	h.gens.length = h.jobs.length = 0;
	h.batches = [];
	workTabs.wardrobe = true;
});

test('an item draft marks its own slot and Wardrobe, red when it failed', () => {
	h.gens.push(draft('head'), draft('legs', 'failed'), draft('feet', 'running', 'another'));
	expect([draftActivity('head'), draftActivity('legs'), draftActivity('feet')]).toEqual([
		'busy',
		'stopped',
		undefined
	]);
	expect(tabActivity('wardrobe')).toBe('stopped');
});

test('Try on looks mark Try on and Wardrobe while they are drawn or finished, and red when none came back', () => {
	for (const [batches, dot] of [
		[[batch('generating')], 'busy'],
		[[batch('ready', 'finishing')], 'busy'],
		// Finished looks wait for the user, so they are not work.
		[[batch('ready')], undefined],
		// A look that could not be finished reads Failed. One kept in its original pose only waits, too.
		[[batch('ready', 'stopped')], 'stopped'],
		[[batch('ready', 'stopped', true)], undefined],
		[[batch('generating'), batch('stopped')], 'stopped']
	] as const) {
		h.batches = [...batches];
		expect(tryOnActivity()).toBe(dot);
		expect(tabActivity('wardrobe')).toBe(dot);
	}
	// A look that waits for the user does not hide the drafts' own dot.
	h.batches = [batch('ready')];
	h.gens.push(draft('head'));
	expect(tabActivity('wardrobe')).toBe('busy');
});

test.each([
	['a preview', batch('generating'), { id: 'receipt', activityScope: 'batch' }],
	[
		'a finish',
		batch('ready', 'finishing'),
		{ id: 'finish', activityScope: 'item-variation:look:0' }
	]
])('More marks %s only while Wardrobe is off screen', (_, own, job) => {
	h.batches = [own];
	h.jobs.push({ state: 'running', ...job });
	expect(activityStatus.elsewhere).toBeUndefined();
	workTabs.wardrobe = false;
	expect(activityStatus.elsewhere).toBe('busy');
});

test('More marks a failed look only while Wardrobe is off screen', () => {
	h.batches = [batch('ready', 'stopped')];
	expect(activityStatus.elsewhere).toBeUndefined();
	workTabs.wardrobe = false;
	expect(activityStatus.elsewhere).toBe('stopped');
	// A finished look that waits for the user is not work.
	h.batches = [batch('ready')];
	expect(activityStatus.elsewhere).toBeUndefined();
});
