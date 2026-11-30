import type {
	CommandResult,
	GestureContext,
	HostEditorCommand,
	OverlayRenderContext,
	PointerSample,
	SnapshotToken
} from '@pixeldoll/editor';
import { expect, test, vi } from 'vitest';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { createStandingInteraction } from '../../src/lib/rig/standing-interaction.ts';
import type { StandingRevisionInput } from '../../src/lib/rig/standing-revision.ts';

function fixture(direction: 'east' | 'west' = 'east') {
	const image = 'sha256:standing';
	const input: StandingRevisionInput = {
		rig: {
			cell: { w: 40, h: 24 },
			directions: [{ id: 'east' }, { id: 'west', mirrorOf: 'east' }],
			rest: {
				east: {
					image,
					keypoints: LABELS.map((label, i) => ({
						label,
						x: i === 0 ? 0.25 : i === 1 ? 0.3 : 0.75,
						y: i < 2 ? 0.375 : 0.75
					}))
				}
			}
		},
		target: { projectId: 'hero', direction: 'east' },
		image
	};
	const draftKey = 'hero/standing/east';
	const address = { frameId: 'standing', layerId: 'body' };
	const token = { sessionId: 'session' } as SnapshotToken;
	const state = {
		sessionId: token.sessionId,
		token,
		target: address,
		displayFrameId: address.frameId,
		playing: false,
		presentation: 'source' as 'source' | 'display'
	};
	let stored: unknown;
	const controller: Parameters<typeof createStandingInteraction>[0]['controller'] = {
		getState: () => state,
		getDraft: () => stored,
		sameState: (a, b) => a === b,
		invalidateOverlays: vi.fn(),
		execute: vi.fn((command: HostEditorCommand, expected?: SnapshotToken): CommandResult => {
			if (expected !== state.token)
				return { ok: false, reason: { code: 'stale', message: 'Stale state' } };
			if (command.type === 'draft') stored = structuredClone(command.set[draftKey]);
			state.token = { sessionId: state.sessionId } as SnapshotToken;
			return { ok: true, changed: true, token: state.token, sequence: 1 };
		})
	};
	const render = vi.fn();
	const onSelectionChange = vi.fn();
	const onRefusal = vi.fn();
	const adapter = createStandingInteraction({
		controller,
		input,
		draftKey,
		view: { address, direction, origin: { x: 11, y: 23 } },
		hitRadiusCss: 8,
		toolLabel: 'Joints',
		editLabel: 'Move joint',
		render,
		onSelectionChange,
		onRefusal
	})!;
	const context: GestureContext = {
		target: address,
		displayFrameId: address.frameId,
		zoom: 4,
		execute: controller.execute,
		documentToClient: ({ x, y }) => ({ x: x * 4 + 10, y: y * 4 + 30 }),
		clientToDocument: ({ x, y }) => ({ x: (x - 10) / 4, y: (y - 30) / 4 })
	};
	function sample(x: number, y: number, button = 0): PointerSample {
		const document = { x, y };
		return {
			document,
			client: context.documentToClient(document),
			pointerId: 1,
			pointerType: 'mouse',
			button,
			buttons: 1,
			pressure: 0.5,
			shiftKey: false,
			altKey: false,
			ctrlKey: false,
			metaKey: false,
			timeStamp: 0
		};
	}
	function point(label = 'NOSE') {
		return adapter.getView()?.joints.find((joint) => joint.label === label)?.point;
	}
	function begin(sample: PointerSample) {
		const gesture = adapter.interaction.begin(sample, context);
		if (!gesture) throw new Error('Expected a standing joint gesture.');
		return gesture;
	}
	return {
		...adapter,
		begin,
		controller,
		context,
		draftKey,
		input,
		onRefusal,
		onSelectionChange,
		point,
		render,
		sample,
		state,
		token,
		replaceDraft: (value: unknown) => (stored = value)
	};
}

test('blank and secondary taps are inert and a nearby primary tap selects the nearest label', () => {
	const f = fixture();
	expect(f.point()).toEqual({ x: 21, y: 32 });
	expect(f.interaction.begin(f.sample(21, 34.25), f.context)).toBeUndefined();
	expect(f.interaction.begin(f.sample(21, 32, 2), f.context)).toBeUndefined();
	expect(f.getView()?.selected).toBeNull();

	const tap = f.sample(22.75, 32);
	f.begin(tap).commit(tap);
	expect(f.onSelectionChange).toHaveBeenCalledExactlyOnceWith('NECK');
	expect(f.controller.execute).not.toHaveBeenCalled();
});

test('a drag keeps its grab offset and previews fractional movement until one draft commit', () => {
	const f = fixture();
	const gesture = f.begin(f.sample(21.25, 32));
	gesture.update([f.sample(22, 33), f.sample(22.75, 34.125)]);
	expect(f.point()).toEqual({ x: 22.5, y: 34.125 });
	expect(f.controller.getDraft(f.draftKey)).toBeUndefined();
	expect(f.controller.execute).not.toHaveBeenCalled();

	gesture.commit(f.sample(23.75, 31.5));
	expect(f.controller.execute).toHaveBeenCalledExactlyOnceWith(
		{
			type: 'draft',
			label: 'Move joint',
			set: {
				[f.draftKey]: {
					target: f.input.target,
					parentId: null,
					correction: {
						direction: 'east',
						image: f.input.image,
						measurement: expect.any(String),
						edits: [{ label: 'NOSE', x: 0.3125, y: 8.5 / 24 }]
					}
				}
			}
		},
		f.token
	);
	expect(f.point()).toEqual({ x: 23.5, y: 31.5 });
	f.replaceDraft(undefined);
	expect(f.point()).toEqual({ x: 21, y: 32 });
});

test('selecting an overlapping joint by name makes its marker draggable', () => {
	const f = fixture();
	const before = f.point('RIGHT ARM')!;
	expect(before).toEqual(f.point('LEFT ARM'));
	expect(f.select('RIGHT ARM')).toBe(true);
	f.begin(f.sample(before.x, before.y)).commit(f.sample(before.x + 1, before.y));
	expect(f.point('RIGHT ARM')).toEqual({ x: before.x + 1, y: before.y });
	expect(f.point('LEFT ARM')).toEqual(before);
	expect(f.controller.execute).toHaveBeenCalledTimes(1);
});

test('returning to the baseline removes the pending correction', () => {
	const f = fixture();
	f.select('NOSE');
	f.nudge(1, 0);
	expect(f.controller.getDraft(f.draftKey)).toBeDefined();
	f.nudge(-1, 0);
	expect(f.controller.getDraft(f.draftKey)).toBeUndefined();
	expect(f.controller.execute).toHaveBeenCalledTimes(2);
});

test('cancelling a preview restores the prior point and named selection can nudge through history', () => {
	const f = fixture();
	const gesture = f.begin(f.sample(21, 32));
	gesture.update([f.sample(25, 34)]);
	gesture.cancel('pointercancel');
	expect(f.point()).toEqual({ x: 21, y: 32 });
	expect(f.controller.execute).not.toHaveBeenCalled();

	expect(f.select('missing')).toBe(false);
	expect(f.select('NECK')).toBe(true);
	expect(f.nudge(0.5, 0)).toBeUndefined();
	expect(f.nudge(0, 0)).toBeUndefined();
	expect(f.nudge(0, -1)?.ok).toBe(true);
	expect(f.point('NECK')).toEqual({ x: 23, y: 31 });
	expect(f.controller.execute).toHaveBeenCalledTimes(1);
});

test('a mirror renders reflected committed points and exposes no drag or nudge', () => {
	const source = fixture();
	source.select('NOSE');
	source.nudge(2, 0);
	const mirror = fixture('west');
	mirror.replaceDraft(source.controller.getDraft(source.draftKey));
	expect(mirror.point()).toEqual({ x: 39, y: 32 });
	const renderContext: OverlayRenderContext = {
		...mirror.context,
		ctx: {} as CanvasRenderingContext2D,
		dpr: 2,
		scale: 8,
		width: 320,
		height: 192,
		playing: false,
		documentToCanvas: ({ x, y }) => ({ x: x * 8, y: y * 8 })
	};
	mirror.overlay.render(renderContext);
	expect(mirror.render).toHaveBeenCalledWith(
		renderContext,
		expect.objectContaining({ editable: false })
	);
	expect(mirror.interaction.begin(mirror.sample(39, 32), mirror.context)).toBeUndefined();
	expect(mirror.select('NOSE')).toBe(false);
	expect(mirror.nudge(1, 0)).toBeUndefined();
	expect(mirror.controller.execute).not.toHaveBeenCalled();
});

test('an intervening edit clears the preview and refuses a stale gesture commit', () => {
	const f = fixture();
	const gesture = f.begin(f.sample(21, 32));
	gesture.update([f.sample(25, 34)]);
	f.state.token = { sessionId: f.state.sessionId } as SnapshotToken;
	expect(f.point()).toEqual({ x: 21, y: 32 });
	gesture.commit(f.sample(25, 34));
	expect(f.onRefusal).toHaveBeenCalledExactlyOnceWith({
		ok: false,
		reason: { code: 'stale', message: 'Stale state' }
	});
	expect(f.controller.getDraft(f.draftKey)).toBeUndefined();
});

test('a mismatched target or recovered draft cannot write to the standing source', () => {
	const f = fixture();
	f.select('NOSE');
	f.state.target = { frameId: 'walk', layerId: 'body' };
	expect(f.getView()).toBeUndefined();
	expect(f.nudge(1, 0)).toBeUndefined();
	f.state.target = f.context.target;
	f.state.presentation = 'display';
	expect(f.getView()?.editable).toBe(false);
	expect(f.nudge(1, 0)).toBeUndefined();
	f.state.presentation = 'source';
	f.replaceDraft({ target: { projectId: 'other', direction: 'east' } });
	expect(f.getView()).toBeUndefined();
	expect(f.interaction.begin(f.sample(21, 32), f.context)).toBeUndefined();
	expect(f.controller.execute).not.toHaveBeenCalled();
});
