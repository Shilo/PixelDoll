<script lang="ts">
	import {
		definePixelEditor,
		type CelAddress,
		type HostEditorController,
		type HostChrome,
		type HostChromeControl,
		type HostImageDownload,
		type ViewportInteraction,
		type HostEditorState,
		type OverlayRenderContext,
		type RecoveryProvider
	} from 'pixiful';
	import { tick, untrack } from 'svelte';
	import { formatNumber, getLocale, t } from 'whisper-i18n/svelte';
	import { appBuildDetails } from '../lib/app-build.ts';
	import { displayMessage } from '../lib/i18n.ts';
	import { downloadFilename } from '../lib/export/download-filename.ts';
	import { encodePngBytes } from '../lib/image/pngraw.ts';
	import { errorMessage, LocalizedError } from '../lib/message.ts';
	import { DEFAULT_MOVE } from '../lib/rig/rig.ts';
	import { standingMove } from '../lib/equipment/refit.ts';
	import { MOTION_EDGES } from '../lib/rig/motion.ts';
	import { loadProject, type DressedRecord } from '../lib/store/project.ts';
	import {
		unifiedDraftBinding,
		unifiedDraftContent,
		unifiedDraftStore
	} from '../lib/frames/unified-draft.ts';
	import {
		animationJointBaseline,
		applyUnifiedJointDrafts,
		createUnifiedJoints,
		rebaseUnifiedJointDrafts,
		standingJointBaseline,
		type UnifiedJointView
	} from '../lib/frames/unified-joints.ts';
	import {
		projectUnifiedEditor,
		type UnifiedContext,
		type UnifiedEditorIntent
	} from '../lib/frames/unified-projection.ts';
	import { publishUnifiedFrameEdit } from '../lib/frames/unified-save.ts';
	import { displayDirection } from './displayDirection.ts';
	import { displayMove } from './displayMove.ts';
	import {
		assertSetupIdle,
		bodyEditorEnabled,
		doc,
		flushSave,
		finishUnifiedFrameSave,
		ui,
		withKey
	} from './state.svelte.ts';
	import { editorAi, signInWith } from './editorAi.ts';
	import { claimSheetExit } from './sheetExit.ts';
	import { workspaceCopy } from '../lib/store/workspace-mode.ts';

	let {
		intent,
		close
	}: {
		intent: UnifiedEditorIntent;
		close: () => void;
	} = $props();
	let contexts = $state.raw<readonly UnifiedContext[]>([]);
	let context = $state.raw<UnifiedContext>();
	let editorState = $state.raw<HostEditorState>();
	let jointView = $state.raw<UnifiedJointView>();
	let loading = $state(true);
	let busy = $state(false);
	let dirty = $state(false);
	let draftSaved = $state(false);
	let bodyChanged = $state(false);
	let feedback = $state('');
	let error = $state('');
	let name = $state('');
	let range = $state<{ start: number; end: number }>();
	let pickContext: (next: UnifiedContext, position?: number) => void;
	let pickArtwork: (next: UnifiedContext) => void;
	let pickJoint: (label: string) => void;
	let nudge: (dx: number, dy: number) => void;
	let recover: (ref: Recovery) => Promise<void>;
	let discard: (ref: Recovery) => Promise<void>;
	let readRecoveryPreview:
		((ref: Recovery) => ReturnType<NonNullable<RecoveryProvider['preview']>>) | undefined;
	type Recovery = Awaited<ReturnType<ReturnType<typeof unifiedDraftStore>['list']>>[number];
	let recoveries = $state.raw<Recovery[]>([]);
	let unseenRecoveries = $state.raw<ReadonlySet<string>>(new Set());
	const recoveryEntries = $derived.by(() => {
		return recoveries.map((entry) => {
			const summary =
				entry.hasArtwork && entry.hasJoints
					? t('imageEditor.unified.recoveryArtworkAndJoints')
					: entry.hasArtwork
						? t('imageEditor.unified.recoveryArtwork')
						: entry.hasJoints
							? t('imageEditor.unified.recoveryJoints')
							: undefined;
			const joint = entry.jointLabel && jointNames[entry.jointLabel];
			const facing = entry.artworkFacing && displayDirection(entry.artworkFacing);
			const artwork = contexts.find(
				(candidate) =>
					candidate.clip === entry.artworkClip && candidate.facing === entry.artworkFacing
			)?.name;
			return {
				id: entry.revision,
				title: '',
				savedAt: entry.updatedAt,
				hasPreview: entry.hasPreview,
				details: [summary, joint, artwork ?? facing].filter(Boolean).join(' · '),
				unavailable: entry.stale ? t('imageEditor.unified.recoveryStale') : undefined,
				attention: unseenRecoveries.has(entry.revision)
			};
		});
	});
	let editorHost:
		| { requestClose(): Promise<boolean>; setLocale(locale: string | null): Promise<boolean> }
		| undefined;
	let editorController = $state.raw<HostEditorController>();
	let jointInteraction = $state.raw<ViewportInteraction>();
	let moveScope = $state<'current' | 'all' | 'range'>('current');
	let missingCel = $state(false);
	/** The selected worn item's design clip (its Standing) in this facing; unset for the body and the stowed look, which
	 *  moves onto every clip. */
	let itemStanding = $state<string>();
	const occurrence = $derived(editorState?.activeOccurrence ?? 0);
	const moves = $derived(
		contexts.filter(
			(c, i) =>
				contexts.findIndex((other) => other.clip === c.clip && other.standing === c.standing) === i
		)
	);
	const facings = $derived(
		contexts.filter((c) => c.clip === context?.clip && c.standing === context.standing)
	);
	const rangeCount = $derived(
		range && context
			? new Set(
					context.occurrences.slice(range.start, range.end + 1).map(({ frameKey }) => frameKey)
				).size
			: 1
	);
	const jointNudges = $derived([
		['left', -1, 0, t('imageEditor.left')],
		['up', 0, -1, t('imageEditor.up')],
		['down', 0, 1, t('imageEditor.down')],
		['right', 1, 0, t('imageEditor.right')]
	] as const);
	const jointNames = $derived<Record<string, string>>({
		NOSE: t('imageEditor.standing.nose'),
		NECK: t('imageEditor.standing.neck'),
		'RIGHT SHOULDER': t('imageEditor.standing.rightShoulder'),
		'RIGHT ELBOW': t('imageEditor.standing.rightElbow'),
		'RIGHT ARM': t('imageEditor.standing.rightWrist'),
		'LEFT SHOULDER': t('imageEditor.standing.leftShoulder'),
		'LEFT ELBOW': t('imageEditor.standing.leftElbow'),
		'LEFT ARM': t('imageEditor.standing.leftWrist'),
		'RIGHT HIP': t('imageEditor.standing.rightHip'),
		'RIGHT KNEE': t('imageEditor.standing.rightKnee'),
		'RIGHT LEG': t('imageEditor.standing.rightAnkle'),
		'LEFT HIP': t('imageEditor.standing.leftHip'),
		'LEFT KNEE': t('imageEditor.standing.leftKnee'),
		'LEFT LEG': t('imageEditor.standing.leftAnkle'),
		'RIGHT EYE': t('imageEditor.standing.rightEye'),
		'LEFT EYE': t('imageEditor.standing.leftEye'),
		'RIGHT EAR': t('imageEditor.standing.rightEar'),
		'LEFT EAR': t('imageEditor.standing.leftEar')
	});

	// Escape goes through Pixiful's Close, which asks to save unsaved work first.
	function requestSurfaceExit() {
		if (busy) return;
		if (!editorController) close();
		else if (!editorController.dismissTransient()) void editorHost?.requestClose();
	}

	function mountSurface(dialog: HTMLDialogElement) {
		const release = claimSheetExit({ close: requestSurfaceExit });
		const isolateKeys = (event: KeyboardEvent) => event.stopPropagation();
		// Chromium closes on a repeated Escape without a say from oncancel; the editor still decides for itself.
		const reopen = () => {
			dialog.showModal();
			requestSurfaceExit();
		};
		dialog.addEventListener('keydown', isolateKeys);
		dialog.addEventListener('close', reopen);
		dialog.showModal();
		return () => {
			release();
			dialog.removeEventListener('close', reopen);
			dialog.removeEventListener('keydown', isolateKeys);
			dialog.close();
		};
	}

	function selectContext(value: string, apply: (next: UnifiedContext) => void) {
		const next = contexts.find(({ key }) => key === value);
		if (next) apply(next);
	}

	function moveOptions(current: UnifiedContext): HostChrome['toolOptions'] {
		const controls: HostChromeControl[] = [
			{
				id: 'move-scope',
				kind: 'select',
				label: t('imageEditor.unified.moveLayerRange'),
				value: moveScope,
				options: [
					{ value: 'current', label: t('imageEditor.unified.rangeSingle') },
					{ value: 'all', label: t('imageEditor.unified.rangeAll') },
					{ value: 'range', label: t('imageEditor.unified.rangeSelected') }
				],
				onChange(value) {
					if (value === 'all') {
						moveScope = value;
						range = { start: 0, end: current.occurrences.length - 1 };
					} else if (value === 'range') {
						moveScope = value;
						range = { start: occurrence, end: occurrence };
					} else {
						moveScope = 'current';
						range = undefined;
					}
				}
			}
		];
		if (moveScope === 'range' && range) {
			const frames = current.occurrences.map((_, index) => ({
				value: String(index),
				label: formatNumber(index + 1)
			}));
			for (const [edge, label] of [
				['start', t('imageEditor.unified.rangeStart')],
				['end', t('imageEditor.unified.rangeEnd')]
			] as const)
				controls.push({
					id: edge,
					kind: 'select',
					label,
					value: String(range[edge]),
					options: frames,
					onChange(value) {
						if (range) range[edge] = Number(value);
					}
				});
		}
		const detail =
			range && (occurrence < range.start || occurrence > range.end)
				? t('imageEditor.unified.rangeOutside')
				: t('imageEditor.unified.rangeCount', { count: rangeCount, n: formatNumber(rangeCount) });
		const options = {
			tool: 'move' as const,
			wholeLayerOnly: true,
			controls,
			details: [detail, t('imageEditor.unified.moveSelectionScope')]
		};
		return options;
	}

	function jointOptions(): HostChrome['toolOptions'] {
		if (!jointView) return { tool: jointInteraction, details: [t('imageEditor.unified.noJoints')] };
		const chooseJoint = t('imageEditor.standing.chooseJoint');
		return {
			tool: jointInteraction,
			controls: [
				{
					id: 'joint',
					kind: 'select',
					label: chooseJoint,
					value: jointView.selected ?? '',
					options: [
						{ value: '', label: chooseJoint, disabled: true },
						...jointView.joints.map(({ label }) => ({
							value: label,
							label: jointNames[label] ?? label
						}))
					],
					onChange: (value) => pickJoint(value)
				},
				...jointNudges.map(([id, dx, dy, label]): HostChromeControl => ({
					id,
					kind: 'button',
					label,
					disabled: !jointView?.editable || !jointView.selected,
					onClick: () => nudge(dx, dy)
				}))
			]
		};
	}

	const chrome = $derived.by<HostChrome>(() => {
		const controls: HostChromeControl[] = [];
		let toolOptions: HostChrome['toolOptions'];
		if (context && !loading && !error) {
			controls.push(
				{
					id: 'artwork',
					kind: 'select',
					label: t('imageEditor.unified.context'),
					value:
						moves.find((c) => c.clip === context?.clip && c.standing === context.standing)?.key ??
						'',
					options: moves.map((move) => ({
						value: move.key,
						label: move.standing
							? t('imageEditor.unified.standing')
							: move.name.split(' · ').slice(0, -1).join(' · ')
					})),
					onChange: (value) => selectContext(value, pickArtwork)
				},
				{
					id: 'facing',
					kind: 'select',
					label: t('imageEditor.unified.direction'),
					value: context.key,
					options: facings.map((facing) => ({
						value: facing.key,
						label: displayDirection(facing.facing)
					})),
					onChange: (value) =>
						selectContext(value, (next) =>
							pickContext(next, Math.min(occurrence, next.occurrences.length - 1))
						)
				}
			);
			if (editorState?.hostTool) toolOptions = jointOptions();
			else if (
				editorState?.tool === 'move' &&
				context.clip !== DEFAULT_MOVE &&
				context.occurrences.length > 1
			)
				toolOptions = moveOptions(context);
		}
		// An item's Standing frame is its exported art and can be cleaned, but frames it has on other moves keep their own art.
		const standingNote =
			!!itemStanding &&
			context?.clip === itemStanding &&
			!context.standing &&
			t('imageEditor.unified.standingItemNote');
		const message =
			error || feedback || (missingCel && t('imageEditor.unified.unavailable')) || standingNote;
		return {
			timelineControls: controls,
			renameLayers: false,
			toolOptions,
			status: message ? { text: message, tone: error ? 'error' : 'info' } : undefined
		};
	});
	$effect(() => editorController?.setHostChrome(chrome));
	// The editor speaks PixelDoll's language and follows a change of it; it has the same ten.
	$effect(() => void editorHost?.setLocale(getLocale()));

	// Generate's Sign in: PixelDoll's Connect sheet opens over the editor; Generate looks again once it closes.
	let connectClosed: (() => void) | undefined;
	$effect(() => {
		if (ui.sheet === 'connect' || !connectClosed) return;
		connectClosed();
		connectClosed = undefined;
	});
	const connectForEditor = () =>
		signInWith(
			withKey,
			() => ui.sheet === 'connect',
			(done) => (connectClosed = done)
		);

	$effect(() => {
		if (!editorController || loading || error) return;
		const detail = [
			draftSaved && !workspaceCopy && t('imageEditor.draftSaved'),
			bodyChanged && t('imageEditor.unified.effect')
		]
			.filter(Boolean)
			.join(' ');
		editorController.setSaveControl({
			feedback: 'button',
			detail
		});
	});

	function drawJoints(
		host: HTMLElement,
		{ ctx, documentToCanvas, dpr }: OverlayRenderContext,
		view: UnifiedJointView
	) {
		const style = getComputedStyle(host);
		const points = new Map(view.joints.map(({ label, point }) => [label, point]));
		const midpoint = (left: string, right: string) => {
			const a = points.get(left);
			const b = points.get(right);
			return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : undefined;
		};
		const pelvis = midpoint('LEFT HIP', 'RIGHT HIP');
		const head = midpoint('LEFT EAR', 'RIGHT EAR');
		const pointFor = (label: string) =>
			label === 'PELVIS' ? pelvis : label === 'HEAD' ? head : points.get(label);
		ctx.save();
		ctx.beginPath();
		for (const [from, to] of MOTION_EDGES) {
			const a = pointFor(from);
			const b = pointFor(to);
			if (!a || !b) continue;
			const start = documentToCanvas(a);
			const end = documentToCanvas(b);
			ctx.moveTo(start.x, start.y);
			ctx.lineTo(end.x, end.y);
		}
		ctx.lineCap = 'round';
		ctx.lineWidth = 2.5 * dpr;
		ctx.globalAlpha = 0.75;
		ctx.strokeStyle = style.getPropertyValue('--pixiful-surface-solid');
		ctx.stroke();
		ctx.lineWidth = 1 * dpr;
		ctx.strokeStyle = style.getPropertyValue('--pixiful-label');
		ctx.stroke();
		ctx.restore();
		for (const { label, point } of view.joints) {
			const selected = view.selected === label;
			const { x, y } = documentToCanvas(point);
			ctx.beginPath();
			ctx.arc(x, y, (selected ? 6 : 3) * dpr, 0, Math.PI * 2);
			ctx.lineWidth = 4 * dpr;
			ctx.strokeStyle = style.getPropertyValue('--pixiful-surface-solid');
			ctx.stroke();
			ctx.lineWidth = (selected ? 2 : 1.5) * dpr;
			ctx.strokeStyle = style.getPropertyValue(selected ? '--pixiful-accent' : '--pixiful-label');
			ctx.stroke();
		}
	}

	function getRecovery(id: string): Recovery {
		const entry = recoveries.find(({ revision }) => revision === id);
		if (!entry) throw new Error(t('imageEditor.unified.draftConflict'));
		return entry;
	}

	function mountEditor(container: HTMLDivElement) {
		const target = untrack(() => intent);
		const Editor = definePixelEditor('pixiful-editor');
		const host = new Editor();
		editorHost = host;
		let prepareFrame: ((signal: AbortSignal) => Promise<HostImageDownload>) | undefined;
		host.inert = true;
		host.setAttribute('safe-area', '');
		host.options = {
			chrome: 'full',
			hostBuildDetails: [appBuildDetails],
			onClose: close,
			theme: untrack(() => ui.theme),
			locale: untrack(() => getLocale()),
			projectDownload: false,
			// Read once: a key change must not remount the editor (Generate follows it by itself).
			ai: untrack(() => editorAi(connectForEditor)),
			imageDownload: {
				prepare: (signal) => {
					signal.throwIfAborted();
					if (busy) throw new Error(t('imageEditor.unified.recoveryBusy'));
					if (!prepareFrame || loading || error)
						throw new Error(t('imageEditor.unified.unavailable'));
					return prepareFrame(signal);
				}
			},
			recovery: {
				list: () => (loading || error ? [] : recoveryEntries),
				acknowledge: acknowledgeRecoveries,
				locale: () => getLocale(),
				preview: async (id, signal) => {
					signal.throwIfAborted();
					return (await readRecoveryPreview?.(getRecovery(id))) ?? null;
				},
				blocked: () =>
					busy
						? t('imageEditor.unified.recoveryBusy')
						: dirty
							? t('imageEditor.unified.recoveryBlocked')
							: undefined,
				discardBlocked: () => (busy ? t('imageEditor.unified.recoveryBusy') : undefined),
				description: () => t('imageEditor.unified.recoveryDraft', { name }),
				recover: (id) => recover(getRecovery(id)),
				discard: (id) => discard(getRecovery(id)),
				labels: {
					title: t('imageEditor.unified.recoverWork'),
					recover: t('imageEditor.unified.recoveryAction'),
					cancel: t('common.cancel'),
					discard: `${t('common.discard')}…`,
					discardTitle: t('common.discardChangesTitle'),
					confirmDiscard: t('common.discard'),
					discardWarning: t('imageEditor.unified.discardDraftBody'),
					empty: t('imageEditor.unified.recoveryEmpty'),
					preview: t('imageEditor.unified.recoveryPreview'),
					previewUnavailable: t('imageEditor.unified.recoveryPreviewUnavailable'),
					attention: t('imageEditor.unified.recoveryAttention'),
					viewDrafts: t('imageEditor.unified.recoveryViewDrafts'),
					dismiss: t('imageEditor.unified.recoveryDismissNotice'),
					changed: t('imageEditor.unified.draftConflict')
				}
			} satisfies RecoveryProvider
		};
		container.append(host);
		const listeners = new AbortController();
		const activePointers = new Set<number>();
		const pointerOptions = { capture: true, signal: listeners.signal };
		host.addEventListener(
			'pointerdown',
			(event) => {
				if (
					event instanceof PointerEvent &&
					event.composedPath().some((node) => node instanceof HTMLCanvasElement)
				)
					activePointers.add(event.pointerId);
			},
			pointerOptions
		);
		const endPointer = (event: PointerEvent) => activePointers.delete(event.pointerId);
		window.addEventListener('pointerup', endPointer, pointerOptions);
		window.addEventListener('pointercancel', endPointer, pointerOptions);
		window.addEventListener('blur', () => activePointers.clear(), { signal: listeners.signal });
		let active = true;
		const drafts = unifiedDraftStore(target.projectId);
		drafts.holdOwner(listeners.signal);
		const seenKey = `dress-editor-drafts-seen:${target.projectId}`;
		const acknowledged = new Set<string>();
		function readAcknowledged() {
			try {
				const saved: unknown = JSON.parse(localStorage.getItem(seenKey) ?? '[]');
				if (Array.isArray(saved))
					for (const id of saved) if (typeof id === 'string') acknowledged.add(id);
			} catch {
				// The in-memory acknowledgement still applies in this editor.
			}
		}
		function acknowledgeRecoveries(ids: readonly string[]) {
			readAcknowledged();
			for (const id of ids) acknowledged.add(id);
			unseenRecoveries = new Set([...unseenRecoveries].filter((id) => !acknowledged.has(id)));
			try {
				localStorage.setItem(seenKey, JSON.stringify([...acknowledged].slice(-32)));
			} catch {
				// Recovery itself does not require preference storage.
			}
		}
		let attentionRefresh = 0;
		async function refreshRecoveryAttention() {
			const refresh = ++attentionRefresh;
			const owners = await drafts.liveOwners();
			if (!active || refresh !== attentionRefresh) return;
			readAcknowledged();
			unseenRecoveries = new Set(
				owners
					? recoveries
							.filter(
								(entry) =>
									!entry.stale &&
									(entry.hasArtwork || entry.hasJoints) &&
									!owners.has(entry.owner) &&
									!acknowledged.has(entry.revision)
							)
							.map(({ revision }) => revision)
					: []
			);
			host.refreshRecoveryAttention();
		}
		let timeout: ReturnType<typeof setTimeout> | undefined;
		let unsubscribe: (() => void) | undefined;
		let removeOverlay: (() => void) | undefined;
		void start().catch((failure: unknown) => {
			if (active) {
				error = displayMessage(errorMessage(failure));
				loading = false;
			}
		});

		async function start() {
			await flushSave();
			const controller = await host.getController();
			if (!active) return;
			editorController = controller;
			const opened = await loadProject(target.projectId);
			if (!active) return;
			let source = opened;
			let baseline = source.rec;
			let accepted = opened;
			let binding = await unifiedDraftBinding(baseline);
			const initialRecovery = await drafts.list(binding);
			if (!active) return;
			recoveries = initialRecovery;
			name = baseline.manifest.name;
			const positions = new Map<string, number>();
			const clipKey = ({ clip, standing }: UnifiedContext) => JSON.stringify([clip, standing]);
			const lastContext = new Map<string, UnifiedContext>();
			const changed = new Map<string, CelAddress>();
			let lastFrame: string | undefined;
			let selected: { itemId?: string; layerId?: string } = target;
			let records: Record<string, unknown> = {};
			let acceptedRecords: Readonly<Record<string, unknown>> = {};
			let ref: Pick<Recovery, 'session' | 'revision'> | undefined;
			// Draft freshness follows publishable content, independent of native view history.
			let editVersion = 0;
			let draftVersion: number | undefined;
			let pending: Promise<void> = Promise.resolve();
			let editing = false;
			let restoring = false;
			let settingTarget = false;
			let checkpoint: ReturnType<typeof drafts.checkpoint> | undefined;
			let publication: string | undefined;
			let publishing: ReturnType<HostEditorController['capture']> | undefined;
			let stagedBinding: string | undefined;
			const readCel = (address: CelAddress) => controller.readCel(address);
			const readDisplayCel = (address: CelAddress) => controller.readDisplayCel(address);
			const bodyId = baseline.manifest.rig.baseItem;

			const projectionFor = (
				restored?: Awaited<ReturnType<typeof drafts.resume>>,
				project = source
			) =>
				projectUnifiedEditor(project.project, target, {
					bodyOnly: workspaceCopy,
					outfit:
						doc.id === target.projectId
							? { ...doc.items }
							: (project.rec as DressedRecord).dress?.current?.items,
					bodyFitting: project.rec.bodyFitting,
					restored: restored?.edits,
					drafts: restored?.joints,
					clipName: ({ clip, facing, standing }) =>
						`${standing ? t('imageEditor.unified.standing') : displayMove(clip, project.rec.manifest.rig.animations)} · ${displayDirection(facing)}`,
					layerName: (item, part, depth) => {
						const name =
							item.id === bodyId
								? t('fixFrames.body')
								: part === item.stow?.layer
									? t('imageEditor.unified.piece', {
											name: item.name,
											piece: t('itemPane.stow.section')
										})
									: item.layers.length === 1
										? item.name
										: t('imageEditor.unified.piece', {
												name: item.name,
												piece: t(
													part.role === 'bg'
														? 'imageEditor.unified.backPiece'
														: 'imageEditor.unified.frontPiece'
												)
											});
						// A layer drawn on both sides of the body has a row per side; say which one this is.
						return depth
							? t('imageEditor.unified.piece', {
									name,
									piece: t(depth === 'front' ? 'itemPane.inFrontOf' : 'itemPane.behind', {
										name: t('fixFrames.body')
									})
								})
							: name;
					},
					messages: {
						bodyEmpty: t('imageEditor.body.empty'),
						moveRange: t('imageEditor.unified.unavailable')
					}
				});
			let projection = projectionFor();
			let bound: ReturnType<typeof projection.bind>;
			function jointTarget(address: CelAddress) {
				const location = bound?.locate(address);
				if (
					!location ||
					location.itemId !== bodyId ||
					!location.hasCel ||
					!context ||
					!controller.active ||
					workspaceCopy
				)
					return;
				const facing = context.sourceFacing;
				const joint = context.standing
					? standingJointBaseline(baseline, facing)
					: animationJointBaseline(baseline, {
							clip: context.clip,
							direction: facing,
							cell: location.cell
						});
				if (!joint) return;
				const { cell, pivot } = baseline.manifest.rig;
				const mirrored = context.facing !== facing;
				const index = context.occurrences.findIndex(
					({ frameKey }) => frameKey === location.frameKey
				);
				const bodyAddress = bound.target(context, index, bodyId);
				return {
					baseline: joint,
					cell,
					origin: { x: projection.bounds.x - pivot.x, y: projection.bounds.y - pivot.y },
					mirrored,
					editable: !mirrored || (!!bodyAddress && bound.linkedTarget(context, bodyAddress))
				};
			}

			let jointToolVisible: boolean | undefined;
			const joints = createUnifiedJoints({
				controller,
				button: {
					label: t('imageEditor.unified.jointTool'),
					about: t('imageEditor.unified.jointHelp'),
					key: 'J',
					icon: [
						'M7 18l10-12',
						'M6 18h.01M18 6h.01',
						'M6 22a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM18 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z'
					]
				},
				editLabel: t('imageEditor.unified.jointEdit'),
				hitRadiusCss: 12,
				resolve: ({ target }) => jointTarget(target),
				render: (ctx, view) => drawJoints(host, ctx, view),
				onSelectionChange: () => (jointView = joints.getView()),
				onRefusal: ({ reason }) => (feedback = reason.message)
			});
			jointInteraction = joints.tool.interaction;
			pickJoint = (label) => joints.select(label);
			nudge = (dx, dy) => {
				joints.nudge(dx, dy);
			};

			function sync() {
				let current = controller.getState();
				if (
					editorState?.selectedTool === 'move' &&
					(current.selectedTool !== 'move' || current.hostTool)
				) {
					moveScope = 'current';
					range = undefined;
				}
				const location = bound.locate(current.target);
				const occurrence = current.activeOccurrence ?? 0;
				if (
					context &&
					!settingTarget &&
					(context.occurrences[occurrence]?.alternateKey ||
						(lastFrame !== undefined && lastFrame !== current.target.frameId && !location?.hasCel))
				) {
					const fallback = bound.target(
						context,
						occurrence,
						location?.itemId ?? selected.itemId,
						location?.layerId ?? selected.layerId
					);
					if (
						fallback &&
						(fallback.frameId !== current.target.frameId ||
							fallback.layerId !== current.target.layerId)
					) {
						settingTarget = true;
						controller.setTarget(fallback);
						settingTarget = false;
						current = controller.getState();
					}
				}
				lastFrame = current.target.frameId;
				const next = bound.locate(current.target);
				if (!settingTarget && next?.itemId && !context?.standing) {
					if (next.itemId !== selected.itemId) {
						moveScope = 'current';
						range = undefined;
					}
					selected = next;
				}
				missingCel = next?.hasCel === false;
				const item =
					next?.itemId && next.itemId !== bodyId
						? baseline.manifest.items.find((i) => i.id === next.itemId)
						: undefined;
				itemStanding =
					item && context && next?.layerId !== item.stow?.layer.id
						? (item.standing ?? standingMove(baseline.manifest, context.facing))
						: undefined;
				const showJoints = jointTarget(current.target)?.editable === true;
				if (!showJoints && current.hostTool) {
					controller.setInteraction(null);
					current = controller.getState();
				}
				if (showJoints !== jointToolVisible) {
					jointToolVisible = showJoints;
					controller.setHostTools(showJoints ? [joints.tool] : []);
				}
				editorState = current;
				jointView = current.hostTool ? joints.getView() : undefined;
			}

			pickContext = (next, position) => {
				controller.pause();
				if (context && context.key !== next.key) {
					positions.set(context.key, controller.getState().activeOccurrence ?? 0);
					moveScope = 'current';
					range = undefined;
				}
				const index = position ?? positions.get(next.key) ?? 0;
				context = next;
				lastContext.set(clipKey(next), next);
				settingTarget = true;
				const clip = bound.clips.find(({ key }) => key === next.key);
				if (clip) controller.setActiveClip(clip.key, index);
				else controller.setActiveClip(null);
				const address = next.standing
					? bound.target(next, index, bodyId)
					: bound.target(next, index, selected.itemId, selected.layerId);
				if (address) controller.setTarget(address);
				controller.setDisplay(
					bound.display(next, readDisplayCel, () => controller.getState().layers)
				);
				settingTarget = false;
				controller.invalidateOverlays();
				feedback = '';
				sync();
			};

			pickArtwork = (next) =>
				pickContext(
					contexts.find((c) => clipKey(c) === clipKey(next) && c.facing === context?.facing) ??
						lastContext.get(clipKey(next)) ??
						next
				);

			prepareFrame = async (signal) => {
				if (!active || !context) throw new Error(t('imageEditor.unified.unavailable'));
				const state = controller.getState();
				const display = bound.display(context, readDisplayCel, () => state.layers);
				const artwork = context.standing
					? t('imageEditor.unified.standing')
					: displayMove(context.clip, baseline.manifest.rig.animations);
				const facing = displayDirection(context.facing);
				const number = (state.displayOccurrence ?? state.activeOccurrence ?? 0) + 1;
				const filename = downloadFilename([name, artwork, facing, String(number)], '.png');
				const label = t('moveSheet.review.currentFrame', { number });
				let blob: Blob;
				if (display) {
					const { width, height, data } = display.render(state.displayFrameId);
					const bytes = await encodePngBytes({
						w: width,
						h: height,
						data: new Uint8ClampedArray(data)
					});
					blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' });
				} else {
					const frame = state.frames.findIndex(({ id }) => id === state.displayFrameId);
					blob = await host.exportImage({ frame, signal });
				}
				signal.throwIfAborted();
				return { blob, filename, label };
			};

			function install(p: typeof projection, occurrence: number, nextSource = source) {
				const mapping = controller.load(p.session);
				projection = p;
				source = nextSource;
				baseline = source.rec;
				bound = projection.bind(
					mapping,
					() => {
						if (!context || !range) return;
						const occurrence = controller.getState().activeOccurrence;
						return occurrence === null
							? undefined
							: { contextKey: context.key, occurrence, ...range };
					},
					() => context
				);
				controller.setClips(bound.clips);
				jointToolVisible = undefined;
				contexts = projection.contexts;
				pickContext(projection.initial, occurrence);
				if (target.tool === 'joints' && jointToolVisible)
					controller.setInteraction(joints.tool.interaction);
				else controller.setTool(target.tool === 'joints' ? 'pencil' : target.tool);
				sync();
			}

			let recoveryListRefresh = 0;
			async function refreshRecoveries() {
				const refresh = ++recoveryListRefresh;
				const currentBinding = binding;
				const entries = await drafts.list(currentBinding);
				if (active && refresh === recoveryListRefresh && currentBinding === binding) {
					recoveries = entries.filter(({ session }) => session !== ref?.session);
					await refreshRecoveryAttention();
				}
			}

			async function reportDraftError(failure: unknown) {
				if (!active) return;
				feedback = displayMessage(errorMessage(failure));
				await refreshRecoveries().catch((refreshFailure: unknown) => {
					if (active) feedback = displayMessage(errorMessage(refreshFailure));
				});
			}

			function readChanges() {
				return {
					edits: bound.readEdits(changed.values(), readCel, accepted.project),
					joints: rebaseUnifiedJointDrafts(baseline, accepted.rec, records, acceptedRecords)
				};
			}

			async function captureRecoveryPreview(edits: ReturnType<typeof readChanges>['edits']) {
				const before = controller.getState();
				const addresses = bound.restoredAddresses(edits);
				const frameId =
					addresses.find((address) => address.frameId === before.displayFrameId)?.frameId ??
					addresses[0]?.frameId;
				if (!frameId || hasLiveWork(before)) return;
				const frame = before.frames.findIndex(({ id }) => id === frameId);
				if (frame < 0) return;
				const png = await host.exportImage({ frame });
				if (
					!active ||
					!controller.sameState(before.token, controller.getState().token) ||
					hasLiveWork(controller.getState())
				)
					return;
				const scale = Math.min(1, 192 / Math.max(before.width, before.height));
				const size = { width: before.width, height: before.height };
				if (scale === 1) return { png, ...size };
				const bitmap = await createImageBitmap(png);
				try {
					const canvas = new OffscreenCanvas(
						Math.max(1, Math.round(bitmap.width * scale)),
						Math.max(1, Math.round(bitmap.height * scale))
					);
					const context = canvas.getContext('2d');
					if (!context) return;
					context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
					return { png: await canvas.convertToBlob({ type: 'image/png' }), ...size };
				} finally {
					bitmap.close();
				}
			}

			async function writeRecovery(changes: ReturnType<typeof readChanges>, previewMatches = true) {
				const preview =
					previewMatches && changes.edits.length
						? captureRecoveryPreview(changes.edits).catch(() => undefined)
						: undefined;
				const draft = await drafts.write(binding, changes, ref);
				// Thumbnail encoding and quota failures must never delay or prevent draft protection.
				void preview?.then((image) => image && drafts.cachePreview(draft, image)).catch(() => {});
				return draft;
			}

			function updateDirty({ edits, joints }: ReturnType<typeof readChanges>) {
				dirty = !!checkpoint || edits.length > 0 || Object.keys(joints).length > 0;
				bodyChanged = edits.some(({ itemId }) => itemId === bodyId);
			}

			function reconcileDirty() {
				try {
					updateDirty(readChanges());
				} catch (failure) {
					dirty = true;
					feedback = displayMessage(errorMessage(failure));
				}
			}

			function autosave() {
				clearTimeout(timeout);
				draftSaved = false;
				const version = editVersion;
				const clean = !dirty;
				const enqueue = () => {
					pending = pending
						.then(async () => {
							if (version !== editVersion || editing || checkpoint) return;
							if (!clean && (!active || restoring)) return;
							const changes = clean ? undefined : readChanges();
							if (changes) updateDirty(changes);
							if (!dirty) {
								// Finish clearing an undone draft even if the clean editor has closed.
								if (ref) await drafts.clear(ref);
								ref = draftVersion = undefined;
							} else if (changes) {
								ref = await writeRecovery(changes);
								draftVersion = version;
								const recoverable = await drafts.recoverable(ref, binding);
								if (active && version === editVersion) draftSaved = recoverable;
							}
						})
						.catch(reportDraftError);
				};
				if (clean) enqueue();
				else timeout = setTimeout(enqueue, 150);
			}

			discard = async (entry) => {
				if (busy || !active) throw new Error(t('imageEditor.unified.recoveryBusy'));
				busy = true;
				try {
					await drafts.discard(entry);
					if (active) feedback = '';
					await refreshRecoveries();
					if (active && dirty && !draftSaved) autosave();
				} catch (failure) {
					await refreshRecoveries().catch(() => {});
					throw new Error(displayMessage(errorMessage(failure)));
				} finally {
					if (active) busy = false;
				}
			};
			readRecoveryPreview = (entry) => drafts.preview(entry);

			function hasLiveWork({ target }: HostEditorState) {
				if (activePointers.size) return true;
				try {
					const committed = controller.readCel(target)?.data;
					const preview = controller.readDisplayCel(target)?.data;
					return (
						!!committed && !!preview && committed.some((byte, index) => byte !== preview[index])
					);
				} catch (failure) {
					feedback = displayMessage(errorMessage(failure));
					return true;
				}
			}

			recover = async (entry) => {
				if (busy || !active) throw new Error(t('imageEditor.unified.recoveryBusy'));
				if (entry.stale) throw new Error(t('imageEditor.unified.draftConflict'));
				const before = controller.getState();
				if (dirty || hasLiveWork(before)) throw new Error(t('imageEditor.unified.recoveryBlocked'));
				busy = restoring = true;
				feedback = '';
				try {
					await pending;
					if (!active) throw new DOMException('Editor closed', 'AbortError');
					const restored = await drafts.resume(binding, entry);
					const recoverable = active && (await drafts.recoverable(restored.ref, binding));
					if (!active) throw new DOMException('Editor closed', 'AbortError');
					const current = controller.getState();
					// Recheck the canvas in case a native commit arrived while reading storage.
					if (
						!recoverable ||
						dirty ||
						current.sequence !== before.sequence ||
						!controller.sameState(before.token, current.token) ||
						hasLiveWork(current)
					)
						throw new LocalizedError(
							'The saved editor draft has changed.',
							'imageEditor.unified.draftConflict'
						);
					const next = projectionFor(restored, accepted);
					unsubscribe?.();
					try {
						install(next, target.occurrence, accepted);
					} finally {
						subscribe();
					}
					changed.clear();
					records = { ...restored.joints };
					acceptedRecords = {};
					ref = restored.ref;
					draftVersion = ++editVersion;
					for (const address of bound.restoredAddresses(restored.edits))
						changed.set(JSON.stringify(address), address);
					recoveries = recoveries.filter(({ session }) => session !== entry.session);
					reconcileDirty();
					draftSaved = dirty;
				} catch (failure) {
					await refreshRecoveries().catch(() => {});
					throw new Error(displayMessage(errorMessage(failure)));
				} finally {
					if (active) {
						busy = restoring = false;
						if (!draftSaved) autosave();
					}
				}
			};

			async function save(c: HostEditorController) {
				if (busy) {
					// A recover or discard is running: say so, so a save from Close's prompt does not wait forever.
					if (!editing)
						c.setSaveState({ status: 'error', message: t('imageEditor.unified.recoveryBusy') });
					return;
				}
				// Palette and layer-view changes use Pixiful's session history, with no Studio publication.
				if (!dirty) {
					const state = c.getState();
					if (!state.dirty) return;
					try {
						c.acknowledgeSaved(c.capture().token);
						feedback = t('imageEditor.unified.sessionSettings');
					} catch (failure) {
						feedback = displayMessage(errorMessage(failure));
					}
					return;
				}
				const version = editVersion;
				let captured: ReturnType<HostEditorController['capture']> | undefined;
				let change: Parameters<typeof finishUnifiedFrameSave>[1] | undefined;
				editing = busy = true;
				clearTimeout(timeout);
				c.setSaveState({ status: 'saving' });
				const unavailable = () =>
					new LocalizedError(
						'These frames changed after you opened the editor. Your draft is still available.',
						'imageEditor.conflict'
					);
				try {
					captured = publishing ?? c.capture();
					await pending;
					const edits = bound.edits(captured.cels, accepted.project);
					const jointDrafts = rebaseUnifiedJointDrafts(
						baseline,
						accepted.rec,
						captured.drafts,
						acceptedRecords
					);
					if (
						workspaceCopy &&
						(!bodyEditorEnabled() ||
							doc.id !== target.projectId ||
							edits.some(({ itemId }) => itemId !== bodyId) ||
							Object.keys(jointDrafts).length)
					)
						throw unavailable();
					if (!checkpoint && (edits.length || Object.keys(jointDrafts).length)) {
						ref = await writeRecovery(
							{ edits, joints: jointDrafts },
							c.sameState(captured.token, c.getState().token)
						);
						draftVersion = version;
						publication = crypto.randomUUID();
						checkpoint = drafts.checkpoint(ref, publication);
						publishing = captured;
					}
					if (checkpoint && publication) {
						await flushSave();
						const committed = await checkpoint.wasApplied();
						if (!committed) {
							assertSetupIdle(target.projectId);
							const rev = publication;
							const result = await publishUnifiedFrameEdit(
								accepted.rec,
								accepted.project.images,
								edits,
								rev,
								checkpoint,
								(live, staged) => {
									if (unifiedDraftContent(live) !== unifiedDraftContent(accepted.rec))
										throw unavailable();
									const applied = applyUnifiedJointDrafts(
										accepted.rec,
										staged,
										Object.values(jointDrafts),
										rev,
										live
									);
									if (applied.status !== 'ready')
										throw new LocalizedError(
											'Undo the artwork change or the joint correction on the affected frame before saving.',
											'imageEditor.unified.jointConflict'
										);
									Object.assign(staged, applied.next);
									stagedBinding = unifiedDraftContent(staged);
								},
								source.project
							);
							if (result.status === 'empty-body')
								throw new LocalizedError(
									'Keep at least one visible body pixel.',
									'imageEditor.body.empty'
								);
							if (result.status === 'active-work')
								throw new LocalizedError(
									'This character has work running or waiting for review. Finish or discard it, then save again.',
									'fixFrames.errors.resolveDrafts'
								);
							if (result.status === 'conflict' && result.cause instanceof LocalizedError)
								throw result.cause;
							// Shown as a changed frame, so keep the check that refused it for the debug log.
							if (result.status === 'conflict' && result.cause !== undefined)
								console.error('image editor save', result.cause);
							if (result.status === 'applied') {
								const { after } = result.change;
								accepted = {
									rec: after,
									project: {
										manifest: after.manifest,
										images: new Map([...accepted.project.images, ...result.images])
									}
								};
								change = result.change;
							} else if (result.status === 'unchanged' && ref) {
								await drafts.clear(ref);
							} else if (result.status === 'already-applied') {
								const saved = await loadProject(target.projectId);
								if (stagedBinding !== unifiedDraftContent(saved.rec)) throw unavailable();
								accepted = saved;
							} else throw unavailable();
						} else {
							const saved = await loadProject(target.projectId);
							if (stagedBinding !== unifiedDraftContent(saved.rec)) throw unavailable();
							accepted = saved;
						}
						binding = await unifiedDraftBinding(accepted.rec);
						ref = checkpoint = publication = publishing = stagedBinding = undefined;
						draftVersion = undefined;
						acceptedRecords = captured.drafts;
					} else if (ref) {
						await drafts.clear(ref);
						ref = undefined;
					}
					if (change)
						await finishUnifiedFrameSave(target.projectId, change).catch(
							(failure: unknown) => (feedback = displayMessage(errorMessage(failure)))
						);
					if (!active) return;
					const acknowledged = c.acknowledgeSaved(captured.token);
					if (acknowledged.status !== 'saved') throw unavailable();
					reconcileDirty();
					draftSaved = false;
					c.setSaveState({ status: 'saved', message: t('imageEditor.unified.saved', { name }) });
					await refreshRecoveries().catch(reportDraftError);
				} catch (failure) {
					const retryApplied = checkpoint && (await checkpoint.wasApplied().catch(() => undefined));
					if (!active) return;
					if (retryApplied === false) {
						checkpoint = publication = publishing = stagedBinding = undefined;
						reconcileDirty();
					}
					draftSaved = false;
					if (ref && draftVersion === editVersion && !retryApplied) {
						const version = editVersion;
						const recoverable = await drafts.recoverable(ref, binding).catch(() => false);
						if (version === editVersion) draftSaved = recoverable;
					}
					await reportDraftError(failure);
					if (active)
						c.setSaveState({ status: 'error', message: displayMessage(errorMessage(failure)) });
				} finally {
					editing = false;
					if (active) {
						busy = false;
						if (!draftSaved) autosave();
					}
				}
			}

			function subscribe() {
				unsubscribe = controller.subscribe((event) => {
					if (!active) return;
					if (event.type === 'save-requested') {
						void save(controller);
						return;
					}
					if (event.type === 'commit') {
						let contentChanged = false;
						for (const change of event.changes) {
							if (change.kind === 'pixels') {
								const { frameId, layerId } = change;
								changed.set(JSON.stringify({ frameId, layerId }), { frameId, layerId });
								contentChanged = true;
								if (bound.locate({ frameId, layerId })?.itemId === bodyId) bodyChanged = true;
							} else if (change.kind === 'draft') {
								contentChanged = true;
								for (const key of change.keys) {
									const value = controller.getDraft(key);
									if (value === undefined) delete records[key];
									else records[key] = value;
								}
							}
						}
						if (contentChanged) {
							editVersion++;
							dirty = true;
							if (!busy) controller.setSaveState({ status: 'idle' });
							autosave();
						}
					}
					if (
						event.type === 'target' ||
						event.type === 'tool' ||
						event.type === 'clip' ||
						(event.type === 'commit' && event.changes.some(({ kind }) => kind !== 'pixels')) ||
						event.type === 'playback'
					)
						sync();
				});
			}

			install(projection, target.occurrence);
			removeOverlay = controller.addOverlay(joints.overlay);
			subscribe();
			loading = false;
			host.inert = false;
			document.addEventListener(
				'visibilitychange',
				() => {
					if (document.visibilityState === 'visible') void refreshRecoveries().catch(() => {});
				},
				{ signal: listeners.signal }
			);
			window.addEventListener(
				'storage',
				(event) => {
					if (event.key === seenKey) void refreshRecoveryAttention();
				},
				{ signal: listeners.signal }
			);
			void tick().then(() => {
				if (active) {
					host.focus();
					void refreshRecoveryAttention();
				}
			});
		}
		return () => {
			active = false;
			listeners.abort();
			clearTimeout(timeout);
			unsubscribe?.();
			removeOverlay?.();
			host.remove();
		};
	}
</script>

<dialog
	class="unified-image-editor"
	aria-label={name ? t('imageEditor.unified.titleFor', { name }) : t('imageEditor.unified.title')}
	{@attach mountSurface}
	oncancel={(event) => {
		event.preventDefault();
		if (event.cancelable) requestSurfaceExit();
	}}
>
	<div class="editor-mount" class:opening={loading || !!error} {@attach mountEditor}></div>
	<div class="sr" role="status" aria-atomic="true" data-joint-position>
		{#if jointView?.selected && jointView.selectedPosition}
			{jointNames[jointView.selected] ?? jointView.selected}.
			{t('imageEditor.unified.jointPosition', {
				x: formatNumber(jointView.selectedPosition.x, { maximumFractionDigits: 1 }),
				y: formatNumber(jointView.selectedPosition.y, { maximumFractionDigits: 1 })
			})}
		{/if}
	</div>
	{#if loading || error}
		<div class="editor-failure">
			<p role={error ? 'alert' : 'status'}>{error || t('imageEditor.unified.loading')}</p>
			<button class="bu-btn" type="button" onclick={close}>{t('common.close')}</button>
		</div>
	{/if}
</dialog>

<style>
	.unified-image-editor {
		position: fixed;
		inset: 0;
		box-sizing: border-box;
		width: 100%;
		height: 100%;
		height: 100dvh;
		max-width: none;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		border-radius: 0;
		overflow: hidden;
		background: var(--bu-surface);
	}
	.editor-mount,
	.editor-mount :global(pixiful-editor) {
		display: block;
		width: 100%;
		height: 100%;
	}
	.editor-mount.opening {
		visibility: hidden;
	}
	.editor-failure {
		position: absolute;
		inset: 0;
		display: grid;
		align-content: center;
		justify-items: center;
		padding: 1rem;
	}
</style>
