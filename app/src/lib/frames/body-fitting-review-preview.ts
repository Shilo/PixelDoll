import { bakedFrame, composeCell } from '../compose/compose.ts';
import type { DirectionName, Project } from '../store/manifest.ts';
import {
	planBodyFittingConfirmation,
	type BodyFitting,
	type ExactFittingReceipt
} from './body-fit-record.ts';
import { projectBodyFitting } from './body-fitting.ts';

/** Compose the original pixels covered by one pending review, in their displayed orientation. */
export async function prepareBodyFittingReviewPreview(
	{ manifest, images }: Project,
	fitting: BodyFitting,
	target: Pick<ExactFittingReceipt, 'itemId' | 'key' | 'revisionId'>
) {
	const approved = await planBodyFittingConfirmation({ manifest, images }, fitting, target);
	if (!approved) return;

	const { receipt } = approved;
	const item = manifest.items.find(({ id }) => id === receipt.itemId);
	if (!item) return;

	// The receipt verifies original pixels. Omit render-only palette images from this view.
	const isolated = {
		manifest: {
			...manifest,
			items: manifest.items.filter(({ id }) => id === manifest.rig.baseItem || id === item.id)
		},
		images
	};
	const preview = projectBodyFitting(
		isolated,
		{ [item.slot]: item.id },
		approved.bodyFitting,
		receipt.key
	);
	if (preview.items[item.slot] !== item.id) return;

	const [clip, direction, index] = receipt.key.split('/') as [string, DirectionName, string];
	const frame = bakedFrame(preview.project.manifest);
	return {
		image: composeCell(preview.project, preview.items, clip, direction, Number(index), frame),
		frame,
		receipt
	};
}
