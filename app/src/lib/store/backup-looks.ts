import { identifiedOutputs, itemVariantWork, type Draft } from '../items/run.ts';
import { FLASH_SHEET_SIDE } from '../items/variations.ts';
import { live, wasRequested, type JobRec } from '../pixellab/queue.ts';
import { frameOrder } from '../pixellab/routes.ts';
import type { StoredProject } from './project.ts';
import { manifestShape } from './import.ts';
import { artworkRefs } from './artwork.ts';
import { shopCandidateKey, validShopBatch, type ShopBatch } from './shop-batches.ts';

const hash = /^[a-f0-9]{64}$/;
const savingsFrame = (record: StoredProject, batch: ShopBatch) => {
	const { w, h } = record.manifest.rig.cell;
	return { w: w + 2 * batch.plan.pad, h: h + 2 * batch.plan.pad };
};

/** Copy only settled output metadata. The queue never receives these records. */
function savedResult(
	record: JobRec | undefined,
	id: string,
	endpoint: string,
	size: { w: number; h: number }
): JobRec | undefined {
	if (
		record?.id !== id ||
		record.state !== 'done' ||
		record.method !== 'POST' ||
		record.endpoint !== endpoint ||
		!hash.test(record.requestHash) ||
		!Array.isArray(record.jobs) ||
		record.jobs.length !== 1
	)
		return undefined;
	const results = record.jobs[0]?.results;
	if (
		!Array.isArray(results) ||
		results.length < 1 ||
		results.length > 16 ||
		!results.every(
			(frame) =>
				typeof frame?.label === 'string' &&
				typeof frame.sha === 'string' &&
				hash.test(frame.sha) &&
				(frame.w === undefined || frame.w === size.w) &&
				(frame.h === undefined || frame.h === size.h)
		)
	)
		return undefined;
	const ordered = [...results].sort(frameOrder);
	if (ordered.some(({ label }, index) => label.split('/').at(-1) !== String(index)))
		return undefined;
	const cost = (value: number) => (Number.isFinite(value) && value >= 0 ? value : 0);
	return {
		id,
		label: '',
		method: 'POST',
		endpoint,
		params: {},
		inputs: [],
		requestHash: record.requestHash,
		state: 'done',
		attempts: 0,
		nextAt: 0,
		createdAt: cost(record.createdAt) <= 8.64e15 ? cost(record.createdAt) : 0,
		jobs: [
			{
				id: '',
				status: 'completed',
				done: true,
				results: ordered.map(({ sha }, index) => ({ label: String(index), sha, ...size }))
			}
		],
		gens: cost(record.gens),
		usd: cost(record.usd),
		...(record.costUnknown === true && { costUnknown: true })
	};
}

function archiveBatch(record: StoredProject, batch: ShopBatch, jobs: ReadonlyMap<string, JobRec>) {
	const { plan, id, input, receiptId } = batch;
	if (
		plan.count > 1024 ||
		!Number.isSafeInteger(plan.pad) ||
		plan.pad < 0 ||
		typeof input.name !== 'string' ||
		typeof input.prompt !== 'string' ||
		typeof input.slot !== 'string' ||
		typeof plan.cell !== 'string' ||
		typeof plan.version !== 'string' ||
		!hash.test(plan.version) ||
		!Number.isSafeInteger(plan.seed) ||
		!Array.isArray(plan.aliases) ||
		!Array.isArray(plan.spec.anims) ||
		!Array.isArray(plan.spec.dirs) ||
		!['/edit-animation-v2', '/edit-image-pro-flash', '/inpaint-v3'].includes(plan.endpoint)
	)
		return undefined;
	if (batch.directionSource) manifestShape(batch.directionSource.manifest);
	const frame = savingsFrame({ ...record, ...batch.directionSource }, batch);
	const layout = plan.layout;
	const flash = plan.endpoint === '/edit-image-pro-flash';
	// Grids cut every look from one image; Pro edits return one frame per look (16 at most), single Pro Flash one.
	// Pro Flash never sends a reference cell and its sheets stop at FLASH_SHEET_SIDE.
	if (flash && (plan.referenceCell || (layout && Math.max(layout.w, layout.h) > FLASH_SHEET_SIDE)))
		return undefined;
	if (
		layout
			? plan.endpoint === '/edit-animation-v2' ||
				!Number.isSafeInteger(layout.cols) ||
				layout.cols < 1 ||
				layout.w > 512 ||
				layout.h > 512 ||
				layout.w !== frame.w * layout.cols ||
				layout.h !== frame.h * Math.ceil((plan.count + Number(!!plan.referenceCell)) / layout.cols)
			: plan.endpoint === '/inpaint-v3' ||
				(flash ? plan.count !== 1 : plan.count + Number(!!plan.referenceLast) > 16)
	)
		return undefined;
	const source = savedResult(
		batch.savedSource ?? jobs.get(receiptId),
		receiptId,
		plan.endpoint,
		layout ?? frame
	);
	if (!source || source.requestHash !== plan.requestHash) return undefined;
	const index = Array.from({ length: plan.count }, (_, i) => i).find((i) => {
		const candidate = shopCandidateKey(id, i);
		return (
			!batch.accepted.includes(candidate) &&
			!batch.discarded?.includes(candidate) &&
			!record.manifest.items.some((item) => item.id === candidate)
		);
	});
	if (index === undefined) return undefined;
	const sourceCall: Draft['calls'][number] = {
		kind: 'edit',
		cells: [plan.cell],
		seed: plan.seed,
		recId: receiptId,
		rerolls: 0,
		old: [],
		savedResult: source
	};
	const design: Draft = {
		rigId: record.id,
		spec: { ...plan.spec, id: shopCandidateKey(id, index) },
		calls: [sourceCall],
		log: [],
		variation: { plan, index }
	};
	if (!identifiedOutputs(design, 0, source)) return undefined;
	const finishes: ShopBatch['finishes'] = {};
	const sentFinishes = [...(batch.sentFinishes ?? [])];
	for (const [candidate, { draft }] of Object.entries(batch.finishes)) {
		if (
			draft.calls.length > 1024 ||
			draft.calls.some(
				(call) =>
					call.kind !== 'edit' ||
					!Array.isArray(call.cells) ||
					call.cells.some((cell) => typeof cell !== 'string') ||
					!Number.isSafeInteger(call.seed) ||
					call.reference ||
					call.referenceLast
			)
		)
			continue;
		const work = new Set(itemVariantWork(draft));
		const calls = [sourceCall];
		let savedFinish = work.size === 0;
		for (const [k, call] of draft.calls.entries()) {
			if (k === 0) continue;
			const result =
				work.has(call) && call.recId
					? savedResult(
							call.savedResult ?? jobs.get(call.recId),
							call.recId,
							'/edit-animation-v2',
							frame
						)
					: undefined;
			const output = result && identifiedOutputs(draft, k, result) ? result : undefined;
			savedFinish ||= !!output;
			// Requested or waiting work without a saved result may still land, and be charged, where it was sent, never in
			// this backup.
			const sent = call.recId ? jobs.get(call.recId) : undefined;
			if (work.has(call) && !output && sent && (wasRequested(sent) || live(sent)))
				sentFinishes.push(candidate);
			calls.push({
				kind: 'edit',
				cells: work.has(call) ? call.cells : [],
				seed: call.seed,
				rerolls: 0,
				old: [],
				...(output && { recId: output.id, savedResult: output })
			});
		}
		if (savedFinish)
			finishes[candidate] = {
				draft: {
					rigId: record.id,
					spec: draft.spec,
					calls,
					log: [],
					variation: { ...draft.variation!, plan }
				}
			};
	}
	return {
		directionSource: batch.directionSource,
		id,
		input: { name: input.name, slot: input.slot, prompt: input.prompt, count: plan.count },
		plan,
		receiptId,
		savedSource: source,
		finishes,
		accepted: batch.accepted,
		discarded: batch.discarded,
		acceptedArt: batch.acceptedArt,
		discardedArt: batch.discardedArt,
		...(sentFinishes.length && { sentFinishes: [...new Set(sentFinishes)] })
	} satisfies ShopBatch;
}

/** Used for both local snapshots and imported data. With no ledger, only embedded completed results can pass. */
export function backupLooks(record: StoredProject, jobs: ReadonlyMap<string, JobRec>) {
	const batches: NonNullable<StoredProject['itemVariations']> = {};
	const source = record.itemVariations;
	let discarded = false;
	for (const [id, batch] of Object.entries(source ?? {})) {
		try {
			const saved = validShopBatch(batch, id, record.id) && archiveBatch(record, batch, jobs);
			if (saved) batches[id] = saved;
			else discarded ||= !!batch?.savedSource;
			discarded ||=
				!!batch?.savedSource &&
				Object.keys(saved ? saved.finishes : {}).length < Object.keys(batch.finishes ?? {}).length;
		} catch {
			discarded ||= !!batch?.savedSource;
		}
	}
	return { batches: Object.keys(batches).length ? batches : undefined, discarded };
}

export function* lookArtworkRefs(record: StoredProject) {
	for (const batch of Object.values(record.itemVariations ?? {})) {
		if (batch.directionSource)
			for (const [value, size] of artworkRefs(batch.directionSource.manifest)) {
				if (typeof value === 'string' && hash.test(value.slice(7)))
					yield [value.slice(7), size, false] as const;
			}
		const results = [
			batch.savedSource,
			...Object.values(batch.finishes).flatMap(({ draft }) =>
				draft.calls.slice(1).map(({ savedResult }) => savedResult)
			)
		];
		for (const receipt of results)
			for (const { sha, w, h } of receipt?.jobs[0].results ?? [])
				yield [sha, { w: w!, h: h! }] as const;
	}
}
