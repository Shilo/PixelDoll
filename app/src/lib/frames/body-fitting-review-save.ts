import { stableStringify } from '../image/hash.ts';
import { decodePng } from '../image/png.ts';
import {
	editIdleCharacter,
	get,
	getBlob,
	IdleCharacterWorkError,
	withoutCharacters
} from '../store/db.ts';
import { supportedFormat, type Project } from '../store/manifest.ts';
import type { StoredProject } from '../store/project.ts';
import { copyMissingArtwork } from '../store/workspace-mode.ts';
import { planBodyFittingConfirmation, type ExactFittingReceipt } from './body-fit-record.ts';
import type { BodySaveChange } from './body-save.ts';

export type BodyFittingReviewSaveResult =
	| {
			readonly status: 'applied';
			readonly receipt: ExactFittingReceipt;
			readonly change: BodySaveChange;
	  }
	| { readonly status: 'already-applied'; readonly receipt: ExactFittingReceipt }
	| { readonly status: 'unavailable' | 'stale-binding' | 'active-work' }
	| { readonly status: 'conflict'; readonly cause?: unknown };

class FittingArtworkChanged extends Error {}

type ReviewSavePreparation =
	| { readonly status: 'ready'; readonly publish: () => Promise<BodyFittingReviewSaveResult> }
	| { readonly status: 'stale-binding' };

function hasRetainedWork(record: StoredProject, records: unknown[]) {
	const ids = new Set([record.id]);
	return (
		Object.keys(record.moveReviews ?? {}).length > 0 ||
		Object.keys(record.stateGenerations ?? {}).length > 0 ||
		Object.keys(record.appearanceEdits ?? {}).length > 0 ||
		records.some((entry) => withoutCharacters(entry, ids))
	);
}

/** Bind approval to the original art and one displayed cell of the project under review. */
export async function prepareBodyFittingReviewSave(
	baseline: StoredProject,
	images: Project['images'],
	previewReceipt: ExactFittingReceipt
): Promise<ReviewSavePreparation> {
	const { id, manifest, bodyFitting } = baseline;
	if (!id.startsWith('rig-') || !supportedFormat(manifest?.format) || !bodyFitting)
		return { status: 'stale-binding' };
	const { itemId, key, revisionId } = previewReceipt;
	const address = { itemId, key, revisionId };
	const approved = await planBodyFittingConfirmation({ manifest, images }, bodyFitting, address);
	const receiptStamp = stableStringify(previewReceipt);
	if (!approved || stableStringify(approved.receipt) !== receiptStamp)
		return { status: 'stale-binding' };
	const artworkStamp = stableStringify(approved.requiredImages);

	return {
		status: 'ready',
		async publish() {
			for (let attempt = 0; attempt < 3; attempt++) {
				const current = await get<StoredProject>('projects', id);
				if (!current || !supportedFormat(current.manifest?.format) || !current.bodyFitting)
					return { status: 'stale-binding' };
				const version = stableStringify(current);
				const storedImages: Project['images'] = new Map();
				for (const hash of approved.requiredImages) {
					if (copyMissingArtwork.has(hash)) return { status: 'conflict' };
					// Bypass the decoded cache so a missing or damaged stored PNG fails Save.
					const blob = await getBlob(hash.slice(7));
					if (!(blob instanceof Blob)) return { status: 'conflict' };
					try {
						storedImages.set(hash, await decodePng(blob));
					} catch (cause) {
						return { status: 'conflict', cause };
					}
				}

				const fitting = current.bodyFitting;
				const prior = fitting.carried
					.filter(({ itemId }) => itemId === address.itemId)
					.flatMap(({ reviews }) => reviews?.filter(({ key }) => key === address.key) ?? []);
				const [existing] = prior;
				if (existing && (prior.length !== 1 || stableStringify(existing) !== receiptStamp))
					return { status: 'conflict' };

				// On retry, revalidate the identical receipt using the same planner as a new approval.
				const inputs = existing
					? {
							...fitting,
							carried: fitting.carried.map((carry) =>
								carry.itemId === address.itemId
									? { ...carry, reviews: carry.reviews?.filter((review) => review !== existing) }
									: carry
							)
						}
					: fitting;
				const verified = await planBodyFittingConfirmation(
					{ manifest: current.manifest, images: storedImages },
					inputs,
					address
				);
				if (
					!verified ||
					stableStringify(verified.receipt) !== receiptStamp ||
					stableStringify(verified.requiredImages) !== artworkStamp
				)
					return { status: 'conflict' };

				let raced = false;
				let result: BodyFittingReviewSaveResult = { status: 'stale-binding' };
				try {
					await editIdleCharacter(
						id,
						'calibrate',
						(projects, records) => {
							const live = records.find((record) => record?.id === id) as StoredProject | undefined;
							if (!live) return false;
							if (stableStringify(live) !== version) {
								raced = true;
								return false;
							}
							if (hasRetainedWork(live, records)) {
								result = { status: 'active-work' };
								return false;
							}
							if (existing) {
								result = { status: 'already-applied', receipt: verified.receipt };
								return false;
							}
							const next = {
								...live,
								bodyFitting: verified.bodyFitting,
								savedAt: new Date().toISOString()
							};
							projects.put(next, id);
							result = {
								status: 'applied',
								receipt: verified.receipt,
								change: { before: live, after: next, blobs: new Map() }
							};
						},
						undefined,
						false,
						undefined,
						{
							keys: approved.requiredImages.map((hash) => hash.slice(7)),
							missing: () => new FittingArtworkChanged()
						}
					);
				} catch (error) {
					if (error instanceof IdleCharacterWorkError) return { status: 'active-work' };
					if (error instanceof FittingArtworkChanged) return { status: 'conflict' };
					throw error;
				}
				if (!raced) return result;
			}
			return { status: 'conflict' };
		}
	};
}
