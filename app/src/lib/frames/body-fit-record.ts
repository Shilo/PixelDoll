import { hidesOf } from '../compose/compose.ts';
import { stableStringify } from '../image/hash.ts';
import type { Sha256 } from '../rig/rig.ts';
import type { CellKey, Item, Manifest } from '../store/manifest.ts';
import type { BodyEditPlan } from './body-edit.ts';

interface FittingScope {
	key: CellKey;
	revisionId: string;
	beforeBody: Sha256 | null;
	afterBody: Sha256;
}

interface CarriedFit {
	itemId: string;
	baseHash: Sha256;
	artwork: string;
	pending: FittingScope[];
}

/** Accepted editor data, kept outside the engine manifest. */
export interface BodyFitting {
	version: 1;
	revisionId: string;
	body: string;
	carried: CarriedFit[];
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
		carries.push({
			itemId: item.id,
			baseHash: item.baseHash,
			artwork,
			pending: [...pending.values()]
		});
	}
	return { version: 1, revisionId, body: bodyBinding(after), carried: carries };
}
