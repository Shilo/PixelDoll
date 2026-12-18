import type { StoredProject } from './project.ts';

export type ShopBatch = NonNullable<StoredProject['itemVariations']>[string];

export const shopCandidateKey = (batchId: string, index: number) =>
	`draft_${batchId.replaceAll('-', '')}_${index}`;

export const stringList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((entry) => typeof entry === 'string');

export function shopCandidateIndex(batch: ShopBatch, id: string): number {
	const index = Number(id.split('_').at(-1));
	return Number.isInteger(index) &&
		index >= 0 &&
		index < batch.plan.count &&
		shopCandidateKey(batch.id, index) === id
		? index
		: -1;
}

export function validShopBatch(
	batch: ShopBatch | undefined,
	id: string,
	projectId: string
): batch is ShopBatch {
	if (
		!batch ||
		batch.id !== id ||
		!batch.receiptId ||
		typeof batch.receiptId !== 'string' ||
		batch.plan?.rigId !== projectId ||
		!Number.isSafeInteger(batch.plan.count) ||
		batch.plan.count < 1 ||
		!batch.plan.spec ||
		typeof batch.plan.spec.slot !== 'string' ||
		batch.input?.slot !== batch.plan.spec.slot ||
		batch.input.count !== batch.plan.count ||
		!stringList(batch.accepted) ||
		(batch.discarded !== undefined && !stringList(batch.discarded)) ||
		(batch.acceptedArt !== undefined && !stringList(batch.acceptedArt)) ||
		(batch.discardedArt !== undefined && !stringList(batch.discardedArt)) ||
		!batch.finishes ||
		typeof batch.finishes !== 'object' ||
		Array.isArray(batch.finishes)
	)
		return false;
	const removed = [...batch.accepted, ...(batch.discarded ?? [])];
	return (
		(batch.sentFinishes === undefined ||
			(stringList(batch.sentFinishes) &&
				batch.sentFinishes.every((candidate) => shopCandidateIndex(batch, candidate) >= 0))) &&
		removed.length === new Set(removed).size &&
		removed.every((candidate) => shopCandidateIndex(batch, candidate) >= 0) &&
		Object.entries(batch.finishes).every(([candidate, finish]) => {
			const index = shopCandidateIndex(batch, candidate);
			const draft = finish?.draft;
			return (
				index >= 0 &&
				!removed.includes(candidate) &&
				draft?.spec?.id === candidate &&
				draft.rigId === projectId &&
				draft.variation?.index === index &&
				draft.variation.plan?.rigId === projectId &&
				Array.isArray(draft.calls) &&
				draft.calls[0]?.recId === batch.receiptId &&
				draft.calls.every(
					(call) =>
						call &&
						(call.recId === undefined || typeof call.recId === 'string') &&
						stringList(call.old)
				)
			);
		})
	);
}

export function retargetShopBatches(
	record: Pick<StoredProject, 'itemVariations'>,
	rigId: string
): void {
	for (const batch of Object.values(record.itemVariations ?? {})) {
		batch.plan.rigId = rigId;
		for (const { draft } of Object.values(batch.finishes)) {
			draft.rigId = rigId;
			if (draft.variation) draft.variation.plan.rigId = rigId;
		}
	}
}

export function shopDirectionSource(
	from: Pick<StoredProject, 'manifest' | 'skeletons' | 'bodyFitting'>
) {
	return structuredClone({
		manifest: {
			...from.manifest,
			items: from.manifest.items.filter(({ id }) => id === from.manifest.rig.baseItem),
			presets: []
		},
		skeletons: from.skeletons,
		...(from.bodyFitting?.guideDenials.length && { bodyFitting: from.bodyFitting })
	});
}

/** Keep the pose a paid preview was built against when changing its character's directions. */
export function retainShopDirectionSource(
	batches: StoredProject['itemVariations'],
	from: Pick<StoredProject, 'manifest' | 'skeletons' | 'bodyFitting'>
): void {
	for (const batch of Object.values(batches ?? {}))
		batch.directionSource ??= shopDirectionSource(from);
}

/** Whether saving `after` left looks on the body of `before`: they may no longer line up, and cannot be finished. */
export const leftLooksBehind = (before: StoredProject, after: StoredProject) =>
	Object.entries(after.itemVariations ?? {}).some(
		([id, { directionSource }]) => directionSource && !before.itemVariations?.[id]?.directionSource
	);
