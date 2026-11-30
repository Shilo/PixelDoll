import { layerFrame } from '../compose/compose.ts';
import { validFrameEdits } from '../dress/item-palette.ts';
import { planBodyEdit } from '../frames/body-edit.ts';
import { fittingArtworkHash as hash, verifiedFittingImage } from '../frames/body-fit-evidence.ts';
import {
	boundCarriedFit,
	carryBodyFitting,
	verifyBodyFittingReviews,
	type BodyFitting
} from '../frames/body-fit-record.ts';
import { holds } from '../frames/history.ts';
import { stableStringify } from '../image/hash.ts';
import {
	baseHashOf,
	cellKey,
	DEFAULT_MOVE,
	matchesStanding,
	storedCellHashes
} from '../rig/rig.ts';
import type { ItemFrameEdit, Project, Sha256 } from './manifest.ts';

const object = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === 'object' && !Array.isArray(value);
const boundedText = (value: unknown, limit: number): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= limit;

const MAX_ARTWORK_BINDING = 16 * 1024 * 1024;
const MAX_PENDING_SCOPES = 100_000;
const MAX_REPLAY_CELLS = 4_000_000;

function fittingShape(value: unknown): value is BodyFitting {
	if (
		!object(value) ||
		Object.keys(value).length !== 5 ||
		value.version !== 1 ||
		!boundedText(value.revisionId, 100) ||
		!boundedText(value.body, 8192) ||
		!Array.isArray(value.carried) ||
		value.carried.length > 500 ||
		!Array.isArray(value.guideDenials) ||
		value.guideDenials.length > MAX_PENDING_SCOPES
	)
		return false;

	const displays = new Set<string>();
	for (const denial of value.guideDenials) {
		if (
			!object(denial) ||
			Object.keys(denial).length !== 6 ||
			!boundedText(denial.key, 256) ||
			displays.has(denial.key) ||
			!boundedText(denial.poseSource, 256) ||
			!boundedText(denial.bodySource, 256) ||
			!boundedText(denial.revisionId, 100) ||
			!hash(denial.sourceBody) ||
			(denial.displayedBody !== null && !hash(denial.displayedBody))
		)
			return false;
		displays.add(denial.key);
	}

	const ids = new Set<string>();
	let artworkLength = 0;
	let scopeCount = 0;
	let reviewBindingLength = 0;
	for (const entry of value.carried) {
		if (
			!object(entry) ||
			Object.keys(entry).length !== (Object.hasOwn(entry, 'reviews') ? 5 : 4) ||
			!boundedText(entry.itemId, 256) ||
			ids.has(entry.itemId) ||
			!hash(entry.baseHash) ||
			!boundedText(entry.artwork, MAX_ARTWORK_BINDING) ||
			(artworkLength += entry.artwork.length) > MAX_ARTWORK_BINDING ||
			!Array.isArray(entry.pending) ||
			(scopeCount += entry.pending.length) > MAX_PENDING_SCOPES
		)
			return false;
		ids.add(entry.itemId);
		const keys = new Set<string>();
		for (const scope of entry.pending) {
			if (
				!object(scope) ||
				Object.keys(scope).length !== 4 ||
				!boundedText(scope.key, 256) ||
				keys.has(scope.key) ||
				!boundedText(scope.revisionId, 100) ||
				(scope.beforeBody !== null && !hash(scope.beforeBody)) ||
				!hash(scope.afterBody) ||
				scope.beforeBody === scope.afterBody
			)
				return false;
			keys.add(scope.key);
		}
		if (!Object.hasOwn(entry, 'reviews')) continue;
		if (!Array.isArray(entry.reviews) || !entry.reviews.length || entry.reviews.length > keys.size)
			return false;
		const reviewed = new Set<string>();
		for (const review of entry.reviews) {
			if (
				!object(review) ||
				Object.keys(review).length !== 7 ||
				review.kind !== 'exact-compatible' ||
				review.itemId !== entry.itemId ||
				!boundedText(review.key, 256) ||
				!keys.has(review.key) ||
				reviewed.has(review.key) ||
				!boundedText(review.revisionId, 100) ||
				(review.beforeBody !== null && !hash(review.beforeBody)) ||
				!hash(review.afterBody) ||
				!boundedText(review.binding, MAX_ARTWORK_BINDING) ||
				(reviewBindingLength += review.binding.length) > MAX_ARTWORK_BINDING
			)
				return false;
			reviewed.add(review.key);
		}
	}
	return true;
}

function bodySource({ rig }: Project['manifest'], edit: ItemFrameEdit) {
	const clip = rig.animations.find(({ id }) => id === edit.anim);
	if (!clip || clip.id === DEFAULT_MOVE) return;
	const sources = edit.frames.filter(({ dir }) =>
		rig.directions.some((d) => d.id === dir && !d.mirrorOf)
	);
	const [source] = sources;
	const before = source?.layers[0]?.before;
	if (
		sources.length !== 1 ||
		!before ||
		(source.cell === 0 && clip.sources?.[source.dir]?.motion === 'imported-rest') ||
		matchesStanding(rig, clip, source.dir, before)
	)
		return;
	if (
		edit.frames.every((frame) => {
			const [change] = frame.layers;
			return (
				frame.cell === source.cell &&
				(frame === source ||
					rig.directions.some((d) => d.id === frame.dir && d.mirrorOf === source.dir)) &&
				frame.layers.length === 1 &&
				change.id === 'main' &&
				change.after &&
				!frame.added &&
				!frame.rest &&
				!frame.newRows &&
				stableStringify(frame.cut.before) === stableStringify(frame.cut.after)
			);
		})
	)
		return source;
}

/** Rebuild the accepted scope from the saved body writes and verified native artwork. A virtual
 * mirror has no write or separate PNG. The planner derives it from the source on both sides. */
export async function validateBodyFitting(
	value: unknown,
	{ manifest, images }: Project
): Promise<BodyFitting | undefined> {
	if (!fittingShape(value)) return;
	const { rig, items } = manifest;
	const body = items.find(({ id }) => id === rig.baseItem);
	const layer = body?.layers.find(({ id }) => id === 'main');
	const history = body?.frameEdits;
	if (
		!body ||
		!layer?.cells ||
		!history ||
		!validFrameEdits(history) ||
		history.at(-1)?.id !== value.revisionId ||
		body.baseHash !== rig.baseHash
	)
		return;
	if (
		value.carried.some((entry) => {
			const item = items.find(({ id }) => id === entry.itemId);
			return !item || !boundCarriedFit(manifest, value, item);
		})
	)
		return;

	const hashes = storedCellHashes(rig, layer.cells);
	if ((await baseHashOf(rig, hashes)) !== rig.baseHash) return;
	const cells = structuredClone(layer.cells);
	const snapshot = { ...body, layers: body.layers.map((l) => (l === layer ? { ...l, cells } : l)) };
	const working = { ...manifest, items: items.map((item) => (item === body ? snapshot : item)) };
	const size = layerFrame(rig, layer);
	const verified = new Set<Sha256>();
	const available = async (ref: Sha256 | null) =>
		ref === null || !!(await verifiedFittingImage(images, ref, size, verified));

	const cellsPerRevision =
		rig.animations.reduce((count, clip) => count + clip.cells, 0) * rig.directions.length;
	// A sparse rig can have many logical cells and a long history despite a small ZIP.
	let replayCells = 0;
	const steps: { edit: ItemFrameEdit; source: ItemFrameEdit['frames'][number]; before: Sha256 }[] =
		[];
	for (let i = history.length - 1; i >= 0; i--) {
		const edit = history[i];
		const source = bodySource(manifest, edit);
		if (!source || !edit.frames.every((frame) => holds(working, snapshot, edit.anim, frame))) break;
		if ((replayCells += cellsPerRevision) > MAX_REPLAY_CELLS) return;
		for (const {
			layers: [change]
		} of edit.frames)
			if (!(await available(change.before)) || !(await available(change.after))) return;
		for (const {
			dir,
			cell,
			layers: [change]
		} of edit.frames) {
			cells[edit.anim][dir]![cell] = change.before;
			const key = cellKey(edit.anim, dir, cell);
			if (change.before) hashes[key] = change.before;
			else delete hashes[key];
		}

		steps.push({ edit, source, before: await baseHashOf(rig, hashes) });
	}
	if (!steps.length) return;

	let replayed: BodyFitting | undefined;
	for (let i = steps.length - 1; i >= 0; i--) {
		const { edit, source, before } = steps[i];
		const change = source.layers[0];
		const index = history.length - 1 - i;
		snapshot.frameEdits = history.slice(0, index);
		working.rig = { ...rig, baseHash: before };
		snapshot.baseHash = before;
		const target = { clip: edit.anim, direction: source.dir, cell: source.cell };
		const plan = await planBodyEdit(
			{ manifest: working, images },
			target,
			images.get(change.before!)!,
			images.get(change.after!)!
		);
		if (!plan || plan.emptyBody || plan.writes.length !== edit.frames.length) return;
		// Matching baked mirrors can share the invalidated source guide without a history write.
		for (const { storedBefore } of plan.impact)
			if (storedBefore && !(await available(storedBefore))) return;
		const writes = new Map(plan.writes.map((write) => [write.key as string, write]));
		for (const frame of edit.frames) {
			const write = writes.get(cellKey(edit.anim, frame.dir, frame.cell));
			const [change] = frame.layers;
			if (!write || write.before !== change.before || write.after !== change.after) return;
		}

		const after = {
			...working,
			rig: { ...rig, baseHash: i > 0 ? steps[i - 1].before : rig.baseHash },
			items: working.items.map((item) =>
				item === snapshot ? { ...snapshot, frameEdits: history.slice(0, index + 1) } : item
			)
		};
		replayed = carryBodyFitting(working, after, plan.impact, edit.id, replayed);
		for (const { dir, cell, layers } of edit.frames) cells[edit.anim][dir]![cell] = layers[0].after;
	}

	// Array order is incidental. Each item/cell must have exactly the last scope replay left there.
	const normalized = (fitting: BodyFitting) => ({
		...fitting,
		guideDenials: [...fitting.guideDenials].sort((a, b) => a.key.localeCompare(b.key)),
		carried: fitting.carried
			.map(({ reviews: _reviews, ...entry }) => ({
				...entry,
				pending: [...entry.pending].sort((a, b) => a.key.localeCompare(b.key))
			}))
			.sort((a, b) => a.itemId.localeCompare(b.itemId))
	});
	if (
		replayed &&
		stableStringify(normalized(replayed)) === stableStringify(normalized(value)) &&
		(await verifyBodyFittingReviews({ manifest, images }, value, verified))
	)
		return value;
}
