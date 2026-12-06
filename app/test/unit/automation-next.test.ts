import { expect, test } from 'vitest';
import type { Json } from '../../src/studio/automation/contract.ts';
import { nextSteps, withNext } from '../../src/studio/automation/next.ts';

const all = () => true;
const tools = (steps: { tool: string }[]) => steps.map(({ tool }) => tool);

test('points a demo-only library to an editable copy and the back view', () => {
	const steps = nextSteps(
		'list_characters',
		{},
		{ open: 'fixture:s2', characters: [{ id: 'fixture:s2', demo: true, editable: false }] },
		all
	);
	expect(steps).toEqual([
		expect.objectContaining({ tool: 'copy_demo_character' }),
		expect.objectContaining({
			tool: 'render_frames',
			args: { characterId: 'fixture:s2', directions: ['north'] }
		})
	]);
});

test('sends a read-only character to copy and an unopened one to open', () => {
	expect(
		tools(nextSteps('inspect_character', {}, { id: 'fixture:s2', editable: false }, all))
	).toEqual(['copy_demo_character', 'render_frames']);
	expect(
		nextSteps('inspect_character', {}, { id: 'rig-1', editable: true, open: false }, all)[0]
	).toEqual(expect.objectContaining({ tool: 'open_character', args: { characterId: 'rig-1' } }));
	expect(
		tools(nextSteps('inspect_character', {}, { id: 'rig-1', editable: true, open: true }, all))
	).toEqual(['render_frames', 'create_item', 'add_move', 'export_character']);
});

test('a dry run leads to a budget and a quoted start, only where the budget tool exists', () => {
	const input = { characterId: 'rig-1', slot: 'head', prompt: 'fur hat', dryRun: true };
	const data = { started: false, dryRun: true, maxGenerations: 3, quote: 'q1' };
	const desktop = nextSteps('create_item', input, data, all);
	expect(desktop).toEqual([
		expect.objectContaining({
			tool: 'request_budget',
			args: expect.objectContaining({ generations: 3 })
		}),
		expect.objectContaining({
			tool: 'create_item',
			args: {
				characterId: 'rig-1',
				slot: 'head',
				prompt: 'fur hat',
				expectedQuote: 'q1',
				requestId: '<new UUID v4>'
			}
		})
	]);
	const webmcp = nextSteps('create_item', input, data, (tool) => tool !== 'request_budget');
	expect(tools(webmcp)).toEqual(['create_item']);
	expect(nextSteps('create_item', input, { started: false, code: 'needs_user' }, all)).toEqual([]);
	expect(nextSteps('create_item', {}, { activityId: 'paid:1', outcome: 'queued' }, all)).toEqual([
		expect.objectContaining({ tool: 'get_activity', args: { ids: ['paid:1'], waitSeconds: 30 } })
	]);
});

test('activity outcomes lead to review, the new character or recovery without resending', () => {
	const data: Json = {
		stillRunning: false,
		matched: [
			{ kind: 'item', outcome: 'review', characterId: 'rig-1', targetId: 'draft-1' },
			{ kind: 'move', outcome: 'review', characterId: 'rig-1' },
			{ kind: 'character', outcome: 'created', characterId: '', targetId: 'rig-2' }
		]
	};
	expect(nextSteps('get_activity', { ids: ['a'] }, data, all)).toEqual([
		expect.objectContaining({
			tool: 'inspect_item',
			args: { characterId: 'rig-1', draftId: 'draft-1' }
		}),
		expect.objectContaining({
			tool: 'render_frames',
			args: { characterId: 'rig-1', review: true }
		}),
		expect.objectContaining({ tool: 'open_character', args: { characterId: 'rig-2' } })
	]);
	const unknown = nextSteps(
		'get_activity',
		{},
		{ agentWork: [{ kind: 'item', outcome: 'unknown', characterId: 'rig-1' }] },
		all
	);
	expect(unknown).toEqual([
		expect.objectContaining({ tool: 'get_activity', why: expect.stringContaining('Never resend') })
	]);
});

test('next is added once and never replaces a result of its own', () => {
	const steps = [{ tool: 'render_frames', why: 'See it.' }];
	expect(withNext({ data: { ok: true } }, steps).data).toEqual({ ok: true, next: steps });
	expect(withNext({ data: { next: 'Reconnect.' } }, steps).data).toEqual({ next: 'Reconnect.' });
	expect(withNext({ data: [1] }, steps).data).toEqual([1]);
});
