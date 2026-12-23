// pose_equipment with stowed true: the paid drawing of a held item's stowed look (Studio: Sheathed look), as the item
// details' Add and Redraw buttons order it. Studio's own offer prices it and Studio's own run draws and saves it
// (stowOffer.ts, stowLook.svelte.ts); this only binds them to a paid receipt.
import { stowStale } from '../../../lib/compose/stow.ts';
import { sha256, stableStringify } from '../../../lib/image/hash.ts';
import type { JobRec } from '../../../lib/pixellab/queue.ts';
import { LocalizedError, message } from '../../../lib/message.ts';
import type { Item, Manifest, Provenance } from '../../../lib/store/manifest.ts';
import type { StoredProject } from '../../../lib/store/project.ts';
import type { StowRun } from '../../../lib/store/stow-runs.ts';
import { doc, openingProjectId, store } from '../../state.svelte.ts';
import {
	discardStowedLook,
	runStowedLook,
	saveUnsavedStowedLook,
	stowBusy,
	StowBusyError,
	stowKept
} from '../../stowLook.svelte.ts';
import { stowOffer, stowVersion } from '../../stowOffer.ts';
import { notSentByChoice } from '../../problemSummary.ts';
import {
	AgentError,
	checkAbort,
	notOpenCharacter,
	type Json,
	type ToolHandler
} from '../contract.ts';
import { jobError } from '../jobError.ts';
import { stowReachView, stowStop } from '../stowFacts.ts';
import { heldItem, STOW_CALL } from '../stowWords.ts';
import type { Outcome } from './ledger.ts';
import { confirmIrreversible } from './approval.ts';
import { changed, characterTarget, text, type Planned } from './plans.ts';

type Args = Record<string, unknown>;

const SEE = `See it with render_frames stowed true.`;

/** The call that saves a kept look and can buy nothing: with the look gone, a price above the cap is refused. */
const SAVE_FREE = `${STOW_CALL}, the same itemId and maxGenerations 0 saves it at no charge`;
const keptQuote = (run: StowRun, version: string) =>
	sha256(stableStringify(['kept-stow', run.ticket.scope, version]));
const reasonOf = (error: unknown, unknown = 'PixelDoll could not save it.') =>
	error instanceof LocalizedError || error instanceof AgentError ? error.message : unknown;

/** A start that Studio stopped: what the agent should know, and whether anything was sent. `drawnUnsaved`: this run
 *  drew a look that then failed to save, whatever the error was (a storage error is not a localized one). */
function stopped(error: unknown, drawnUnsaved: boolean) {
	if (drawnUnsaved)
		return new AgentError(
			`The look was drawn and charged but not saved: ${reasonOf(error)} It is kept until it is saved. ${SAVE_FREE}; if the item changed meanwhile, that call returns the choices instead.`,
			'busy'
		);
	if (error instanceof StowBusyError)
		return new AgentError(
			'This stowed look was already being drawn or saved. Nothing was sent or charged. Follow get_activity.',
			'busy'
		);
	if (error instanceof AgentError) return error;
	if (notSentByChoice(error)) return new AgentError(jobError(error)!, 'canceled');
	const key = error instanceof LocalizedError ? error.translation.key : undefined;
	if (key === 'itemPane.stow.errors.nothingDrawn')
		return new AgentError(
			'PixelLab returned no usable stowed look, so nothing was saved. get_activity has its reason and any charge. Tell the user before starting again: that is a new paid request.',
			'unsupported'
		);
	if (key === 'itemPane.stow.errors.unconfirmed')
		return new AgentError(
			'PixelDoll could not confirm this drawing, so nothing was saved and it may have been charged. Check get_activity and tell the user before starting again: that is a new paid request.',
			'unsupported'
		);
	if (key === 'itemPane.stow.errors.unfinished')
		return new AgentError(
			`${reasonOf(error)} PixelDoll is finishing it now at no charge. Read inspect_item before anything else.`,
			'busy'
		);
	// Studio's own checks stopped it before the request.
	if (key === 'itemPane.stow.errors.changed' || key === 'itemPane.stow.errors.characterChanged')
		return new AgentError(`${reasonOf(error)} Nothing was sent or charged.`, 'busy');
	// The request could not be queued, or its result could not be read.
	return new AgentError(
		`The stowed look was not drawn: ${reasonOf(error, 'PixelDoll could not finish it.')} get_activity reports what was sent and charged. Starting again is a new paid request.`,
		'busy'
	);
}

/** Paid art that is not saved yet is never bought again. As Studio's buttons: a look whose item is unchanged is saved free;
 *  one whose item changed since replaces nothing until `keptLook` chooses, bound by `expectedQuote` to the drawing and the
 *  item the choice was shown for. A dry run only says so. */
async function settleKeptLook(
	args: Args,
	kept: StowRun,
	m: Manifest,
	item: Item
): Promise<Record<string, Json>> {
	const shown = stowVersion(m, item),
		conflict = shown !== kept.drawnFrom,
		quote = await keptQuote(kept, shown),
		choice = args.keptLook;
	const choices =
		'keptLook use saves it as one undo step with this quote as expectedQuote. To permanently give it up, use delete_result result stowed_look, characterId, itemId, and this quote as candidateId. Either choice is free.';
	const waiting = {
		unsaved: true,
		...(conflict ? { conflict: true } : {}),
		quote,
		reason: conflict
			? `A look drawn earlier, by an AI app or in Studio, was not saved because the item or its stowed look changed since it was ordered. Ask the user which to keep. ${choices}`
			: `A look drawn earlier, by an AI app or in Studio, was not saved. ${SAVE_FREE} as one undo step; nothing new is drawn. It is kept until it is saved. Only if the user gives it up: ${choices}`
	};
	if (args.dryRun === true || (choice === undefined && conflict)) return waiting;
	if ((choice !== undefined || args.expectedQuote !== undefined) && args.expectedQuote !== quote)
		return { ...waiting, status: 'quote_changed' };
	try {
		const settled = await saveUnsavedStowedLook(kept, choice === 'use' ? shown : undefined);
		if (!settled)
			return {
				unsaved: false,
				reason:
					'The drawn look is no longer waiting to be saved. Nothing was sent or charged. Read inspect_item.'
			};
	} catch (error) {
		if (error instanceof LocalizedError || error instanceof StowBusyError)
			throw new AgentError(
				`Nothing changed: ${error.message} The drawn look is kept, and settling it is free. Check again with dryRun true.`,
				'busy'
			);
		throw error;
	}
	const now = store.project?.manifest.items.find((entry) => entry.id === item.id);
	return {
		saved: true,
		...(now?.stow && stowStale(store.project!.manifest, now) ? { stale: true } : {}),
		reason: `A look drawn earlier, by an AI app or in Studio, had not been saved, so it was saved now as one undo step. Nothing was sent or charged. ${SEE}`
	};
}

/** The permanent decision binds to one already-drawn result, even while confirmation is open. */
export const discardKeptLook: ToolHandler = async (args, signal, _session, clientName) => {
	const { id: characterId } = await characterTarget(args);
	const itemId = text(args.itemId);
	const current = () => {
		const manifest = store.project?.manifest;
		if (openingProjectId() || doc.id !== characterId || !manifest)
			throw notOpenCharacter(characterId);
		const item = manifest.items.find((entry) => entry.id === itemId);
		const run = stowKept(characterId, itemId);
		if (!item || !run || stowBusy(characterId, itemId))
			throw new AgentError(
				'This drawing is no longer waiting to be discarded. Read inspect_item.',
				'busy'
			);
		return { item, run, version: stowVersion(manifest, item) };
	};
	const { item, run, version } = current();
	if ((await keptQuote(run, version)) !== args.candidateId)
		throw new AgentError(
			'Read pose_equipment with stowed and dryRun to get the current quote.',
			'busy'
		);
	checkAbort(signal);
	await confirmIrreversible(
		message('recentlyDeleted.deleteForeverNamed', {
			name: message('itemPane.stow.purchase', { name: item.name })
		}),
		clientName,
		signal
	);
	checkAbort(signal);
	const latest = current();
	if (latest.run.ticket.scope !== run.ticket.scope || latest.version !== version) throw changed();
	let discarded: boolean;
	try {
		discarded = await discardStowedLook(run);
	} catch (error) {
		if (error instanceof StowBusyError)
			throw new AgentError(
				'The drawing is being saved or discarded in another tab. Check get_activity before asking again.',
				'busy'
			);
		throw error;
	}
	if (!discarded)
		throw new AgentError(
			'This drawing is no longer waiting to be discarded. Read inspect_item.',
			'busy'
		);
	return { data: { discarded: true, characterId, itemId, generations: 0 } };
};

/** Draws the stowed look of a held item of the open character: one request draws the item for every facing. */
export async function stowPlan(args: Args): Promise<Planned> {
	if (args.keptLook !== undefined && args.keptLook !== 'use')
		throw new AgentError(
			'To permanently discard a kept drawing, use delete_result result stowed_look.'
		);
	const { id: characterId } = await characterTarget(args);
	// Studio draws and saves a stowed look on the open character only.
	if (openingProjectId()) throw changed();
	const project = store.project;
	if (doc.id !== characterId || !project) throw notOpenCharacter(characterId);
	const m = project.manifest;
	for (const key of ['itemIds', 'moveId', 'directions', 'afterReview'])
		if (args[key] !== undefined)
			throw new AgentError(
				`stowed draws one item's stowed look: give itemId, and omit ${key}. Only fix redraw applies.`
			);
	if (args.fix !== undefined && args.fix !== 'redraw')
		throw new AgentError(
			'A stowed look has no repair. Fix a view with edit_frame_pixels layer stow (free), or draw the whole look again with fix redraw (paid).'
		);
	const itemId = text(args.itemId);
	const item = m.items.find(
		(entry) => entry.id === itemId && !entry.variantOf && entry.id !== m.rig.baseItem
	);
	if (!item || item.status !== 'accepted')
		throw new AgentError(
			`No saved item "${itemId}". Read inspect_character section items; a draft needs accept_draft first.`,
			'not_found'
		);
	if (!heldItem(m, item))
		throw new AgentError(stowStop(message('itemPane.stow.errors.notHeld')), 'unsupported');
	const blocked = (fields: Record<string, Json>) => ({
		blocked: { itemId, generations: 0, ...fields }
	});
	if (stowBusy(characterId, itemId))
		return blocked({
			drawing: true,
			reason:
				'This stowed look is being drawn or saved now. Follow get_activity; nothing new was sent or charged.'
		});
	const kept = stowKept(characterId, itemId);
	if (kept) return blocked(await settleKeptLook(args, kept, m, item));
	if (args.keptLook !== undefined)
		throw new AgentError('No drawn look is waiting to be saved for this item.', 'not_found');
	if (item.keepInHand)
		return blocked({
			keepInHand: true,
			reason:
				'This item stays in the hand while stowed, so a stowed look would not show. Nothing was sent or charged. If the user wants it put away, use edit_item keepInHand false first.'
		});
	const offer = stowOffer(project, itemId);
	if ('error' in offer) throw new AgentError(stowStop(offer.error), 'unsupported');
	const redraw = args.fix === 'redraw';
	const stale = !!item.stow && stowStale(m, item);
	// A saved look is only drawn again on request: a repeated call must not buy it twice, and a new one replaces every
	// view, with any edit made to them.
	if (item.stow && offer.views.drawn.length && !redraw)
		return blocked({
			alreadyDrawn: true,
			drawn: offer.views.drawn,
			...(offer.views.missing.length ? { missing: offer.views.missing } : {}),
			...(stale ? { stale: true } : {}),
			redrawGenerations: offer.gens,
			reason: `This item already has a stowed look${offer.views.missing.length ? ', without art in the missing views' : ''}${stale ? ', drawn from earlier art of the item' : ''}. ${SEE} Add fix redraw only when the user wants the whole look drawn again (paid).`
		});
	const generations = offer.gens;
	const directions = [...offer.views.drawn, ...offer.views.missing];
	const shown = stowVersion(m, item);
	const reach = stowReachView(m, offer.reach);
	return {
		plan: {
			kind: 'stow',
			characterId,
			name: item.name,
			purpose: message('desktop.generationPurpose.stow', {
				character: m.name,
				item: item.name
			}),
			targetId: itemId,
			maximum: generations,
			checks: 0,
			tier: offer.minimumTier,
			price: {
				itemId,
				endpoint: '/edit-image-pro-flash',
				directions,
				generations,
				...(offer.views.drawn.length
					? {
							redraw: true,
							redrawNote:
								'Replaces the whole saved look, with any edits to it. Studio Undo (undo) brings the earlier one back.'
						}
					: {}),
				...(stale ? { stale: true } : {}),
				...reach,
				...(reach.hiddenIn
					? {
							hiddenNote:
								'The look cannot show in hiddenIn (no joint to place it, or no drawn view): the item is hidden there while stowed. Tell the user before buying.'
						}
					: {})
			},
			binding: {
				characterId,
				itemId,
				shown: await sha256(shown),
				directions,
				generations
			},
			async start({ receipt }) {
				const before = stowKept(characterId, itemId);
				// Studio may have drawn, edited or removed a look while this start waited for approval: buying it now would
				// replace art the quote never mentioned.
				const now = store.project?.manifest.items.find((entry) => entry.id === itemId);
				if (
					doc.id === characterId &&
					(before || stowVersion(store.project!.manifest, now) !== shown)
				)
					throw new AgentError(
						'This item or its stowed look changed since the price was shown. Nothing was sent or charged. Read inspect_item, then get a new price.',
						'busy'
					);
				try {
					// Studio checks the item's art and the approved price again before it sends anything.
					await runStowedLook(characterId, itemId, generations, shown, {
						activityScope: receipt.activityId
					});
				} catch (error) {
					const kept = stowKept(characterId, itemId);
					throw stopped(error, !!kept && kept !== before);
				}
			}
		}
	};
}

/** What became of a paid stowed look, from the saved item: saved once its look holds art recorded by this start's
 *  requests. Settled requests without one failed when none finished, were canceled when all were, and stopped when a
 *  finished one was never saved (Studio keeps that look for a free save). Nothing sent at all, once the
 *  start has ended, failed before spending. Undefined while it runs or when a request was lost: the shared rules decide. */
export function stowOutcome(
	record: Pick<StoredProject, 'id' | 'manifest'> | null | undefined,
	itemId: string | undefined,
	jobs: readonly JobRec[],
	running: boolean,
	ended: boolean,
	recorded: (source: Provenance) => boolean
): Outcome | undefined {
	const look = record?.manifest?.items.find((item) => item.id === itemId)?.stow;
	if (look?.provenance.some((source) => !source.replaced && recorded(source))) return 'saved';
	// After a reload Studio itself finishes a drawing sent earlier (recoverStowedLooks).
	if (running || (record && itemId && stowBusy(record.id, itemId))) return undefined;
	if (!jobs.length) return ended ? 'failed' : undefined;
	const settled = ['done', 'failed', 'canceled'];
	if (!jobs.every((job) => settled.includes(job.state))) return undefined;
	if (jobs.every((job) => job.state === 'canceled')) return 'canceled';
	return jobs.some((job) => job.state === 'done') ? 'stopped' : 'failed';
}
