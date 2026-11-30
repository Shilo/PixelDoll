import type {
	CelAddress,
	CommandResult,
	DocumentPoint,
	HostEditorController,
	HostEditorState,
	OverlayRenderContext,
	PassiveOverlay,
	SnapshotToken,
	ViewportInteraction
} from '@pixeldoll/editor';
import type { DirectionName } from './rig.ts';
import { editStandingJoint, standingCorrectionSkeleton } from './standing-correction.ts';
import {
	prepareStandingRevision,
	type StandingRevisionDraft,
	type StandingRevisionInput
} from './standing-revision.ts';

type StandingController = Pick<
	HostEditorController,
	'getDraft' | 'execute' | 'sameState' | 'invalidateOverlays'
> & {
	getState(): Pick<
		HostEditorState,
		'sessionId' | 'target' | 'displayFrameId' | 'playing' | 'presentation' | 'token'
	>;
};

export interface StandingJointView {
	readonly joints: readonly { readonly label: string; readonly point: DocumentPoint }[];
	readonly selected: string | null;
	readonly editable: boolean;
}

export interface StandingInteractionOptions {
	readonly controller: StandingController;
	readonly input: StandingRevisionInput;
	/** Owned by this standing source in the host document. Use the same key for its mirrors. */
	readonly draftKey: string;
	readonly view: {
		readonly address: CelAddress;
		readonly direction: DirectionName;
		/** Top-left edge of the native standing cell in editor document space. */
		readonly origin: DocumentPoint;
	};
	readonly hitRadiusCss: number;
	readonly toolLabel: string;
	readonly editLabel: string;
	readonly render: (context: OverlayRenderContext, view: StandingJointView) => void;
	readonly onSelectionChange?: (label: string | null) => void;
	readonly onRefusal: (result: Extract<CommandResult, { ok: false }>) => void;
}

/** Fail closed on recovered records from a different baseline or address. */
function matchesBaseline(
	value: unknown,
	baseline: StandingRevisionDraft
): value is StandingRevisionDraft {
	if (!value || typeof value !== 'object') return false;
	const { target, parentId, correction } = value as Partial<StandingRevisionDraft>;
	return (
		target?.projectId === baseline.target.projectId &&
		target.direction === baseline.target.direction &&
		parentId === baseline.parentId &&
		correction?.direction === baseline.correction.direction &&
		correction.image === baseline.correction.image &&
		correction.measurement === baseline.correction.measurement &&
		Array.isArray(correction.edits) &&
		correction.edits.every((edit) => edit && typeof edit === 'object')
	);
}

const unit = (value: number) => Math.min(1, Math.max(0, value));

/** Create after loading the editor session. Recreate when the source binding or view changes. */
export function createStandingInteraction(options: StandingInteractionOptions) {
	const { controller, input, draftKey, view } = options;
	const { rig } = input;
	const { w, h } = rig.cell;
	const { frameId, layerId } = view.address;
	const origin = { ...view.origin };
	const direction = view.direction;
	const prepared = prepareStandingRevision(input);
	if (
		!prepared ||
		!standingCorrectionSkeleton(rig, prepared.correction, direction) ||
		![w, h, origin.x, origin.y, options.hitRadiusCss].every(Number.isFinite) ||
		w <= 0 ||
		h <= 0 ||
		options.hitRadiusCss <= 0
	)
		return undefined;

	const baseline = prepared;
	const sourceView = direction === baseline.target.direction;
	const { sessionId } = controller.getState();
	let selected: string | null = null;
	type Drag = { token: SnapshotToken; preview?: StandingRevisionDraft };
	let drag: Drag | undefined;

	function matchesView(target: CelAddress, displayFrameId: string) {
		return target.frameId === frameId && target.layerId === layerId && displayFrameId === frameId;
	}

	function read(state = controller.getState()) {
		if (
			state.sessionId !== sessionId ||
			state.playing ||
			!matchesView(state.target, state.displayFrameId)
		)
			return undefined;
		const stored = controller.getDraft(draftKey);
		const draft = stored === undefined ? baseline : stored;
		if (!matchesBaseline(draft, baseline)) return undefined;
		return { draft, editable: sourceView && state.presentation === 'source' };
	}

	function getView(): StandingJointView | undefined {
		const state = controller.getState();
		const current = read(state);
		if (!current) return undefined;
		const preview =
			current.editable && drag && controller.sameState(state.token, drag.token)
				? drag.preview
				: undefined;
		const skeleton = standingCorrectionSkeleton(
			rig,
			(preview ?? current.draft).correction,
			direction
		);
		if (!skeleton) return undefined;
		return {
			joints: Object.entries(skeleton).map(([label, { x, y }]) => ({
				label,
				point: { x: origin.x + x, y: origin.y + y }
			})),
			selected,
			editable: current.editable
		};
	}

	function setSelection(label: string | null) {
		if (label === selected) return;
		selected = label;
		options.onSelectionChange?.(label);
		controller.invalidateOverlays();
	}

	function move(
		draft: StandingRevisionDraft,
		label: string,
		point: DocumentPoint,
		dx: number,
		dy: number
	) {
		if (!Number.isFinite(dx) || !Number.isFinite(dy)) return undefined;
		const correction = editStandingJoint(rig, draft.correction, label, {
			...(dx === 0 ? {} : { x: unit((point.x + dx) / w) }),
			...(dy === 0 ? {} : { y: unit((point.y + dy) / h) })
		});
		return correction && correction !== draft.correction ? { ...draft, correction } : undefined;
	}

	function commit(
		draft: StandingRevisionDraft,
		token: SnapshotToken,
		execute: StandingController['execute']
	) {
		const original = baseline.correction.edits;
		const edits = draft.correction.edits;
		const atBaseline =
			edits.length === original.length &&
			edits.every(({ label, x, y }) =>
				original.some((edit) => edit.label === label && edit.x === x && edit.y === y)
			);
		const result = execute(
			{
				type: 'draft',
				set: { [draftKey]: atBaseline ? undefined : draft },
				label: options.editLabel
			},
			token
		);
		if (!result.ok) options.onRefusal(result);
		return result;
	}

	const interaction: ViewportInteraction = {
		label: options.toolLabel,
		begin(sample, context) {
			if (sample.button !== 0 || drag || !matchesView(context.target, context.displayFrameId))
				return;
			const state = controller.getState();
			const current = read(state);
			if (!current?.editable) return;
			const skeleton = standingCorrectionSkeleton(rig, current.draft.correction, direction);
			if (!skeleton) return;

			let nearest: string | undefined;
			let nearestDistance = Infinity;
			for (const [label, point] of Object.entries(skeleton)) {
				const client = context.documentToClient({ x: origin.x + point.x, y: origin.y + point.y });
				const distance = Math.hypot(client.x - sample.client.x, client.y - sample.client.y);
				if (
					distance <= options.hitRadiusCss &&
					(distance < nearestDistance || (distance === nearestDistance && label === selected))
				) {
					nearest = label;
					nearestDistance = distance;
				}
			}
			if (nearest === undefined) return;

			const label = nearest;
			const point = skeleton[label];
			const start = sample.document;
			const gesture: Drag = { token: state.token };
			drag = gesture;
			setSelection(label);
			const moveTo = ({ x, y }: DocumentPoint) =>
				move(current.draft, label, point, x - start.x, y - start.y);
			function clear() {
				drag = undefined;
				controller.invalidateOverlays();
			}
			return {
				update(samples) {
					const latest = samples.at(-1);
					if (!latest) return;
					gesture.preview = moveTo(latest.document);
					controller.invalidateOverlays();
				},
				commit(sample) {
					clear();
					const next = moveTo(sample.document);
					if (next && read()?.editable)
						commit(next, gesture.token, (command, expected) => context.execute(command, expected));
				},
				cancel: clear
			};
		}
	};

	const overlay: PassiveOverlay = {
		render(context) {
			if (context.playing || !matchesView(context.target, context.displayFrameId)) return;
			const joints = getView();
			if (joints) options.render(context, joints);
		}
	};

	return {
		interaction,
		overlay,
		getView,
		/** Select by rig label from the host's accessible joint inspector. */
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
		/** Commit an integer native-pixel nudge of the selected label through editor history. */
		nudge(dx: number, dy: number) {
			if (drag || selected === null || !Number.isInteger(dx) || !Number.isInteger(dy)) return;
			const state = controller.getState();
			const current = read(state);
			if (!current?.editable) return;
			const point = standingCorrectionSkeleton(rig, current.draft.correction, direction)?.[
				selected
			];
			if (!point) return;
			const next = move(current.draft, selected, point, dx, dy);
			if (next)
				return commit(next, state.token, (command, expected) =>
					controller.execute(command, expected)
				);
		}
	};
}
