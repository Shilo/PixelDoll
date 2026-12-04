import { sha256, stableStringify } from '../../lib/image/hash.ts';
import type { Gen } from '../state.svelte.ts';

/** The call records identify the paid artwork. Re-rolling can keep the draft ID and some of those records. */
export async function draftCandidateId(gen: Gen): Promise<string | undefined> {
	const { draft } = gen;
	if (gen.phase !== 'review' || draft.acceptedAt) return;
	const { rigId, activityScope, spec, calls } = draft;
	const hash = await sha256(
		stableStringify({
			rigId,
			activityScope,
			id: spec.id,
			calls: calls.map(({ cells, seed, recId, rerolls }) => ({ cells, seed, recId, rerolls }))
		})
	);
	return hash.slice(0, 16);
}
