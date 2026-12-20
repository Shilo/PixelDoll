// Free wardrobe sharing: another saved character's item can be previewed on the open character, then kept as an ordinary
// free copy (exact, re-fit or worn as drawn) or refused when only a new item could make it fit. Nothing here generates,
// repairs or edits an item, so no call can spend PixelLab credits.
import { ready } from './activity.ts';
import {
	AgentError,
	checkAbort,
	noOpenCharacter,
	pageAfter,
	type Json,
	type ToolHandler
} from './contract.ts';
import type { SharedItem } from '../../lib/equipment/shared.ts';
import {
	doc,
	isDemo,
	openingProjectId,
	shared,
	sharedPreviews,
	store,
	addShared,
	previewShared,
	refreshShared
} from '../state.svelte.ts';
import { sha256, stableStringify } from '../../lib/image/hash.ts';
import { sharedItemsHidden } from '../wardrobeVisibility.svelte.ts';

/** The default and largest page: list responses stay small enough for an agent's context. */
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 30;

/** Deterministic, opaque identity of one listed candidate: the saved source state and the artwork it offers here. A new
 *  save, item artwork, fit or coverage gets a new id, so a stale id can never preview or keep different artwork, even when
 *  the source and item ids are unchanged. */
export function sharedCandidateId(entry: SharedItem) {
	return sha256(
		stableStringify({
			sourceId: entry.sourceId,
			savedAt: entry.savedAt,
			item: entry.item,
			variants: entry.variants,
			fit: entry.fit,
			notes: entry.notes ?? null,
			cells: entry.cells
		})
	).then((hash) => `rev:${hash}`);
}

/** The item as the Studio lists it: identity, fit and the warnings that fit carries. */
function candidateSummary(entry: SharedItem, activeId: string | undefined, candidateId: string) {
	return {
		candidateId,
		item: { id: entry.item.id, name: entry.item.name, slot: entry.item.slot },
		source: { id: entry.sourceId, name: entry.sourceName },
		fit: entry.fit,
		cells: entry.cells.length,
		approximate: entry.fit === 'unfitted',
		needsCheck: entry.fit !== 'copy',
		previewing: activeId === candidateId,
		...(entry.notes?.length ? { notes: entry.notes as unknown as Json } : {})
	};
}

/** The revision of each slot's active preview, so a page's candidates compare against two hashes, not one per item. */
async function activePreviewIds() {
	const entries = Object.entries(sharedPreviews.slots);
	return new Map(
		await Promise.all(
			entries.map(async ([slot, { entry }]) => [slot, await sharedCandidateId(entry)] as const)
		)
	);
}

/** A character whose Studio state these tools may change. `guard` must name it, so a person who opened another character
 *  meanwhile never sees the agent's preview or copy land there. */
function editing(guard: unknown): string {
	const id = doc.id;
	if (!id || !store.project) throw noOpenCharacter();
	if (guard !== id || openingProjectId())
		throw new AgentError(
			`"${String(guard)}" is not the open character ("${id}"). Call open_character first, so the user sees what changes.`,
			'invalid'
		);
	return id;
}

/** The open character, for reading only. A given id must still name it: the shared list is built for the open character.
 */
function reading(guard: unknown): string {
	const id = doc.id;
	if (!id || !store.project) throw noOpenCharacter();
	if (guard !== undefined && guard !== id)
		throw new AgentError(
			`"${String(guard)}" is not the open character ("${id}"). Call open_character first.`,
			'invalid'
		);
	return id;
}

/** Freshly listed candidates of the open character, or a refusal when the wardrobe could not be read. A refresh keeps the
 *  candidate identity and fit current; nothing about it is stored. */
async function candidates(characterId: string, signal: AbortSignal): Promise<SharedItem[]> {
	const items = await refreshShared();
	checkAbort(signal);
	if (doc.id !== characterId || openingProjectId())
		throw new AgentError(
			'The open character changed. Call open_character and list again.',
			'invalid'
		);
	if (!items)
		throw new AgentError(
			'PixelDoll could not read items from the other saved characters. Try again.',
			'failed'
		);
	return items;
}

/** One listed candidate, by the exact opaque revision `list_shared_items` returned. */
async function exactCandidate(
	candidateId: string,
	characterId: string,
	signal: AbortSignal
): Promise<SharedItem> {
	const listed = await candidates(characterId, signal);
	let entry: SharedItem | undefined;
	for (const candidate of listed)
		if ((await sharedCandidateId(candidate)) === candidateId) {
			entry = candidate;
			break;
		}
	if (!entry)
		throw new AgentError(
			`No shared item "${candidateId}". Call list_shared_items for the current candidates.`,
			'not_found'
		);
	if (entry.fit === 'remake')
		throw new AgentError(
			`"${entry.item.name}" has no free fit on this character: it would need a new item, and this tool never generates. Use the Studio's new-item flow instead.`,
			'unsupported'
		);
	return entry;
}

/** The open character must be editable: the demo is a bundled fixture, and keeping an item there would quietly make and
 *  open a copy instead of acting on the guarded character. */
function editable(characterId: string) {
	if (isDemo())
		throw new AgentError(
			'The demo cannot be changed. Call copy_demo_character, open the copy, then list and preview shared items there.',
			'needs_user'
		);
	return characterId;
}

const ids = (value: unknown, key: string) => {
	if (typeof value !== 'string' || !value)
		throw new AgentError(`input.${key} must be a candidate id from list_shared_items.`);
	return value;
};

/** A bounded page size. The schema enforces the same bounds; a direct caller gets the same clear refusal. */
function pageLimit(args: Record<string, unknown>) {
	const limit = args.limit ?? DEFAULT_LIMIT;
	if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT)
		throw new AgentError(`input.limit must be a whole number from 1 to ${MAX_LIMIT}.`);
	return limit;
}

export const sharedWardrobeTools: Record<string, ToolHandler> = {
	/** Another saved character's items that can come to the open character without generating anything: an exact copy, a
	 *  free re-fit, or the item worn as drawn. Each is one candidate with the source character and its fit warnings. */
	async list_shared_items(args, signal) {
		if (args.source !== undefined) {
			const { pixelLabArtworkTools } = await import('./pixelLabTools.ts');
			return pixelLabArtworkTools.list(args, signal);
		}
		await ready(signal);
		const characterId = reading(args.characterId);
		const limit = pageLimit(args);
		const slot = typeof args.slot === 'string' ? args.slot : undefined;
		if (slot !== undefined && !store.project!.manifest.slots.some((s) => s.id === slot))
			throw new AgentError(
				`No equipment slot "${String(slot)}". Call inspect_character for this character's categories.`,
				'not_found'
			);
		const listed = await candidates(characterId, signal);
		// Items that would need a new one are not free candidates: they stay out of the list, but are counted so an agent
		// knows the library has more gear than this free workflow can offer.
		const compatible = listed.filter((entry) => entry.fit !== 'remake');
		const offered =
			slot === undefined ? compatible : compatible.filter((entry) => entry.item.slot === slot);
		const { page, nextCursor } = pageAfter(
			offered,
			({ sourceId, item }) => `${sourceId}/${item.id}`,
			args.cursor,
			limit,
			'shared item list'
		);
		const active = await activePreviewIds();
		const candidatesPage = await Promise.all(
			page.map(async (entry) => {
				const candidateId = await sharedCandidateId(entry);
				return candidateSummary(entry, active.get(entry.item.slot), candidateId);
			})
		);
		checkAbort(signal);
		return {
			data: {
				characterId,
				candidates: candidatesPage,
				total: offered.length,
				limit,
				nextCursor,
				unavailable: listed.length - compatible.length,
				previews: Array.from(active, ([slot, candidateId]) => ({ slot, candidateId }))
			}
		};
	},
	/** Show exactly one listed candidate on the open character in the Studio, without adding or saving it. The preview is
	 *  the reviewed candidate that keep_shared_item then adopts. */
	async preview_shared_item(args, signal) {
		await ready(signal);
		const characterId = editable(editing(args.characterId));
		const candidateId = ids(args.candidateId, 'candidateId');
		const entry = await exactCandidate(candidateId, characterId, signal);
		if (shared.adding)
			throw new AgentError('Another shared item is being kept. Try again shortly.', 'busy');
		if (sharedItemsHidden(characterId))
			throw new AgentError(
				'Shared items are hidden in this character’s wardrobe. Show them in the Studio, then preview again.',
				'needs_user'
			);
		await previewShared(entry);
		checkAbort(signal);
		if (doc.id !== characterId || openingProjectId())
			throw new AgentError(
				'The open character changed. Call open_character and preview again.',
				'invalid'
			);
		const active = sharedPreviews.slots[entry.item.slot];
		if (!active || (await sharedCandidateId(active.entry)) !== candidateId)
			throw new AgentError(
				`The preview of "${entry.item.name}" did not apply. Call preview_shared_item again.`,
				'failed'
			);
		return {
			data: {
				characterId,
				...candidateSummary(entry, candidateId, candidateId),
				previewOnly: true
			}
		};
	},
	/** Keep the exact candidate the Studio is previewing as a free, ordinary item of the open character. The preview must
	 *  still be that candidate, and the free fit must still exist; nothing is generated and no other candidate is adopted.
	 *  A re-fit or worn-as-drawn approximation must be acknowledged as such, so it is never accepted silently. */
	async keep_shared_item(args, signal) {
		if (args.source !== undefined) {
			const { pixelLabArtworkTools } = await import('./pixelLabTools.ts');
			return pixelLabArtworkTools.keep(args, signal);
		}
		if (args.name !== undefined || args.slot !== undefined || args.direction !== undefined)
			throw new AgentError(
				'Name, slot and direction are only used with a PixelLab artwork source.'
			);
		await ready(signal);
		const characterId = editable(editing(args.characterId));
		const candidateId = ids(args.candidateId, 'candidateId');
		const entry = await exactCandidate(candidateId, characterId, signal);
		if (shared.adding)
			throw new AgentError('Another shared item is being kept. Try again shortly.', 'busy');
		const preview = sharedPreviews.slots[entry.item.slot];
		if (!preview || (await sharedCandidateId(preview.entry)) !== candidateId)
			throw new AgentError(
				`"${entry.item.name}" is not the previewed candidate. Call preview_shared_item for it, review the result, then keep the same candidate.`,
				'invalid'
			);
		if ((entry.fit === 'refit' || entry.fit === 'unfitted') && args.acknowledgeFit !== entry.fit)
			throw new AgentError(
				entry.fit === 'unfitted'
					? `"${entry.item.name}" is worn as drawn, so it only approximates this character's moves. Review it with render_frames, then keep it again with acknowledgeFit "unfitted".`
					: `"${entry.item.name}" is a re-fit, so its pixels were placed for this body rather than drawn for it. Review it with render_frames, then keep it again with acknowledgeFit "refit".`,
				'needs_user'
			);
		const assertPreview = () => {
			checkAbort(signal);
			if (
				doc.id !== characterId ||
				openingProjectId() ||
				sharedPreviews.slots[entry.item.slot] !== preview
			)
				throw new AgentError('The character or preview changed. Preview the item again.', 'busy');
		};
		const item = await addShared(entry, assertPreview);
		if (!item)
			throw new AgentError(
				`PixelDoll could not keep "${entry.item.name}". Its free fit may have changed; list and preview it again.`,
				'failed'
			);
		return {
			data: {
				characterId,
				candidateId,
				item: { id: item.id, name: item.name, slot: item.slot },
				source: { id: entry.sourceId, name: entry.sourceName },
				fit: entry.fit,
				kept: true
			}
		};
	}
};
