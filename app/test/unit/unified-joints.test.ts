import type {
	CommandResult,
	GestureContext,
	HostEditorCommand,
	PointerSample,
	SnapshotToken
} from '@pixeldoll/editor';
import { expect, test, vi } from 'vitest';
import { animationJointObservation } from '../../src/lib/frames/animation-joints.ts';
import { planBodyEdit } from '../../src/lib/frames/body-edit.ts';
import {
	bodyMoveReviewBinding,
	bodyMoveReviewMatches
} from '../../src/lib/frames/body-move-input.ts';
import { applyBodyEdit } from '../../src/lib/frames/body-revision.ts';
import {
	animationJointBaseline,
	applyUnifiedJointDrafts,
	collectUnifiedJointDrafts,
	createUnifiedJoints,
	rebaseUnifiedJointDrafts,
	standingJointBaseline,
	unifiedJointDraftKey,
	type UnifiedJointDraft
} from '../../src/lib/frames/unified-joints.ts';
import { LABELS } from '../../src/lib/rig/poses.ts';
import { DEFAULT_MOVE, playlist, type RigAnimation } from '../../src/lib/rig/rig.ts';
import type { StoredProject } from '../../src/lib/store/project.ts';
import {
	moveSourceMatches,
	moveStartMatches,
	resolveMoveSource
} from '../../src/studio/moveSource.ts';
import { equipmentFixture } from './equipment-fixture.ts';

const first = { clip: 'walk', direction: 'south', cell: 0 } as const;
const second = { ...first, cell: 1 };
const joint = 'RIGHT ARM';

async function fixture() {
	const project = await equipmentFixture();
	const { manifest } = project;
	const body = manifest.items[0].layers[0];
	const image = body.cells!.rest.south![0]!;
	const points = LABELS.map((label) => ({ label, x: 0.5, y: 0.5, depth: 123 }));
	const clip: RigAnimation = {
		id: first.clip,
		cells: 2,
		loop: true,
		frames: [...playlist(2, 100), { cell: 0, ms: 150 }],
		sources: {
			south: {
				route: 'skeleton-v3',
				reference: image,
				measured: [structuredClone(points), structuredClone(points)],
				keypoints: [points.map((p) => ({ ...p, x: 0.25 })), points],
				provenance: [0]
			}
		}
	};
	manifest.rig.animations = [
		{ id: DEFAULT_MOVE, cells: 1, loop: true, frames: playlist(1, 100) },
		clip
	];
	manifest.rig.rest = { south: { image, keypoints: points } };
	manifest.rig.directions.push({ id: 'north', mirrorOf: 'south' });
	body.cells = {
		[DEFAULT_MOVE]: { south: [image] },
		walk: { south: [image, image] }
	};
	const opened: StoredProject = { id: 'rig-hero', origin: 'studio', savedAt: '', manifest };
	const animation = animationJointBaseline(opened, first)!;
	if (animation.kind !== 'animation') throw new Error('Expected an animation observation.');
	const edited: UnifiedJointDraft = {
		kind: 'animation',
		draft: { ...animation.draft, edits: [{ label: joint, x: 0.625, y: 0.5 }] }
	};
	const sourceImg = project.images.get(image)!;
	const editedImg = { ...sourceImg, data: sourceImg.data.slice() };
	editedImg.data.set([12, 34, 56, 255], 4);
	async function changeRaster(record: StoredProject, cell: number) {
		const input = { ...project, manifest: record.manifest };
		const plan = await planBodyEdit(input, { ...first, cell }, sourceImg, editedImg);
		const { manifest, bodyFitting } = await applyBodyEdit(
			input,
			plan!,
			'raster',
			record.bodyFitting
		);
		return { ...record, manifest, bodyFitting };
	}
	return { opened, animation, edited, changeRaster, clip };
}

function accept(
	opened: StoredProject,
	drafts: UnifiedJointDraft[],
	final = opened,
	expected = opened,
	id = 'joint-1'
) {
	const result = applyUnifiedJointDrafts(opened, final, drafts, id, expected);
	if (result.status !== 'ready') throw new Error(result.status);
	return result.next;
}

test('selected-frame Move consumes a bound observation and rechecks approval before sending', async () => {
	const { opened, edited, clip } = await fixture();
	const selection = { clip: first.clip, cell: first.cell };
	const directions = [first.direction];
	const approval = resolveMoveSource(opened.manifest, selection, directions)!;
	const review = bodyMoveReviewBinding(opened, selection, first.direction)!;

	const result = accept(opened, [edited]);
	const source = resolveMoveSource(result.manifest, selection, directions)!;
	expect(source.views.south).toMatchObject({ jointObservationId: 'joint-1' });
	expect(source.views.south?.keypoints.find(({ label }) => label === joint)).toEqual({
		label: joint,
		x: 0.625,
		y: 0.5,
		depth: 123
	});
	expect(result.manifest.rig.animations[1].sources).toEqual(clip.sources);
	expect(result.manifest.items).toEqual(opened.manifest.items);
	expect(moveSourceMatches(result.manifest, approval, directions)).toBe(false);
	expect(moveStartMatches(result, { startFrom: approval }, directions)).toBe(false);
	expect(moveStartMatches(result, { startFrom: source }, directions)).toBe(true);
	expect(bodyMoveReviewMatches(result, review)).toBe(false);

	// The same RGBA hash and points at another address cannot authenticate this head.
	const row = result.manifest.rig.animations[1].jointObservations!.south!;
	row[1] = row[0];
	expect(animationJointObservation(result.manifest, undefined, second)).toBeUndefined();

	clip.sources!.south!.measured = undefined;
	expect(animationJointBaseline(opened, first)).toBeUndefined();
});

test('changing the same body cel denies publication while changing another cel preserves it', async () => {
	const { opened, edited, changeRaster } = await fixture();
	const same = await changeRaster(opened, 0);
	expect(applyUnifiedJointDrafts(opened, same, [edited], 'edit').status).toBe('stale-binding');
	expect(same.manifest.rig.animations[1].jointObservations).toBeUndefined();
	const other = await changeRaster(opened, 1);
	const result = accept(opened, [edited], other);
	expect(animationJointObservation(result.manifest, result.bodyFitting, first)?.id).toBe('joint-1');
	expect(animationJointBaseline(result, second)).toBeUndefined();
});

test('a raster-only publication removes newly denied heads and preserves other stored heads', async () => {
	const { opened, edited, changeRaster } = await fixture();
	const expected = accept(opened, [edited]);
	const secondBaseline = animationJointBaseline(opened, second)!;
	if (secondBaseline.kind !== 'animation' || edited.kind !== 'animation')
		throw new Error('Expected an animation observation.');
	const otherDraft = {
		kind: 'animation' as const,
		draft: { ...secondBaseline.draft, edits: edited.draft.edits }
	};
	const both = accept(opened, [otherDraft], expected, expected, 'joint-2');
	const raster = await changeRaster(both, 0);
	const next = accept(opened, [], raster, both, 'raster-only');
	expect(next.manifest.rig.animations[1].jointObservations?.south?.[0]).toBeUndefined();
	expect(animationJointObservation(next.manifest, next.bodyFitting, second)?.id).toBe('joint-2');
});

test('Undo after Save can be recovered and saved against the latest head', async () => {
	const { opened, edited } = await fixture();
	const key = unifiedJointDraftKey(edited);
	const previous = { [key]: edited };
	const accepted = accept(opened, collectUnifiedJointDrafts(opened, previous));
	const recovered = rebaseUnifiedJointDrafts(opened, accepted, {}, previous);
	expect(recovered[key]).toMatchObject({ draft: { parentId: 'joint-1', edits: [] } });
	const reopened = accept(
		accepted,
		collectUnifiedJointDrafts(accepted, recovered),
		accepted,
		accepted,
		'joint-2'
	);
	const fromHistory = accept(
		opened,
		collectUnifiedJointDrafts(opened, {}, previous),
		accepted,
		accepted,
		'joint-2'
	);
	expect(reopened).toEqual(fromHistory);
	expect(fromHistory.manifest.rig.animations[1].jointObservations?.south?.[0]).toMatchObject({
		id: 'joint-2',
		parentId: 'joint-1',
		edits: []
	});

	const competing = structuredClone(accepted);
	const head = competing.manifest.rig.animations[1].jointObservations!.south!;
	head[0] = { ...head[0], id: 'other-session' };
	expect(
		applyUnifiedJointDrafts(
			opened,
			competing,
			collectUnifiedJointDrafts(opened, {}, previous),
			'joint-3',
			accepted
		).status
	).toBe('conflict');
});

test('Standing redirects to its revision and static guides without rewriting the measurement', async () => {
	const { opened } = await fixture();
	const standing = standingJointBaseline(opened, 'south')!;
	if (standing.kind !== 'standing') throw new Error('Expected a Standing revision.');
	const next = accept(opened, [
		{
			kind: 'standing',
			draft: {
				...standing.draft,
				correction: { ...standing.draft.correction, edits: [{ label: joint, x: 0.625, y: 0.5 }] }
			}
		}
	]);
	expect(next.standingRevisions?.south?.id).toBe('joint-1');
	expect(next.skeletons?.[`${DEFAULT_MOVE}/south/0`]?.[joint].x).toBe(40);
	expect(next.skeletons?.[`${DEFAULT_MOVE}/north/0`]?.[joint].x).toBe(24);
	expect(next.manifest.rig.rest).toEqual(opened.manifest.rig.rest);
});

test('the native Joints interaction selects overlapping joints by name and cancels without writes', async () => {
	const { animation } = await fixture();
	const address = { frameId: 'walk-0', layerId: 'body' };
	const token = { sessionId: 'editor' } as SnapshotToken;
	const state = {
		sessionId: token.sessionId,
		token,
		target: address,
		displayFrameId: address.frameId,
		playing: false,
		presentation: 'source' as const,
		hostTool: 'Joints'
	};
	let records = {};
	const execute = vi.fn((command: HostEditorCommand, expected?: SnapshotToken): CommandResult => {
		if (expected !== state.token)
			return { ok: false, reason: { code: 'stale', message: 'Stale state' } };
		if (command.type === 'draft') records = command.set;
		return { ok: true, changed: true, token: state.token, sequence: 1 };
	});
	let mirrored = false;
	const refusal = vi.fn();
	const adapter = createUnifiedJoints({
		controller: {
			getState: () => state,
			getDraft: (key) => (records as Record<string, unknown>)[key],
			execute,
			sameState: (a, b) => a === b,
			invalidateOverlays: vi.fn()
		},
		resolve: () => ({
			baseline: animation,
			cell: { w: 64, h: 64 },
			origin: { x: 4, y: 8 },
			mirrored
		}),
		button: { label: state.hostTool, icon: ['M 2 2 L 8 8'], key: 'J' },
		editLabel: 'Move joint',
		hitRadiusCss: 8,
		render: vi.fn(),
		onRefusal: refusal
	});
	const context: GestureContext = {
		target: address,
		displayFrameId: address.frameId,
		zoom: 1,
		documentToClient: (point) => point,
		clientToDocument: (point) => point,
		execute
	};
	function sample(x: number, y: number): PointerSample {
		return {
			document: { x, y },
			client: { x, y },
			pointerId: 1,
			pointerType: 'touch',
			button: 0,
			buttons: 1,
			pressure: 0.5,
			shiftKey: false,
			altKey: false,
			ctrlKey: false,
			metaKey: false,
			timeStamp: 0
		};
	}
	const { interaction } = adapter.tool;
	const point = (label: string) => adapter.getView()?.joints.find((j) => j.label === label)?.point;
	expect(adapter.select(joint)).toBe(true);
	expect(interaction.begin(sample(20, 20), context)).toBeUndefined();
	const cancelled = interaction.begin(sample(36, 40), context)!;
	cancelled.update([sample(40, 40)]);
	expect(point(joint)).toEqual({ x: 40, y: 40 });
	cancelled.cancel('pinch');
	expect(point(joint)).toEqual({ x: 36, y: 40 });
	expect(execute).not.toHaveBeenCalled();

	const stale = interaction.begin(sample(36, 40), context)!;
	state.token = { ...token };
	stale.commit(sample(40, 40));
	expect(execute.mock.calls[0]?.[1]).toBe(token);
	expect(refusal).toHaveBeenCalledOnce();

	expect(adapter.nudge(2, 0)).toBeUndefined();
	expect(adapter.nudge(1, 0)?.ok).toBe(true);
	expect(point(joint)).toEqual({ x: 37, y: 40 });
	expect(point('LEFT ARM')).toEqual({ x: 36, y: 40 });
	mirrored = true;
	expect(point(joint)).toEqual({ x: 35, y: 40 });
	expect(adapter.nudge(1, 0)?.ok).toBe(true);
	expect(point(joint)).toEqual({ x: 36, y: 40 });
	mirrored = false;
	expect(point(joint)).toEqual({ x: 36, y: 40 });
});
