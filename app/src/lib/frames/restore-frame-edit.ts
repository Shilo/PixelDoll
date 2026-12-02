import { stableStringify } from '../image/hash.ts';
import { asLoaded, editIdleCharacter, IdleCharacterWorkError } from '../store/db.ts';
import type { StoredProject } from '../store/project.ts';
import { assertFrameEditPreservesShopDrafts, retainedWork } from './body-save.ts';

/** Reverse the whole saved edit under the same work guard as forward publication. */
export async function restoreFrameEdit(
	expected: StoredProject,
	replacement: StoredProject,
	blobs: Map<string, Blob>
): Promise<'applied' | 'conflict' | 'active-work'> {
	const { id } = expected;
	if (replacement.id !== id) return 'conflict';
	const version = stableStringify(asLoaded(expected));
	let result: 'applied' | 'conflict' | 'active-work' = 'conflict';
	try {
		await editIdleCharacter(
			id,
			'calibrate',
			(projects, records) => {
				const live = asLoaded(
					records.find((record) => record?.id === id) as StoredProject | undefined
				);
				if (!live || stableStringify(live) !== version) return false;
				assertFrameEditPreservesShopDrafts(live, replacement);
				if (retainedWork(live, records)) {
					result = 'active-work';
					return false;
				}
				projects.put(replacement, id);
				result = 'applied';
			},
			blobs
		);
	} catch (error) {
		if (error instanceof IdleCharacterWorkError) return 'active-work';
		throw error;
	}
	return result;
}
