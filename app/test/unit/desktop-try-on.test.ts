import { beforeEach, expect, test, vi } from 'vitest';
import { message } from '../../src/lib/message.ts';
import { tryOnTools } from '../../src/studio/automation/tryOnTools.ts';

const h = vi.hoisted(() => ({
	app: { balance: null as unknown },
	doc: { id: 'rig-one', error: '' },
	opening: '',
	project: {} as unknown,
	exportRecord: undefined as unknown,
	batches: [] as unknown[],
	quote: vi.fn(),
	accept: vi.fn(),
	keep: vi.fn(),
	fits: vi.fn(),
	saveFit: vi.fn(),
	poses: vi.fn(() => [] as string[])
}));
vi.mock('../../src/lib/app.svelte.ts', () => ({ app: h.app }));
vi.mock('../../src/studio/state.svelte.ts', () => ({
	doc: h.doc,
	openingProjectId: () => h.opening,
	store: {
		get project() {
			return h.project;
		},
		get exportRecord() {
			return h.exportRecord;
		}
	}
}));
vi.mock('../../src/studio/automation/activity.ts', async (original) => ({
	...(await original<typeof import('../../src/studio/automation/activity.ts')>()),
	ready: async () => {}
}));
vi.mock('../../src/studio/itemVariations.svelte.ts', () => ({
	acceptItemVariation: h.accept,
	keepItemVariations: h.keep,
	directionFits: h.fits,
	currentDirectionFit: (fit: { stale?: boolean }) => !fit.stale,
	saveDirectionFit: h.saveFit,
	itemVariationBatches: () => h.batches,
	itemVariationFinishQuote: h.quote,
	itemVariationReviewPoses: h.poses
}));

const signal = () => new AbortController().signal;
const tile = {
	w: 2,
	h: 2,
	data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 255])
};
const candidate = (id: string, phase: string, image: unknown = tile) => ({
	id,
	name: `Look ${id}`,
	image,
	phase,
	warning: false,
	discardable: phase !== 'finishing'
});
const batch = (id: string, candidates: unknown[], status = 'ready', extra = {}) => ({
	id,
	receiptId: `receipt-${id}`,
	name: `Folder ${id}`,
	key: 'default/south/0',
	count: candidates.length,
	slot: 'head',
	status,
	trashable: true,
	candidates,
	...extra
});

beforeEach(() => {
	h.app.balance = null;
	h.quote.mockReset();
	h.accept.mockReset().mockResolvedValue(true);
	h.keep.mockReset();
	h.fits.mockReset().mockResolvedValue([]);
	h.saveFit.mockReset().mockResolvedValue(undefined);
	h.poses.mockReset().mockReturnValue([]);
	h.doc.id = 'rig-one';
	h.doc.error = '';
	h.opening = '';
	h.project = {};
	h.exportRecord = undefined;
	h.batches = [];
});

test('pages try-on candidates and reports each phase and its priced finish', async () => {
	h.app.balance = {
		subscription: { status: 'trial', generations: 0 },
		credits: { usd: 1 }
	};
	h.batches = [
		batch('batch-a', [
			candidate('draft_a_0', 'preview'),
			candidate('draft_a_1', 'complete'),
			candidate('draft_a_2', 'finishing')
		]),
		batch('batch-b', [candidate('draft_b_0', 'stopped', null)]),
		batch('batch-c', [], 'stopped', { reason: message('itemRoute.errors.olderReference') })
	];
	h.quote.mockResolvedValue({
		name: 'Look draft_a_0',
		gens: 3,
		frames: 6,
		tier: 2,
		signature: 's'
	});

	const first = await tryOnTools.list_try_on_looks({ characterId: 'rig-one', limit: 2 }, signal());
	expect(first.data).toMatchObject({
		characterId: 'rig-one',
		total: 4,
		nextCursor: 'draft_a_1',
		candidates: [
			{ candidateId: 'draft_a_0', batchId: 'batch-a', phase: 'preview' },
			{ candidateId: 'draft_a_1', batchId: 'batch-a', phase: 'complete' }
		],
		failed: [{ batchId: 'batch-c', reason: expect.stringContaining('start a new attempt') }]
	});
	const [preview, complete] = (first.data as { candidates: { finish: Record<string, unknown> }[] })
		.candidates;
	expect(preview.finish).toEqual({
		ready: true,
		generations: 3,
		frames: 6,
		minimumTier: 2,
		approxUsd: 0.0615,
		usdBasis: 'credits'
	});
	expect(complete.finish).toEqual({
		ready: true,
		generations: 0,
		frames: 0,
		minimumTier: 0
	});
	expect(h.quote).toHaveBeenCalledExactlyOnceWith('batch-a', 'draft_a_0');

	const second = await tryOnTools.list_try_on_looks(
		{ characterId: 'rig-one', cursor: 'draft_a_1', limit: 2 },
		signal()
	);
	const rest = second.data as {
		nextCursor: string | null;
		candidates: { candidateId: string; phase: string; finish: Record<string, unknown> }[];
	};
	expect(rest.nextCursor).toBe(null);
	expect(rest.candidates.map(({ candidateId }) => candidateId)).toEqual(['draft_a_2', 'draft_b_0']);
	expect(rest.candidates[0].finish).toEqual({
		ready: false,
		reason: 'The finish is still generating. Check get_activity.'
	});
	expect(rest.candidates[1].finish).toEqual({
		ready: false,
		reason: 'This look has no complete source frame to finish.'
	});
	expect(h.quote).toHaveBeenCalledTimes(1);
});

test('refuses to inspect a look if the character changes during finish pricing', async () => {
	h.batches = [batch('batch-a', [candidate('draft_a_0', 'preview')])];
	h.quote.mockImplementationOnce(async () => {
		h.opening = 'rig-two';
		return null;
	});
	await expect(
		tryOnTools.inspect_try_on_look(
			{ characterId: 'rig-one', batchId: 'batch-a', candidateId: 'draft_a_0' },
			signal()
		)
	).rejects.toMatchObject({ code: 'invalid' });
	expect(h.poses).not.toHaveBeenCalled();
});

test('reports a finish quote failure as unavailable instead of failing the list', async () => {
	h.batches = [batch('batch-a', [candidate('draft_a_0', 'preview')])];
	h.quote.mockRejectedValue(new Error('unexpected request detail'));
	const result = await tryOnTools.list_try_on_looks({ characterId: 'rig-one' }, signal());
	expect(
		(result.data as { candidates: { finish: { ready: boolean; reason: string } }[] }).candidates[0]
			.finish
	).toEqual({
		ready: false,
		reason: 'The finish cost could not be read. Open the look in the Studio.'
	});
});

test('only reads the character open in the Studio and not a fixture', async () => {
	await expect(
		tryOnTools.list_try_on_looks({ characterId: 'rig-two' }, signal())
	).rejects.toMatchObject({ code: 'invalid' });
	await expect(
		tryOnTools.list_try_on_looks({ characterId: 'fixture:s2' }, signal())
	).rejects.toMatchObject({ code: 'unsupported' });
	h.doc.id = 'rig-two';
	h.opening = 'rig-one';
	await expect(
		tryOnTools.list_try_on_looks({ characterId: 'rig-two' }, signal())
	).rejects.toMatchObject({ code: 'invalid' });
	expect(h.quote).not.toHaveBeenCalled();
});

test('reports a saved try-on list that the Studio has not published yet', async () => {
	h.exportRecord = { id: 'rig-one', itemVariations: { 'batch-a': {} } };
	await expect(
		tryOnTools.list_try_on_looks({ characterId: 'rig-one' }, signal())
	).rejects.toMatchObject({ code: 'not_ready' });
	await expect(
		tryOnTools.inspect_try_on_look(
			{ characterId: 'rig-one', batchId: 'batch-a', candidateId: 'draft_a_0' },
			signal()
		)
	).rejects.toMatchObject({ code: 'not_ready' });
});

test('refuses a cursor whose candidate disappeared', async () => {
	h.batches = [batch('batch-a', [candidate('draft_a_0', 'preview')])];
	await expect(
		tryOnTools.list_try_on_looks({ characterId: 'rig-one', cursor: 'gone' }, signal())
	).rejects.toThrow('Start again');
});

test('inspects a finished look with its review poses and tile evidence', async () => {
	h.batches = [
		batch('batch-a', [candidate('draft_a_0', 'complete')], 'ready', { originalPose: true })
	];
	h.poses.mockReturnValue(['default/south/0']);
	const result = await tryOnTools.inspect_try_on_look(
		{ characterId: 'rig-one', batchId: 'batch-a', candidateId: 'draft_a_0' },
		signal()
	);
	expect(result.data).toMatchObject({
		characterId: 'rig-one',
		batchId: 'batch-a',
		candidateId: 'draft_a_0',
		slot: 'head',
		phase: 'complete',
		folder: 'ready',
		originalPose: true,
		pose: 'default/south/0',
		poses: ['default/south/0'],
		artwork: 'tile',
		finish: { ready: true, generations: 0, frames: 0, minimumTier: 0 }
	});
	expect(h.quote).not.toHaveBeenCalled();
	expect(result.data).toMatchObject({
		evidence: [{ label: 'Look draft_a_0: try-on tile', kind: 'item' }]
	});
	expect(result.images).toHaveLength(1);
	expect(result.images![0].page.rows[0].cells[0].covered).toBe(true);
});

test('inspects a preview with its finish price and no artwork when the tile is missing', async () => {
	h.batches = [batch('batch-a', [candidate('draft_a_0', 'preview', null)])];
	h.quote.mockResolvedValue({
		name: 'Look draft_a_0',
		gens: 2,
		frames: 4,
		tier: 1,
		signature: 's'
	});
	const result = await tryOnTools.inspect_try_on_look(
		{ characterId: 'rig-one', batchId: 'batch-a', candidateId: 'draft_a_0' },
		signal()
	);
	expect(result.data).toMatchObject({
		artwork: 'none',
		finish: { ready: true, generations: 2, frames: 4, minimumTier: 1 }
	});
	expect(result.images).toBeUndefined();
});

test('refuses an unknown try-on candidate', async () => {
	h.batches = [batch('batch-a', [candidate('draft_a_0', 'preview')])];
	await expect(
		tryOnTools.inspect_try_on_look(
			{ characterId: 'rig-one', batchId: 'batch-a', candidateId: 'draft_a_1' },
			signal()
		)
	).rejects.toMatchObject({ code: 'not_found' });
	await expect(
		tryOnTools.inspect_try_on_look(
			{ characterId: 'rig-one', batchId: 'other', candidateId: 'draft_a_0' },
			signal()
		)
	).rejects.toMatchObject({ code: 'not_found' });
});

test('keeps a finished look with the Studio save and refuses an unfinished one', async () => {
	h.batches = [
		batch('batch-a', [candidate('draft_a_0', 'complete'), candidate('draft_a_1', 'preview')])
	];
	const input = { characterId: 'rig-one', batchId: 'batch-a' };
	await expect(
		tryOnTools.accept_try_on_look({ ...input, candidateId: 'draft_a_1' }, signal())
	).rejects.toMatchObject({ code: 'unsupported' });
	expect(h.accept).not.toHaveBeenCalled();
	const result = await tryOnTools.accept_try_on_look(
		{ ...input, candidateId: 'draft_a_0' },
		signal()
	);
	// The kept item keeps the candidate id, named as the item id the wardrobe tools take.
	expect(result.data).toMatchObject({
		accepted: true,
		candidateId: 'draft_a_0',
		itemId: 'draft_a_0',
		note: expect.stringContaining('saved item id')
	});
	expect(h.accept).toHaveBeenCalledExactlyOnceWith('batch-a', 'draft_a_0', expect.any(Function));
});

test('keeps several finished looks with the Studio bulk Keep and names the ones it could not keep', async () => {
	h.batches = [
		batch('batch-a', [candidate('draft_a_0', 'complete'), candidate('draft_a_1', 'complete')])
	];
	const input = { characterId: 'rig-one', batchId: 'batch-a' };
	h.keep.mockResolvedValue({
		kept: ['draft_a_0'],
		failures: [new Error('The selection changed.')]
	});
	const result = await tryOnTools.accept_try_on_look(
		{ ...input, candidateIds: ['draft_a_0', 'draft_a_1'] },
		signal()
	);
	expect(h.keep).toHaveBeenCalledExactlyOnceWith(
		new Map([
			['draft_a_0', 'batch-a'],
			['draft_a_1', 'batch-a']
		])
	);
	expect(result.data).toMatchObject({
		accepted: true,
		itemIds: ['draft_a_0'],
		notKept: ['draft_a_1'],
		error: 'The selection changed.'
	});
	await expect(
		tryOnTools.accept_try_on_look(
			{ ...input, candidateId: 'draft_a_0', candidateIds: ['draft_a_1'] },
			signal()
		)
	).rejects.toMatchObject({ code: 'invalid' });
	h.batches = [
		batch('batch-a', [candidate('draft_a_0', 'complete'), candidate('draft_a_1', 'preview')])
	];
	await expect(
		tryOnTools.accept_try_on_look({ ...input, candidateIds: ['draft_a_0', 'draft_a_1'] }, signal())
	).rejects.toMatchObject({ code: 'unsupported' });
	expect(h.keep).toHaveBeenCalledOnce();
});

test('keeps a look drawn in the original pose on the chosen direction fit', async () => {
	h.batches = [
		batch('batch-a', [candidate('draft_a_0', 'stopped')], 'ready', { originalPose: true })
	];
	const east = { direction: 'east' };
	h.fits.mockResolvedValue([{ direction: 'south', stale: true }, east]);
	const input = { characterId: 'rig-one', batchId: 'batch-a', candidateId: 'draft_a_0' };
	const inspected = await tryOnTools.inspect_try_on_look(input, signal());
	expect(inspected.data).toMatchObject({ directionFits: ['east'] });
	await expect(
		tryOnTools.accept_try_on_look({ ...input, directionFit: 'south' }, signal())
	).rejects.toThrow('Choose a directionFit: east.');
	const result = await tryOnTools.accept_try_on_look({ ...input, directionFit: 'east' }, signal());
	expect(h.saveFit).toHaveBeenCalledExactlyOnceWith(east);
	expect(h.accept).not.toHaveBeenCalled();
	expect(result.data).toMatchObject({ accepted: true, itemId: 'draft_a_0' });
});
