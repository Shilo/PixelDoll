import { composeCell } from '../compose/compose.ts';
import type {
	CellKey,
	DirectionName,
	Manifest,
	Preset,
	Project,
	Sha256
} from '../store/manifest.ts';
import { boundCarriedFit, unresolvedFittingScopes, type BodyFitting } from './body-fit-record.ts';
import type { UnresolvedBodyFitting } from './body-revision.ts';

/** Prepare the compositor's view for immutable project, outfit and fitting inputs. */
export function prepareBodyFitting(
	project: Project,
	items: Preset['items'],
	fitting: BodyFitting | undefined
): (key: CellKey) => { project: Project; items: Preset['items'] } {
	const unchanged = { project, items };
	if (!fitting?.carried.length) return () => unchanged;

	const { manifest } = project;
	const carriedIds = new Set(fitting.carried.map(({ itemId }) => itemId));
	const pending = new Map<CellKey, string[]>();
	let selection = items;
	const projected = manifest.items.map((item) => {
		if (
			item.slot === 'body' ||
			item.status !== 'accepted' ||
			item.variantOf ||
			items[item.slot] !== item.id ||
			!carriedIds.has(item.id)
		)
			return item;
		const fit = boundCarriedFit(manifest, fitting, item);
		if (!fit) {
			if (selection === items) selection = { ...items };
			delete selection[item.slot];
			return item;
		}
		for (const { key } of unresolvedFittingScopes(manifest, fitting, item)) {
			const slots = pending.get(key) ?? [];
			slots.push(item.slot);
			pending.set(key, slots);
		}
		// Keep layer identity for owner-local recolors.
		return item.baseHash === manifest.rig.baseHash
			? item
			: { ...item, baseHash: manifest.rig.baseHash };
	});
	const compatibleProject = projected.some((item, index) => item !== manifest.items[index])
		? { ...project, manifest: { ...manifest, items: projected } }
		: project;
	const compatible = { project: compatibleProject, items: selection };
	const cells = new Map(
		[...pending].map(([key, slots]) => {
			const visible = { ...selection };
			for (const slot of slots) delete visible[slot];
			return [key, { project: compatibleProject, items: visible }] as const;
		})
	);
	return (key) => cells.get(key) ?? compatible;
}

/** Project the accepted outfit for one displayed cell before canonical visibility and masks. */
export function projectBodyFitting(
	project: Project,
	items: Preset['items'],
	fitting: BodyFitting | undefined,
	key: CellKey
) {
	return prepareBodyFitting(project, items, fitting)(key);
}

function needsFittingReview(
	manifest: Manifest,
	fitting: readonly UnresolvedBodyFitting[],
	key?: CellKey
) {
	const ids = new Set(
		fitting
			.filter((entry) => entry.priorFit === 'review' && (key === undefined || key === entry.key))
			.map(({ itemId }) => itemId)
	);
	// The staged body already has a new baseHash. priorFit records compatibility before the edit.
	return manifest.items.filter(
		(item) =>
			item.slot !== 'body' && item.status === 'accepted' && !item.variantOf && ids.has(item.id)
	);
}

/** Pass this selection to the compositor so the omitted gear contributes no hides, tuck or cuts. */
export function fittingSelectionForCell(
	manifest: Manifest,
	items: Preset['items'],
	fitting: readonly UnresolvedBodyFitting[],
	key: CellKey
): Preset['items'] {
	let selection = items;
	for (const { id, slot } of needsFittingReview(manifest, fitting, key)) {
		if (items[slot] !== id) continue;
		if (selection === items) selection = { ...items };
		delete selection[slot];
	}
	return selection;
}

/** Compose a single pre-publication body edit using its reviewed baseline fitting and proposed pixels. */
export function composeFittingPreview(
	project: Project,
	baselineBody: Sha256,
	items: Preset['items'],
	fitting: readonly UnresolvedBodyFitting[],
	clip: string,
	direction: DirectionName,
	cell: number
) {
	const selected = fittingSelectionForCell(
		project.manifest,
		items,
		fitting,
		`${clip}/${direction}/${cell}`
	);
	const { manifest } = project;
	// Use the reviewed compatibility for gear still in the selection. Keep this projection local to
	// composeCell so it cannot become the accepted body identity or a generation input.
	const preview = {
		...project,
		manifest: { ...manifest, rig: { ...manifest.rig, baseHash: baselineBody } }
	};
	return composeCell(preview, selected, clip, direction, cell);
}

/** Whole-item exclusions to disclose in engine export review. Keep the accepted project for recovery. */
export function fittingExportExclusions(
	manifest: Manifest,
	fitting: readonly UnresolvedBodyFitting[]
): string[] {
	return needsFittingReview(manifest, fitting).map(({ id }) => id);
}
