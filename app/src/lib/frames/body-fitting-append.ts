import { sha256, stableStringify } from '../image/hash.ts';
import { ANCHORS, baseHashOf, DEFAULT_MOVE, storedCellHashes, validateRig } from '../rig/rig.ts';
import {
	supportedFormat,
	type DirectionName,
	type Item,
	type Layer,
	type Manifest,
	type RigAnimation,
	type Sha256
} from '../store/manifest.ts';
import { fittingArtworkHash as hash } from './body-fit-evidence.ts';

type Anchor = (typeof ANCHORS)[number];
type Scope = { readonly baseHash: Sha256; readonly scopeHash: Sha256 };

interface AppendDelta {
	readonly clip: string;
	readonly rasterHead: string | null;
	/** Exactly the non-body items whose old baseHash equaled the old rig's baseHash. */
	readonly gearRemaps: readonly string[];
	readonly provenanceStart: number;
	readonly createdAnchorTracks: readonly Anchor[];
	readonly createdAnchors: boolean;
}

export interface BodyFittingAppend extends AppendDelta {
	/** Body topology, art and the historical gear bindings at each side of the append. */
	readonly before: Scope;
	readonly after: Scope;
}

interface VerifiedAppend {
	readonly operation: BodyFittingAppend;
	/** Synchronous compare-and-swap guard over the manifest snapshots verified before publication. */
	matches(before: Manifest, after: Manifest): boolean;
}

function nativeBody(manifest: Manifest) {
	const { rig, items } = manifest;
	const body = items.find(({ id }) => id === rig.baseItem);
	const [layer] = body?.layers ?? [];
	if (
		body?.slot === 'body' &&
		body.status === 'accepted' &&
		!body.variantOf &&
		body.layers.length === 1 &&
		layer?.id === 'main' &&
		layer.cells &&
		body.baseHash === rig.baseHash
	)
		return { body, cells: layer.cells };
}

function scopeOf(
	{ rig, items }: Manifest,
	{ body, cells }: NonNullable<ReturnType<typeof nativeBody>>,
	delta: AppendDelta
) {
	const remapped = new Set(delta.gearRemaps);
	const [{ id, cell, pivot, role }] = body.layers;
	return stableStringify({
		delta,
		rig: {
			baseHash: rig.baseHash,
			cell: rig.cell,
			pivot: rig.pivot,
			pad: rig.pad,
			artOffset: rig.artOffset,
			directions: rig.directions,
			animations: rig.animations.map(({ id, kind, cells, source, sources }) => ({
				id,
				kind,
				cells,
				source,
				sources
			})),
			rest: rig.rest,
			// Editable ZIPs represent gaps in guide tracks with JSON nulls.
			anchors: rig.anchors && JSON.parse(JSON.stringify(rig.anchors))
		},
		body: {
			id: body.id,
			mirror: body.mirror,
			regions: body.regions,
			bareGrays: body.bareGrays,
			baseCut: body.baseCut,
			layer: { id, cell, pivot, role, cells },
			provenance: body.provenance,
			frameEdits: body.frameEdits
		},
		gear: Object.fromEntries(
			items.filter(({ id }) => remapped.has(id)).map(({ id, baseHash }) => [id, baseHash])
		)
	});
}

/** Rebind an already replay-verified append to the items retained in an editable export. */
export async function scopeBodyFittingAppend(
	before: Manifest,
	after: Manifest,
	operation: BodyFittingAppend,
	retained: ReadonlySet<string>
): Promise<BodyFittingAppend> {
	const { before: oldScope, after: newScope, gearRemaps, ...rest } = operation;
	const delta = { ...rest, gearRemaps: gearRemaps.filter((id) => retained.has(id)) };
	const [beforeHash, afterHash] = await Promise.all([
		sha256(scopeOf(before, nativeBody(before)!, delta)),
		sha256(scopeOf(after, nativeBody(after)!, delta))
	]);
	return {
		...delta,
		before: { ...oldScope, scopeHash: `sha256:${beforeHash}` },
		after: { ...newScope, scopeHash: `sha256:${afterHash}` }
	};
}

function validRows(
	clip: RigAnimation,
	rows: NonNullable<Layer['cells']>[string],
	directions: ReadonlySet<DirectionName>
) {
	return Object.entries(rows).every(
		([direction, row]) =>
			directions.has(direction as DirectionName) &&
			Array.isArray(row) &&
			row.length === clip.cells &&
			// Spread visits holes too. A null cell has a different meaning from a missing cell.
			[...row].every((value) => value === null || hash(value))
	);
}

function validNativeRows(rig: Manifest['rig'], cells: NonNullable<Layer['cells']>) {
	const directions = new Set(rig.directions.map(({ id }) => id));
	const clips = new Map(rig.animations.map((entry) => [entry.id, entry]));
	return Object.entries(cells).every(([id, rows]) => {
		const clip = clips.get(id);
		return !!clip && !!rows && validRows(clip, rows, directions);
	});
}

function hasClipItemData(item: Item, clip: string) {
	const scoped = (key: string) => key.startsWith(`${clip}/`);
	return (
		item.layers.some(({ cells, sheets, sourceSheets, actionSheets }) =>
			[cells, sheets, sourceSheets, actionSheets?.lower, actionSheets?.upper].some(
				(rows) => rows && Object.hasOwn(rows, clip)
			)
		) ||
		(item.baseCut && Object.hasOwn(item.baseCut, clip)) ||
		item.coverage?.some(scoped) ||
		item.pending?.some(scoped) ||
		item.standing === clip ||
		(item.anchorCell && scoped(item.anchorCell)) ||
		item.frameEdits?.some((edit) => edit.anim === clip) ||
		item.paletteRepairs?.some((repair) => repair.anim === clip)
	);
}

/** Remove the operation's tail from a fresh snapshot. Exact equality or re-verification is
 * required afterwards, since these instructions alone do not prove the transition.
 */
function withoutAppend(
	after: Manifest,
	{ clip, gearRemaps, provenanceStart, createdAnchorTracks, createdAnchors }: AppendDelta,
	beforeHash: Sha256
) {
	const native = nativeBody(after);
	if (!native || after.rig.animations.at(-1)?.id !== clip) return;
	const { body, cells } = native;
	const previousCells = structuredClone(cells);
	delete previousCells[clip];
	const rig = { ...after.rig, animations: after.rig.animations.slice(0, -1), baseHash: beforeHash };
	if (createdAnchors) delete rig.anchors;
	else if (rig.anchors) {
		rig.anchors = { ...rig.anchors };
		for (const id of ANCHORS) {
			if (createdAnchorTracks.includes(id)) delete rig.anchors[id];
			else if (rig.anchors[id]) {
				const track = { ...rig.anchors[id] };
				delete track[clip];
				rig.anchors[id] = track;
			}
		}
	}
	const remapped = new Set(gearRemaps);
	return {
		...after,
		rig,
		items: after.items.map((item) => {
			if (item === body)
				return {
					...body,
					baseHash: beforeHash,
					provenance: body.provenance.slice(0, provenanceStart),
					layers: [{ ...body.layers[0], cells: previousCells }]
				};
			return remapped.has(item.id) ? { ...item, baseHash: beforeHash } : item;
		})
	};
}

async function verifyTransition(
	before: Manifest,
	after: Manifest,
	historicalRemaps?: readonly string[]
): Promise<BodyFittingAppend | undefined> {
	const prior = nativeBody(before);
	const next = nativeBody(after);
	const oldRig = before.rig;
	const newRig = after.rig;
	const tail = newRig.animations.at(-1);
	if (
		!supportedFormat(before.format) ||
		!prior ||
		!next ||
		!tail ||
		tail.id === DEFAULT_MOVE ||
		tail.id === 'rest' ||
		oldRig.animations.length + 1 !== newRig.animations.length ||
		oldRig.animations.some(({ id }) => id === tail.id) ||
		oldRig.baseHash === newRig.baseHash ||
		validateRig(newRig).length ||
		newRig.animations.some(({ cells }) => !Number.isSafeInteger(cells)) ||
		new Set(after.items.map(({ id }) => id)).size !== after.items.length ||
		next.body.provenance.length < prior.body.provenance.length
	)
		return;

	const { id: clip } = tail;
	const gear = historicalRemaps && new Set(historicalRemaps);
	const appendedRows = next.cells[clip];
	if (
		!appendedRows ||
		!validNativeRows(oldRig, prior.cells) ||
		!validNativeRows(newRig, next.cells) ||
		!Object.values(appendedRows).some((row) => row?.some(hash))
	)
		return;

	const provenanceStart = prior.body.provenance.length;
	const addressesTail = (key: string) => key.startsWith(`${clip}/`);
	const tailAddress = (key: string) => {
		const [id, direction, index] = key.split('/');
		const cell = Number(index);
		return (
			id === clip &&
			key === `${clip}/${direction}/${cell}` &&
			Number.isSafeInteger(cell) &&
			cell >= 0 &&
			hash(appendedRows[direction as DirectionName]?.[cell])
		);
	};
	if (
		prior.body.provenance.some(({ produced }) => produced.some(addressesTail)) ||
		next.body.provenance
			.slice(provenanceStart)
			.some(({ produced }) => !produced.every(tailAddress)) ||
		hasClipItemData(prior.body, clip) ||
		newRig.animations.some(({ id, sources }) =>
			Object.values(sources ?? {}).some((source) =>
				source?.provenance?.some(
					(index) =>
						!Number.isInteger(index) ||
						index < 0 ||
						index >= (id === clip ? next.body.provenance.length : provenanceStart)
				)
			)
		) ||
		(!gear &&
			after.slots.some(({ zOverrides }) => zOverrides?.some(({ anim }) => anim === clip))) ||
		after.items.some(
			(item) => item !== next.body && (!gear || gear.has(item.id)) && hasClipItemData(item, clip)
		)
	)
		return;

	const gearRemaps: string[] = [];
	for (const item of before.items) {
		if (item === prior.body || (gear && !gear.has(item.id))) continue;
		// A preexisting item with the destination hash would silently become current.
		if (item.baseHash === newRig.baseHash) return;
		if (item.baseHash === oldRig.baseHash) gearRemaps.push(item.id);
	}
	gearRemaps.sort();
	const createdAnchorTracks = ANCHORS.filter(
		(id) => newRig.anchors?.[id] !== undefined && oldRig.anchors?.[id] === undefined
	);
	const createdAnchors = newRig.anchors !== undefined && oldRig.anchors === undefined;
	// Removing a newly created container must never discard changes to any earlier clip.
	if (
		Object.entries(newRig.anchors ?? {}).some(([id, track]) => {
			const known = ANCHORS.includes(id as Anchor);
			return (
				!known ||
				(createdAnchorTracks.includes(id as Anchor) &&
					Object.keys(track ?? {}).some((key) => key !== clip))
			);
		})
	)
		return;

	const delta: AppendDelta = {
		clip,
		rasterHead: prior.body.frameEdits?.at(-1)?.id ?? null,
		gearRemaps,
		provenanceStart,
		createdAnchorTracks,
		createdAnchors
	};
	if (gear && gearRemaps.length !== gear.size) return;
	// Reversing assumes each recorded item really was remapped. Otherwise resetting its
	// hash could hide a missing remap or an unrelated gear change.
	const nextItems = new Map(after.items.map((item) => [item.id, item]));
	if (gearRemaps.some((id) => nextItems.get(id)?.baseHash !== newRig.baseHash)) return;
	const beforeBaseHash = oldRig.baseHash;
	const afterBaseHash = newRig.baseHash;
	const reversed = withoutAppend(after, delta, beforeBaseHash);
	if (!reversed) return;
	if (gear) {
		const native = nativeBody(reversed)!;
		if (scopeOf(reversed, native, delta) !== scopeOf(before, prior, delta)) return;
	} else if (stableStringify(reversed) !== stableStringify(before)) return;

	const [oldHash, newHash, beforeHash, afterHash] = await Promise.all([
		baseHashOf(oldRig, storedCellHashes(oldRig, prior.cells)),
		baseHashOf(newRig, storedCellHashes(newRig, next.cells)),
		sha256(scopeOf(before, prior, delta)),
		sha256(scopeOf(after, next, delta))
	]);
	if (oldHash !== beforeBaseHash || newHash !== afterBaseHash) return;
	return {
		...delta,
		before: { baseHash: oldHash, scopeHash: `sha256:${beforeHash}` },
		after: { baseHash: newHash, scopeHash: `sha256:${afterHash}` }
	};
}

/** Verify a pure append for publication. The caller also checks new PNGs and external guides. */
export async function verifyBodyFittingAppend(
	before: Manifest,
	after: Manifest
): Promise<VerifiedAppend | undefined> {
	const beforeScope = stableStringify(before);
	const afterScope = stableStringify(after);
	const operation = await verifyTransition(before, after);
	if (!operation) return;
	return {
		operation,
		matches: (live, candidate) => {
			const liveBody = nativeBody(live);
			const candidateBody = nativeBody(candidate);
			return (
				!!liveBody &&
				!!candidateBody &&
				validNativeRows(live.rig, liveBody.cells) &&
				validNativeRows(candidate.rig, candidateBody.cells) &&
				stableStringify(live) === beforeScope &&
				stableStringify(candidate) === afterScope
			);
		}
	};
}

/** Check both sides of a historical append even when unrelated gear or outfit data has changed. */
export async function matchesBodyFittingAppend(
	before: Manifest,
	after: Manifest,
	operation: BodyFittingAppend
) {
	const verified = await verifyTransition(before, after, operation.gearRemaps);
	return !!verified && stableStringify(verified) === stableStringify(operation);
}

/** Recover the immediately preceding manifest and verify the descriptor against both exact scopes. */
export async function reverseBodyFittingAppend(after: Manifest, operation: BodyFittingAppend) {
	const { provenanceStart } = operation;
	const native = nativeBody(after);
	if (
		!native ||
		!Number.isSafeInteger(provenanceStart) ||
		provenanceStart < 0 ||
		provenanceStart > native.body.provenance.length
	)
		return;
	const prior = withoutAppend(after, operation, operation.before.baseHash);
	if (!prior) return;
	if (await matchesBodyFittingAppend(prior, after, operation)) return prior;
}
