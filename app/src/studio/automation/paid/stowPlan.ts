// pose_equipment with stowed true: the paid drawing of a held item's stowed look (Studio: Sheathed look), as the item details' Add,
// Draw missing views and Redraw buttons order it. Studio's own offer prices it and Studio's own run draws and saves it
// (stowOffer.ts, stowLook.svelte.ts); this only binds them to a paid receipt.
import { stowStale } from '../../../lib/compose/stow.ts';
import { sha256 } from '../../../lib/image/hash.ts';
import type { JobRec } from '../../../lib/pixellab/queue.ts';
import { LocalizedError, message } from '../../../lib/message.ts';
import type { DirectionName, Provenance } from '../../../lib/store/manifest.ts';
import type { StoredProject } from '../../../lib/store/project.ts';
import { doc, openingProjectId, store } from '../../state.svelte.ts';
import {
	runStowedLook,
	saveUnsavedStowedLook,
	stowBusy,
	StowBusyError,
	stowKept,
	stowUnsaved,
	type StowRun
} from '../../stowLook.svelte.ts';
import { stowArtVersion, stowOffer } from '../../stowOffer.ts';
import { AgentError, notOpenCharacter, type Json } from '../contract.ts';
import { stowReachView, stowStop } from '../stowFacts.ts';
import { heldItem, STOW_CALL } from '../stowWords.ts';
import type { Outcome } from './ledger.ts';
import { changed, characterTarget, text, type Planned } from './plans.ts';

type Args = Record<string, unknown>;

const SEE = `See it with render_frames stowed true.`;
const partial = ({ notDrawn, keptEarlier }: Pick<StowRun, 'notDrawn' | 'keptEarlier'>) => ({
	...(notDrawn.length
		? {
				notDrawn,
				notDrawnNote:
					'These views got no art, so the item is hidden there while stowed. Calling again draws only them (paid).'
			}
		: {}),
	...(keptEarlier.length
		? {
				keptEarlier,
				keptEarlierNote: 'These views could not be redrawn. Their earlier art was kept.'
			}
		: {})
});

/** The call that saves a kept look and can buy nothing: with the look gone, a price above the cap is refused. */
const SAVE_FREE = `${STOW_CALL}, the same itemId and maxGenerations 0 saves it at no charge`;
const reasonOf = (error: unknown) =>
	error instanceof LocalizedError || error instanceof AgentError
		? error.message
		: 'PixelDoll could not save it.';

/** A start that Studio stopped: what the agent should know, and whether anything was sent. `drawnUnsaved`: this run
 *  drew a look that then failed to save, whatever the error was (a storage error is not a localized one). */
function stopped(error: unknown, drawnUnsaved: boolean) {
	if (drawnUnsaved)
		return new AgentError(
			`The look was drawn and charged but not saved: ${reasonOf(error)} It is kept until PixelDoll closes. ${SAVE_FREE}.`,
			'busy'
		);
	if (error instanceof StowBusyError)
		return new AgentError(
			'This stowed look was already being drawn or saved. Nothing was sent or charged. Follow get_activity.',
			'busy'
		);
	if (!(error instanceof LocalizedError)) return undefined;
	const key = error.translation.key;
	return new AgentError(
		key === 'itemPane.stow.errors.nothingDrawn'
			? 'PixelLab returned no usable stowed look, so nothing was saved. The requests it finished were charged. Tell the user before starting again: that is a new paid request.'
			: `${error.message} Nothing was sent or charged.`,
		key === 'itemPane.stow.errors.nothingDrawn' ? 'unsupported' : 'busy'
	);
}

/** Draws the stowed look of a held item of the open character: every drawn facing, or only those a saved look lacks. */
export async function stowPlan(args: Args): Promise<Planned> {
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
			'A stowed look has no repair. Fix a view with edit_frame_pixels layer stow (free), or draw every view again with fix redraw (paid).'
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
		throw new AgentError(stowStop(m, message('itemPane.stow.errors.notHeld')), 'unsupported');
	const blocked = (fields: Record<string, Json>) => ({
		blocked: { itemId, generations: 0, ...fields }
	});
	if (stowBusy(characterId, itemId))
		return blocked({
			drawing: true,
			reason:
				'This stowed look is being drawn or saved now. Follow get_activity; nothing new was sent or charged.'
		});
	// Paid art that did not save is never bought again: saving it is free, as Studio's Try saving again. A dry run only
	// says so. Like Studio's button it saves a look drawn from art that changed since: refusing would strand paid art,
	// and the saved look is then flagged stale.
	if (stowUnsaved(characterId, itemId)) {
		if (args.dryRun === true)
			return blocked({
				unsaved: true,
				reason: `A look drawn earlier, by an AI app or in Studio, was not saved. ${SAVE_FREE} as one undo step; nothing new is drawn. It is kept until PixelDoll closes.`
			});
		let run: StowRun | false;
		try {
			run = await saveUnsavedStowedLook(characterId, itemId);
		} catch (error) {
			if (error instanceof LocalizedError)
				throw new AgentError(
					`The drawn look is still not saved: ${error.message} It is kept until PixelDoll closes, and saving it again is free.`,
					'busy'
				);
			throw error;
		}
		if (run) {
			const now = store.project?.manifest.items.find((entry) => entry.id === itemId);
			return blocked({
				saved: true,
				...partial(run),
				...(now?.stow && stowStale(store.project!.manifest, now) ? { stale: true } : {}),
				reason: `A look drawn earlier, by an AI app or in Studio, had not been saved, so it was saved now as one undo step. Nothing was sent or charged. ${SEE}`
			});
		}
	}
	const offer = stowOffer(project, itemId);
	if ('error' in offer) throw new AgentError(stowStop(m, offer.error), 'unsupported');
	const redraw = args.fix === 'redraw';
	const stale = !!item.stow && stowStale(m, item);
	// A saved look with every view drawn is only drawn again on request: a repeated call must not buy it twice.
	if (item.stow && offer.views.drawn.length && !offer.views.missing.length && !redraw)
		return blocked({
			alreadyDrawn: true,
			drawn: offer.views.drawn,
			...(stale ? { stale: true } : {}),
			redrawGenerations: offer.gens,
			reason: `This item already has a stowed look in every view${stale ? ', drawn from earlier art of the item' : ''}. ${SEE} Add fix redraw only when the user wants it drawn again (paid).`
		});
	// Draw missing views, when a saved look lacks some but not all of them; else every view (Add, Redraw).
	const missing = !redraw ? offer.missing : undefined;
	const dirs: DirectionName[] | undefined = missing?.dirs;
	const generations = missing?.gens ?? offer.gens;
	const directions = dirs ?? [...offer.views.drawn, ...offer.views.missing];
	const drawnFrom = stowArtVersion(m, item);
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
					? missing
						? { keeps: offer.views.drawn }
						: {
								redraw: true,
								redrawNote:
									'Replaces the saved look. Studio Undo (undo) brings the earlier one back.'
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
				drawnFrom: await sha256(drawnFrom),
				directions,
				generations
			},
			async start({ receipt, note }) {
				const before = stowKept(characterId, itemId);
				let run: StowRun;
				try {
					// Studio checks the item's art and the approved price again before it sends anything.
					run = await runStowedLook(characterId, itemId, generations, drawnFrom, dirs, {
						activityScope: receipt.activityId
					});
				} catch (error) {
					const kept = stowKept(characterId, itemId);
					throw stopped(error, !!kept && kept !== before) ?? error;
				}
				// A request that could not be queued ends the run with nothing saved: say why, not only "failed".
				if (!run.saved && run.failed !== undefined)
					throw new AgentError(
						`The stowed look was not drawn: ${reasonOf(run.failed)} get_activity reports what was sent and charged. Starting again is a new paid request.`,
						'busy'
					);
				// Views a paid run left without new art belong on its receipt: the item alone does not show a kept one.
				if (run.saved && (run.notDrawn.length || run.keptEarlier.length))
					await note({
						stowViews: {
							...(run.notDrawn.length ? { notDrawn: run.notDrawn } : {}),
							...(run.keptEarlier.length ? { keptEarlier: run.keptEarlier } : {})
						}
					});
			}
		}
	};
}

/** What became of a paid stowed look, from the saved item: saved once its look holds art recorded by this start's
 *  requests. Settled requests without one failed when none finished, were canceled when all were, and stopped when a
 *  finished one was never saved (Studio keeps that look for a free save until it closes). Nothing sent at all, once the
 *  start has ended, failed before spending. Undefined while it runs or when a request was lost: the shared rules decide. */
export function stowOutcome(
	record: Pick<StoredProject, 'manifest'> | null | undefined,
	itemId: string | undefined,
	jobs: readonly JobRec[],
	running: boolean,
	ended: boolean,
	recorded: (source: Provenance) => boolean
): Outcome | undefined {
	const look = record?.manifest?.items.find((item) => item.id === itemId)?.stow;
	if (look?.provenance.some((source) => !source.replaced && recorded(source))) return 'saved';
	if (running) return undefined;
	if (!jobs.length) return ended ? 'failed' : undefined;
	const settled = ['done', 'failed', 'canceled'];
	if (!jobs.every((job) => settled.includes(job.state))) return undefined;
	if (jobs.every((job) => job.state === 'canceled')) return 'canceled';
	return jobs.some((job) => job.state === 'done') ? 'stopped' : 'failed';
}
