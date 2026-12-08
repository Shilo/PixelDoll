import type {
	CelAddress,
	CommandResult,
	DocumentPoint,
	HostEditorController,
	HostEditorState,
	HostTool,
	OverlayRenderContext,
	PassiveOverlay,
	SnapshotToken,
	ViewportInteraction
} from 'pixiful';
import { stableStringify } from '../image/hash.ts';
import { fromApi } from '../rig/poses.ts';
import type { DirectionName, Keypoint } from '../rig/rig.ts';
import { flipSkeleton } from '../rig/skeleton.ts';
import {
	applyStandingRevision,
	prepareStandingRevision,
	standingGuideUpdates,
	type StandingRevisionDraft,
	type StandingRevisionInput
} from '../rig/standing-revision.ts';
import type { StoredProject } from '../store/project.ts';
import {
	animationJointDraft,
	animationJointObservation,
	applyJointPositions,
	prepareAnimationJointObservation,
	sameJointPosition,
	type AnimationJointAddress,
	type AnimationJointDraft
} from './animation-joints.ts';

export type UnifiedJointDraft =
	| { readonly kind: 'standing'; readonly draft: StandingRevisionDraft }
	| { readonly kind: 'animation'; readonly draft: AnimationJointDraft };

export type UnifiedJointBaseline = UnifiedJointDraft & { readonly measured: readonly Keypoint[] };
type JointEdits = AnimationJointDraft['edits'];
type JointRecords = Readonly<Record<string, unknown>>;
type FailedBinding = 'conflict' | 'stale-binding' | 'invalid-edit';

function standingInput(
	record: StoredProject,
	direction: DirectionName
): StandingRevisionInput | undefined {
	const { id, manifest, standingRevisions } = record;
	const image = manifest.rig.rest?.[direction]?.image;
	if (image)
		return {
			rig: manifest.rig,
			target: { projectId: id, direction },
			image,
			current: standingRevisions?.[direction]
		};
}

export function standingJointBaseline(
	record: StoredProject,
	direction: DirectionName
): UnifiedJointBaseline | undefined {
	const input = standingInput(record, direction);
	const draft = input && prepareStandingRevision(input);
	const measured = input?.rig.rest?.[direction]?.keypoints;
	if (draft && measured) return { kind: 'standing', draft, measured };
}

export function animationJointBaseline(
	record: StoredProject,
	target: AnimationJointAddress
): UnifiedJointBaseline | undefined {
	const baseline = animationJointDraft(record, target);
	if (baseline) return { kind: 'animation', ...baseline };
}

const jointPrefix = 'unified-joints/';

export function unifiedJointDraftKey(value: UnifiedJointDraft): string {
	const { kind, draft } = value;
	return (
		jointPrefix +
		JSON.stringify(
			kind === 'standing'
				? [kind, draft.target.direction]
				: [kind, draft.target.clip, draft.target.direction, draft.target.cell]
		)
	);
}

export function editsOf(value: UnifiedJointDraft): JointEdits {
	return value.kind === 'standing' ? value.draft.correction.edits : value.draft.edits;
}

export function withEdits(value: UnifiedJointDraft, edits: JointEdits): UnifiedJointDraft {
	if (value.kind === 'animation') return { kind: value.kind, draft: { ...value.draft, edits } };
	const { kind, draft } = value;
	return { kind, draft: { ...draft, correction: { ...draft.correction, edits } } };
}

function originalBaseline(
	record: StoredProject,
	value: UnifiedJointDraft
): UnifiedJointBaseline | undefined {
	return value.kind === 'standing'
		? standingJointBaseline(record, value.draft.target.direction)
		: animationJointBaseline(record, value.draft.target);
}

function baselineBinding(value: UnifiedJointDraft) {
	return stableStringify(withEdits(value, []));
}

function matchesBaseline(
	value: unknown,
	baseline: UnifiedJointBaseline
): value is UnifiedJointDraft {
	if (!value || typeof value !== 'object') return false;
	const candidate = value as UnifiedJointDraft;
	return (
		candidate.kind === baseline.kind &&
		candidate.draft?.target != null &&
		(candidate.kind !== 'standing' || candidate.draft.correction != null) &&
		baselineBinding(candidate) === baselineBinding(baseline) &&
		!!applyJointPositions(baseline.measured, editsOf(candidate))
	);
}

function baselineAtKey(record: StoredProject, key: string) {
	const [kind, a, b, c] = JSON.parse(key.slice(jointPrefix.length)) as [
		string,
		string,
		DirectionName,
		number
	];
	const baseline =
		kind === 'standing'
			? standingJointBaseline(record, a as DirectionName)
			: kind === 'animation'
				? animationJointBaseline(record, { clip: a, direction: b, cell: c })
				: undefined;
	if (!baseline || unifiedJointDraftKey(baseline) !== key)
		throw new Error('Joint draft target is unavailable.');
	return baseline;
}

function draftOnly({ kind, draft }: UnifiedJointDraft): UnifiedJointDraft {
	return kind === 'standing' ? { kind, draft } : { kind, draft };
}

/** Remove unchanged records and restore the opened position when Undo removed a saved draft. */
export function collectUnifiedJointDrafts(
	opened: StoredProject,
	current: JointRecords,
	previous: JointRecords = {}
): UnifiedJointDraft[] {
	const keys = new Set([...Object.keys(current), ...Object.keys(previous)]);
	return Array.from(keys).flatMap((key) => {
		if (!key.startsWith(jointPrefix)) return [];
		const before = previous[key];
		const after = current[key];
		if (
			before === after ||
			(before !== undefined &&
				after !== undefined &&
				stableStringify(before) === stableStringify(after))
		)
			return [];
		const baseline = baselineAtKey(opened, key);
		if (after === undefined) return [draftOnly(baseline)];
		if (!matchesBaseline(after, baseline)) throw new Error('Joint draft binding is invalid.');
		return [after];
	});
}

function canRebase(opened: UnifiedJointBaseline, expected: UnifiedJointBaseline) {
	if (opened.kind === 'animation' && expected.kind === 'animation')
		return (
			opened.draft.image === expected.draft.image && opened.draft.binding === expected.draft.binding
		);
	if (opened.kind === 'standing' && expected.kind === 'standing')
		return (
			opened.draft.correction.image === expected.draft.correction.image &&
			opened.draft.correction.measurement === expected.draft.correction.measurement
		);
	return false;
}

/** Translate outstanding history records to a recovery session opened on the last accepted project. */
export function rebaseUnifiedJointDrafts(
	opened: StoredProject,
	accepted: StoredProject,
	current: JointRecords,
	previous: JointRecords
): Record<string, UnifiedJointDraft> {
	return Object.fromEntries(
		collectUnifiedJointDrafts(opened, current, previous).map((desired) => {
			const old = originalBaseline(opened, desired);
			const latest = originalBaseline(accepted, desired);
			if (!old || !latest || !canRebase(old, latest))
				throw new Error('Joint draft no longer matches the accepted artwork.');
			return [unifiedJointDraftKey(desired), withEdits(latest, editsOf(desired))];
		})
	);
}

function standingGuidePlan(
	record: StoredProject,
	revision: Parameters<typeof standingGuideUpdates>[2]
) {
	const { rig, items } = record.manifest;
	const body = items.find(({ id }) => id === rig.baseItem);
	const cells = body?.layers.find(({ id }) => id === 'main')?.cells;
	const updates = standingGuideUpdates(record.manifest, record.skeletons, revision);
	if (!updates) return;
	const stamp = stableStringify({
		base: rig.baseItem,
		pivot: rig.pivot,
		updates: updates.map(({ key, clip, direction, skeleton, anchors }) => ({
			key,
			image: cells?.[clip]?.[direction]?.[0],
			source: cells?.[clip]?.[revision.target.direction]?.[0],
			before: record.skeletons?.[key],
			skeleton,
			anchors: anchors.map(({ anchor, point }) => ({
				anchor,
				before: rig.anchors?.[anchor]?.[clip]?.[direction]?.[0],
				point
			}))
		}))
	});
	return { updates, stamp };
}

/** Remove only previously effective heads that the staged project would invalidate. */
function invalidatedJointHeads(
	expected: StoredProject,
	final: StoredProject
): AnimationJointAddress[] {
	const targets: AnimationJointAddress[] = [];
	for (const clip of final.manifest.rig.animations) {
		const previous = expected.manifest.rig.animations.find(({ id }) => id === clip.id);
		if (!clip.jointObservations || !previous?.jointObservations) continue;
		for (const { id: direction } of final.manifest.rig.directions) {
			for (const [key, head] of Object.entries(clip.jointObservations[direction] ?? {})) {
				const cell = Number(key);
				if (
					String(cell) !== key ||
					stableStringify(head) !== stableStringify(previous.jointObservations[direction]?.[cell])
				)
					continue;
				const target = { clip: clip.id, direction, cell };
				if (
					animationJointObservation(expected.manifest, expected.bodyFitting, target) &&
					!animationJointObservation(final.manifest, final.bodyFitting, target)
				)
					targets.push(target);
			}
		}
	}
	return targets;
}

/** Accept only bound desired positions against the fully staged raster and last accepted joint heads. */
export function applyUnifiedJointDrafts(
	opened: StoredProject,
	final: StoredProject,
	drafts: readonly UnifiedJointDraft[],
	commitId: string,
	expected = opened
): { status: 'ready'; next: StoredProject } | { status: FailedBinding; key?: string } {
	if (final.id !== opened.id || expected.id !== opened.id) return { status: 'conflict' };
	const invalidated = invalidatedJointHeads(expected, final);
	if (!drafts.length && !invalidated.length) return { status: 'ready', next: final };
	const next = structuredClone(final);
	const keys = new Set<string>();

	for (const desired of drafts) {
		const key = unifiedJointDraftKey(desired);
		if (keys.has(key)) return { status: 'invalid-edit', key };
		keys.add(key);
		const original = originalBaseline(opened, desired);
		if (!original || !matchesBaseline(desired, original)) return { status: 'invalid-edit', key };
		const parent = originalBaseline(expected, desired);
		if (!parent || !canRebase(original, parent)) return { status: 'stale-binding', key };

		const rebased = withEdits(parent, editsOf(desired));
		if (rebased.kind === 'animation') {
			const result = prepareAnimationJointObservation(expected, final, rebased.draft, commitId);
			if (result.status === 'unchanged') continue;
			if (result.status !== 'applied') return { status: result.status, key };
			const { clip, direction, cell } = rebased.draft.target;
			const target = next.manifest.rig.animations.find(({ id }) => id === clip)!;
			((target.jointObservations ??= {})[direction] ??= {})[cell] = result.observation;
			continue;
		}

		const { direction } = rebased.draft.target;
		const input = standingInput(final, direction);
		if (!input) return { status: 'stale-binding', key };
		if (stableStringify(input.current) !== stableStringify(expected.standingRevisions?.[direction]))
			return { status: 'conflict', key };
		const result = applyStandingRevision(input, rebased.draft, commitId);
		if (result.status === 'unchanged') continue;
		if (result.status !== 'applied') return { status: result.status, key };
		const guides = standingGuidePlan(next, result.revision);
		if (!guides || guides.stamp !== standingGuidePlan(expected, result.revision)?.stamp)
			return { status: 'conflict', key };

		(next.standingRevisions ??= {})[direction] = result.revision;
		for (const { key, clip, direction, skeleton, anchors } of guides.updates) {
			(next.skeletons ??= {})[key] = skeleton;
			for (const { anchor, point } of anchors) {
				const tracks = ((next.manifest.rig.anchors ??= {})[anchor] ??= {});
				const track = ((tracks[clip] ??= {})[direction] ??= []);
				track[0] = point;
			}
		}
	}
	for (const { clip, direction, cell } of invalidated) {
		const target = next.manifest.rig.animations.find(({ id }) => id === clip)!;
		const observations = target.jointObservations!;
		const row = observations[direction]!;
		delete row[cell];
		if (!Object.keys(row).length) delete observations[direction];
		if (!Object.keys(observations).length) delete target.jointObservations;
	}
	return { status: 'ready', next };
}

type JointState = Pick<
	HostEditorState,
	'sessionId' | 'target' | 'displayFrameId' | 'playing' | 'presentation' | 'hostTool' | 'token'
>;
type JointController = Pick<
	HostEditorController,
	'getDraft' | 'execute' | 'sameState' | 'invalidateOverlays'
> & { getState(): JointState };

export interface UnifiedJointTarget {
	readonly baseline: UnifiedJointBaseline;
	readonly origin: DocumentPoint;
	readonly cell: { readonly w: number; readonly h: number };
	readonly mirrored?: boolean;
	readonly editable?: boolean;
}

export interface UnifiedJointView {
	readonly joints: readonly { readonly label: string; readonly point: DocumentPoint }[];
	readonly selected: string | null;
	readonly selectedPosition: DocumentPoint | undefined;
	readonly editable: boolean;
}

export interface UnifiedJointOptions {
	readonly controller: JointController;
	readonly resolve: (state: JointState) => UnifiedJointTarget | undefined;
	readonly button: HostTool['button'];
	readonly editLabel: string;
	readonly hitRadiusCss: number;
	readonly render: (context: OverlayRenderContext, view: UnifiedJointView) => void;
	readonly onSelectionChange?: (label: string | null) => void;
	readonly onRefusal: (result: Extract<CommandResult, { ok: false }>) => void;
}

const sameAddress = (a: CelAddress, b: CelAddress) =>
	a.frameId === b.frameId && a.layerId === b.layerId;
const unit = (x: number) => Math.min(1, Math.max(0, x));
const arrows = new Map<string, readonly [number, number]>([
	['ArrowLeft', [-1, 0]],
	['ArrowRight', [1, 0]],
	['ArrowUp', [0, -1]],
	['ArrowDown', [0, 1]]
]);

/** The same native tool stays installed as the projection changes frame, facing or layer. */
export function createUnifiedJoints(options: UnifiedJointOptions) {
	const { controller, button } = options;
	let selected: string | null = null;
	type Drag = { token: SnapshotToken; key: string; preview?: UnifiedJointDraft };
	let drag: Drag | undefined;

	function read(state = controller.getState()) {
		if (
			state.playing ||
			state.target.frameId !== state.displayFrameId ||
			state.hostTool !== button.label
		)
			return;
		const target = options.resolve(state);
		if (!target) return;
		const { baseline, cell, origin } = target;
		if (![cell.w, cell.h, origin.x, origin.y].every(Number.isFinite) || cell.w <= 0 || cell.h <= 0)
			return;
		const key = unifiedJointDraftKey(baseline);
		const record = controller.getDraft(key);
		const draft = record === undefined ? baseline : record;
		if (!matchesBaseline(draft, baseline)) return;
		const editable = target.editable !== false;
		return { ...target, draft, editable, key };
	}

	type Current = NonNullable<ReturnType<typeof read>>;

	function skeleton(current: Current, draft = current.draft) {
		const points = applyJointPositions(current.baseline.measured, editsOf(draft))!;
		const normal = fromApi(points, current.cell);
		return current.mirrored ? flipSkeleton(normal, current.cell.w) : normal;
	}

	function getView(): UnifiedJointView | undefined {
		const state = controller.getState();
		const current = read(state);
		if (!current) return;
		const preview =
			drag?.key === current.key && controller.sameState(drag.token, state.token)
				? drag.preview
				: undefined;
		const points = skeleton(current, preview);
		return {
			joints: Object.entries(points).map(([label, { x, y }]) => ({
				label,
				point: { x: x + current.origin.x, y: y + current.origin.y }
			})),
			selected,
			selectedPosition: selected ? points[selected] : undefined,
			editable: current.editable
		};
	}

	function setSelection(label: string | null) {
		if (label === selected) return;
		selected = label;
		options.onSelectionChange?.(label);
		controller.invalidateOverlays();
	}

	function move(current: Current, label: string, point: DocumentPoint, dx: number, dy: number) {
		if (![dx, dy].every(Number.isFinite) || (!dx && !dy)) return;
		const value = applyJointPositions(current.baseline.measured, editsOf(current.draft))!.find(
			(joint) => joint.label === label
		);
		const measured = current.baseline.measured.find((joint) => joint.label === label);
		if (!value || !measured) return;
		const visibleX = point.x + dx;
		const sourceX = current.mirrored ? current.cell.w - visibleX : visibleX;
		const x = dx ? unit(sourceX / current.cell.w) : value.x;
		const y = dy ? unit((point.y + dy) / current.cell.h) : value.y;
		if (sameJointPosition(value, { x, y })) return;
		const edits = editsOf(current.draft).filter((edit) => edit.label !== label);
		if (!sameJointPosition(measured, { x, y })) edits.push({ label, x, y });
		return withEdits(current.draft, edits);
	}

	function commit(
		current: Current,
		next: UnifiedJointDraft,
		token: SnapshotToken,
		execute: JointController['execute']
	) {
		const before = applyJointPositions(current.baseline.measured, editsOf(current.baseline))!;
		const after = applyJointPositions(current.baseline.measured, editsOf(next))!;
		const atBaseline = after.every((point, i) => sameJointPosition(point, before[i]));
		const result = execute(
			{
				type: 'draft',
				label: options.editLabel,
				set: { [current.key]: atBaseline ? undefined : next }
			},
			token
		);
		if (!result.ok) options.onRefusal(result);
		return result;
	}

	function nudge(dx: number, dy: number) {
		if (
			drag ||
			selected === null ||
			Math.abs(dx) + Math.abs(dy) !== 1 ||
			!Number.isInteger(dx) ||
			!Number.isInteger(dy)
		)
			return;
		const state = controller.getState();
		const current = read(state);
		if (!current?.editable) return;
		const point = skeleton(current)[selected];
		const next = point && move(current, selected, point, dx, dy);
		if (next)
			return commit(current, next, state.token, (command, token) =>
				controller.execute(command, token)
			);
	}

	const interaction: ViewportInteraction = {
		label: button.label,
		begin(sample, context) {
			const state = controller.getState();
			if (
				sample.button !== 0 ||
				drag ||
				!sameAddress(state.target, context.target) ||
				state.displayFrameId !== context.displayFrameId
			)
				return;
			const current = read(state);
			if (!current?.editable) return;
			const points = skeleton(current);
			let nearest: string | undefined;
			let best = Infinity;
			for (const [label, { x, y }] of Object.entries(points)) {
				const client = context.documentToClient({
					x: x + current.origin.x,
					y: y + current.origin.y
				});
				const distance = Math.hypot(client.x - sample.client.x, client.y - sample.client.y);
				if (
					distance <= options.hitRadiusCss &&
					(distance < best || (distance === best && label === selected))
				) {
					nearest = label;
					best = distance;
				}
			}
			if (nearest === undefined) return;
			const label = nearest;
			const gesture: Drag = { token: state.token, key: current.key };
			drag = gesture;
			setSelection(label);
			const moveTo = (point: DocumentPoint) =>
				move(
					current,
					label,
					points[label],
					point.x - sample.document.x,
					point.y - sample.document.y
				);
			function clear() {
				if (drag === gesture) drag = undefined;
				controller.invalidateOverlays();
			}
			return {
				update(samples) {
					const latest = samples.at(-1);
					if (!latest || drag !== gesture) return;
					gesture.preview = moveTo(latest.document);
					controller.invalidateOverlays();
				},
				commit(end) {
					if (drag !== gesture) return;
					clear();
					const now = controller.getState();
					const active = read(now);
					if (
						!active?.editable ||
						active.key !== gesture.key ||
						now.sessionId !== state.sessionId ||
						!sameAddress(now.target, state.target)
					)
						return;
					const next = moveTo(end.document);
					if (next)
						commit(current, next, gesture.token, (command, token) =>
							context.execute(command, token)
						);
				},
				cancel: clear
			};
		},
		keydown(event) {
			const delta = arrows.get(event.key);
			if (
				!delta ||
				event.altKey ||
				event.ctrlKey ||
				event.metaKey ||
				event.shiftKey ||
				!selected ||
				!read()?.editable
			)
				return false;
			nudge(...delta);
			return true;
		}
	};

	const overlay: PassiveOverlay = {
		render(context) {
			if (context.playing || !sameAddress(context.target, controller.getState().target)) return;
			const view = getView();
			if (view) options.render(context, view);
		}
	};
	const tool: HostTool = { button, interaction };

	return {
		tool,
		overlay,
		getView,
		select(label: string | null) {
			const view = getView();
			if (
				drag ||
				!view?.editable ||
				(label !== null && !view.joints.some((joint) => joint.label === label))
			)
				return false;
			setSelection(label);
			return true;
		},
		nudge
	};
}
