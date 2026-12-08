// Directions: the review and save behind the Directions sheet, shared with AI apps (studio/automation/frameTools.ts) so
// both keep the same per-item fit offers, earlier-directions version and undo step.
import { errorMessage, message } from '../lib/message.ts';
import {
	addStandingDirectionFit,
	configureDirections,
	fitStandingDirection,
	itemsLosingArtwork
} from '../lib/rig/directions.ts';
import { DEFAULT_MOVE, type DirectionName, type RigDirection } from '../lib/rig/rig.ts';
import * as db from '../lib/store/db.ts';
import type { Item, Project } from '../lib/store/manifest.ts';
import { pngBlobs, type StoredProject } from '../lib/store/project.ts';
import { appearanceReviewHold } from './appearanceSource.ts';
import {
	directionEditsBlocked,
	duringCharacterEdit,
	prepareArtworkStep,
	recordArtworkStep,
	refreshCharacterDirections,
	toast
} from './state.svelte.ts';

export type DirectionsSource = { rec: StoredProject; project: Project };
type Fit = NonNullable<Awaited<ReturnType<typeof fitStandingDirection>>>;
/** A standing view of an item that loses its drawn direction, refitted to a kept one. `preview` is the character with it. */
export type DirectionFitOffer = {
	item: Item;
	from: DirectionName;
	to: DirectionName;
	fit: Fit;
	preview: Project;
};

const removedOf = (record: StoredProject, retained: RigDirection[]) =>
	record.manifest.rig.directions.flatMap(({ id }) =>
		retained.some((view) => view.id === id) ? [] : [id]
	);

/** Directions that were drawn and become mirrors. */
const replacedOf = (record: StoredProject, retained: RigDirection[]) =>
	record.manifest.rig.directions.flatMap(({ id, mirrorOf }) =>
		!mirrorOf && retained.some((view) => view.id === id && view.mirrorOf) ? [id] : []
	);

/** A change that only removes directions, keeping every other one as it is. */
export const removesOnly = (record: StoredProject, retained: RigDirection[]) =>
	removedOf(record, retained).length > 0 &&
	retained.every(({ id, mirrorOf }) =>
		record.manifest.rig.directions.some((view) => view.id === id && view.mirrorOf === mirrorOf)
	);

/** Each item that loses its standing artwork, refitted from a removed direction to a kept one with none of its own. */
export async function directionFitOffers(
	{ rec: record, project }: DirectionsSource,
	retained: RigDirection[]
): Promise<DirectionFitOffer[]> {
	const { record: next, newImages } = await configureDirections(record, retained, project.images);
	const target = { manifest: next.manifest, images: new Map([...project.images, ...newImages]) };
	const found: DirectionFitOffer[] = [];
	for (const item of itemsLosingArtwork(project, retained)) {
		const kept = next.manifest.items.find(({ id }) => id === item.id)!;
		for (const from of removedOf(record, retained)) {
			for (const view of retained) {
				const authored = view.mirrorOf ?? view.id;
				if (
					kept.layers.some((layer) =>
						[authored, view.id].some((direction) =>
							Object.hasOwn(layer.cells?.[DEFAULT_MOVE] ?? {}, direction)
						)
					)
				)
					continue;
				const fit = await fitStandingDirection(project, item, from, target, view);
				if (!fit) continue;
				const fitted = structuredClone(kept);
				addStandingDirectionFit(fitted, fit);
				found.push({
					item,
					from,
					to: view.id,
					fit,
					preview: {
						manifest: {
							...target.manifest,
							items: target.manifest.items.map((entry) => (entry.id === item.id ? fitted : entry))
						},
						images: new Map([...target.images, ...fit.images])
					}
				});
			}
		}
	}
	return found;
}

/** Save the reviewed directions with the chosen fits as one undo step onto the version the review read, keeping the
 *  earlier directions for download when items lose drawn artwork. A failure before saving throws; once saved, a refresh
 *  problem is only a notice. */
export async function saveDirections(
	id: string,
	{ rec: record, project }: DirectionsSource,
	retained: RigDirection[],
	fits: readonly DirectionFitOffer[]
) {
	if (Object.keys(record.appearanceEdits ?? {}).length) throw appearanceReviewHold();
	const { record: next, newImages } = await configureDirections(record, retained, project.images);
	const removed = removedOf(record, retained);
	if (
		(removed.length || replacedOf(record, retained).length) &&
		record.manifest.items.some(({ slot }) => slot !== 'body')
	)
		(next.directionVersions ??= []).push({
			manifest: structuredClone(record.manifest),
			skeletons: structuredClone(record.skeletons),
			standingRevisions: structuredClone(record.standingRevisions),
			savedAt: new Date().toISOString()
		});
	for (const { item, fit } of fits) {
		const saved = next.manifest.items.find(({ id }) => id === item.id)!;
		addStandingDirectionFit(saved, fit);
		for (const [hash, img] of fit.images) newImages.set(hash, img);
	}
	const blobs = await pngBlobs(newImages);
	const reason = directionEditsBlocked(id);
	if (reason) throw reason;
	next.savedAt = new Date().toISOString();
	const step = await prepareArtworkStep(
		{
			projectId: id,
			label: message('history.changeDirections'),
			before: record,
			after: next,
			action: 'change directions for'
		},
		blobs
	);
	const changedOwner = directionEditsBlocked(id);
	if (changedOwner) throw changedOwner;
	await duringCharacterEdit(() =>
		db.saveIdleCharacter(record, next, blobs, 'change directions for')
	);
	recordArtworkStep(id, step);
	try {
		// Without a step, the notice that it was saved but cannot be undone stays unless a reload is needed.
		if (await refreshCharacterDirections(id)) {
			if (step)
				toast(
					removesOnly(record, retained)
						? message('directionsSheet.removed', { count: removed.length })
						: message('directionsSheet.saved')
				);
		} else
			toast(message('directionsSheet.directionsWereSavedReloadToRefreshThe'), {
				tone: 'warning'
			});
	} catch (failure) {
		toast(
			message('directionsSheet.directionsWereSavedReloadToRefreshThe2', {
				reason: errorMessage(failure)
			}),
			{ tone: 'warning', error: failure }
		);
	}
	return step;
}
