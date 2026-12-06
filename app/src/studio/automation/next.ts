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
const FRESH_ID = '<new UUID v4>';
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
const PAID = new Set(Object.values(PAID_BY_KIND));
const MAX_STEPS = 4;

function show(characterId: string | undefined, extra: Data = {}): NextStep {
	return {
		tool: 'render_frames',
		why: `See the result as a PNG. Omit move for the standing pose. ${DIRECTION_WORDS}`,
		args: { ...(characterId ? { characterId } : {}), ...extra }
	};
}

function exportStep(characterId: string): NextStep {
	return {
		tool: 'export_character',
		why: 'Export per-layer spritesheets for a game engine.',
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
	if (list.some((c) => c.demo === true))
		steps.push({
			tool: 'copy_demo_character',
			why: 'The demo is read-only. Copy it to get an editable character.'
		});
	const shown = str(editable?.id) ?? str(list[0]?.id);
	if (shown) steps.push(show(shown, { directions: ['north'] }));
	return steps;
}

function character(data: Data): NextStep[] {
	const id = str(data.id);
	if (!id) return [];
	if (data.editable === false)
		return [
			{
				tool: 'copy_demo_character',
				why: 'This character is read-only. Copy it, then open the copy to edit.'
			},
			show(id)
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
	if (data.dryRun !== true || typeof data.maxGenerations !== 'number') return [];
	const { dryRun: _dryRun, ...start } = input;
	const quote = str(data.quote);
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
			why: 'Start it with the same arguments. Use a new requestId once; to recover, repeat that same id.',
			args: { ...start, ...(quote ? { expectedQuote: quote } : {}), requestId: FRESH_ID }
		}
	];
}

/** One step per settled receipt: what the user reviews or sees next. */
function activity(data: Data): NextStep[] {
	const work = (
		Array.isArray(data.matched) ? data.matched : ((data.agentWork as Json[]) ?? [])
	).filter(isData);
	const steps: NextStep[] = [];
	for (const entry of work) {
		const characterId = str(entry.characterId);
		const target = str(entry.targetId);
		const outcome = entry.outcome;
		const retry = PAID_BY_KIND[String(entry.kind)];
		if (outcome === 'review' && entry.kind === 'move' && characterId)
			steps.push({
				tool: 'render_frames',
				why: 'Review the new move, then accept_move or discard_move with its candidateId.',
				args: { characterId, review: true }
			});
		else if (outcome === 'review' && characterId && target)
			steps.push({
				tool: 'inspect_item',
				why: 'Review the draft, then accept_draft or discard_draft with its candidateId.',
				args: { characterId, draftId: target }
			});
		else if (outcome === 'created' && entry.kind === 'character' && (target ?? characterId))
			steps.push({
				tool: 'open_character',
				why: 'Open the new character to dress it.',
				args: { characterId: (target ?? characterId)! }
			});
		else if (outcome === 'saved' && characterId)
			steps.push(show(characterId, str(entry.moveId) ? { move: entry.moveId } : {}));
		else if ((outcome === 'failed' || outcome === 'canceled') && retry && characterId)
			steps.push({
				tool: retry,
				why: 'This work did not finish. Price it again before a new start with a new requestId.',
				args: { characterId, dryRun: true }
			});
	}
	if (work.some((entry) => entry.outcome === 'unknown' || entry.outcome === 'stopped'))
		steps.unshift({
			tool: 'get_activity',
			why: 'An outcome is not settled. Never resend that paid call; ask the user to check Activity in Studio.'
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
	else if (tool === 'get_activity') steps = activity(data);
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
				why: 'Keep the draft if the frames look right; otherwise discard_draft.',
				args: { characterId, draftId: input.draftId as Json, candidateId: data.candidateId }
			}
		];
	else if (tool === 'accept_draft' && characterId)
		steps = [
			show(characterId),
			{
				tool: 'pose_equipment',
				why: 'Fit the item to another move. Price it with dryRun first.',
				args: { characterId, itemId: '<item id>', moveId: '<move id>', dryRun: true }
			}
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
