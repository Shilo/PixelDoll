// The usual next tools after a result, with the ids to pass, so a small model can follow a workflow without guessing.
// Pure: reads only the tool name, its arguments and its result data.
import { EXPORT_ENGINES } from '../../lib/store/manifest.ts';
import catalog from './catalog.json';
import { remakeReason } from './coverageGaps.ts';
import {
	ALREADY_FINISHED,
	finishedOutcome,
	NotConnectedError,
	type AgentError,
	type Json,
	type ToolResult
} from './contract.ts';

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
const DRY_RUN_ID =
	'requestId is the new id this dry run made for this start: use it once. If the start reply is lost, repeat the start with this same requestId; never re-price to recover.';
const SEE_ART =
	'Describe only art you received: imageDelivery.status delivered, or the delivered page when partial.';
const REVIEW_ART =
	'Check imageDelivery.status: review only when delivered (if partial, fetch nextImageIndex first); if omitted, ask the user to look in Studio before deciding.';
/** Paid tools by receipt kind. */
export const PAID_BY_KIND: Record<string, string> = {
	character: 'create_character',
	setup: 'setup_character_rig',
	item: 'create_item',
	move: 'add_move',
	equipment: 'pose_equipment',
	variation: 'create_try_on_looks',
	variationFinish: 'finish_try_on_look',
	state: 'create_state',
	stateFit: 'fit_state_joints',
	appearance: 'edit_appearance'
};
/** What a public receipt cannot supply for a new dry run of its kind: the original request's other inputs. */
const RETRY_NEEDS: Record<string, string> = {
	character: 'the same details (and name or directions, if used) as before',
	item: 'the same slot and prompt as before',
	equipment: 'the same itemId or itemIds (and fix and directions, if used) as before',
	move: 'the same action or prompt (and any options) as before',
	variation: 'the same slot and prompt as before',
	variationFinish: 'the same batchId and candidateId as before',
	state: 'the same name and prompt as before (delete_new_state the failed one first)',
	appearance: 'the same choice and prompt (if used) as before'
};
const PAID = new Set(Object.values(PAID_BY_KIND));
/** Tools whose start refuses unreviewed warnings. Elsewhere (setup_character_rig) warnings are notes and the input
 *  schema rejects acceptWarnings. */
const ACCEPTS_WARNINGS = new Set(
	catalog.flatMap(({ name, inputSchema }) =>
		'acceptWarnings' in (inputSchema.properties ?? {}) ? [name] : []
	)
);
const ITEM_ARGS =
	"Add slot (a slot id from inspect_character categories) and prompt (the user's description, with colors).";
const MAX_STEPS = 4;
/** The default wait per get_activity call. */
export const WAIT_SECONDS = 25;
/** Common MCP clients end a tool call at 60 s (the MCP SDK's default request timeout, Cursor), so a hint stays below it
 *  although the catalog allows 110 s, which only fits the broker's own 120 s deadline. */
const MAX_WAIT_SECONDS = 50;

/** About eight checks over the expected run time: longer work needs fewer polls, and a change still returns at once. */
export function waitSeconds(...minutes: unknown[]) {
	const longest = Math.max(
		0,
		...minutes.filter((m): m is number => typeof m === 'number' && m > 0)
	);
	return Math.min(MAX_WAIT_SECONDS, Math.max(WAIT_SECONDS, Math.round((longest * 60) / 8)));
}
const LIVE = new Set(['running', 'queued', 'submitting']);
/** Reviews whose decision tools accept only the connection that owns the paid work. */
const OWNED_REVIEWS = new Set(['item', 'state', 'equipment', 'appearance']);
/** Free wardrobe edits whose result shows in a render. */
const WARDROBE_EDITS = new Set([
	'edit_item',
	'edit_slot',
	'match_colors',
	'restore_item_views',
	'accept_item_issues',
	'randomize_look'
]);

/** Free frame, pixel and rig edits (frameTools.ts). */
const FRAME_EDITS = new Set([
	'adjust_frame',
	'edit_character_directions',
	'export_direction_version',
	'export_frames',
	'replace_frames',
	'restore_frames',
	'read_frame_pixels',
	'edit_frame_pixels',
	'edit_rig_joints',
	'mark_body_fit_compatible'
]);

function show(characterId: string | undefined, extra: Data = {}): NextStep {
	return {
		tool: 'render_frames',
		why: `See the result as a PNG (free, read-only). Omit clipId for the standing pose, or the first move when there is none. ${DIRECTION_WORDS} ${SEE_ART}`,
		args: { ...(characterId ? { characterId } : {}), ...extra }
	};
}

// The engine is the user's choice, so the step names the options instead of picking one.
function exportStep(characterId: string, delivery?: string, when = ''): NextStep {
	return {
		tool: 'export_character',
		why: `${when}Export per-layer spritesheets. Add engine: the one the user named (${EXPORT_ENGINES.join(', ')}); omit it for generic PNG and JSON. Use delivery folder when listed, or picker; download is the last resort. Only delivery "verified" is complete; for "started", tell the user to check their downloads.`,
		args: { characterId, ...(delivery ? { delivery } : {}) }
	};
}

const SHOWN_GAPS = 2;
const AFTER_ALL =
	'Only when every piece and move the user asked for is made and every item is posed on each move: ';
const MORE_ITEMS = `Only if the user's request names another piece not made yet: price it in its own slot. ${ITEM_ARGS} Starting it is paid.`;
export const NEW_CHARACTER: NextStep = {
	tool: 'create_character',
	why: 'Only when the user asks for a new character: price one with details (free dry run). Otherwise work on an existing character.',
	args: { dryRun: true }
};

/** The next step for each export gap by how it can be filled, at most two so the list stays readable. Only a `pose` gap is
 *  fillable by pose_equipment: a `remake` item has no saved design to pose from, and a `bodyMissing` gap is a facing the
 *  move itself was never drawn in. */
/** apply_import with every row plan_import marked importable; the user may choose fewer. A motion row can be redrawn
 *  (paid), priced first. */
function importSteps(input: Data, data: Data): NextStep[] {
	const all = [
		...(Array.isArray(data.items) ? data.items : []),
		...(Array.isArray(data.clips) ? data.clips : [])
	].filter((row): row is Data => isData(row) && !!str(row.id));
	if (str(data.blocked)) return [];
	const rows = all.filter((row) => row.importable === true);
	const motion = all.find((row) => typeof row.redrawGenerations === 'number');
	const redraw: NextStep[] = motion
		? [
				{
					tool: 'add_move',
					why: `Price redrawing this character in ${str(motion.id)}'s motion (paid) if the user wants it.`,
					args: {
						characterId: input.characterId as Json,
						importedMotion: {
							fileName: input.fileName as Json,
							archiveSha256: data.archiveSha256 as Json,
							clipId: motion.id as Json
						},
						dryRun: true
					}
				}
			]
		: [];
	if (!rows.length) return redraw;
	return [
		{
			tool: 'apply_import',
			why: 'Import the rows the user wants (free). This passes every importable one; drop any they did not ask for.',
			args: {
				characterId: input.characterId as Json,
				fileName: input.fileName as Json,
				archiveSha256: data.archiveSha256 as Json,
				kind: data.kind as Json,
				ids: rows.map((row) => row.id as Json)
			}
		},
		...redraw
	];
}

function exported(data: Data, characterId: string | undefined): NextStep[] {
	if (!characterId) return [];
	const gaps = Array.isArray(data.missingCoverage) ? data.missingCoverage.filter(isData) : [];
	const steps = new Map<string, NextStep>();
	for (const gap of gaps) {
		const itemId = str(gap.itemId),
			moveId = str(gap.moveId);
		if (!itemId || !moveId) continue;
		const name = str(gap.item) ?? 'item';
		const facing = Array.isArray(gap.directions) ? gap.directions.join(', ') : 'some directions';
		if (gap.fixable === 'pose')
			steps.set(`pose:${itemId}:${moveId}`, {
				tool: 'pose_equipment',
				why: `The export has no ${name} frames for ${moveId} facing ${facing}. This dry run returns the price; quote it to the user and never estimate it. Fit it (paid), then export again.`,
				args: { characterId, itemId, moveId, dryRun: true }
			});
		else if (gap.fixable === 'remake')
			steps.set(`remake:${itemId}`, {
				tool: 'create_item',
				why: `${remakeReason({ id: itemId, name, slot: str(gap.slot) }, moveId)} Missing facings: ${facing}.`,
				args: {
					characterId,
					...(str(gap.slot) ? { slot: gap.slot! } : {}),
					...(str(gap.prompt) ? { prompt: gap.prompt! } : {}),
					name,
					replaces: itemId,
					referenceItem: itemId,
					dryRun: true
				}
			});
		else if (gap.fixable === 'bodyMissing')
			steps.set(`body:${moveId}`, {
				tool: 'add_move',
				why: `The body itself has no ${moveId} frames facing ${facing}, so no item can be posed there and the export leaves those facings empty. Only if the user wants them: redraw ${moveId} in just those facings (paid; use drawn facings from inspect_character directions, a mirrored one follows its source), then pose each item on them.`,
				args: { characterId, redraw: moveId, dryRun: true }
			});
	}
	const shown = [...steps.values()].slice(0, SHOWN_GAPS);
	const more = steps.size - shown.length;
	const rest = [
		...(more > 0
			? [
					`${more} more ${more === 1 ? 'gap is' : 'gaps are'} in missingCoverage; follow each one's fixable the same way.`
				]
			: []),
		...(data.missingCoverageTruncated === true
			? ['missingCoverage is truncated: export again after filling these to see the rest.']
			: [])
	];
	if (shown.length && rest.length) shown.at(-1)!.why += ` ${rest.join(' ')}`;
	return shown;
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
	return [...steps, NEW_CHARACTER];
}

/** Held items and posing items on moves need measured hands and joints, which a new character does not have yet. */
const setupStep = (characterId: string): NextStep => ({
	tool: 'setup_character_rig',
	why: 'Its rig is not set up yet. Price measuring it (paid) before a held item (weapon, shield, bow) or posing items on moves: without it a held item fails its grip checks and items cannot be posed.',
	args: { characterId, dryRun: true }
});

function character(data: Data, delivery?: string): NextStep[] {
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
	const rig = isData(data.rigSetup) && data.rigSetup.hasMeasuredRig === false;
	return [
		rig ? setupStep(id) : show(id),
		{
			tool: 'create_item',
			why: `Dress it: price a new item. ${ITEM_ARGS} Starting it is paid.`,
			args: { characterId: id, dryRun: true }
		},
		{
			tool: 'add_move',
			why: 'Animate it: price a new body move. Starting it is paid.',
			args: { characterId: id, dryRun: true }
		},
		exportStep(id, delivery, AFTER_ALL)
	];
}

/** After an item is saved: see it, pose it on each saved move it lacks (real ids from missingCoverage), make the next
 *  piece only if the request names one, and export only when everything is done. */
function itemSteps(
	characterId: string,
	itemId: string | undefined,
	data: Data,
	delivery?: string
): NextStep[] {
	const gaps = Array.isArray(data.missingCoverage) ? data.missingCoverage.filter(isData) : [];
	const moves = gaps.flatMap((gap) =>
		gap.itemId === itemId && gap.fixable === 'pose' ? (str(gap.moveId) ?? []) : []
	);
	return [
		show(characterId),
		...(itemId && data.worn === false
			? [
					{
						tool: 'wear_items',
						why: 'The item is saved but not worn (its slot held another item). Put it on if the user asked for it on the character; its moves to pose show after it is worn.',
						args: { characterId, wear: [itemId] }
					}
				]
			: []),
		...(itemId && moves.length
			? [
					{
						tool: 'pose_equipment',
						why: `This item has no frames yet on ${moves.join(', ')}. Price ${moves[0]} now${moves.length > 1 ? ', then each next move in turn (same call with its moveId)' : ''}. Quote each price to the user. Paid.`,
						args: { characterId, itemId, moveId: moves[0], dryRun: true }
					}
				]
			: []),
		{ tool: 'create_item', why: MORE_ITEMS, args: { characterId, dryRun: true } },
		exportStep(characterId, delivery, AFTER_ALL)
	];
}

/** Enhanced text goes to the tool it was written for, priced with a dry run once the user agrees to it. */
function enhanced(input: Data, data: Data): NextStep[] {
	const text = str(data.enhancedText);
	const target = isData(data.usedFor) ? data.usedFor : undefined;
	const tool = str(target?.tool);
	const field = str(target?.field);
	if (data.outcome !== 'enhanced' || !text || !tool || !field) return [];
	const characterId = str(input.characterId);
	const slot = str(input.slot);
	return [
		{
			tool,
			why: 'If the user wants the enhanced text, price the generation with it. Add the other arguments that tool needs.',
			args: {
				...(characterId ? { characterId } : {}),
				...(tool === 'create_item' && slot ? { slot } : {}),
				[field]: text,
				dryRun: true
			}
		}
	];
}

function paid(tool: string, input: Data, data: Data, has: (tool: string) => boolean): NextStep[] {
	const activityId = str(data.activityId);
	if (activityId)
		return [
			{
				tool: 'get_activity',
				why: 'Follow the work. If the outcome is unknown, check here and never resend the paid call.',
				args: { ids: [activityId], waitSeconds: waitSeconds(data.minutes) }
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
	const warned = !(Array.isArray(data.warnings) && data.warnings.length)
		? ''
		: ACCEPTS_WARNINGS.has(tool)
			? ' Review the warnings with the user first; only after they agree, add acceptWarnings true.'
			: ' Tell the user the warnings first; they are notes, so the start takes no acceptWarnings.';
	const budgetId = str(data.budgetActivityId);
	if (data.status === 'budget_pending' && budgetId)
		return [
			{
				tool: 'get_activity',
				why: 'Nothing started: a budget request is waiting for the user. Wait for its answer, then start this call again with the same arguments.',
				args: { ids: [budgetId], waitSeconds: WAIT_SECONDS }
			}
		];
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
	// The same request already started (a lost reply, then a new dry run): follow it, never buy it again.
	const existing = str(data.existingActivityId);
	if (existing && data.dryRun === true) {
		const finished = isData(data.pendingReceipt) && finishedOutcome(data.pendingReceipt.outcome);
		return [
			{
				tool: 'get_activity',
				why: finished
					? ALREADY_FINISHED
					: 'This exact request already started. Follow it here; do not start it again.',
				args: {
					ids: [existing],
					waitSeconds: waitSeconds(
						data.minutes,
						isData(data.pendingReceipt) ? data.pendingReceipt.minutes : undefined
					)
				}
			}
		];
	}
	const characterId = str(input.characterId);
	const stateId = str(data.stateId);
	if (tool === 'fit_state_joints' && characterId && stateId) {
		if (data.saved === true || data.nothingToMeasure === true)
			return [show(characterId, { clipId: stateId })];
		if (data.checksRunning === true)
			return [
				{
					tool: 'get_activity',
					why: 'Earlier joint checks are still running. Wait here, then dry run fit_state_joints again: finished checks cost nothing.',
					args: { waitSeconds: WAIT_SECONDS }
				}
			];
	}
	if (data.dryRun !== true || typeof data.maxGenerations !== 'number') return [];
	// A budget the user already approved covers this start: asking again would only add a prompt.
	const budget = isData(data.budget) ? data.budget : undefined;
	const left =
		budget?.active === true && typeof budget.remaining === 'number' ? budget.remaining : 0;
	const covered = left >= data.maxGenerations;
	return [
		...(isData(data.rigSetupFirst) && characterId ? [setupStep(characterId)] : []),
		...(has('request_budget') && !covered
			? [
					{
						tool: 'request_budget',
						why: 'Ask the user to approve the spend before starting. Add purpose: one short sentence for the user on what this makes.',
						args: { generations: data.maxGenerations }
					}
				]
			: []),
		{
			tool,
			why: `${covered ? `The approved budget covers it (${left} generations left): tell the user the price and start it without request_budget. ` : ''}Start it with the same arguments and the quote.${warned} ${str(data.requestId) ? DRY_RUN_ID : FRESH_ID}`,
			args: {
				...start,
				...(quote ? { expectedQuote: quote } : {}),
				...(str(data.requestId) ? { requestId: data.requestId! } : {})
			}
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
		...(kind === 'stateFit' && str(entry.stateId) ? { stateId: entry.stateId! } : {}),
		...(kind === 'appearance' && str(entry.itemId) ? { itemId: entry.itemId! } : {}),
		dryRun: true
	};
	const needs = RETRY_NEEDS[kind];
	return {
		tool: retry,
		why: `This work did not finish. Price it again${needs ? `, adding ${needs}` : ''}; a new start needs a new requestId.`,
		args
	};
}

/** A paid State's step: review it, see it saved, or clear a failed one so its name is free to price again. */
function stateStep(entry: Data, characterId: string): NextStep | undefined {
	const stateId = str(entry.stateId);
	if (!stateId) return undefined;
	if (entry.outcome === 'review')
		return {
			tool: 'review_new_state',
			why: `Review the new State beside its source, then accept_new_state with its candidateId, or delete_new_state. ${REVIEW_ART}`,
			args: { characterId, stateId }
		};
	if (entry.outcome === 'saved') return show(characterId, { clipId: stateId });
	if (entry.outcome === 'stopped' && isData(entry.stoppedState)) {
		const { keptViews, remainingViews } = entry.stoppedState;
		return {
			tool: 'continue_state',
			why: `The State stopped before ${Array.isArray(remainingViews) ? remainingViews.join(', ') : 'some views'} were sent; ${Array.isArray(keptViews) && keptViews.length ? `${keptViews.join(', ')} came back` : 'no view came back'}. Tell the user, then price the rest with this dry run (paid to start), or review_new_state and accept_new_state withoutViews true to save what came back, or delete_new_state.`,
			args: { characterId, stateId, dryRun: true }
		};
	}
	if (entry.outcome === 'failed')
		return {
			tool: 'delete_new_state',
			why: 'The State has no usable views. Tell the user, and ask before pricing it again; deleting it frees its name.',
			args: { characterId, stateId }
		};
	if (entry.outcome === 'discarded')
		return {
			tool: 'create_state',
			why: 'The unsaved State was deleted. Only if the user wants another try, price it again (free dry run), adding the same name and prompt as before; a new start needs a new requestId.',
			args: { characterId, dryRun: true }
		};
}

/** A paid edited copy's step: review it, clear a failed one (it holds its source), or find the saved copy. */
function appearanceStep(entry: Data, characterId: string): NextStep | undefined {
	const target = { characterId, ...(str(entry.itemId) ? { itemId: entry.itemId! } : {}) };
	if (entry.outcome === 'review')
		return {
			tool: 'review_appearance_edit',
			why: `Review the edit beside the original, then accept_or_delete_appearance_edit keep with its candidateId, or delete. ${REVIEW_ART}`,
			args: target
		};
	if (entry.outcome === 'failed')
		return {
			tool: 'accept_or_delete_appearance_edit',
			why: 'No usable view came back. Tell the user; deleting the unsaved edit frees the source for other edits.',
			args: { ...target, decision: 'delete' }
		};
	if (entry.outcome === 'saved' && !str(entry.itemId))
		return {
			tool: 'list_characters',
			why: 'The copy is a new character named "(edited)". Open it to dress it.'
		};
}

/** A paid joint fit's steps: see the State with the outfit, or save finished checks at no charge. */
function stateFitSteps(entry: Data, characterId: string): NextStep[] | undefined {
	const stateId = str(entry.stateId);
	if (!stateId) return undefined;
	// No pose step: the receipt does not know which item is missing, so the why says where to get its id.
	if (entry.outcome === 'saved')
		return [
			{
				...show(characterId, { clipId: stateId }),
				why: `See the State with the outfit. Worn items that follow a joint show on it; an item whose follow mode is off, or that looks misplaced, needs its own frames: pose_equipment with its itemId (inspect_character items) and moveId ${stateId}, paid. ${SEE_ART}`
			}
		];
	if (entry.outcome === 'stopped')
		return [
			{
				tool: 'fit_state_joints',
				why: 'The paid checks finished but their joints were not saved. This dry run reuses them and saves the fit at no charge, with no budget or start; if the State changed since, it returns a new price instead.',
				args: { characterId, stateId, dryRun: true }
			}
		];
	if (entry.outcome === 'failed') {
		const gates = isData(entry.facingGates)
			? Object.entries(entry.facingGates)
					.map(([direction, gate]) => `${direction}: ${String(gate)}`)
					.join('; ')
			: '';
		return [
			{
				...show(characterId, { clipId: stateId }),
				why: `No usable joints were measured for this State${gates ? ` (${gates})` : ''}, so items without frames for it stay hidden on it. Tell the user why; do not resend the fit. To show an item on it, pose_equipment with its itemId and moveId ${stateId} gives it its own frames (paid). ${SEE_ART}`
			}
		];
	}
}

/** A stopped Move refuses every new Move, so a re-price would be refused too: point to what clears it instead. */
function clearStoppedMove(data: Data, work: Data[], has: (tool: string) => boolean): NextStep {
	const move = isData(data.move) ? data.move : {};
	const admission = isData(data.moveAdmission) ? data.moveAdmission : {};
	const activityId = str(move.activityId),
		characterId = str(move.characterId);
	const owned = work.some(
		(entry) => entry.activityId === activityId && entry.ownedByThisConnection !== false
	);
	const blocks =
		'A stopped Move blocks every new Move, so pricing it again is refused until it is cleared.';
	if (activityId && characterId && owned && has('review_paid_attempt'))
		return {
			tool: 'review_paid_attempt',
			why: `${blocks} See what it bought and every way on (choose_paid_option), or review_stopped_move for cached frames to keep, then resolve_stopped_move keep or dismiss. Dismissing works while late jobs still run: they keep running and stay in get_activity.`,
			args: { activityId }
		};
	return {
		tool: 'get_activity',
		why: `${blocks} ${str(move.nextAction) ?? str(admission.nextAction) ?? 'Ask the user to dismiss it in Studio.'}`
	};
}

/** The ways on a paid review offers: free ones run as they are, paid ones are priced first. */
function paidOptions(data: Data): NextStep[] {
	const activityId = data.activityId as string;
	const options = (Array.isArray(data.options) ? data.options : []).filter(isData);
	return [
		...options.map((option) => ({
			tool: 'choose_paid_option',
			why:
				option.paid === true
					? `Paid, up to ${String(option.generations)} generations: price it with this dry run and tell the user before starting.`
					: 'Free: reuses what was already paid. Only after the user picks it.',
			args: {
				activityId,
				optionId: option.id as Json,
				...(option.paid === true && { dryRun: true })
			}
		})),
		...(data.kind === 'character'
			? [
					{
						tool: 'delete_failed_character',
						why: 'Only if the user gives up on it: its paid receipt stays in get_activity.',
						args: { activityId }
					}
				]
			: [])
	];
}

/** One step per settled receipt: what the user reviews or sees next. */
function activity(data: Data, has: (tool: string) => boolean, delivery?: string): NextStep[] {
	const work = (
		Array.isArray(data.matched) ? data.matched : ((data.agentWork as Json[]) ?? [])
	).filter(isData);
	const steps: NextStep[] = [];
	const moveStopped = isData(data.moveAdmission) && data.moveAdmission.code === 'stopped_work';
	let clearing = false;
	for (const entry of work) {
		const characterId = str(entry.characterId);
		// Paid receipts name an item draft draftId; Studio draft summaries (itemDrafts) carry it as id with a slot.
		const draftId =
			entry.kind === 'item' ? str(entry.draftId) : 'slot' in entry ? str(entry.id) : undefined;
		const move = str(entry.moveId) ?? str(entry.move);
		const outcome = entry.outcome;
		const retry = PAID_BY_KIND[String(entry.kind)];
		// Only settled work changes connections; running work from an earlier connection is followed with get_activity.
		// Moves and Try On looks in review need no control: any connection may decide them.
		const review = outcome === 'review' && OWNED_REVIEWS.has(String(entry.kind));
		if (
			entry.ownedByThisConnection === false &&
			str(entry.activityId) &&
			characterId &&
			(review || ['stopped', 'unknown', 'failed'].includes(String(outcome)))
		)
			steps.push({
				tool: 'request_operation_control',
				why: `${review ? 'An earlier connection started this and it waits for review.' : 'An earlier connection started this and it stopped.'} If this AI app started it, ask for control: this asks the user in PixelDoll and spends nothing.`,
				args: { activityId: entry.activityId!, characterId }
			});
		else if (entry.ownedByThisConnection === false && LIVE.has(String(outcome))) continue;
		else if (entry.kind === 'state' && characterId && stateStep(entry, characterId))
			steps.push(stateStep(entry, characterId)!);
		else if (entry.kind === 'appearance' && characterId && appearanceStep(entry, characterId))
			steps.push(appearanceStep(entry, characterId)!);
		else if (entry.kind === 'stateFit' && characterId && stateFitSteps(entry, characterId))
			steps.push(...stateFitSteps(entry, characterId)!);
		else if (outcome === 'review' && entry.kind === 'move' && characterId)
			steps.push({
				tool: 'render_frames',
				why: `Review the new move, then accept_new_move or delete_new_move with its candidateId. ${REVIEW_ART}`,
				args: { characterId, review: true, ...(move ? { clipId: move } : {}) }
			});
		else if (
			outcome === 'review' &&
			entry.kind === 'equipment' &&
			characterId &&
			str(entry.activityId) &&
			entry.ownedByThisConnection !== false
		)
			steps.push({
				tool: 'review_item_fix',
				why: `The item fix waits for a decision. Compare each frame now and fixed, then accept_or_delete_item_fix keep or delete with its candidateId. ${REVIEW_ART}`,
				args: { characterId, activityId: entry.activityId! }
			});
		else if (outcome === 'review' && entry.kind === 'variation' && characterId)
			steps.push({
				tool: 'list_try_on_looks',
				why: `Compare the looks (inspect_try_on_look with batchId ${str(entry.batchId) ?? 'from this list'}), then accept_try_on_look for a completed look or price finish_try_on_look for a preview.`,
				args: { characterId }
			});
		else if (outcome === 'review' && entry.kind === 'variationFinish' && characterId)
			steps.push({
				tool: 'list_try_on_looks',
				why: 'The look is finished. Inspect it with inspect_try_on_look, then accept_try_on_look.',
				args: { characterId }
			});
		else if (outcome === 'review' && characterId && draftId)
			steps.push({
				tool: 'inspect_item',
				why: `Review the draft, then accept_draft or delete_draft with its candidateId. ${REVIEW_ART}`,
				args: { characterId, draftId }
			});
		else if (outcome === 'created' && entry.kind === 'character' && characterId)
			steps.push({
				tool: 'open_character',
				why: 'Open the new character to dress it. Its next steps price setup_character_rig first, which held items and posing items on moves need.',
				args: { characterId }
			});
		else if (outcome === 'saved' && characterId && entry.kind === 'item' && str(entry.itemId))
			steps.push({
				tool: 'inspect_item',
				why: `The item passed checks and was saved, so there is no draft to accept. It is worn if its slot was empty or held the item it replaces; inspect_item shows worn, and its next steps put it on if not and name the moves to pose it on. ${SEE_ART}`,
				args: { characterId, itemId: entry.itemId! }
			});
		else if (outcome === 'saved' && characterId)
			steps.push(show(characterId, move ? { clipId: move } : {}));
		else if (
			(outcome === 'failed' || outcome === 'canceled') &&
			moveStopped &&
			(entry.kind === 'move' || entry.kind === 'equipment')
		) {
			if (!clearing) steps.push(clearStoppedMove(data, work, has));
			clearing = true;
		} else if (
			entry.kind === 'setup' &&
			entry.holdsCharacter === true &&
			characterId &&
			str(entry.activityId) &&
			has('resolve_stopped_move')
		)
			// Setup refuses a new price while the stopped one holds the character, so clear it first.
			steps.push({
				tool: 'resolve_stopped_move',
				why: `The rig setup stopped${str(entry.error) ? ` (${entry.error})` : ''} and holds this character: its move reviews and a new setup are refused until it is cleared. Dismissing keeps the receipt and spends nothing; then price setup_character_rig again.`,
				args: { activityId: entry.activityId!, characterId, action: 'dismiss' }
			});
		else if (
			outcome === 'failed' &&
			(entry.kind === 'character' || entry.kind === 'item') &&
			str(entry.activityId) &&
			entry.ownedByThisConnection !== false &&
			has('review_paid_attempt')
		)
			steps.push({
				tool: 'review_paid_attempt',
				why: 'This paid work failed. See what it bought and its ways on: free reuse of finished results, a priced retry, or a download of the paid results. Tell the user before choosing.',
				args: { activityId: entry.activityId! }
			});
		else if (
			(outcome === 'failed' || outcome === 'canceled' || outcome === 'quote_changed') &&
			retry
		)
			steps.push(reprice(entry, retry));
	}
	// Posed equipment finishes a move's look, so the export that ships it comes after seeing it. A fix only changes
	// frames the user already had.
	const posed = work.find(
		(entry) =>
			entry.kind === 'equipment' &&
			entry.outcome === 'saved' &&
			!entry.fix &&
			entry.ownedByThisConnection !== false
	);
	if (str(posed?.characterId))
		steps.push(
			exportStep(
				posed!.characterId as string,
				delivery,
				'Only after posing the remaining items (accept_new_move lists them in equipmentToPose; pose_equipment itemIds fits them together): '
			)
		);
	// A stopped fit's own step saves it for free, so it needs no general warning.
	const stopped = work.filter(
		(entry) =>
			entry.outcome === 'unknown' ||
			(entry.outcome === 'stopped' && entry.kind !== 'stateFit' && !isData(entry.stoppedState))
	);
	const earlierRunning = [
		...work,
		...['itemDrafts', 'characterCreations', 'queuedMoves', 'queue', 'move'].flatMap(
			(key) => data[key] ?? []
		)
	]
		.filter(isData)
		.filter(
			(entry) =>
				entry.ownedByThisConnection === false &&
				(entry.running === true || LIVE.has(String(entry.outcome ?? entry.state)))
		)
		.flatMap((entry) => str(entry.activityId) ?? str(entry.id) ?? []);
	const wait = waitSeconds(
		...work.filter((entry) => LIVE.has(String(entry.outcome))).map((entry) => entry.minutes)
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
	else if (earlierRunning.length)
		steps.unshift({
			tool: 'get_activity',
			why: 'Work an earlier connection started is still running and may already be charged. Wait for it here; do not cancel or restart it.',
			// Its ids keep its settled outcome visible here after it stops.
			args: { ids: [...new Set(earlierRunning)], waitSeconds: wait }
		});
	else if (data.stillRunning === true)
		steps.unshift({
			tool: 'get_activity',
			why: 'Work is still running. Wait for it here.',
			args: { waitSeconds: wait }
		});
	return steps;
}

/** After a kept move: price posing every item on it together, as Studio's items step does, then export. */
function movePoses(characterId: string, input: Data, data: Data, delivery?: string): NextStep[] {
	const moveId = str(data.moveId) ?? str(input.moveId);
	const items = Array.isArray(data.equipmentToPose)
		? data.equipmentToPose.flatMap((id) => str(id) ?? [])
		: null;
	if (items && !items.length) return [exportStep(characterId, delivery, AFTER_ALL)];
	return [
		{
			tool: 'pose_equipment',
			why: items
				? `Pose the items on the new move in one start: ${items.join(', ')}. Quote the dry run's price to the user. Paid.`
				: 'Pose the worn items on the new move: itemIds from inspect_character items, in one dry run. Paid.',
			args: {
				characterId,
				...(items?.length === 1 ? { itemId: items[0] } : items ? { itemIds: items } : {}),
				...(moveId ? { moveId } : {}),
				dryRun: true
			}
		},
		exportStep(characterId, delivery, AFTER_ALL)
	];
}

/** After a Trash change: how to undo it, and where to see the result. */
/** What Cloud Sync needs next: the user for a connection, a decision for a conflict, or a later look while it syncs. */
function syncSteps(data: Data): NextStep[] {
	const open: NextStep = {
		tool: 'open_studio',
		why: 'Show the user Cloud Sync, where they connect or sign in again themselves.',
		args: { screen: 'cloud' }
	};
	const providers = Array.isArray(data.canConnect) ? data.canConnect.filter(str) : [];
	const signIn: NextStep[] = providers.length
		? [
				{
					tool: 'connect_cloud_sync',
					why:
						data.state === 'reconnect'
							? 'Only if the user wants it: start their sign-in again. They finish it in their browser.'
							: `Only if the user wants Cloud Sync: ask which provider (${providers.join(' or ')}), then start their sign-in. They pick the account in their browser.`,
					...(data.state === 'reconnect' &&
						str(data.provider) && { args: { provider: data.provider! } })
				}
			]
		: [];
	if (data.available === true && data.connected === false) return [...signIn, open];
	if (data.state === 'reconnect') return [...signIn, open];
	if (data.state === 'syncing')
		return [{ tool: 'get_sync_status', why: 'Cloud Sync is still running: check it again.' }];
	const conflicts = Array.isArray(data.conflicts) ? data.conflicts : [];
	const first = conflicts.find(isData);
	if (first && str(first.characterId) && str(first.conflictId))
		return [
			{
				tool: 'resolve_sync_conflict',
				why: 'Ask the user which version to keep for each conflict (this, other, or both when keepBoth), then settle it.',
				args: { characterId: first.characterId!, conflictId: first.conflictId! }
			}
		];
	if (typeof data.conflicts === 'number' && data.conflicts > 0)
		return [{ tool: 'get_sync_status', why: 'List the open conflicts.' }];
	return [];
}

function trashSteps(tool: string, data: Data, characterId: string | undefined): NextStep[] {
	const trashId = str(data.trashId);
	if (tool === 'restore_character_from_trash' && characterId)
		return [{ tool: 'open_character', why: 'Open the restored character.', args: { characterId } }];
	if (tool === 'restore_asset_from_trash' && characterId)
		return [
			String(data.kind).startsWith('shop-')
				? {
						tool: 'list_try_on_looks',
						why: 'See the restored Try On looks.',
						args: { characterId }
					}
				: { tool: 'inspect_character', why: 'See what was restored.', args: { characterId } }
		];
	if (tool === 'delete_trash_entry')
		return [{ tool: 'list_trash', why: 'See what is left in Trash.' }];
	if (!trashId || data.movedToTrash !== true) return [];
	return tool === 'trash_character'
		? [
				{
					tool: 'restore_character_from_trash',
					why: 'Only if the user wants it back.',
					args: { trashId }
				}
			]
		: characterId
			? [
					{
						tool: 'restore_asset_from_trash',
						why: 'Only if the user wants it back.',
						args: { trashId, characterId }
					}
				]
			: [];
}

/** Frame edits: a dry run or read leads to the same edit with its revision, and a saved edit to a render of it. */
function frameSteps(tool: string, input: Data, data: Data, characterId: string): NextStep[] {
	const clip = str(data.clipId) ?? str(input.clipId);
	const direction = str(data.direction) ?? str(input.direction);
	const shown = show(characterId, {
		...(clip ? { clipId: clip } : {}),
		...(direction ? { directions: [direction] } : {})
	});
	const revision = str(data.revision);
	if (input.dryRun === true && revision) {
		const { dryRun: _dryRun, ...rest } = input;
		const consent =
			tool === 'adjust_frame' && Array.isArray(data.cuts) && data.cuts.length
				? ' Add acceptCrop true only if the user agrees to cut the art in cuts.'
				: tool === 'edit_character_directions'
					? ' Add fits the user chose, and confirmRemoval true only if the user agrees to lose removed or nowMirrored drawn art.'
					: '';
		return [
			{
				tool,
				why: `Apply what this dry run reviewed (free, undoable).${consent}`,
				args: {
					...rest,
					expectedRevision: revision,
					...(str(data.archiveSha256) ? { archiveSha256: data.archiveSha256! } : {})
				}
			}
		];
	}
	if (tool === 'mark_body_fit_compatible' && input.dryRun === true)
		return [
			{
				tool,
				why: 'Confirm only if the item looks right on this frame.',
				args: { ...input, dryRun: false }
			}
		];
	if (tool === 'read_frame_pixels' && revision) {
		const at = {
			characterId,
			...(clip ? { clipId: clip } : {}),
			...(direction ? { direction } : {}),
			...(typeof data.frame === 'number' ? { frame: data.frame } : {}),
			expectedRevision: revision
		};
		return [
			...(data.editable === true
				? [
						{
							tool: 'edit_frame_pixels',
							why: 'Change pixels or shift this layer. Add pixels (x, y in this layer, palette colors) or shift.',
							args: {
								...at,
								...(str(data.itemId) ? { itemId: data.itemId! } : {}),
								...(str(data.layer) ? { layer: data.layer! } : {})
							}
						}
					]
				: []),
			...(isData(data.joints)
				? [
						{
							tool: 'edit_rig_joints',
							why: 'Move joints of this body frame. Add joints.',
							args: at
						}
					]
				: [])
		];
	}
	if (tool === 'export_frames')
		return [
			{
				tool: 'replace_frames',
				why: 'After the edited ZIP is in the approved import folder: add fileName and review it.',
				args: {
					characterId,
					...(str(input.itemId) ? { itemId: input.itemId! } : {}),
					...(clip ? { clipId: clip } : {}),
					dryRun: true
				}
			}
		];
	if (tool === 'edit_character_directions' && input.dryRun !== true) return [show(characterId)];
	return input.dryRun === true || tool === 'export_direction_version' ? [] : [shown];
}

export function nextSteps(
	tool: string,
	input: Data,
	data: Json,
	has: (tool: string) => boolean,
	delivery?: string
): NextStep[] {
	if (!isData(data)) return [];
	const characterId = str(data.characterId) ?? str(input.characterId);
	let steps: NextStep[] = [];
	if (tool === 'list_characters') steps = characters(data);
	else if (tool === 'inspect_character') steps = character(data, delivery);
	else if (tool === 'export_character') steps = exported(data, characterId);
	else if (PAID.has(tool)) steps = paid(tool, input, data, has);
	else if (tool === 'enhance_prompt')
		steps = typeof data.outcome === 'string' ? enhanced(input, data) : paid(tool, input, data, has);
	else if (tool === 'get_activity') steps = activity(data, has, delivery);
	else if (tool === 'request_operation_control' && data.outcome === 'review')
		steps = activity({ agentWork: [data] }, has, delivery);
	else if (tool === 'request_budget' && data.answer === 'pending' && str(data.activityId))
		steps = [
			{
				tool: 'get_activity',
				why: 'Wait for the user to answer. If allowed, start the priced call; if denied or timeout, stop and follow its nextAction.',
				args: { ids: [data.activityId!], waitSeconds: WAIT_SECONDS }
			}
		];
	else if (/trash/.test(tool)) steps = trashSteps(tool, data, characterId);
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
	else if (tool === 'inspect_item' && !str(data.candidateId) && characterId && str(input.itemId))
		steps = itemSteps(characterId, str(input.itemId), data, delivery);
	else if (tool === 'inspect_item' && str(data.candidateId) && characterId)
		steps = [
			{
				tool: 'accept_draft',
				why: `Keep the draft if the frames look right; otherwise delete_draft. ${REVIEW_ART}`,
				args: { characterId, draftId: input.draftId as Json, candidateId: data.candidateId }
			}
		];
	// A saved draft is already worn on its open character, so wear_items is not needed here.
	else if (tool === 'accept_draft' && characterId)
		steps = itemSteps(characterId, str(data.itemId), data, delivery);
	else if (tool === 'review_paid_attempt' && str(data.activityId)) steps = paidOptions(data);
	else if (tool === 'choose_paid_option' && input.optionId !== 'download')
		steps = paid(tool, input, data, has);
	else if (tool === 'review_new_state' && str(data.candidateId) && characterId)
		steps = [
			{
				tool: 'accept_new_state',
				why: `Save the State if it looks right; otherwise delete_new_state. ${REVIEW_ART}`,
				args: { characterId, stateId: data.stateId as Json, candidateId: data.candidateId }
			}
		];
	else if (tool === 'accept_new_state' && characterId && str(data.stateId))
		steps = [
			...(data.jointFitNeeded === true
				? [
						{
							tool: 'fit_state_joints',
							why: 'Price measuring this State’s joints, so worn items that follow a joint and have no frames for it show on it (an item whose follow mode is off needs pose_equipment instead). Paid; tell the user the price, or skip it and those items stay hidden on this State.',
							args: { characterId, stateId: data.stateId!, dryRun: true }
						}
					]
				: []),
			show(characterId, { clipId: data.stateId })
		];
	else if (tool === 'review_appearance_edit' && str(data.candidateId) && characterId)
		steps = [
			{
				tool: 'accept_or_delete_appearance_edit',
				why: `Keep the copy if every facing looks right; otherwise choose delete. ${REVIEW_ART}`,
				args: {
					characterId,
					...(str(input.itemId) ? { itemId: input.itemId! } : {}),
					decision: 'keep',
					candidateId: data.candidateId
				}
			}
		];
	else if (tool === 'accept_or_delete_appearance_edit' && data.outcome === 'saved' && characterId)
		steps = str(data.itemId)
			? [
					{
						tool: 'wear_items',
						why: 'Wear the new copy if the user wants it on the character.',
						args: { characterId, wear: [data.itemId!] }
					},
					show(characterId)
				]
			: [
					{
						tool: 'open_character',
						why: 'Open the new character. It has Standing views only: add moves, set up its rig and fit items next.',
						args: { characterId }
					}
				];
	else if (tool === 'review_item_fix' && str(data.candidateId) && characterId)
		steps = [
			{
				tool: 'accept_or_delete_item_fix',
				why: `Keep the fix if the fixed frames look right; otherwise decision delete keeps the current frames.${data.keepNeedsFailedViews === true ? ' No view passed the checks: keep needs keepFailedViews true, only after the user agrees.' : ''} ${REVIEW_ART}`,
				args: {
					characterId,
					activityId: data.activityId as Json,
					candidateId: data.candidateId,
					decision: 'keep'
				}
			}
		];
	else if (tool === 'accept_or_delete_item_fix' && characterId)
		steps = [
			show(characterId, str(data.moveId) ? { clipId: data.moveId! } : {}),
			...(data.outcome === 'discarded' && str(data.itemId) && str(data.moveId)
				? [
						{
							tool: 'pose_equipment',
							why: 'Only if the user wants another try: add fix (repair keeps the design, redraw is a new attempt) and the same directions, then quote the new price. A new start needs a new requestId.',
							args: { characterId, itemId: data.itemId!, moveId: data.moveId!, dryRun: true }
						}
					]
				: [])
		];
	else if (tool === 'plan_import' && characterId) steps = importSteps(input, data);
	else if (tool === 'apply_import' && characterId)
		steps = [
			data.kind === 'moves' && Array.isArray(data.added) && isData(data.added[0])
				? show(characterId, { clipId: data.added[0].clipId as Json })
				: show(characterId)
		];
	else if (tool === 'set_color' && characterId)
		steps = [
			show(characterId),
			{
				tool: 'save_outfit',
				why: 'Keep the recolored look as a named outfit if the user wants it. Add name: what the user called it, or a short description of the look.',
				args: { characterId }
			}
		];
	else if (tool === 'accept_new_move' && characterId)
		steps = movePoses(characterId, input, data, delivery);
	else if (WARDROBE_EDITS.has(tool) && characterId)
		steps = [
			show(characterId, str(input.clipId) ? { clipId: input.clipId! } : {}),
			...(tool === 'randomize_look'
				? [
						{
							tool: 'save_outfit',
							why: 'Keep this look as a named outfit if the user likes it. Add name: what the user called it, or a short description of the look.',
							args: { characterId }
						}
					]
				: []),
			...(tool === 'edit_slot'
				? [
						{
							tool: 'inspect_character',
							why: 'Read the categories as they are now.',
							args: { characterId, section: 'categories' }
						}
					]
				: [])
		];
	else if (tool === 'estimate_costs' && isData(data.generations))
		steps = [
			{
				tool: 'request_budget',
				why: 'Ask the user once for the whole plan. Add purpose: one sentence naming the plan. Then price each part with its dry run.',
				args: { generations: Math.max(0.01, Number(data.generations.total)) }
			},
			NEW_CHARACTER
		];
	else if (tool === 'get_account_status' && isData(data.pixelLab) && !data.pixelLab.connected)
		steps = connectSteps(has);
	else if (tool === 'open_studio' && input.screen === 'pixellab')
		steps = [
			{
				tool: 'connect_pixellab',
				why: 'To wait until the user connects or replaces the key, ask with this instead and give a reason. You never see the key.'
			},
			{
				tool: 'disconnect_pixellab',
				why: 'Only when the user asks to forget the key: they approve it in PixelDoll.'
			}
		];
	else if (
		tool === 'get_sync_status' ||
		tool === 'manage_sync' ||
		tool === 'manage_or_delete_cloud_copy' ||
		tool === 'connect_team_library'
	)
		steps = syncSteps(data);
	else if (
		tool === 'restore_from_cloud' &&
		(data.restored === 'item' || data.restored === 'state') &&
		str(data.record)
	)
		steps = [
			{
				tool: 'inspect_character',
				why: 'See the restored part.',
				args: { characterId: data.record! }
			}
		];
	else if (
		tool === 'restore_from_cloud' ||
		(tool === 'import_cloud_folder' && Number(data.added) > 0)
	)
		steps = [{ tool: 'list_characters', why: 'Find the characters brought back from the cloud.' }];
	else if (tool === 'manage_project_folder' && characterId && data.linked)
		steps = [
			{
				tool: 'get_project_folder',
				why: 'Check the folder after this change.',
				args: { characterId }
			}
		];
	else if (tool === 'set_play_role' && characterId)
		steps = [
			str(input.role)
				? show(characterId, { playRole: input.role! })
				: show(characterId, input.ridingPose !== undefined ? { mounted: true } : {})
		];
	else if (FRAME_EDITS.has(tool) && characterId) steps = frameSteps(tool, input, data, characterId);
	else if ((tool === 'wear_items' || tool === 'wear_outfit') && characterId)
		steps = [
			show(characterId),
			{
				tool: 'save_outfit',
				why: 'Keep this look as a named outfit. Add name: what the user called it, or a short description of the look.',
				args: { characterId }
			},
			exportStep(characterId, delivery)
		];
	return steps.filter((step) => has(step.tool)).slice(0, MAX_STEPS);
}

/** The listing that holds a valid value for an input that was not found. Candidate ids depend on the tool. */
const DISCOVERY: Record<string, string> = {
	itemId: 'inspect_character',
	slot: 'inspect_character',
	clipId: 'inspect_character',
	moveId: 'inspect_character',
	stateId: 'inspect_character',
	sourceClipId: 'inspect_character',
	standingClipId: 'inspect_character',
	outfitId: 'inspect_character',
	redraw: 'inspect_character',
	// Lists of item ids or slots, and render_frames' slot -> item map.
	wear: 'inspect_character',
	takeOff: 'inspect_character',
	outfit: 'inspect_character',
	draftId: 'get_activity',
	activityId: 'get_activity',
	batchId: 'list_try_on_looks',
	trashId: 'list_trash',
	// Last: most refusals that name another id also name the character it was looked up on.
	characterId: 'list_characters'
};
/** What a list input holds, for the step's wording. */
const LOOKED_UP: Record<string, string> = {
	wear: 'item or draft id',
	takeOff: 'slot',
	outfit: 'item id for that slot'
};
const CANDIDATES: Record<string, string> = {
	inspect_try_on_look: 'list_try_on_looks',
	accept_try_on_look: 'list_try_on_looks',
	finish_try_on_look: 'list_try_on_looks',
	preview_shared_item: 'list_shared_items',
	keep_shared_item: 'list_shared_items'
};
const TOOL_NAMES = catalog.map(({ name }) => name).filter((name) => name !== 'get_activity');
/** A refusal that already names the tool that fixes it needs no generic step that could contradict it. */
const namesTool = (message: string) => {
	const words = new Set(message.split(/[^a-z_]+/));
	return TOOL_NAMES.some((name) => words.has(name));
};

/** The ids an input holds: one, a list, or the values of a slot map. */
const idsIn = (value: Json | undefined): string[] =>
	typeof value === 'string'
		? [value]
		: value && typeof value === 'object'
			? Object.values(value).flatMap((entry) => (typeof entry === 'string' ? [entry] : []))
			: [];

/** The input a not_found refusal is about: the one whose value it quotes. A refusal that quotes no value falls back to
 *  the only input that can be looked up; one that quotes an unlisted value gets no step rather than a wrong lookup. */
function lookup(tool: string, input: Data, message: string): NextStep | undefined {
	const keys = Object.keys(DISCOVERY).filter((key) => key in input);
	if ('candidateId' in input && CANDIDATES[tool]) keys.unshift('candidateId');
	const ids = keys.flatMap((key) =>
		idsIn(input[key]).map((value) => ({
			key,
			value,
			list: CANDIDATES[tool] && key === 'candidateId' ? CANDIDATES[tool] : DISCOVERY[key]
		}))
	);
	const found =
		ids.find(({ value }) => message.includes(`"${value}"`)) ??
		(!/"[^"]+"/.test(message) && ids.length === 1 ? ids[0] : undefined);
	if (!found || found.list === tool) return undefined;
	const characterId = str(input.characterId);
	const scoped = ['inspect_character', 'list_try_on_looks', 'list_shared_items'];
	return {
		tool: found.list,
		why:
			found.key === 'draftId'
				? 'Find the draft id under itemDrafts or the item receipt; never derive one from a name.'
				: `Find a valid ${LOOKED_UP[found.key] ?? found.key} here instead of "${found.value}"; never guess one.`,
		...(characterId && scoped.includes(found.list) && { args: { characterId } })
	};
}

/** How an agent gets PixelLab connected: ask in PixelDoll and wait, or open the screen and tell the user. */
function connectSteps(has: (tool: string) => boolean): NextStep[] {
	return has('connect_pixellab')
		? [
				{
					tool: 'connect_pixellab',
					why: 'Paid work needs PixelLab. Ask the user to connect it in PixelDoll and give a reason; they enter the key there and you never see it.'
				}
			]
		: [
				{
					tool: 'open_studio',
					why: 'Paid work needs PixelLab: open its screen, then ask the user to connect.',
					args: { screen: 'pixellab' }
				}
			];
}

/** The default way out of a refusal whose throw site named none, by its code. Only steps that are safe for every
 *  refusal with that code: waiting for busy work, reading what stopped, asking for a budget, or looking up a value that
 *  was not found. invalid, unsupported, canceled and failed name the problem and get no step, so an agent never loops. */
export function errorNext(
	tool: string,
	input: Data,
	error: AgentError,
	has: (tool: string) => boolean
): { next: NextStep[]; stopAction?: string } {
	const ids: Data = error.activityId ? { ids: [error.activityId] } : {};
	const named = namesTool(error.message);
	let steps: NextStep[] = [];
	if (error.code === 'busy' && tool !== 'get_activity' && !named)
		steps = [
			{
				tool: 'get_activity',
				why: 'Other work blocks this call. Wait for it to settle here, then make this call again.',
				args: { ...ids, waitSeconds: WAIT_SECONDS }
			}
		];
	else if (error.code === 'stopped_work')
		steps = [
			{
				tool: 'get_activity',
				why: 'See the stopped work and follow its nextAction or stopAction.',
				...(error.activityId && { args: ids })
			}
		];
	else if (error.code === 'budget')
		steps = [
			{
				tool: 'request_budget',
				why: 'Ask the user to approve a budget: generations is the sum of the dry-run maxGenerations of the starts you plan. Add purpose.'
			}
		];
	else if (error.code === 'not_found') steps = [lookup(tool, input, error.message) ?? []].flat();
	else if (error instanceof NotConnectedError) {
		const next = connectSteps(has).filter((step) => has(step.tool));
		return next.length
			? { next }
			: { next, stopAction: 'Ask the user to connect PixelLab in PixelDoll, then continue.' };
	}
	const next = steps.filter((step) => has(step.tool));
	return error.code === 'needs_user' && !named
		? { next, stopAction: 'Ask the user to decide this in PixelDoll, then continue.' }
		: { next };
}

/** Adds next to an object result unless the tool already reports its own. */
export function withNext(result: ToolResult, steps: NextStep[]): ToolResult {
	if (!steps.length || !isData(result.data) || 'next' in result.data) return result;
	return { ...result, data: { ...result.data, next: steps as unknown as Json } };
}
