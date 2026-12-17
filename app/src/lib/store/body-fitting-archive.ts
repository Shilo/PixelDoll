import { layerFrame } from '../compose/compose.ts';
import { validFrameEdits } from '../dress/item-palette.ts';
import { planBodyEdit } from '../frames/body-edit.ts';
import { fittingArtworkHash as hash, verifiedFittingImage } from '../frames/body-fit-evidence.ts';
import {
	boundCarriedFit,
	carryBodyFitting,
	carryBodyFittingAppend,
	verifyBodyFittingReviews,
	type BodyFitting
} from '../frames/body-fit-record.ts';
import {
	matchesBodyFittingAppend,
	reverseBodyFittingAppend,
	scopeBodyFittingAppend,
	type BodyFittingAppend
} from '../frames/body-fitting-append.ts';
import { holds } from '../frames/history.ts';
import { stableStringify } from '../image/hash.ts';
import {
	baseHashOf,
	ANCHORS,
	cellKey,
	DEFAULT_MOVE,
	matchesStanding,
	storedCellHashes,
	validAnimationId
} from '../rig/rig.ts';
import type { ItemFrameEdit, Manifest, Project, Sha256 } from './manifest.ts';

const object = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === 'object' && !Array.isArray(value);
const boundedText = (value: unknown, limit: number): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= limit;

const MAX_ARTWORK_BINDING = 16 * 1024 * 1024;
const MAX_PENDING_SCOPES = 100_000;
const MAX_REPLAY_CELLS = 4_000_000;

function appendShape(value: unknown): value is BodyFittingAppend {
	const scope = (input: unknown) =>
		object(input) &&
		Object.keys(input).length === 2 &&
		hash(input.baseHash) &&
		hash(input.scopeHash);
	return (
		object(value) &&
		Object.keys(value).length === 8 &&
		boundedText(value.clip, 256) &&
		validAnimationId(value.clip) &&
		boundedText(value.rasterHead, 100) &&
		Array.isArray(value.gearRemaps) &&
		value.gearRemaps.length <= 500 &&
		value.gearRemaps.every((id: unknown) => boundedText(id, 256)) &&
		Array.isArray(value.createdAnchorTracks) &&
		value.createdAnchorTracks.length <= ANCHORS.length &&
		value.createdAnchorTracks.every((id) => ANCHORS.includes(id)) &&
		typeof value.createdAnchors === 'boolean' &&
		typeof value.provenanceStart === 'number' &&
		Number.isSafeInteger(value.provenanceStart) &&
		value.provenanceStart >= 0 &&
		scope(value.before) &&
		scope(value.after)
	);
}

function fittingShape(value: unknown): value is BodyFitting {
	if (
		!object(value) ||
		Object.keys(value).length !==
			5 + Number(Object.hasOwn(value, 'appends')) + Number(Object.hasOwn(value, 'start')) ||
		(Object.hasOwn(value, 'start') && !boundedText(value.start, 100)) ||
		value.version !== 1 ||
		!boundedText(value.revisionId, 100) ||
		!boundedText(value.body, 8192) ||
		!Array.isArray(value.carried) ||
		value.carried.length > 500 ||
		!Array.isArray(value.guideDenials) ||
		value.guideDenials.length > MAX_PENDING_SCOPES ||
		(Object.hasOwn(value, 'appends') &&
			(!Array.isArray(value.appends) ||
				!value.appends.length ||
				value.appends.length > 1000 ||
				!value.appends.every(appendShape)))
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
export function validateBodyFitting(
	value: unknown,
	project: Project
): Promise<BodyFitting | undefined> {
	return replayBodyFitting(value, project);
}

/** Verify the full source first, then keep only the evidence for the exported items. */
export function scopeBodyFitting(
	value: unknown,
	source: Project,
	retained: ReadonlySet<string>
): Promise<BodyFitting | undefined> {
	return replayBodyFitting(value, source, retained);
}

async function replayBodyFitting(
	value: unknown,
	{ manifest, images }: Project,
	retained?: ReadonlySet<string>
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

	const cellsPerRevision =
		rig.animations.reduce((count, clip) => count + clip.cells, 0) * rig.directions.length;
	if (cellsPerRevision > MAX_REPLAY_CELLS) return;
	let hashes = storedCellHashes(rig, layer.cells);
	if ((await baseHashOf(rig, hashes)) !== rig.baseHash) return;
	let cells = structuredClone(layer.cells);
	let snapshot = { ...body, layers: body.layers.map((l) => (l === layer ? { ...l, cells } : l)) };
	let working = { ...manifest, items: items.map((item) => (item === body ? snapshot : item)) };
	const useSnapshot = (next: Manifest, copyBody = false) => {
		working = next;
		snapshot = working.items.find(({ id }) => id === rig.baseItem)!;
		cells = snapshot.layers.find(({ id }) => id === 'main')!.cells!;
		if (copyBody) {
			// The following raster replay mutates the working cells and frame history.
			cells = structuredClone(cells);
			const copy = { ...snapshot, layers: [{ ...snapshot.layers[0], cells }] };
			working = {
				...working,
				items: working.items.map((item) => (item === snapshot ? copy : item))
			};
			snapshot = copy;
		}
	};
	const size = layerFrame(rig, layer);
	const verified = new Set<Sha256>();
	const available = async (ref: Sha256 | null) =>
		ref === null || !!(await verifiedFittingImage(images, ref, size, verified));

	// A sparse rig can have many logical cells and a long history despite a small ZIP.
	let replayCells = 0;
	type Step =
		| { operation: BodyFittingAppend; after: Manifest }
		| {
				edit: ItemFrameEdit;
				source: ItemFrameEdit['frames'][number];
				index: number;
				after: Sha256;
		  };
	const steps: Step[] = [];
	let started = value.start === undefined;
	const appends = value.appends ?? [];
	let appendIndex = appends.length - 1;
	for (let i = history.length - 1; i >= 0; i--) {
		const edit = history[i];
		while (appends[appendIndex]?.rasterHead === edit.id) {
			if ((replayCells += cellsPerRevision) > MAX_REPLAY_CELLS) return;
			const operation = appends[appendIndex--];
			snapshot.frameEdits = history.slice(0, i + 1);
			const before = await reverseBodyFittingAppend(working, operation);
			if (!before) return;
			for (const row of Object.values(cells[operation.clip]))
				for (const ref of row ?? []) if (!(await available(ref))) return;
			steps.push({ operation, after: working });
			useSnapshot(before);
			hashes = storedCellHashes(working.rig, cells);
		}
		const source = bodySource(working, edit);
		if (!source || !edit.frames.every((frame) => holds(working, snapshot, edit.anim, frame)))
			return;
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

		steps.push({ edit, source, index: i, after: working.rig.baseHash });
		const before = await baseHashOf(working.rig, hashes);
		working.rig = { ...working.rig, baseHash: before };
		snapshot.baseHash = before;
		// Body history before the evidence began is the state it started from, whatever made it.
		if (edit.id === value.start) {
			started = true;
			break;
		}
	}
	if (!steps.length || appendIndex >= 0) return;
	if (!started) return;

	let replayed: BodyFitting | undefined;
	const scopes = new Map<BodyFittingAppend, { before: Manifest; after: Manifest }>();
	for (const step of steps.reverse()) {
		if ('operation' in step) {
			const { operation, after } = step;
			if (!replayed || !(await matchesBodyFittingAppend(working, after, operation))) return;
			replayed = carryBodyFittingAppend(working, after, replayed, operation);
			if (!replayed) return;
			const narrowed = !!retained && operation.gearRemaps.some((id) => !retained.has(id));
			if (narrowed) scopes.set(operation, { before: working, after });
			useSnapshot(after, narrowed);
			continue;
		}
		const { edit, source, index } = step;
		const change = source.layers[0];
		snapshot.frameEdits = history.slice(0, index);
		const target = { clip: edit.anim, direction: source.dir, cell: source.cell };
		let plan;
		try {
			plan = await planBodyEdit(
				{ manifest: working, images },
				target,
				images.get(change.before!)!,
				images.get(change.after!)!
			);
		} catch {
			return;
		}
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
			rig: { ...working.rig, baseHash: step.after },
			items: working.items.map((item) =>
				item === snapshot
					? { ...snapshot, baseHash: step.after, frameEdits: history.slice(0, index + 1) }
					: item
			)
		};
		try {
			replayed = carryBodyFitting(working, after, plan.impact, edit.id, replayed);
		} catch {
			return;
		}
		for (const { dir, cell, layers } of edit.frames) cells[edit.anim][dir]![cell] = layers[0].after;
		useSnapshot(after);
	}

	// Array order is incidental. Each item/cell must have exactly the last scope replay left there.
	// Evidence recorded without its start covers the whole history, so replay began where it did.
	const normalized = ({ start, ...fitting }: BodyFitting) => ({
		...fitting,
		...(value.start !== undefined && { start }),
		guideDenials: [...fitting.guideDenials].sort((a, b) => a.key.localeCompare(b.key)),
		carried: fitting.carried
			.map(({ reviews: _reviews, ...entry }) => ({
				...entry,
				pending: [...entry.pending].sort((a, b) => a.key.localeCompare(b.key))
			}))
			.sort((a, b) => a.itemId.localeCompare(b.itemId))
	});
	if (
		!replayed ||
		stableStringify(normalized(replayed)) !== stableStringify(normalized(value)) ||
		!(await verifyBodyFittingReviews({ manifest, images }, value, verified))
	)
		return;
	if (!retained) return value;

	const scoped = { ...value, carried: value.carried.filter(({ itemId }) => retained.has(itemId)) };
	if (!scopes.size) return scoped;
	const scopedAppends: BodyFittingAppend[] = [];
	for (const operation of appends) {
		const snapshots = scopes.get(operation);
		scopedAppends.push(
			snapshots
				? await scopeBodyFittingAppend(snapshots.before, snapshots.after, operation, retained)
				: operation
		);
	}
	return { ...scoped, appends: scopedAppends };
}
