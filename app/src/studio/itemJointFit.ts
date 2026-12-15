import { LocalizedError } from '../lib/message.ts';
import { RequestStoppedError } from '../lib/pixellab/paid-results.ts';
import { canReopenQueuedCancellation, live, queue, type JobRec } from '../lib/pixellab/queue.ts';
import { unpadSkeleton } from '../lib/rig/estimate.ts';
import { opaqueBox } from '../lib/rig/normalize.ts';
import { fromApi, hasAll } from '../lib/rig/poses.ts';
import { ANCHORS, cellHash, cellKey, matchesStanding } from '../lib/rig/rig.ts';
import { importedClipSource } from '../lib/rig/setup.ts';
import { anchorsOf, flipSkeleton } from '../lib/rig/skeleton.ts';
import type { DirectionName, Keypoint, Manifest, Project, Sha256 } from '../lib/store/manifest.ts';
import type { StoredProject } from '../lib/store/project.ts';
import type { JobProjectAdmission } from '../lib/store/db.ts';
import { checkedKeypoints, measureJoints, measurementInput, provOf } from './create.ts';
import { EST } from './movePricing.ts';

const changed = () =>
	new LocalizedError(
		'The source or quote changed. Check the cost again before generating.',
		'stateGeneration.changed'
	);
const unavailable = () =>
	new LocalizedError(
		'Completed frames matching the current body and equipment are unavailable. No generation was requested.',
		'itemRoute.errors.savedFramesUnavailable'
	);

export interface ItemJointQuote {
	attempt: number;
	generations: number;
	checks: {
		hash: Sha256;
		requestHash: string;
		status: 'new' | 'queued' | 'running' | 'done' | 'stopped';
	}[];
}

type Measurement = { keypoints: Keypoint[]; record: JobRec };
type StandingFit = Measurement & { direction: DirectionName; hash: Sha256 };

export async function itemJointImage(project: Project, hash: Sha256) {
	const { w, h } = project.manifest.rig.cell;
	const image = project.images.get(hash);
	if (
		!image ||
		image.w !== w ||
		image.h !== h ||
		w > 256 ||
		h > 256 ||
		!opaqueBox(image) ||
		(await cellHash(image)) !== hash
	)
		throw unavailable();
	return image;
}

async function checkedImages(project: Project, hashes: readonly Sha256[]) {
	return Promise.all(
		[...new Set(hashes)].map(async (hash) => {
			const image = await itemJointImage(project, hash);
			return { hash, image, request: await measurementInput(image) };
		})
	);
}

function checksFor(
	images: Awaited<ReturnType<typeof checkedImages>>,
	jobs: readonly JobRec[],
	attempt: number
): ItemJointQuote['checks'] {
	return images.map(({ hash, image, request }) => {
		const matches = jobs
			.filter((job) => job.requestHash === request.hash)
			.reverse()
			.sort((a, b) => b.createdAt - a.createdAt);
		const active = matches.find(live);
		const done = matches.find((job) => job.state === 'done');
		const measured = checkedKeypoints((done?.response as { keypoints?: unknown })?.keypoints);
		const status = active
			? active.state === 'queued'
				? 'queued'
				: 'running'
			: done
				? measured && hasAll(unpadSkeleton(measured, request.input, image))
					? 'done'
					: 'stopped'
				: matches.some((job) => !canReopenQueuedCancellation(job, attempt))
					? 'stopped'
					: 'new';
		return { hash, requestHash: request.hash, status };
	});
}

/** One charge per exact estimation request, even when several frames share its input. */
export async function quoteItemJoints(
	project: Project,
	hashes: readonly Sha256[],
	jobs?: readonly JobRec[]
): Promise<ItemJointQuote> {
	const random = crypto.getRandomValues(new Uint32Array(2));
	const attempt = (random[0] & 0x1fffff) * 2 ** 32 + random[1];
	const images = await checkedImages(project, hashes);
	const checks = checksFor(images, jobs ?? queue.snapshot().jobs, attempt);
	const paid = new Set(
		checks.flatMap(({ requestHash, status }) =>
			status === 'new' || status === 'queued' ? [requestHash] : []
		)
	);
	return { checks, attempt, generations: +(paid.size * EST).toFixed(2) };
}

/** Reuses exact receipts, with a transactional claim for any new requests the user approved. */
export async function measureItemJoints(
	project: Project,
	hashes: readonly Sha256[],
	quote: ItemJointQuote,
	scope: string,
	assertCurrent: () => void,
	caller?: AbortSignal,
	requireAll = false,
	projectAdmission?: JobProjectAdmission<JobRec>
): Promise<Map<Sha256, Measurement>> {
	const controller = new AbortController();
	const signal = caller ? AbortSignal.any([caller, controller.signal]) : controller.signal;
	const verify = () => {
		signal.throwIfAborted();
		assertCurrent();
	};
	verify();
	const images = await checkedImages(project, hashes);
	const current = checksFor(images, queue.snapshot().jobs, quote.attempt);
	const approved = new Map(quote.checks.map((check) => [check.hash, check]));
	if (requireAll && current.some(({ status }) => status === 'stopped')) throw unavailable();
	for (const { hash, requestHash, status } of current) {
		const prior = approved.get(hash);
		if (
			prior?.requestHash !== requestHash ||
			(status === 'new' && prior.status !== 'new') ||
			(status === 'queued' && prior.status !== 'new' && prior.status !== 'queued')
		)
			throw changed();
	}
	verify();
	const stop = queue.subscribe(() => {
		try {
			assertCurrent();
		} catch (error) {
			controller.abort(error);
		}
	});
	try {
		const results = new Map<Sha256, Measurement>();
		const receipts = new Map<string, JobRec>();
		for (const [index, { hash, image, request }] of images.entries()) {
			const { status } = current[index];
			const prior = approved.get(hash)!;
			if (status === 'stopped' || prior.status === 'stopped') continue;
			verify();
			let record = receipts.get(request.hash);
			if (!record) {
				try {
					({ record } = await measureJoints(image, true, signal, scope, {
						attempt: quote.attempt,
						projectAdmission,
						quotedEstimate: {
							reuseOnly: prior.status !== 'new',
							changed: () => {
								throw changed();
							}
						}
					}));
				} catch (error) {
					if (!(error instanceof RequestStoppedError)) throw error;
					verify();
					if (requireAll) break;
					continue;
				}
			}
			verify();
			receipts.set(request.hash, record);
			const measured = checkedKeypoints((record.response as { keypoints?: unknown })?.keypoints);
			const keypoints = measured && checkedKeypoints(unpadSkeleton(measured, request.input, image));
			if (keypoints) results.set(hash, { keypoints, record });
			else if (requireAll) break;
		}
		return results;
	} catch (error) {
		controller.abort(error);
		throw error;
	} finally {
		stop();
	}
}

/** The standing artwork used to draw equipment. Registration-only artwork may describe a different canvas or pose. */
export function standingItemJointSources(
	manifest: Manifest,
	standing: string,
	dirs: readonly DirectionName[]
): { direction: DirectionName; hash: Sha256 }[] | undefined {
	const { rig } = manifest;
	const clip = rig.animations.find((entry) => entry.id === standing);
	const body = manifest.items.find((item) => item.id === rig.baseItem);
	const cells = body?.layers[0]?.cells;
	if (clip?.cells !== 1 || !dirs.length) return;
	const missing: { direction: DirectionName; hash: Sha256 }[] = [];
	for (const direction of dirs) {
		const view = rig.directions.find((entry) => entry.id === direction);
		const active = cells?.[standing]?.[direction]?.[0];
		const rest = rig.rest?.[direction];
		const edited =
			active !== rest?.image &&
			body?.frameEdits?.some(
				(edit) =>
					edit.anim === standing &&
					edit.frames.some(
						(frame) =>
							frame.dir === direction &&
							frame.cell === 0 &&
							frame.layers.some(({ before, after }) => before !== after && after === active)
					)
			);
		if (
			!view ||
			view.mirrorOf ||
			!active ||
			(rest && (rest.registrationOnly || edited || !matchesStanding(rig, clip, direction, active)))
		)
			return;
		if (!hasAll(rest?.keypoints)) missing.push({ direction, hash: rest?.image ?? active });
	}
	return missing;
}

/** Updates only pose metadata. Active art can have its own source without replacing a distinct original rest view. */
export function applyStandingItemJoints(
	record: StoredProject,
	standing: string,
	fits: readonly StandingFit[],
	source: 'rest' | 'active' | 'state' = 'rest'
): StoredProject {
	const { manifest } = record;
	const { rig } = manifest;
	const clip = rig.animations.find((entry) => entry.id === standing);
	const base = manifest.items.find((item) => item.id === rig.baseItem);
	if (clip?.cells !== 1 || !base) throw changed();
	const open =
		source === 'rest'
			? standingItemJointSources(
					manifest,
					standing,
					fits.map(({ direction }) => direction)
				)
			: fits.map(({ direction }) => ({
					direction,
					hash: base.layers[0]?.cells?.[standing]?.[direction]?.[0]
				}));
	if (
		!open ||
		new Set(fits.map(({ direction }) => direction)).size !== fits.length ||
		fits.some(
			({ direction, hash, keypoints, record: receipt }) =>
				!rig.directions.some((view) => view.id === direction && !view.mirrorOf) ||
				open.find((view) => view.direction === direction)?.hash !== hash ||
				!hasAll(keypoints) ||
				receipt.state !== 'done' ||
				receipt.endpoint !== '/estimate-skeleton'
		)
	)
		throw changed();
	for (const { direction, hash, keypoints, record: receipt } of fits) {
		const rest = rig.rest?.[direction];
		if (
			source !== 'state' &&
			(!rest || (!rest.registrationOnly && rest.image === hash && !hasAll(rest.keypoints)))
		)
			(rig.rest ??= {})[direction] = { ...rest, image: hash, keypoints };
		const provenance = provOf(receipt);
		let index = base.provenance.findIndex(
			(entry) =>
				entry.endpoint === provenance.endpoint && entry.requestHash === provenance.requestHash
		);
		if (index < 0) index = base.provenance.push(provenance) - 1;
		const active = base.layers[0]?.cells?.[standing]?.[direction]?.[0];
		if (active !== hash && !matchesStanding(rig, clip, direction, active)) continue;
		const prior = clip.sources?.[direction];
		const poseSource = importedClipSource(
			hash,
			[keypoints],
			[...new Set([...(prior?.provenance ?? []), index])],
			source !== 'state' &&
				rig.rest?.[direction]?.image === hash &&
				!rig.rest[direction]?.registrationOnly
		);
		if (source === 'state' && prior?.motion) poseSource.motion = prior.motion;
		(clip.sources ??= {})[direction] = poseSource;
		const skeleton = fromApi(keypoints, rig.cell);
		const skeletons = (record.skeletons ??= {});
		for (const view of rig.directions) {
			if (view.id !== direction && view.mirrorOf !== direction) continue;
			const pose = view.mirrorOf ? flipSkeleton(skeleton, rig.cell.w) : skeleton;
			skeletons[cellKey(standing, view.id, 0)] = pose;
			const anchors = anchorsOf(pose);
			for (const id of ANCHORS) {
				const point = anchors[id];
				if (point) (((rig.anchors ??= {})[id] ??= {})[standing] ??= {})[view.id] = [point];
			}
		}
	}
	return record;
}
