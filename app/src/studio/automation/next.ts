// The usual next tools after a result, with the ids to pass, so a small model can follow a workflow without guessing.
// Pure: reads only the tool name, its arguments and its result data.
import type { Json, ToolResult } from './contract.ts';

export interface NextStep {
	tool: string;
	why: string;
	args?: { [key: string]: Json };
}

type Data = { [key: string]: Json };
const isData = (value: unknown): value is Data =>
	!!value && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

export const DIRECTION_WORDS = 'Front is south, back is north, left is west and right is east.';
// A placeholder id would be copied verbatim and collide across paid tools, so the start leaves requestId to the model.
const FRESH_ID =
	'Add requestId: generate a new random UUID v4 for this start only. To recover this same start, repeat that id.';
const SEE_ART =
	'Describe only art you received: imageDelivery.status delivered, or the delivered page when partial.';
const REVIEW_ART =
	'Check imageDelivery.status: review only when delivered (if partial, fetch nextImageIndex first); if omitted, ask the user to look in Studio before deciding.';
/** Paid tools by receipt kind. */
const PAID_BY_KIND: Record<string, string> = {
	character: 'create_character',
	setup: 'setup_character_rig',
	item: 'create_item',
	move: 'add_move',
	equipment: 'pose_equipment',
	variation: 'create_item_variations',
	variationFinish: 'finish_item_variation'
};
/** What a public receipt cannot supply for a new dry run of its kind: the original request's other inputs. */
const RETRY_NEEDS: Record<string, string> = {
	character: 'the same details (and name or directions, if used) as before',
	item: 'the same slot and prompt as before',
	equipment: 'the same itemId as before',
	move: 'the same action or prompt (and any options) as before',
	variation: 'the same slot and prompt as before',
	variationFinish: 'the same batchId and candidateId as before'
};
const PAID = new Set(Object.values(PAID_BY_KIND));
const MAX_STEPS = 4;

function show(characterId: string | undefined, extra: Data = {}): NextStep {
	return {
		tool: 'render_frames',
		why: `See the result as a PNG (free, read-only). Omit move for the standing pose, or the first move when there is none. ${DIRECTION_WORDS} ${SEE_ART}`,
		args: { ...(characterId ? { characterId } : {}), ...extra }
	};
}

function exportStep(characterId: string): NextStep {
	return {
		tool: 'export_character',
		why: 'Export per-layer spritesheets for a game engine. Use delivery folder when listed, or picker. Only delivery "verified" is complete; for "started", tell the user to check their downloads.',
		args: { characterId, engine: 'godot' }
	};
}

function characters(data: Data): NextStep[] {
	const list = Array.isArray(data.characters) ? data.characters.filter(isData) : [];
	const editable =
		list.find((c) => c.id === data.open && c.editable) ?? list.find((c) => c.editable);
	const steps: NextStep[] = [];
	if (editable)
		steps.push({
			tool: editable.id === data.open ? 'inspect_character' : 'open_character',
			why:
				editable.id === data.open
					? 'Read its slots, items, moves and directions before editing.'
					: 'Open an editable character before editing it.',
			args: { characterId: editable.id }
		});
	// Viewing needs no copy: render_frames reads the demo as it is.
	const shown = str(editable?.id) ?? str(list[0]?.id);
	if (shown) steps.push(show(shown, { directions: ['north'] }));
	if (list.some((c) => c.demo === true))
		steps.push({
			tool: 'copy_demo_character',
			why: 'Only to edit: the demo is read-only, so copy it for an editable character.'
		});
	return steps;
}

function character(data: Data): NextStep[] {
	const id = str(data.id);
	if (!id) return [];
	if (data.editable === false)
		return [
			show(id),
			{
				tool: 'copy_demo_character',
				why: 'Only to edit: this character is read-only. Copy it, then open the copy.'
			}
		];
	if (data.open !== true)
		return [
			{
				tool: 'open_character',
				why: 'Open it before editing so the user sees the changes.',
				args: { characterId: id }
			},
			show(id)
		];
	return [
		show(id),
		{
			tool: 'create_item',
			why: 'Dress it: price a new item for a slot from categories. Starting it is paid.',
			args: { characterId: id, slot: '<slot>', prompt: '<what to wear>', dryRun: true }
		},
		{
			tool: 'add_move',
			why: 'Animate it: price a new body move. Starting it is paid.',
			args: { characterId: id, dryRun: true }
		},
		exportStep(id)
	];
}

function paid(tool: string, input: Data, data: Data, has: (tool: string) => boolean): NextStep[] {
	const activityId = str(data.activityId);
	if (activityId)
		return [
			{
				tool: 'get_activity',
				why: 'Follow the work. If the outcome is unknown, check here and never resend the paid call.',
				args: { ids: [activityId], waitSeconds: 30 }
			}
		];
	// acceptWarnings stays out of args: only the user's review of the warnings may add it.
	const {
		dryRun: _dryRun,
		requestId,
		expectedQuote: _quote,
		acceptWarnings: _accept,
		...start
	} = input;
	const quote = str(data.quote);
	const warned =
		Array.isArray(data.warnings) && data.warnings.length
			? ' Review the warnings with the user first; only after they agree, add acceptWarnings true.'
			: '';
	if (data.status === 'quote_required')
		return [
			{
				tool,
				why: 'Paid work starts only from a quote. Price it with this dry run first.',
				args: { ...start, dryRun: true }
			}
		];
	// Nothing started, so an id the caller already chose is still unused and safe to repeat.
	const id = str(requestId);
	const retry = {
		...start,
		...(quote ? { expectedQuote: quote } : {}),
		...(id ? { requestId: id } : {})
	};
	const fresh = id ? '' : ` ${FRESH_ID}`;
	if (data.status === 'quote_changed' && quote)
		return [
			{
				tool,
				why: `The price or plan changed and nothing started. Tell the user the new maxGenerations, then start with the new quote.${warned}${fresh}`,
				args: retry
			}
		];
	if (data.status === 'warnings_required')
		return [
			{
				tool,
				why: `Nothing started. Review the warnings with the user; only after they agree, start again with acceptWarnings true and the same expectedQuote.${fresh}`,
				args: retry
			}
		];
	if (data.dryRun !== true || typeof data.maxGenerations !== 'number') return [];
	return [
		...(has('request_budget')
			? [
					{
						tool: 'request_budget',
						why: 'Ask the user to approve the spend before starting.',
						args: { generations: data.maxGenerations, purpose: `<what ${tool} makes>` }
					}
				]
			: []),
		{
			tool,
			why: `Start it with the same arguments and the quote.${warned} ${FRESH_ID}`,
			args: { ...start, ...(quote ? { expectedQuote: quote } : {}) }
		}
	];
}

/** A paid tool's dry run for failed or canceled work: what the receipt knows, and what the original request must add. */
function reprice(entry: Data, retry: string): NextStep {
	const kind = String(entry.kind);
	const characterId = str(entry.characterId);
	const args: Data = {
		...(kind !== 'character' && characterId ? { characterId } : {}),
		...(kind === 'equipment' && str(entry.moveId) ? { moveId: entry.moveId! } : {}),
		dryRun: true
	};
	const needs = RETRY_NEEDS[kind];
	return {
		tool: retry,
		why: `This work did not finish. Price it again${needs ? `, adding ${needs}` : ''}; a new start needs a new requestId.`,
		args
	};
}

/** One step per settled receipt: what the user reviews or sees next. */
function activity(data: Data, has: (tool: string) => boolean): NextStep[] {
	const work = (
		Array.isArray(data.matched) ? data.matched : ((data.agentWork as Json[]) ?? [])
	).filter(isData);
	const steps: NextStep[] = [];
	for (const entry of work) {
		const characterId = str(entry.characterId);
		// Paid receipts name an item draft draftId; Studio draft summaries (itemDrafts) carry it as id with a slot.
		const draftId =
			entry.kind === 'item' ? str(entry.draftId) : 'slot' in entry ? str(entry.id) : undefined;
		const move = str(entry.moveId) ?? str(entry.move);
		const outcome = entry.outcome;
		const retry = PAID_BY_KIND[String(entry.kind)];
		if (entry.ownedByThisConnection === false && str(entry.activityId) && characterId) {
			if (['stopped', 'unknown', 'running', 'queued', 'review'].includes(String(outcome)))
				steps.push({
					tool: 'request_operation_control',
					why: 'An earlier connection started this. If this AI app started it, ask the user to let this connection manage it.',
					args: { activityId: entry.activityId!, characterId }
				});
		} else if (outcome === 'review' && entry.kind === 'move' && characterId)
			steps.push({
				tool: 'render_frames',
				why: `Review the new move, then accept_move or discard_move with its candidateId. ${REVIEW_ART}`,
				args: { characterId, review: true, ...(move ? { move } : {}) }
			});
		else if (outcome === 'review' && entry.kind === 'variation' && characterId)
			steps.push({
				tool: 'list_try_on_candidates',
				why: `Compare the looks (inspect_try_on_candidate with batchId ${str(entry.batchId) ?? 'from this list'}), then accept_try_on_candidate for a completed look or price finish_item_variation for a preview.`,
				args: { characterId }
			});
		else if (outcome === 'review' && entry.kind === 'variationFinish' && characterId)
			steps.push({
				tool: 'list_try_on_candidates',
				why: 'The look is finished. Inspect it with inspect_try_on_candidate, then accept_try_on_candidate.',
				args: { characterId }
			});
		else if (outcome === 'review' && characterId && draftId)
			steps.push({
				tool: 'inspect_item',
				why: `Review the draft, then accept_draft or discard_draft with its candidateId. ${REVIEW_ART}`,
				args: { characterId, draftId }
			});
		else if (outcome === 'created' && entry.kind === 'character' && characterId)
			steps.push({
				tool: 'open_character',
				why: 'Open the new character to dress it.',
				args: { characterId }
			});
		else if (outcome === 'saved' && characterId)
			steps.push(show(characterId, move ? { move } : {}));
		else if ((outcome === 'failed' || outcome === 'canceled') && retry)
			steps.push(reprice(entry, retry));
	}
	const stopped = work.filter(
		(entry) => entry.outcome === 'unknown' || entry.outcome === 'stopped'
	);
	if (
		stopped.some(
			(entry) => entry.ownedByThisConnection !== false || !has('request_operation_control')
		)
	)
		steps.unshift({
			tool: 'get_activity',
			why: 'An outcome is not settled. Never resend that paid call; follow its nextAction or stopAction, or ask the user to check Activity in Studio.'
		});
	else if (data.stillRunning === true)
		steps.unshift({
			tool: 'get_activity',
			why: 'Work is still running. Wait for it here.',
			args: { waitSeconds: 30 }
		});
	return steps;
}

export function nextSteps(
	tool: string,
	input: Data,
	data: Json,
	has: (tool: string) => boolean
): NextStep[] {
	if (!isData(data)) return [];
	const characterId = str(data.characterId) ?? str(input.characterId);
	let steps: NextStep[] = [];
	if (tool === 'list_characters') steps = characters(data);
	else if (tool === 'inspect_character') steps = character(data);
	else if (PAID.has(tool)) steps = paid(tool, input, data, has);
	else if (tool === 'get_activity') steps = activity(data, has);
	else if (tool === 'copy_demo_character' && characterId)
		steps = [
			{
				tool: 'open_character',
				why: 'Open the editable copy before editing it.',
				args: { characterId }
			}
		];
	else if (tool === 'open_character' && str(data.id))
		steps = [
			{
				tool: 'inspect_character',
				why: 'Read its slots, items and moves.',
				args: { characterId: data.id }
			}
		];
	else if (tool === 'inspect_item' && str(data.candidateId) && characterId)
		steps = [
			{
				tool: 'accept_draft',
				why: `Keep the draft if the frames look right; otherwise discard_draft. ${REVIEW_ART}`,
				args: { characterId, draftId: input.draftId as Json, candidateId: data.candidateId }
			}
		];
	// A saved draft is already worn on its open character, so set_outfit is not needed here.
	else if (tool === 'accept_draft' && characterId)
		steps = [
			show(characterId),
			{
				tool: 'create_item',
				why: 'Add the next piece of the look to another slot. Starting it is paid.',
				args: { characterId, slot: '<slot>', prompt: '<what to wear>', dryRun: true }
			},
			{
				tool: 'pose_equipment',
				why: 'Before export, fit the item to each other move it should appear on (moveIds from inspect_character). Paid.',
				args: {
					characterId,
					itemId: str(data.itemId) ?? '<item id>',
					moveId: '<move id>',
					dryRun: true
				}
			},
			exportStep(characterId)
		];
	else if (tool === 'accept_move' && characterId)
		steps = [
			{
				tool: 'pose_equipment',
				why: 'Pose each worn item on the new move. Price it with dryRun first.',
				args: { characterId, itemId: '<worn item id>', moveId: input.moveId as Json, dryRun: true }
			}
		];
	else if ((tool === 'set_outfit' || tool === 'apply_outfit') && characterId)
		steps = [
			show(characterId),
			{
				tool: 'save_outfit',
				why: 'Keep this look as a named outfit.',
				args: { characterId, name: '<outfit name>' }
			},
			exportStep(characterId)
		];
	return steps.filter((step) => has(step.tool)).slice(0, MAX_STEPS);
}

/** Adds next to an object result unless the tool already reports its own. */
export function withNext(result: ToolResult, steps: NextStep[]): ToolResult {
	if (!steps.length || !isData(result.data) || 'next' in result.data) return result;
	return { ...result, data: { ...result.data, next: steps as unknown as Json } };
}
