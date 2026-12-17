import { hidesOf } from '../compose/compose.ts';
import { stableStringify } from '../image/hash.ts';
import type { DirectionName, RigAnimation, Sha256 } from '../rig/rig.ts';
import type { CellKey, Item, Manifest, Project } from '../store/manifest.ts';
import type { BodyEditPlan } from './body-edit.ts';
import type { BodyFittingAppend } from './body-fitting-append.ts';
import {
	fittingEvidence,
	verifyFittingEvidence,
	type ExactFittingReceipt,
	type FittingScope
} from './body-fit-evidence.ts';

export type { ExactFittingReceipt, FittingScope } from './body-fit-evidence.ts';

interface CarriedFit {
	itemId: string;
	baseHash: Sha256;
	artwork: string;
	/** Replay derives these scopes even after a reviewer confirms one. */
	pending: FittingScope[];
	reviews?: ExactFittingReceipt[];
}

interface BodyGuideDenial {
	key: CellKey;
	poseSource: CellKey;
	revisionId: string;
	bodySource: CellKey;
	sourceBody: Sha256;
	/** Native displayed artwork, or null when the displayed cell is a virtual mirror. */
	displayedBody: Sha256 | null;
}

/** Accepted editor data, kept outside the engine manifest. */
export interface BodyFitting {
	version: 1;
	revisionId: string;
	body: string;
	carried: CarriedFit[];
	guideDenials: BodyGuideDenial[];
	/** In publication order, between raster revisions sharing the same history. */
	appends?: readonly BodyFittingAppend[];
	/** The body revision that began this evidence; earlier body history is the state it started from. Absent: all of it. */
	start?: string;
}

type BodyFrame = BodyEditPlan['impact'][number];

/** Match publication and replay, including the source-dependent guide on a matching baked mirror. */
export function bodyGuideImpact(
	move: RigAnimation | undefined,
	frame: BodyFrame,
	editedDirection: DirectionName
) {
	const [clip, facing, index] = frame.key.split('/') as [string, DirectionName, string];
	const poseFacing = move?.sources?.[facing] ? facing : (frame.mirrorOf ?? facing);
	const rasterChanged = frame.before !== frame.after;
	const poseSource: CellKey | undefined =
		rasterChanged || poseFacing === editedDirection
			? `${clip}/${poseFacing}/${Number(index)}`
			: undefined;
	return { facing, poseFacing, rasterChanged, poseSource };
}

/**
 * Check the addressed guide, including a mirror's explicit fallback to its source. Publication
 * and archive replay verify the artwork bindings. A live artwork change does not, by itself,
 * restore trust in a previously denied guide.
 */
export function isBodyGuideInvalidated(
	manifest: Manifest,
	fitting: BodyFitting | undefined,
	key: CellKey,
	guide: 'skeleton' | 'pose',
	source?: CellKey
): boolean {
	if (!fitting?.guideDenials?.length) return false;
	const [clip, facing, index] = key.split('/');
	const mirror = manifest.rig.directions.find(({ id }) => id === facing)?.mirrorOf;
	const fallback = mirror ? `${clip}/${mirror}/${index}` : undefined;
	return fitting.guideDenials.some(
		(denial) =>
			(denial.key === key || (source === fallback && denial.key === source)) &&
			(guide === 'skeleton' || !source || denial.poseSource === source)
	);
}

function bodyBinding({ rig, items }: Manifest) {
	const body = items.find(({ id }) => id === rig.baseItem);
	const layer = body?.layers.find(({ id }) => id === 'main');
	return stableStringify({
		itemId: rig.baseItem,
		baseHash: rig.baseHash,
		head: body?.frameEdits?.at(-1)?.id,
		cell: rig.cell,
		pivot: rig.pivot,
		directions: rig.directions.map(({ id, mirrorOf }) => ({ id, mirrorOf })),
		layer: layer && { id: layer.id, cell: layer.cell, pivot: layer.pivot }
	});
}

function gearBinding(manifest: Manifest, item: Item) {
	return stableStringify({
		slot: item.slot,
		mirror: item.mirror,
		hides: hidesOf(manifest, item),
		tucks: manifest.slots.find(({ id }) => id === item.slot)?.clips,
		coverage: item.coverage?.slice().sort(),
		cuts: item.baseCut,
		layers: item.layers.map(({ id, cell, pivot, role, cells }) => ({
			id,
			cell,
			pivot,
			role,
			cells
		}))
	});
}

/** Return the single current proof for this exact accepted body and equipment artwork. */
export function boundCarriedFit(manifest: Manifest, fitting: BodyFitting, item: Item) {
	if (item.slot === 'body' || item.status !== 'accepted' || item.variantOf || fitting.version !== 1)
		return;
	const entries = fitting.carried.filter(({ itemId }) => itemId === item.id);
	const [entry] = entries;
	if (
		entries.length !== 1 ||
		!entry ||
		entry.baseHash !== item.baseHash ||
		entry.artwork !== gearBinding(manifest, item) ||
		fitting.body !== bodyBinding(manifest) ||
		fitting.revisionId !==
			manifest.items.find(({ id }) => id === manifest.rig.baseItem)?.frameEdits?.at(-1)?.id
	)
		return;
	return entry;
}

function matchesScope(review: ExactFittingReceipt, item: Item, scope: FittingScope) {
	return (
		review.kind === 'exact-compatible' &&
		typeof review.binding === 'string' &&
		review.itemId === item.id &&
		review.key === scope.key &&
		review.revisionId === scope.revisionId &&
		review.beforeBody === scope.beforeBody &&
		review.afterBody === scope.afterBody
	);
}

/** Current replay scopes lacking a receipt bound to the exact displayed inputs. */
export function unresolvedFittingScopes(
	manifest: Manifest,
	fitting: BodyFitting,
	item: Item
): FittingScope[] {
	const entry = boundCarriedFit(manifest, fitting, item);
	if (!entry)
		return fitting.carried
			.filter(({ itemId }) => itemId === item.id)
			.flatMap(({ pending }) => pending);
	if (!entry.reviews?.length) return entry.pending;
	const reviews = new Map<CellKey, ExactFittingReceipt | undefined>();
	for (const review of entry.reviews)
		reviews.set(review.key, reviews.has(review.key) ? undefined : review);
	const coverage = new Set(item.coverage);
	return entry.pending.filter((scope) => {
		const review = reviews.get(scope.key);
		return (
			!review ||
			!matchesScope(review, item, scope) ||
			fittingEvidence(manifest, item, scope, coverage)?.binding !== review.binding
		);
	});
}

/** Prepare a receipt from original decoded images for one reviewed display address. The writer
 * must atomically recheck the accepted fitting snapshot, addressed manifest inputs and continued
 * availability of the verified content-addressed images before publishing the updated record. */
export async function planBodyFittingConfirmation(
	{ manifest, images }: Project,
	fitting: BodyFitting,
	{ itemId, key, revisionId }: Pick<ExactFittingReceipt, 'itemId' | 'key' | 'revisionId'>
) {
	const item = manifest.items.find(({ id }) => id === itemId);
	if (!item) return;
	const entry = boundCarriedFit(manifest, fitting, item);
	const [scope, duplicate] = entry?.pending.filter((candidate) => candidate.key === key) ?? [];
	if (
		!entry ||
		!scope ||
		duplicate ||
		scope.revisionId !== revisionId ||
		entry.reviews?.some((r) => r.key === key)
	)
		return;
	const evidence = fittingEvidence(manifest, item, scope, new Set(item.coverage));
	if (
		!evidence ||
		!(await verifyFittingEvidence(images, scope, evidence, {
			verified: new Set(),
			displayed: new Map()
		}))
	)
		return;
	const receipt: ExactFittingReceipt = {
		...scope,
		kind: 'exact-compatible',
		itemId,
		binding: evidence.binding
	};
	return {
		receipt,
		requiredImages: [...new Set(evidence.images.map(({ hash }) => hash))],
		bodyFitting: {
			...fitting,
			carried: fitting.carried.map((carry) =>
				carry === entry ? { ...entry, reviews: [...(entry.reviews ?? []), receipt] } : carry
			)
		}
	};
}

/** Check archived receipts against already replay-validated scopes and original image bytes. */
export async function verifyBodyFittingReviews(
	{ manifest, images }: Project,
	fitting: BodyFitting,
	verified: Set<Sha256>
) {
	const verification = { verified, displayed: new Map<string, Sha256 | null>() };
	for (const entry of fitting.carried) {
		if (!entry.reviews?.length) continue;
		const item = manifest.items.find(({ id }) => id === entry.itemId);
		if (!item) return false;
		const scopes = new Map(entry.pending.map((scope) => [scope.key, scope]));
		const coverage = new Set(item.coverage);
		for (const review of entry.reviews) {
			const scope = scopes.get(review.key);
			if (!scope || !matchesScope(review, item, scope)) return false;
			const evidence = fittingEvidence(manifest, item, scope, coverage);
			if (
				!evidence ||
				review.binding !== evidence.binding ||
				!(await verifyFittingEvidence(images, scope, evidence, verification))
			)
				return false;
		}
	}
	return true;
}

/** Carry accepted fitting through an already verified pure append at its raster head. */
export function carryBodyFittingAppend(
	before: Manifest,
	after: Manifest,
	previous: BodyFitting,
	operation: BodyFittingAppend
): BodyFitting | undefined {
	if (
		previous.body !== bodyBinding(before) ||
		previous.revisionId !== operation.rasterHead ||
		before.rig.baseHash !== operation.before.baseHash ||
		after.rig.baseHash !== operation.after.baseHash
	)
		return;
	const carried: CarriedFit[] = [];
	const remapped = new Set(operation.gearRemaps);
	for (const entry of previous.carried) {
		const item = after.items.find(({ id }) => id === entry.itemId);
		if (!item || gearBinding(after, item) !== entry.artwork) return;
		if (item.baseHash === entry.baseHash) {
			carried.push(entry);
			continue;
		}
		if (
			!remapped.has(item.id) ||
			entry.baseHash !== operation.before.baseHash ||
			item.baseHash !== operation.after.baseHash
		)
			return;
		// A remap can follow a raster edit that restored a previous base hash. Keep the
		// receipt only when its display evidence agrees at the original item hash.
		const reviews: ExactFittingReceipt[] = [];
		const coverage = new Set(item.coverage);
		const original = { ...item, baseHash: entry.baseHash };
		for (const review of entry.reviews ?? []) {
			const scope = entry.pending.find(({ key }) => key === review.key);
			if (
				!scope ||
				!matchesScope(review, item, scope) ||
				fittingEvidence(after, original, scope, coverage)?.binding !== review.binding
			)
				return;
			const evidence = fittingEvidence(after, item, scope, coverage);
			if (!evidence) return;
			reviews.push({ ...review, binding: evidence.binding });
		}
		carried.push({ ...entry, baseHash: item.baseHash, ...(reviews.length && { reviews }) });
	}
	return {
		...previous,
		body: bodyBinding(after),
		carried,
		appends: [...(previous.appends ?? []), operation]
	};
}

/** Carry original fit proof forward, including items with no contribution on this edit's cells. */
export function carryBodyFitting(
	before: Manifest,
	after: Manifest,
	impact: BodyEditPlan['impact'],
	revisionId: string,
	previous?: BodyFitting
): BodyFitting {
	if (previous && previous.body !== bodyBinding(before))
		throw new Error('The saved body fitting no longer matches the current body.');
	if (previous?.revisionId === revisionId) throw new Error('Expected a new body fitting revision.');

	const current = new Map(previous?.carried.map((entry) => [entry.itemId, entry]));
	const carries: CarriedFit[] = [];
	for (const item of before.items) {
		if (item.id === before.rig.baseItem || item.status !== 'accepted' || item.variantOf) continue;
		const carried = current.get(item.id);
		if (item.baseHash !== before.rig.baseHash && !carried) continue;
		const artwork = gearBinding(before, item);
		if (carried && (carried.baseHash !== item.baseHash || carried.artwork !== artwork))
			throw new Error('Equipment artwork changed since its body fitting was recorded.');

		const pending = new Map(carried?.pending.map((scope) => [scope.key, scope]));
		for (const frame of impact) {
			const fit = frame.fitting.find(({ itemId }) => itemId === item.id);
			if (!fit) continue;
			// Incomplete coverage does not imply the cell has no compositing effect.
			if (
				fit.impact === 'missing' &&
				!pending.has(frame.key) &&
				!fit.layers.some(({ hash }) => !!hash) &&
				!fit.cut.before?.length &&
				!hidesOf(before, item).length &&
				!before.slots.find(({ id }) => id === item.slot)?.clips?.length
			)
				continue;
			pending.set(frame.key, {
				key: frame.key,
				revisionId,
				beforeBody: frame.before,
				afterBody: frame.after
			});
		}
		const reviews = carried?.reviews?.filter(
			({ key, revisionId: reviewedRevision }) => pending.get(key)?.revisionId === reviewedRevision
		);
		carries.push({
			itemId: item.id,
			baseHash: item.baseHash,
			artwork,
			pending: [...pending.values()],
			...(reviews?.length && { reviews })
		});
	}
	const guideDenials = new Map(previous?.guideDenials?.map((entry) => [entry.key, entry]));
	const [source] = impact;
	if (source) {
		const [clip, direction] = source.key.split('/') as [string, DirectionName];
		const move = before.rig.animations.find(({ id }) => id === clip);
		for (const frame of impact) {
			const { poseSource } = bodyGuideImpact(move, frame, direction);
			if (!poseSource) continue;
			guideDenials.set(frame.key, {
				key: frame.key,
				poseSource,
				revisionId,
				bodySource: source.key,
				sourceBody: source.after,
				displayedBody: frame.storedBefore === undefined ? null : frame.after
			});
		}
	}
	return {
		version: 1,
		revisionId,
		body: bodyBinding(after),
		carried: carries,
		guideDenials: [...guideDenials.values()],
		...(previous?.appends && { appends: previous.appends }),
		...(previous
			? previous.start !== undefined && { start: previous.start }
			: { start: revisionId })
	};
}

/** Carry only evidence that still agrees with the edited equipment. The caller must replay
 * the body history against the new gear before storing this proposal.
 */
export function rebindCarriedArtwork(
	before: Manifest,
	after: Manifest,
	fitting: BodyFitting,
	edited: ReadonlySet<string>
): BodyFitting {
	if (!fitting.carried.some(({ itemId }) => edited.has(itemId))) return fitting;
	const oldItems = new Map(before.items.map((item) => [item.id, item]));
	const newItems = new Map(after.items.map((item) => [item.id, item]));
	return {
		...fitting,
		carried: fitting.carried.map((entry) => {
			if (!edited.has(entry.itemId)) return entry;
			const previous = oldItems.get(entry.itemId);
			const next = newItems.get(entry.itemId);
			if (!previous || !next || boundCarriedFit(before, fitting, previous) !== entry)
				throw new Error('The edited equipment no longer matches its recorded fitting.');
			const scopes = new Map(entry.pending.map((scope) => [scope.key, scope]));
			const coverage = new Set(next.coverage);
			const reviews = entry.reviews?.filter((review) => {
				const scope = scopes.get(review.key);
				return (
					scope &&
					matchesScope(review, next, scope) &&
					fittingEvidence(after, next, scope, coverage)?.binding === review.binding
				);
			});
			const { reviews: _reviews, ...prior } = entry;
			return {
				...prior,
				artwork: gearBinding(after, next),
				...(reviews?.length && { reviews })
			};
		})
	};
}
