import { expect, test } from 'vitest';
import guide from '../../src/studio/automation/guide.md?raw';
import catalog from '../../src/studio/automation/catalog.json';
import { AgentError, LOST_EARLIER, type Json } from '../../src/studio/automation/contract.ts';
import {
	errorNext,
	nextSteps,
	waitCapSeconds,
	withNext
} from '../../src/studio/automation/next.ts';
import { receiptView, type Receipt } from '../../src/studio/automation/paid/ledger.ts';

const all = () => true;
const tools = (steps: { tool: string }[]) => steps.map(({ tool }) => tool);
/** What get_activity reports for a paid receipt. */
const receipt = (fields: Partial<Receipt> & Pick<Receipt, 'kind' | 'outcome'>) =>
	receiptView({
		fingerprint: 'f',
		activityId: 'paid:1',
		characterId: 'rig-1',
		name: 'work',
		startedAt: '2026-12-01T00:00:00.000Z',
		started: true,
		price: { maxGenerations: 2 },
		...fields
	}) as unknown as Json;

test('points a demo-only library to an editable copy and the back view', () => {
	const steps = nextSteps(
		'list_characters',
		{},
		{ open: 'fixture:s2', characters: [{ id: 'fixture:s2', demo: true, editable: false }] },
		all
	);
	expect(steps).toEqual([
		expect.objectContaining({
			tool: 'render_frames',
			args: { characterId: 'fixture:s2', directions: ['north'] }
		}),
		expect.objectContaining({ tool: 'copy_demo_character' }),
		// A request for a new character is not steered to the demo.
		expect.objectContaining({ tool: 'create_character', args: {} })
	]);
});

test('sends a read-only character to copy and an unopened one to open', () => {
	expect(
		tools(nextSteps('inspect_character', {}, { id: 'fixture:s2', editable: false }, all))
	).toEqual(['render_frames', 'copy_demo_character']);
	expect(
		nextSteps('inspect_character', {}, { id: 'rig-1', editable: true, open: false }, all)[0]
	).toEqual(expect.objectContaining({ tool: 'open_character', args: { characterId: 'rig-1' } }));
	expect(
		tools(nextSteps('inspect_character', {}, { id: 'rig-1', editable: true, open: true }, all))
	).toEqual(['render_frames', 'create_item', 'add_move', 'export_character']);
});

test('a dry run leads directly to a capped start on desktop and WebMCP', () => {
	const input = { characterId: 'rig-1', slot: 'head', prompt: 'fur hat', dryRun: true };
	const data = { started: false, dryRun: true, maxGenerations: 3, quote: 'q1' };
	for (const has of [all, (tool: string) => tool !== 'request_budget'])
		expect(nextSteps('create_item', input, data, has)).toEqual([
			expect.objectContaining({
				tool: 'create_item',
				args: { characterId: 'rig-1', slot: 'head', prompt: 'fur hat', maxGenerations: 3 },
				why: expect.stringContaining('Start with these arguments.')
			})
		]);
	expect(nextSteps('create_item', input, { started: false, code: 'needs_user' }, all)).toEqual([]);
	expect(
		nextSteps('create_item', {}, { activityId: 'paid:1', outcome: 'waiting_approval' }, all)
	).toEqual([
		expect.objectContaining({ tool: 'get_activity', args: { ids: ['paid:1'], waitSeconds: 110 } })
	]);
});

test('price and warning refusals return a revised quote for review', () => {
	const input = { characterId: 'rig-1', itemId: 'cape', moveId: 'walk', expectedQuote: 'q1' };
	const changed = { started: false, status: 'quote_changed', maxGenerations: 4, quote: 'q2' };
	expect(nextSteps('pose_equipment', { ...input, requestId: 'r1' }, changed, all)).toEqual([
		expect.objectContaining({
			args: {
				characterId: 'rig-1',
				itemId: 'cape',
				moveId: 'walk',
				expectedQuote: 'q2',
				requestId: 'r1'
			}
		})
	]);
	expect(
		nextSteps(
			'pose_equipment',
			{ ...input, maxGenerations: 3 },
			{ ...changed, status: 'price_above_cap' },
			all
		)[0]?.why
	).toContain('only if the user agrees to the higher price');
	const warned = { started: false, status: 'warnings_required', warnings: ['w'], quote: 'q1' };
	const [step] = nextSteps('pose_equipment', input, warned, all);
	expect(step.args).not.toHaveProperty('acceptWarnings');
	expect(step.why).toMatch(/only after they agree, start again with acceptWarnings true/);
});

test('a changed choice leads to a dry run without reusing spending arguments', () => {
	const input = {
		characterId: 'rig-1',
		action: 'walk',
		model: 'pixminimax',
		requestId: 'r1',
		expectedQuote: 'q1',
		maxGenerations: 2,
		acceptWarnings: true
	};
	const data = { started: false, status: 'choice_changed', model: 'skeleton-v3', quote: 'q2' };
	expect(nextSteps('add_move', input, data, all)).toEqual([
		{
			tool: 'add_move',
			why: expect.stringContaining('Preview the available model, directions and frames'),
			args: { characterId: 'rig-1', action: 'walk', model: 'pixminimax', dryRun: true }
		}
	]);
});

test.each([
	['create_item', { characterId: 'rig-1', slot: 'head' }, { characterId: 'rig-1', slot: 'head' }],
	[
		'add_move',
		{ characterId: 'rig-1', startFrom: { clip: 'walk', cell: 2 }, direction: 'south' },
		{ characterId: 'rig-1', startFrom: { clip: 'walk', cell: 2 } }
	],
	[
		'create_state',
		{ characterId: 'rig-1', sourceClipId: 'walk', frame: 0 },
		{ characterId: 'rig-1', sourceClipId: 'walk', frame: 0 }
	]
] as const)('enhance follows up with %s using the target from context', (tool, context, target) => {
	const steps = nextSteps(
		'enhance_prompt',
		{ context },
		{ outcome: 'enhanced', enhancedText: 'Rewritten prompt', usedFor: { tool, field: 'prompt' } },
		all
	);
	expect(steps).toEqual([
		{
			tool,
			why: expect.stringContaining('Show the enhanced text to the user.'),
			args: { ...target, prompt: 'Rewritten prompt' }
		}
	]);
});

test('activity outcomes lead to review, the new character or recovery without resending', () => {
	const data: Json = {
		stillRunning: false,
		matched: [
			receipt({ kind: 'item', outcome: 'review', targetId: 'draft-1' }),
			receipt({ kind: 'move', outcome: 'review', moveId: 'jump' }),
			receipt({ kind: 'character', outcome: 'created', characterId: 'rig-2' }),
			receipt({ kind: 'variation', outcome: 'review', targetId: 'batch-1' })
		]
	};
	expect(nextSteps('get_activity', { ids: ['a'] }, data, all)).toEqual([
		expect.objectContaining({
			tool: 'inspect_item',
			args: { characterId: 'rig-1', draftId: 'draft-1' },
			why: expect.stringContaining('candidateId')
		}),
		expect.objectContaining({
			tool: 'render_frames',
			args: { characterId: 'rig-1', review: true, clipId: 'jump' }
		}),
		expect.objectContaining({ tool: 'open_character', args: { characterId: 'rig-2' } }),
		expect.objectContaining({
			tool: 'list_try_on_looks',
			args: { characterId: 'rig-1' },
			why: expect.stringContaining('batch-1')
		})
	]);
	const draft = { id: 'draft-2', characterId: 'rig-1', slot: 'head', outcome: 'review' };
	expect(nextSteps('get_activity', {}, { agentWork: [], matched: [draft] }, all)).toEqual([
		expect.objectContaining({
			tool: 'inspect_item',
			args: { characterId: 'rig-1', draftId: 'draft-2' }
		})
	]);
	const unknown = nextSteps(
		'get_activity',
		{},
		{ agentWork: [receipt({ kind: 'item', outcome: 'unknown' })] },
		all
	);
	expect(unknown).toEqual([
		expect.objectContaining({ tool: 'get_activity', why: expect.stringContaining('Never resend') })
	]);
});

test('a stopped Move points to clearing it instead of a re-price that admission refuses', () => {
	const stoppedWork = (owned: boolean) => ({
		agentWork: [
			receipt({ kind: 'move', outcome: 'failed', moveId: 'walk' }),
			receipt({ kind: 'equipment', outcome: 'failed', targetId: 'bow', moveId: 'walk' })
		].map((entry) => ({
			...(entry as object),
			...(owned ? {} : { ownedByThisConnection: false })
		})),
		move: {
			activityId: 'paid:1',
			characterId: 'rig-1',
			outcome: 'stopped',
			nextAction: 'Ask the user.'
		},
		moveAdmission: { code: 'stopped_work', nextAction: 'Ask the user.' }
	});
	const steps = nextSteps('get_activity', {}, stoppedWork(true) as Json, all);
	expect(tools(steps)).not.toContain('add_move');
	expect(tools(steps)).not.toContain('pose_equipment');
	expect(steps.filter(({ tool }) => tool === 'review_paid_attempt')).toEqual([
		expect.objectContaining({
			args: { activityId: 'paid:1' },
			why: expect.stringMatching(/recovery options.*choose_paid_option/)
		})
	]);
	// Without the review tool, the admission's own action is the way out.
	const studio = nextSteps(
		'get_activity',
		{},
		stoppedWork(true) as Json,
		(tool) => tool !== 'review_paid_attempt'
	);
	expect(studio).toContainEqual(
		expect.objectContaining({ tool: 'get_activity', why: expect.stringContaining('Ask the user.') })
	);
	expect(tools(studio)).not.toContain('add_move');
});

test('a failed paid creation or item leads to its paid review, whose options are priced or run free', () => {
	for (const kind of ['character', 'item'] as const)
		expect(
			nextSteps('get_activity', {}, { agentWork: [receipt({ kind, outcome: 'failed' })] }, all)[0]
		).toMatchObject({ tool: 'review_paid_attempt', args: { activityId: 'paid:1' } });
	// Without the review tool, the receipt is priced again as before.
	expect(
		tools(
			nextSteps(
				'get_activity',
				{},
				{ agentWork: [receipt({ kind: 'character', outcome: 'failed' })] },
				(tool) => tool !== 'review_paid_attempt'
			)
		)
	).toContain('create_character');
	const options = [
		{ id: 'finish', generations: 0, paid: false },
		{ id: 'retry', generations: 4, paid: true }
	];
	expect(
		nextSteps(
			'review_paid_attempt',
			{ activityId: 'paid:1' },
			{ activityId: 'paid:1', kind: 'character', options },
			all
		)
	).toEqual([
		expect.objectContaining({
			tool: 'choose_paid_option',
			args: { activityId: 'paid:1', optionId: 'finish' }
		}),
		expect.objectContaining({
			tool: 'choose_paid_option',
			args: { activityId: 'paid:1', optionId: 'retry', maxGenerations: 4 }
		}),
		expect.objectContaining({
			tool: 'delete_result',
			args: { result: 'failed_character', activityId: 'paid:1' }
		})
	]);
	// A paid option's dry run leads on like any paid start; a download has nothing to follow.
	const priced = nextSteps(
		'choose_paid_option',
		{ activityId: 'paid:1', optionId: 'retry', dryRun: true },
		{ started: false, dryRun: true, maxGenerations: 3, quote: 'q'.repeat(64), requestId: 'r' },
		all
	);
	expect(priced).toMatchObject([
		{ tool: 'choose_paid_option', args: { requestId: 'r', maxGenerations: 3 } }
	]);
	expect(
		nextSteps(
			'choose_paid_option',
			{ activityId: 'paid:1', optionId: 'download' },
			{ activityId: 'paid:1', delivery: 'started' },
			all
		)
	).toEqual([]);
});

test('a failed setup that still holds its character points to dismissing it, not a refused re-price', () => {
	const held = {
		...(receipt({ kind: 'setup', outcome: 'failed' }) as object),
		holdsCharacter: true,
		error: 'joints: PixelLab could not find all 18 valid joints on a standing frame.'
	};
	const steps = nextSteps('get_activity', {}, { agentWork: [held] } as Json, all);
	expect(tools(steps)).not.toContain('setup_character_rig');
	expect(steps).toContainEqual(
		expect.objectContaining({
			tool: 'resolve_stopped_move',
			args: { activityId: 'paid:1', characterId: 'rig-1', action: 'dismiss' },
			why: expect.stringContaining('18 valid joints')
		})
	);
	// Once Studio or the dismissal cleared it, the receipt prices setup again.
	const cleared = nextSteps(
		'get_activity',
		{},
		{ agentWork: [receipt({ kind: 'setup', outcome: 'failed' })] },
		all
	);
	expect(tools(cleared)).toContain('setup_character_rig');
});

test('failed work starts again with what its receipt knows, and stopped foreign work asks for control', () => {
	const failed = nextSteps(
		'get_activity',
		{},
		{
			agentWork: [
				receipt({ kind: 'equipment', outcome: 'failed', targetId: 'cape', moveId: 'walk' }),
				receipt({ kind: 'item', outcome: 'canceled', targetId: 'draft-1' }),
				receipt({ kind: 'character', outcome: 'failed' })
			]
		},
		all
	);
	expect(failed).toEqual([
		expect.objectContaining({
			tool: 'pose_equipment',
			args: { characterId: 'rig-1', moveId: 'walk' },
			why: expect.stringContaining('itemId')
		}),
		expect.objectContaining({
			tool: 'create_item',
			args: { characterId: 'rig-1' },
			why: expect.stringContaining('slot and prompt')
		}),
		// A failed creation has a paid review first: its results may be reused for free.
		expect.objectContaining({ tool: 'review_paid_attempt', args: { activityId: 'paid:1' } })
	]);
	const foreign = {
		agentWork: [
			{
				...(receipt({ kind: 'move', outcome: 'stopped', moveId: 'jump' }) as object),
				ownedByThisConnection: false
			}
		] as Json[]
	};
	expect(nextSteps('get_activity', {}, foreign, all)).toEqual([
		expect.objectContaining({
			tool: 'request_operation_control',
			args: { activityId: 'paid:1', characterId: 'rig-1' }
		})
	]);
	expect(
		tools(nextSteps('get_activity', {}, foreign, (tool) => tool !== 'request_operation_control'))
	).toEqual(['get_activity']);
});

test('a State continuation follows the original review owner without moving its charge receipt', () => {
	for (const owned of [false, true]) {
		const agentWork = [
			{
				...(receipt({ kind: 'state', outcome: 'review' }) as object),
				activityId: 'paid:continuation',
				stateId: 'happy',
				ownedByThisConnection: !owned,
				stateControl: { activityId: 'paid:original', ownedByThisConnection: owned }
			}
		];
		expect(nextSteps('get_activity', {}, { agentWork }, all)).toEqual([
			expect.objectContaining(
				owned
					? { tool: 'get_activity', args: { ids: ['paid:original'] } }
					: {
							tool: 'request_operation_control',
							args: { activityId: 'paid:original', characterId: 'rig-1' }
						}
			)
		]);
	}
});

test('a review another connection owns points to control, and control leads to the free decision', () => {
	const foreign = (kind: string, extra: Record<string, Json> = {}) => ({
		agentWork: [
			{
				...(receipt({ kind: kind as Receipt['kind'], outcome: 'review' }) as object),
				...extra,
				ownedByThisConnection: false
			}
		] as Json[]
	});
	for (const [kind, extra] of [
		['item', { draftId: 'sword' }],
		['state', { stateId: 'happy' }],
		['equipment', { moveId: 'slash' }]
	] as const)
		expect(nextSteps('get_activity', {}, foreign(kind, extra), all)).toEqual([
			{
				tool: 'request_operation_control',
				why: expect.stringContaining('asks the user in PixelDoll and spends nothing'),
				args: { activityId: 'paid:1', characterId: 'rig-1' }
			}
		]);
	// Any connection may decide a move, so it needs no control.
	expect(tools(nextSteps('get_activity', {}, foreign('move', { moveId: 'slash' }), all))).toEqual([
		'render_frames'
	]);
	const granted = {
		...(receipt({ kind: 'item', outcome: 'review', targetId: 'sword' }) as object),
		control: 'granted'
	} as Json;
	expect(nextSteps('request_operation_control', {}, granted, all)).toEqual([
		expect.objectContaining({
			tool: 'inspect_item',
			args: { characterId: 'rig-1', draftId: 'sword' }
		})
	]);
});

test('a saved item poses on the moves it lacks with real ids, then more pieces, then export', () => {
	const missingCoverage = [
		{ itemId: 'hat', moveId: 'walk', directions: ['south'], fixable: 'pose' },
		{ itemId: 'cape', moveId: 'walk', directions: ['south'], fixable: 'pose' },
		{ itemId: 'hat', moveId: 'attack', directions: ['east'], fixable: 'pose' },
		// The body has no jump frames facing north: posing cannot fill it, so it is not a pose step.
		{ itemId: 'hat', moveId: 'jump', directions: ['north'], fixable: 'bodyMissing' }
	];
	const steps = nextSteps(
		'accept_draft',
		{ characterId: 'rig-1', draftId: 'd', candidateId: 'c' },
		{ saved: true, itemId: 'hat', characterId: 'rig-1', missingCoverage },
		all
	);
	// The pose the item still needs leads, because a reply carries only the first hint and a fork.
	expect(tools(steps)).toEqual([
		'pose_equipment',
		'render_frames',
		'create_item',
		'export_character'
	]);
	expect(steps[0]).toMatchObject({
		args: { characterId: 'rig-1', itemId: 'hat', moveId: 'walk' },
		why: expect.stringContaining('walk, attack')
	});
	expect(steps[2].why).toMatch(/^Only if the user's request names another piece/);
	expect(steps[3].why).toMatch(/^Only when every piece .* is posed/);
	expect(guide).toContain('Only delivery verified is complete');
	expect(guide).toContain('Accept only if imageDelivery.status is delivered');
	// An item saved by itself continues the same way from inspect_item, with no draft to accept.
	expect(
		nextSteps(
			'inspect_item',
			{ characterId: 'rig-1', itemId: 'hat' },
			{ id: 'hat', characterId: 'rig-1', missingCoverage },
			all
		)
	).toEqual(steps);
	// No move lacks it: no pose step.
	expect(
		tools(nextSteps('accept_draft', {}, { saved: true, itemId: 'hat', characterId: 'rig-1' }, all))
	).toEqual(['render_frames', 'create_item', 'export_character']);
});

test('a dry run passes on its own requestId for the start', () => {
	const input = { characterId: 'rig-1', itemId: 'cape', moveId: 'walk', dryRun: true };
	const requestId = crypto.randomUUID();
	const [start] = nextSteps(
		'pose_equipment',
		input,
		{ started: false, dryRun: true, maxGenerations: 2, quote: 'q1', requestId },
		(tool) => tool !== 'request_budget'
	);
	expect(start).toMatchObject({
		tool: 'pose_equipment',
		args: { characterId: 'rig-1', itemId: 'cape', moveId: 'walk', maxGenerations: 2, requestId },
		why: expect.stringContaining('Start with these arguments')
	});
});

test('a dry run of a request that already started follows it instead of starting again', () => {
	const steps = nextSteps(
		'create_item',
		{ characterId: 'rig-1', slot: 'head', prompt: 'hat', dryRun: true },
		{
			started: false,
			dryRun: true,
			maxGenerations: 2,
			quote: 'q1',
			existingActivityId: 'paid:1',
			pendingReceipt: { outcome: 'running' }
		},
		all
	);
	expect(steps).toEqual([
		{
			tool: 'get_activity',
			why: expect.stringContaining('already started'),
			args: { ids: ['paid:1'], waitSeconds: 110 }
		}
	]);
	const finished = nextSteps(
		'create_item',
		{ characterId: 'rig-1', slot: 'head', prompt: 'hat', dryRun: true },
		{ dryRun: true, existingActivityId: 'paid:1', pendingReceipt: { outcome: 'saved' } },
		all
	);
	expect(finished[0].why).toContain('another copy');
	expect(finished[0].why).not.toContain('do not start');
	// Lost work never finishes, so the hint reads its receipt without waiting.
	const lost = nextSteps(
		'create_item',
		{ characterId: 'rig-1', slot: 'head', prompt: 'hat', dryRun: true },
		{ dryRun: true, existingActivityId: 'paid:1', nextAction: LOST_EARLIER },
		all
	);
	expect(lost).toEqual([{ tool: 'get_activity', why: LOST_EARLIER, args: { ids: ['paid:1'] } }]);
});

test('running work from an earlier connection is waited for, never taken over or restarted', () => {
	const running = {
		...(receipt({ kind: 'item', outcome: 'running', targetId: 'hood' }) as object),
		ownedByThisConnection: false
	};
	const steps = nextSteps(
		'get_activity',
		{},
		{ agentWork: [running] as Json[], stillRunning: true },
		all
	);
	expect(steps).toEqual([
		{
			tool: 'get_activity',
			why: expect.stringMatching(/may already be charged.*do not cancel or restart/),
			// The ids keep its outcome visible after it settles, when unasked listings hide it.
			args: { ids: ['paid:1'], waitSeconds: 110 }
		}
	]);
	const draft = { id: 'hood', slot: 'head', outcome: 'running', ownedByThisConnection: false };
	expect(
		nextSteps('get_activity', {}, { agentWork: [], itemDrafts: [draft], stillRunning: true }, all)
	).toEqual([expect.objectContaining({ why: expect.stringContaining('earlier connection') })]);
});

test('a saved item is inspected by itemId, since no draft is left to accept', () => {
	const saved = receipt({ kind: 'item', outcome: 'saved', targetId: 'winter_trousers' });
	expect(saved).toMatchObject({ itemId: 'winter_trousers' });
	expect(saved).not.toHaveProperty('draftId');
	expect(receipt({ kind: 'item', outcome: 'review', targetId: 'hood' })).toMatchObject({
		draftId: 'hood'
	});
	expect(nextSteps('get_activity', {}, { agentWork: [saved] }, all)).toEqual([
		expect.objectContaining({
			tool: 'inspect_item',
			args: { characterId: 'rig-1', itemId: 'winter_trousers' },
			why: expect.stringContaining('worn if its slot was empty')
		})
	]);
});

test('an export with missing item frames poses them; Desktop exports name their verified delivery', () => {
	const missingCoverage = [
		{
			itemId: 'cloak',
			item: 'Winter cloak',
			moveId: 'walk',
			directions: ['south'],
			fixable: 'pose'
		},
		{
			itemId: 'cloak',
			item: 'Winter cloak',
			moveId: 'jump',
			directions: ['north'],
			fixable: 'pose'
		},
		{ itemId: 'hat', item: 'Hat', moveId: 'walk', directions: ['east'], fixable: 'pose' }
	];
	const steps = nextSteps(
		'export_character',
		{},
		{ result: 'saved', characterId: 'rig-1', missingCoverage },
		all
	);
	expect(steps.map(({ args }) => args)).toEqual([
		{ characterId: 'rig-1', itemId: 'cloak', moveId: 'walk' },
		{ characterId: 'rig-1', itemId: 'cloak', moveId: 'jump' }
	]);
	// The third gap is not a step, but the agent learns it exists.
	expect(steps[1].why).toContain('1 more gap is in missingCoverage');
	expect(nextSteps('export_character', {}, { result: 'saved', characterId: 'rig-1' }, all)).toEqual(
		[]
	);
	const open = { id: 'rig-1', editable: true, open: true };
	const exportArgs = (delivery?: string) =>
		nextSteps('inspect_character', {}, open, all, delivery).find(
			({ tool }) => tool === 'export_character'
		)?.args;
	// The engine is the user's choice: the step lists the engines instead of picking one.
	expect(exportArgs('folder')).toEqual({ characterId: 'rig-1', delivery: 'folder' });
	expect(exportArgs()).toEqual({ characterId: 'rig-1' });
	const why = nextSteps('inspect_character', {}, open, all).find(
		({ tool }) => tool === 'export_character'
	)?.why;
	expect(why).toContain('requested engine');
	expect(
		catalog.find(({ name }) => name === 'export_character')?.inputSchema.properties?.engine?.enum
	).toEqual(expect.arrayContaining(['godot', 'unity']));
});

test('an export gap names the tool that can fill it: pose, remake or the body move', () => {
	const missingCoverage: Json[] = [
		{
			itemId: 'cape_red',
			item: 'Red cape',
			moveId: 'punch',
			directions: ['south'],
			fixable: 'remake',
			slot: 'back',
			prompt: 'a red cape'
		},
		{
			itemId: 'cape_red',
			item: 'Red cape',
			moveId: 'punch',
			directions: ['east'],
			fixable: 'bodyMissing'
		},
		{ itemId: 'hood', item: 'Hood', moveId: 'punch', directions: ['east'], fixable: 'bodyMissing' }
	];
	const steps = nextSteps(
		'export_character',
		{},
		{ result: 'saved', characterId: 'rig-1', missingCoverage },
		all
	);
	expect(tools(steps)).toEqual(['create_item', 'add_move']);
	expect(steps[0]).toMatchObject({
		args: {
			characterId: 'rig-1',
			slot: 'back',
			prompt: 'a red cape',
			name: 'Red cape'
		},
		why: expect.stringContaining('no saved design')
	});
	// One body gap per move, however many items it hides.
	expect(steps[1]).toMatchObject({
		args: { characterId: 'rig-1', redraw: 'punch' },
		why: expect.stringContaining('The body itself has no punch frames facing east')
	});
});

test('a saved item that is not worn is put on before its moves are posed', () => {
	const steps = nextSteps(
		'inspect_item',
		{ characterId: 'rig-1', itemId: 'hood_2' },
		{ id: 'hood_2', characterId: 'rig-1', worn: false },
		all
	);
	expect(steps[0]).toEqual(
		expect.objectContaining({
			tool: 'wear_items',
			args: { characterId: 'rig-1', wear: ['hood_2'] }
		})
	);
	expect(
		tools(
			nextSteps(
				'inspect_item',
				{ characterId: 'rig-1', itemId: 'hood' },
				{ id: 'hood', characterId: 'rig-1', worn: true },
				all
			)
		)
	).not.toContain('wear_items');
});

test('a character without a measured rig prices setup before held items and posing', () => {
	const setup = expect.objectContaining({
		tool: 'setup_character_rig',
		args: { characterId: 'rig-1' }
	});
	const open = { id: 'rig-1', editable: true, open: true };
	expect(
		nextSteps('inspect_character', {}, { ...open, rigSetup: { hasMeasuredRig: false } }, all)[0]
	).toEqual(setup);
	expect(
		tools(nextSteps('inspect_character', {}, { ...open, rigSetup: { hasMeasuredRig: true } }, all))
	).not.toContain('setup_character_rig');
	// The item quote now covers its own setup.
	const dryRun = {
		dryRun: true,
		maxGenerations: 4,
		quote: 'q',
		requestId: 'r',
		warnings: ['held'],
		rigSetupFirst: { tool: 'setup_character_rig', generations: 0.75 }
	};
	const steps = nextSteps(
		'create_item',
		{ characterId: 'rig-1', slot: 'main_hand', prompt: 'a bow', dryRun: true },
		dryRun,
		all
	);
	expect(tools(steps)).toEqual(['create_item']);
	// The new character's step says why setup comes next.
	expect(
		nextSteps(
			'get_activity',
			{},
			{ agentWork: [receipt({ kind: 'character', outcome: 'created' })] },
			all
		)[0].why
	).toContain('setup_character_rig');
});

test('asks for acceptWarnings only on tools whose start takes it', () => {
	const dryRun = { dryRun: true, maxGenerations: 4, quote: 'q', requestId: 'r', warnings: ['w'] };
	const why = (tool: string) =>
		nextSteps(tool, { characterId: 'rig-1', dryRun: true }, dryRun, all).find(
			(step) => step.tool === tool
		)!.why;
	expect(why('create_item')).toContain('add acceptWarnings true');
	expect(why('setup_character_rig')).not.toContain('add acceptWarnings');
	expect(why('setup_character_rig')).toContain('takes no acceptWarnings');
});

test('a kept move poses all its items in one start and ends with export', () => {
	const input = { characterId: 'rig-1', moveId: 'slash', candidateId: 'c' };
	const steps = nextSteps(
		'accept_new_move',
		input,
		{ characterId: 'rig-1', moveId: 'slash', outcome: 'saved', equipmentToPose: ['sword', 'cape'] },
		all
	);
	expect(tools(steps)).toEqual(['pose_equipment', 'export_character']);
	expect(steps[0].args).toEqual({
		characterId: 'rig-1',
		itemIds: ['sword', 'cape'],
		moveId: 'slash'
	});
	expect(steps[0].why).toContain('sword, cape');
	const one = { ...input, equipmentToPose: ['sword'] };
	expect(nextSteps('accept_new_move', input, one, all)[0].args).toMatchObject({ itemId: 'sword' });
	const none = { characterId: 'rig-1', moveId: 'slash', equipmentToPose: [] };
	expect(tools(nextSteps('accept_new_move', input, none, all))).toEqual(['export_character']);
	const unread = { characterId: 'rig-1', moveId: 'slash', equipmentToPose: null };
	const [pose] = nextSteps('accept_new_move', input, unread, all);
	expect(pose.args).not.toHaveProperty('itemId');
	expect(pose.args).not.toHaveProperty('itemIds');
	expect(pose.why).toContain('inspect_character');
});

test('posed equipment is shown and then exported after the remaining poses; a fix is not', () => {
	const saved = receipt({ kind: 'equipment', outcome: 'saved', moveId: 'walk', targetId: 'cape' });
	const steps = nextSteps('get_activity', {}, { agentWork: [saved, saved] }, all);
	expect(tools(steps)).toEqual(['render_frames', 'render_frames', 'export_character']);
	expect(steps[2].why).toMatch(/^Only after posing the remaining items/);
	const fixed = { ...(saved as object), fix: 'repair' } as Json;
	expect(tools(nextSteps('get_activity', {}, { agentWork: [fixed] }, all))).toEqual([
		'render_frames'
	]);
});

test('no next step passes a placeholder value an agent would copy', () => {
	const placeholders = (value: unknown): string[] =>
		typeof value === 'string'
			? /^<.*>$/.test(value)
				? [value]
				: []
			: value && typeof value === 'object'
				? Object.values(value).flatMap(placeholders)
				: [];
	const open = { id: 'rig-1', editable: true, open: true };
	const cases: [string, Record<string, Json>, Json][] = [
		['inspect_character', {}, open],
		['accept_draft', { characterId: 'rig-1', draftId: 'd' }, { characterId: 'rig-1' }],
		['accept_new_move', { characterId: 'rig-1', moveId: 'walk' }, { characterId: 'rig-1' }],
		['wear_items', { characterId: 'rig-1' }, { characterId: 'rig-1' }],
		['wear_outfit', { characterId: 'rig-1' }, { characterId: 'rig-1' }],
		[
			'create_item',
			{ characterId: 'rig-1', slot: 'head', prompt: 'hat', dryRun: true },
			{ started: false, dryRun: true, maxGenerations: 3, quote: 'q1' }
		],
		[
			'get_activity',
			{},
			{
				agentWork: [
					receipt({ kind: 'item', outcome: 'failed' }),
					receipt({ kind: 'equipment', outcome: 'saved' })
				]
			} as unknown as Json
		]
	];
	for (const [tool, input, data] of cases) {
		const steps = nextSteps(tool, input, data, all, 'folder');
		expect(steps.length, tool).toBeGreaterThan(0);
		expect(
			steps.flatMap(({ args }) => placeholders(args)),
			tool
		).toEqual([]);
	}
});

test('a hint asks for the longest wait, which get_activity holds to what the AI app allows', () => {
	const wait = (data: Record<string, Json>) =>
		nextSteps('create_item', {}, { activityId: 'paid:1', outcome: 'queued', ...data }, all)[0].args
			?.waitSeconds;
	expect(wait({ minutes: 1 })).toBe(110);
	expect(wait({ minutes: 7 })).toBe(110);
	// Calls stay under the broker's 120 seconds; Codex and unknown apps may end a call at 60.
	expect(waitCapSeconds('claude-code')).toBe(110);
	expect(waitCapSeconds('opencode')).toBe(110);
	expect(waitCapSeconds('codex-mcp-client')).toBe(50);
	expect(waitCapSeconds('Claude')).toBe(50);
	expect(waitCapSeconds(undefined)).toBe(50);
});

test('next is added once and never replaces a result of its own', () => {
	const steps = [{ tool: 'render_frames', why: 'See it.' }];
	expect(withNext({ data: { ok: true } }, steps).data).toEqual({ ok: true, next: steps });
	expect(withNext({ data: { next: 'Reconnect.' } }, steps).data).toEqual({ next: 'Reconnect.' });
	expect(withNext({ data: [1] }, steps).data).toEqual([1]);
});

test('a pending budget is waited for, both after asking and after a start it blocked', () => {
	const asked = { activityId: 'b1', answer: 'pending', generations: 5 };
	expect(nextSteps('request_budget', {}, asked, all)).toEqual([
		expect.objectContaining({ tool: 'get_activity', args: { ids: ['b1'], waitSeconds: 110 } })
	]);
	expect(nextSteps('request_budget', {}, { ...asked, answer: 'denied' }, all)).toEqual([]);
	const blocked = { started: false, status: 'budget_pending', budgetActivityId: 'b1' };
	expect(nextSteps('create_item', { characterId: 'rig-1' }, blocked, all)).toEqual([
		{
			tool: 'get_activity',
			why: expect.stringContaining('Nothing started'),
			args: { ids: ['b1'], waitSeconds: 110 }
		}
	]);
});

test('a paid State leads to its review, its decision and the saved State, or frees a failed name', () => {
	const state = (outcome: Receipt['outcome']) =>
		receipt({ kind: 'state', outcome, targetId: 'angry', price: { stateId: 'angry' } });
	const steps = (outcome: Receipt['outcome']) =>
		nextSteps('get_activity', {}, { matched: [state(outcome)] }, all);
	expect(steps('review')).toEqual([
		expect.objectContaining({
			tool: 'review_new_state',
			args: { characterId: 'rig-1', stateId: 'angry' },
			why: expect.stringContaining('accept_new_state')
		})
	]);
	expect(steps('saved')).toEqual([
		expect.objectContaining({
			tool: 'render_frames',
			args: { characterId: 'rig-1', clipId: 'angry' }
		})
	]);
	expect(steps('failed')).toEqual([
		expect.objectContaining({
			tool: 'delete_result',
			args: expect.objectContaining({ result: 'state' })
		})
	]);
	const reviewed = { characterId: 'rig-1', stateId: 'angry', candidateId: 'c'.repeat(64) };
	expect(nextSteps('review_new_state', reviewed, reviewed, all)).toEqual([
		expect.objectContaining({ tool: 'accept_new_state', args: reviewed })
	]);
	expect(
		nextSteps(
			'review_new_state',
			reviewed,
			{ ...reviewed, savesWithoutViews: true, unfetched: ['north'] },
			all
		)[0]
	).toMatchObject({
		why: expect.stringMatching(/Studio can try downloading/),
		args: { ...reviewed, withoutViews: true }
	});
	expect(
		nextSteps(
			'accept_new_state',
			reviewed,
			{ saved: true, characterId: 'rig-1', stateId: 'angry' },
			all
		)
	).toEqual([
		expect.objectContaining({
			tool: 'render_frames',
			args: { characterId: 'rig-1', clipId: 'angry' }
		})
	]);
});

test('a discarded State offers a fresh start instead of another discard', () => {
	const discarded = receipt({
		kind: 'state',
		outcome: 'discarded',
		targetId: 'angry',
		price: { stateId: 'angry' }
	});
	expect(nextSteps('get_activity', {}, { matched: [discarded] }, all)).toEqual([
		expect.objectContaining({
			tool: 'create_state',
			args: { characterId: 'rig-1' }
		})
	]);
});

test('an item fix in review leads to review_item_fix, then accept_item_fix, then the move', () => {
	const fix = receipt({ kind: 'equipment', outcome: 'review', moveId: 'walk' });
	expect(nextSteps('get_activity', {}, { matched: [fix] }, all)).toEqual([
		expect.objectContaining({
			tool: 'review_item_fix',
			args: { characterId: 'rig-1', activityId: 'paid:1' },
			why: expect.stringContaining('accept_item_fix or delete_result')
		})
	]);
	// Another connection's fix is decided here only after the user approves control.
	const other = { ...(fix as object), ownedByThisConnection: false } as Json;
	expect(tools(nextSteps('get_activity', {}, { matched: [other] }, all))).toEqual([
		'request_operation_control'
	]);
	const reviewed = {
		characterId: 'rig-1',
		activityId: 'paid:1',
		moveId: 'walk',
		candidateId: 'c'.repeat(64),
		keepNeedsFailedViews: true
	};
	expect(nextSteps('review_item_fix', reviewed, reviewed, all)).toEqual([
		{
			tool: 'accept_item_fix',
			why: expect.stringContaining('keepFailedViews'),
			args: {
				characterId: 'rig-1',
				activityId: 'paid:1',
				candidateId: 'c'.repeat(64)
			}
		}
	]);
	expect(
		nextSteps('accept_or_delete_item_fix', reviewed, { characterId: 'rig-1', moveId: 'walk' }, all)
	).toEqual([
		expect.objectContaining({
			tool: 'render_frames',
			args: { characterId: 'rig-1', clipId: 'walk' }
		})
	]);
	// A discarded fix offers another try, priced again only if the user wants it.
	const discarded = {
		characterId: 'rig-1',
		itemId: 'helmet',
		moveId: 'walk',
		outcome: 'discarded'
	};
	expect(nextSteps('accept_or_delete_item_fix', reviewed, discarded, all)).toEqual([
		expect.objectContaining({ tool: 'render_frames' }),
		{
			tool: 'pose_equipment',
			why: expect.stringMatching(/^Only if the user wants another try: add fix/),
			args: { characterId: 'rig-1', itemId: 'helmet', moveId: 'walk' },
			fork: true
		}
	]);
});

test('a recolor leads to seeing the look, then saving it', () => {
	const steps = nextSteps(
		'set_color',
		{ characterId: 'rig-1', material: 'cape', variant: 'crimson' },
		{ material: 'cape', variant: 'crimson' },
		all
	);
	expect(steps).toEqual([
		expect.objectContaining({ tool: 'render_frames', args: { characterId: 'rig-1' } }),
		expect.objectContaining({ tool: 'save_outfit', args: { characterId: 'rig-1' } })
	]);
});

test('a refusal without its own step gets the safe default for its code', () => {
	const refuse = (
		tool: string,
		input: Record<string, Json>,
		error: AgentError,
		has: (tool: string) => boolean = all
	) => errorNext(tool, input, error, has);
	// busy waits on the blocking work; a refusal that names its fix gets no competing step.
	expect(
		refuse('accept_new_move', {}, new AgentError('Blocked.', 'busy', undefined, 'paid:9'))
	).toEqual({
		next: [
			{
				tool: 'get_activity',
				why: expect.any(String),
				args: { ids: ['paid:9'], waitSeconds: 110 }
			}
		]
	});
	expect(
		refuse('accept_new_move', {}, new AgentError('Look at it with render_frames first.', 'busy'))
			.next
	).toEqual([]);
	expect(tools(refuse('add_move', {}, new AgentError('Stopped.', 'stopped_work')).next)).toEqual([
		'get_activity'
	]);
	const budget = new AgentError('Short.', 'budget');
	expect(tools(refuse('add_move', {}, budget).next)).toEqual(['request_budget']);
	expect(refuse('add_move', {}, budget, (tool) => tool !== 'request_budget').next).toEqual([]);
	// not_found looks up the input the refusal quotes, scoped to its character.
	const item = { characterId: 'rig-1', itemId: 'hat' };
	expect(
		refuse('inspect_item', item, new AgentError('No item "hat" on "rig-1".', 'not_found')).next
	).toEqual([
		{
			tool: 'inspect_character',
			why: expect.any(String),
			args: { characterId: 'rig-1', section: 'items' }
		}
	]);
	expect(
		refuse(
			'inspect_item',
			{ characterId: 'rig-1', draftId: 'hood' },
			new AgentError('No draft "hood".', 'not_found')
		).next
	).toEqual([
		{
			tool: 'get_activity',
			why: 'Find the draft id in activities[].draftId; never derive one from a name.',
			args: { waitSeconds: 0 }
		}
	]);
	expect(
		refuse(
			'inspect_try_on_look',
			{ characterId: 'rig-1', batchId: 'b', candidateId: 'draft_b_1' },
			new AgentError('No look "draft_b_1".', 'not_found')
		).next
	).toEqual([
		{ tool: 'list_try_on_looks', why: expect.any(String), args: { characterId: 'rig-1' } }
	]);
	expect(
		refuse('open_character', { characterId: 'x' }, new AgentError('No "x".', 'not_found')).next
	).toEqual([{ tool: 'list_characters', why: expect.any(String) }]);
	// An item, slot or outfit id the refusal quotes is looked up, never the character it was on.
	expect(
		refuse(
			'wear_items',
			{ characterId: 'k1', wear: ['hat', 'bogus'] },
			new AgentError('No item or draft "bogus" on this character.', 'not_found')
		).next
	).toEqual([
		{
			tool: 'inspect_character',
			why: expect.stringContaining('item or draft id'),
			args: { characterId: 'k1', section: 'items' }
		}
	]);
	expect(
		refuse(
			'render_frames',
			{ characterId: 'k1', outfit: { head: 'bogus', feet: null } },
			new AgentError('No item "bogus" in slot "head".', 'not_found')
		).next
	).toEqual([
		{
			tool: 'inspect_character',
			why: expect.any(String),
			args: { characterId: 'k1', section: 'items' }
		}
	]);
	// A quoted value no input holds gets no step rather than the character lookup.
	expect(
		refuse(
			'set_color',
			{ characterId: 'k1', material: 'steel' },
			new AgentError('No material "steel".', 'not_found')
		).next
	).toEqual([]);
	// needs_user tells the agent to stop and ask, unless the refusal names a tool that resolves it.
	expect(refuse('accept_draft', {}, new AgentError('Decide in PixelDoll.', 'needs_user'))).toEqual({
		next: [],
		stopAction: expect.stringContaining('Ask the user')
	});
	expect(
		refuse('accept_draft', {}, new AgentError('Use request_operation_control.', 'needs_user'))
	).toEqual({ next: [] });
	for (const code of ['invalid', 'unsupported', 'canceled', 'failed', 'not_ready'] as const)
		expect(refuse('add_move', {}, new AgentError('No.', code))).toEqual({ next: [] });
});

test('free wardrobe edits point to a render of the result, then the follow-up their family needs', () => {
	const character = { characterId: 'rig-1' };
	expect(nextSteps('match_colors', { ...character, clipId: 'walk' }, character, all)).toEqual([
		expect.objectContaining({
			tool: 'render_frames',
			args: { characterId: 'rig-1', clipId: 'walk' }
		})
	]);
	expect(tools(nextSteps('randomize_look', character, character, all))).toEqual([
		'render_frames',
		'save_outfit'
	]);
	expect(nextSteps('edit_slot', character, { slot: 'back' }, all)).toEqual([
		expect.objectContaining({ tool: 'render_frames' }),
		expect.objectContaining({
			tool: 'inspect_character',
			args: { characterId: 'rig-1', section: 'categories' }
		})
	]);
});

test('an edited copy is reviewed, a failed one discarded to free its source, and a kept one opened or worn', () => {
	const edit = (outcome: Receipt['outcome'], price = {}) =>
		receipt({ kind: 'appearance', outcome, price: { maxGenerations: 2, ...price } });
	const after = (outcome: Receipt['outcome'], price = {}) =>
		nextSteps('get_activity', { ids: ['paid:1'] }, { matched: [edit(outcome, price)] }, all);
	expect(after('review', { itemId: 'shirt' })).toEqual([
		expect.objectContaining({
			tool: 'review_appearance_edit',
			args: { characterId: 'rig-1', itemId: 'shirt' }
		})
	]);
	expect(after('failed')).toEqual([
		expect.objectContaining({
			tool: 'delete_result',
			args: { result: 'appearance_edit', characterId: 'rig-1' }
		})
	]);
	expect(
		nextSteps(
			'review_appearance_edit',
			{ characterId: 'rig-1' },
			{ candidateId: 'c'.repeat(64), canKeep: true },
			all
		)
	).toEqual([
		expect.objectContaining({
			tool: 'accept_appearance_edit',
			args: { characterId: 'rig-1', candidateId: 'c'.repeat(64) }
		})
	]);
	const partial = { canKeep: true, complete: false, candidateId: 'c'.repeat(64) };
	const review = (data: Json) =>
		nextSteps('review_appearance_edit', { characterId: 'rig-1' }, data, all);
	expect(review(partial)[0]?.args).toMatchObject({ acceptPartial: true });
	expect(review({ ...partial, canKeep: false })).toEqual([]);
	const kept = (data: Json) =>
		tools(nextSteps('accept_or_delete_appearance_edit', { characterId: 'rig-1' }, data, all));
	expect(kept({ outcome: 'saved', characterId: 'rig-copy' })).toEqual(['open_character']);
	expect(kept({ outcome: 'saved', characterId: 'rig-1', itemId: 'copy' })).toEqual([
		'wear_items',
		'render_frames'
	]);
});

test('an approved item fit is followed after keep', () => {
	expect(
		nextSteps(
			'accept_draft',
			{},
			{
				characterId: 'rig-1',
				itemId: 'hat',
				saved: true,
				fitting: { started: true, activityId: 'paid:fit' }
			},
			all
		)
	).toEqual([
		expect.objectContaining({
			tool: 'get_activity',
			args: { ids: ['paid:fit'], waitSeconds: expect.any(Number) }
		})
	]);
});

test('a paused queue points to resume_queue only where this tab can resume it', () => {
	const paused = (fields: Record<string, Json>) =>
		tools(nextSteps('get_activity', {}, { agentWork: [], ...fields }, all));
	expect(paused({ paused: 'credits', tabRole: 'leader' })[0]).toBe('resume_queue');
	expect(paused({ paused: 'credits', tabRole: 'follower' })).not.toContain('resume_queue');
	// A rejected key needs the user to reconnect, and missing credits need the user before a resume.
	expect(paused({ paused: 'auth', tabRole: 'leader' })).toEqual(['connect_pixellab']);
	expect(
		nextSteps('get_activity', {}, { agentWork: [], paused: 'credits', tabRole: 'leader' }, all)[0]
			.why
	).toContain('after they add credits');
	expect(paused({ paused: null, tabRole: 'leader' })).not.toContain('resume_queue');
});

test('a change to a stowed look previews with held items put away', () => {
	const characterId = 'rig-1';
	// The look shows only while stowed, so a plain render would show the user no change.
	expect(
		nextSteps(
			'edit_item',
			{ characterId, itemId: 'sword', stowedLook: 'remove' },
			{ characterId, itemId: 'sword', stowedLook: 'removed' },
			all
		)[0]
	).toMatchObject({ tool: 'render_frames', args: { characterId, stowed: true } });
	expect(
		nextSteps(
			'edit_item',
			{ characterId, itemId: 'sword', keepInHand: false },
			{ characterId, itemId: 'sword', keepInHand: false },
			all
		)[0]
	).toMatchObject({ tool: 'render_frames', args: { characterId, stowed: true } });
	const frame = { characterId, itemId: 'sword', clipId: 'default', direction: 'south', frame: 0 };
	expect(
		nextSteps('edit_frame_pixels', { ...frame, layer: 'stow' }, { ...frame, revision: 'r' }, all)[0]
	).toMatchObject({ tool: 'render_frames', args: { clipId: 'default', stowed: true } });
	expect(
		nextSteps('edit_frame_pixels', { ...frame, layer: 'fg' }, { ...frame, revision: 'r' }, all)[0]
			.args
	).not.toHaveProperty('stowed');
});
