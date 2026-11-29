<script lang="ts">
	import { onMount } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper';
	import { stableStringify } from '../lib/image/hash.ts';
	import type { Img } from '../lib/image/png.ts';
	import { displayMessage, errorMessage } from '../lib/i18n.ts';
	import type { Message } from '../lib/message.ts';
	import { standingJointViews, moveJoint, type JointEdits } from '../lib/rig/joint-edit.ts';
	import { MOTION_EDGES } from '../lib/rig/motion.ts';
	import { flipH } from '../lib/rig/mirror.ts';
	import { LABELS } from '../lib/rig/poses.ts';
	import { rigArtworkVersion, type DirectionName, type Keypoint } from '../lib/rig/rig.ts';
	import * as db from '../lib/store/db.ts';
	import { readStoredImage, type StoredProject } from '../lib/store/project.ts';
	import { displayDirection } from './displayDirection.ts';
	import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from './icons.ts';
	import Sheet from './Sheet.svelte';
	import Sprite from './Sprite.svelte';
	import { saveStandingJoints, ui } from './state.svelte.ts';

	let { id }: { id: string } = $props();
	let record = $state.raw<StoredProject>();
	let error = $state.raw<Message | string>('');
	let artworkError = $state.raw<Message | string>('');
	let image = $state.raw<Img | null>(null);
	let direction = $state<DirectionName>();
	let joint = $state('RIGHT ARM');
	let edits = $state.raw<JointEdits>({});
	let saving = $state(false);
	let loading = $state(true);
	type Point = Pick<Keypoint, 'x' | 'y'>;
	type Drag = { id: number; start: Point; point: Keypoint; pose: Keypoint[] };
	type StagePointer = PointerEvent & { currentTarget: HTMLDivElement };
	let drag = $state.raw<Drag>();

	const rig = $derived(record?.manifest.rig);
	const views = $derived(rig ? standingJointViews(rig) : []);
	const view = $derived(views.find(({ id }) => id === direction));
	const drawnPose = $derived(view && (edits[view.source] ?? view.rest.keypoints));
	const pose = $derived(view?.mirrorOf ? drawnPose?.map((p) => ({ ...p, x: 1 - p.x })) : drawnPose);
	const selected = $derived(pose?.find((p) => p.label === joint));
	const marks = $derived.by(() => {
		const points: Record<string, Point> = Object.fromEntries(pose?.map((p) => [p.label, p]) ?? []);
		if (points.NECK) {
			const left = points['LEFT HIP'];
			const right = points['RIGHT HIP'];
			points.PELVIS = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
			points.HEAD = points.NOSE;
		}
		return points;
	});
	const activeEdits = $derived.by(
		() =>
			Object.fromEntries(
				views.flatMap(({ id, rest, mirrorOf }) =>
					!mirrorOf && edits[id] && stableStringify(edits[id]) !== stableStringify(rest.keypoints)
						? [[id, edits[id]]]
						: []
				)
			) as JointEdits
	);
	const dirty = $derived(Object.keys(activeEdits).length > 0);
	const editable = $derived(!!image && !!view && !view.mirrorOf && !saving);
	const back = () => (ui.sheet = 'details');

	onMount(() => {
		let current = true;
		void db
			.get<StoredProject>('projects', id)
			.then((saved) => {
				if (!current || !saved) return;
				record = saved;
				const options = standingJointViews(saved.manifest.rig);
				direction = options.find((v) => v.id === ui.dir)?.id ?? options[0]?.id;
			})
			.catch((failure: unknown) => {
				if (current) error = errorMessage(failure);
			})
			.finally(() => {
				if (current) loading = false;
			});
		return () => {
			current = false;
		};
	});

	$effect(() => {
		const current = view;
		let stale = false;
		image = null;
		artworkError = '';
		if (current)
			void readStoredImage(current.rest.image).then(
				(img) => {
					if (!stale) image = current.mirrorOf ? flipH(img) : img;
				},
				(failure: unknown) => {
					if (!stale) artworkError = errorMessage(failure);
				}
			);
		return () => {
			stale = true;
		};
	});

	const labels: Record<string, Message['key']> = {
		NOSE: 'jointEditor.labels.nose',
		NECK: 'jointEditor.labels.neck',
		'LEFT EYE': 'jointEditor.labels.leftEye',
		'RIGHT EYE': 'jointEditor.labels.rightEye',
		'LEFT EAR': 'jointEditor.labels.leftEar',
		'RIGHT EAR': 'jointEditor.labels.rightEar',
		'LEFT SHOULDER': 'jointEditor.labels.leftShoulder',
		'RIGHT SHOULDER': 'jointEditor.labels.rightShoulder',
		'LEFT ELBOW': 'jointEditor.labels.leftElbow',
		'RIGHT ELBOW': 'jointEditor.labels.rightElbow',
		'LEFT ARM': 'jointEditor.labels.leftWrist',
		'RIGHT ARM': 'jointEditor.labels.rightWrist',
		'LEFT HIP': 'jointEditor.labels.leftHip',
		'RIGHT HIP': 'jointEditor.labels.rightHip',
		'LEFT KNEE': 'jointEditor.labels.leftKnee',
		'RIGHT KNEE': 'jointEditor.labels.rightKnee',
		'LEFT LEG': 'jointEditor.labels.leftAnkle',
		'RIGHT LEG': 'jointEditor.labels.rightAnkle'
	};
	const nudges = [
		{ Icon: ArrowLeft, label: 'jointEditor.left', x: -1, y: 0 },
		{ Icon: ArrowUp, label: 'adjustFrame.up', x: 0, y: -1 },
		{ Icon: ArrowDown, label: 'adjustFrame.down', x: 0, y: 1 },
		{ Icon: ArrowRight, label: 'jointEditor.right', x: 1, y: 0 }
	] as const;

	function update(label: string, point: Point, from = drawnPose) {
		if (editable && view && from)
			edits = { ...edits, [view.source]: moveJoint(from, label, point) };
	}

	function nudge(dx: number, dy: number) {
		if (rig && selected)
			update(joint, { x: selected.x + dx / rig.cell.w, y: selected.y + dy / rig.cell.h });
	}

	function pointerPoint(event: PointerEvent, rect: DOMRect): Point {
		return { x: (event.clientX - rect.x) / rect.width, y: (event.clientY - rect.y) / rect.height };
	}

	function start(event: StagePointer) {
		if (!editable || drag || event.button !== 0 || !drawnPose) return;
		const stage = event.currentTarget;
		const rect = stage.getBoundingClientRect();
		const at = pointerPoint(event, rect);
		let nearest: Keypoint | undefined;
		let best = 13;
		for (const point of drawnPose) {
			const distance = Math.hypot((point.x - at.x) * rect.width, (point.y - at.y) * rect.height);
			if (distance < best || (distance === best && point.label === joint)) {
				nearest = point;
				best = distance;
			}
		}
		if (nearest) {
			joint = nearest.label;
			stage.setPointerCapture(event.pointerId);
			drag = { id: event.pointerId, start: at, point: nearest, pose: drawnPose };
		} else update(joint, at);
	}

	function move(event: StagePointer) {
		if (drag?.id !== event.pointerId) return;
		const at = pointerPoint(event, event.currentTarget.getBoundingClientRect());
		update(
			drag.point.label,
			{ x: drag.point.x + at.x - drag.start.x, y: drag.point.y + at.y - drag.start.y },
			drag.pose
		);
	}

	function end(event: PointerEvent) {
		if (drag?.id === event.pointerId) drag = undefined;
	}

	function cancel(event: PointerEvent) {
		if (drag?.id !== event.pointerId || !view) return;
		edits = { ...edits, [view.source]: drag.pose };
		drag = undefined;
	}

	async function save() {
		if (!record || !dirty || saving || drag) return;
		saving = true;
		error = '';
		try {
			await saveStandingJoints(id, rigArtworkVersion(record.manifest.rig, null), activeEdits);
			back();
		} catch (failure) {
			error = errorMessage(failure);
		} finally {
			saving = false;
		}
	}
</script>

<Sheet
	title={t('jointEditor.title')}
	wide
	locked={saving}
	{dirty}
	{back}
	backDiscards
	backTo={record?.manifest.name}
	onclose={() => (ui.sheet = null)}
>
	{#if error}
		<p class="bu-notice" data-size="compact" data-tone="danger" role="alert">
			{displayMessage(error)}
		</p>
	{/if}
	{#if view && rig}
		<div class="joint-editor">
			<div
				class={['joint-stage', { editable, dragging: !!drag }]}
				role="presentation"
				onpointerdown={start}
				onpointermove={move}
				onpointerup={end}
				onpointercancel={cancel}
				onlostpointercapture={cancel}
			>
				{#if image}
					<Sprite img={image} k={4} fitToBox checker label={displayDirection(view.id)} />
					<svg aria-hidden="true" viewBox="0 0 100 100" overflow="visible">
						{#each MOTION_EDGES as [a, b] (b)}
							{#if marks[a] && marks[b]}
								<line
									x1={marks[a].x * 100}
									y1={marks[a].y * 100}
									x2={marks[b].x * 100}
									y2={marks[b].y * 100}
									class={{ active: a === joint || b === joint }}
									vector-effect="non-scaling-stroke"
								/>
							{/if}
						{/each}
						{#each pose ?? [] as point (point.label)}
							{#if point.label !== joint}
								<circle
									cx={point.x * 100}
									cy={point.y * 100}
									r="1.25"
									vector-effect="non-scaling-stroke"
								/>
							{/if}
						{/each}
						{#if selected}
							<circle
								class="selected"
								cx={selected.x * 100}
								cy={selected.y * 100}
								r="2"
								vector-effect="non-scaling-stroke"
							/>
						{/if}
					</svg>
				{:else if artworkError}
					<p class="muted" role="alert">{displayMessage(artworkError)}</p>
				{:else}
					<p class="muted" role="status">{t('common.loading')}</p>
				{/if}
			</div>
			<div class="joint-controls">
				<label class="field">
					<span class="label">{t('common.direction')}</span>
					<select class="bu-input input" bind:value={direction} disabled={saving || !!drag}>
						{#each views as option (option.id)}
							<option value={option.id}>{displayDirection(option.id)}</option>
						{/each}
					</select>
				</label>
				<label class="field">
					<span class="label">{t('jointEditor.joint')}</span>
					<select class="bu-input input" bind:value={joint} disabled={saving || !!drag}>
						{#each LABELS as label (label)}
							<option value={label}>{t(labels[label])}</option>
						{/each}
					</select>
				</label>
				{#if view.mirrorOf}
					<button
						class="bu-action btn"
						data-variant="outline"
						disabled={saving}
						onclick={() => (direction = view?.source)}
					>
						{t('jointEditor.editSource', { direction: displayDirection(view.source) })}
					</button>
					<p class="muted small">{t('jointEditor.mirrorHelp')}</p>
				{:else}
					<div class="joint-nudges" role="group" aria-label={t('jointEditor.nudge')}>
						{#each nudges as { Icon, label, x, y } (label)}
							<button
								class="bu-action btn"
								data-variant="outline"
								aria-label={t(label)}
								disabled={!editable || !!drag}
								onclick={() => nudge(x, y)}
							>
								<Icon size={18} />
							</button>
						{/each}
					</div>
					<p class="muted small">{t('jointEditor.placeHelp')}</p>
					<button
						class="bu-action btn"
						data-variant="quiet"
						disabled={!editable || !!drag || !activeEdits[view.id]}
						onclick={() => {
							if (view) edits = { ...edits, [view.id]: undefined };
						}}>{t('jointEditor.reset')}</button
					>
				{/if}
				{#if selected}
					<p
						class="faint small joint-coordinates"
						role="status"
						aria-live={drag ? 'off' : 'polite'}
					>
						{t('jointEditor.coordinates', {
							x: formatNumber(selected.x * rig.cell.w, { maximumFractionDigits: 1 }),
							y: formatNumber(selected.y * rig.cell.h, { maximumFractionDigits: 1 })
						})}
					</p>
				{/if}
			</div>
		</div>
		<p class="muted small">{t('jointEditor.effect')}</p>
	{:else if loading}
		<p class="muted" role="status">{t('common.loading')}</p>
	{:else if !error}
		<p class="muted">{t('jointEditor.unavailable')}</p>
	{/if}
	{#snippet footer()}
		<button
			class="bu-action btn"
			data-variant="primary"
			disabled={!dirty || saving || !!drag}
			onclick={save}
		>
			{t('jointEditor.save')}
		</button>
	{/snippet}
</Sheet>

<style>
	.joint-editor {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(11rem, 15rem);
		align-items: center;
		gap: 1.25rem;
		padding: 0.5rem;
	}
	.joint-stage {
		position: relative;
		display: grid;
		place-items: center;
		aspect-ratio: 1;
		inline-size: min(100%, 20rem, 55dvh);
		justify-self: center;
	}
	.joint-stage.editable {
		touch-action: none;
		cursor: crosshair;
	}
	.joint-stage.dragging {
		cursor: grabbing;
	}
	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	line {
		stroke: var(--bu-text);
		stroke-width: 1.5px;
		paint-order: stroke;
		filter: drop-shadow(0 0 1px var(--bu-surface));
	}
	circle {
		fill: var(--bu-text);
		stroke: var(--bu-surface);
		stroke-width: 1.5px;
	}
	line.active {
		stroke: var(--bu-accent);
		stroke-width: 2.5px;
	}
	circle.selected {
		fill: var(--bu-accent);
		stroke-width: 2px;
	}
	.joint-controls {
		display: grid;
		gap: 0.5rem;
	}
	.joint-controls p {
		margin: 0;
	}
	.joint-nudges {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 0.25rem;
	}
	.joint-nudges button {
		min-width: 0;
		min-height: 44px;
		padding-inline: 0;
	}
	.joint-coordinates {
		font-variant-numeric: tabular-nums;
	}
	@media (max-width: 560px) {
		.joint-editor {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.75rem;
		}
		.joint-stage {
			inline-size: min(100%, 17rem, 37dvh);
		}
	}
</style>
