<script lang="ts">
	import {
		definePixelEditor,
		type CelAddress,
		type HostEditorController,
		type HostEditorState,
		type SnapshotToken,
		type OverlayRenderContext
	} from '@pixeldoll/editor';
	import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from '@lucide/svelte';
	import { untrack } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper';
	import { displayMessage } from '../lib/i18n.ts';
	import { errorMessage, LocalizedError } from '../lib/message.ts';
	import { DEFAULT_MOVE } from '../lib/rig/rig.ts';
	import { loadProject } from '../lib/store/project.ts';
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
	import { assertSetupIdle, doc, flushSave, finishUnifiedFrameSave, ui } from './state.svelte.ts';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import Sheet from './Sheet.svelte';

	let { intent, close }: { intent: UnifiedEditorIntent; close: () => void } = $props();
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
	type Recovery = Awaited<ReturnType<ReturnType<typeof unifiedDraftStore>['list']>>[number];
	let recoveries = $state.raw<Recovery[]>([]);
	let discarding = $state.raw<Recovery>();
	const occurrence = $derived(editorState?.activeOccurrence ?? 0);
	const source = $derived(
		contexts.find(
			(c) =>
				c.clip === context?.clip &&
				c.standing === context.standing &&
				c.facing === context.sourceFacing
		)
	);
	const mirror = $derived(!!context && context.facing !== context.sourceFacing);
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
		[ChevronLeft, -1, 0, t('frameEditor.left')],
		[ChevronUp, 0, -1, t('frameEditor.up')],
		[ChevronDown, 0, 1, t('frameEditor.down')],
		[ChevronRight, 1, 0, t('frameEditor.right')]
	] as const);
	const jointNames = $derived<Record<string, string>>({
		NOSE: t('frameEditor.standing.nose'),
		NECK: t('frameEditor.standing.neck'),
		'RIGHT SHOULDER': t('frameEditor.standing.rightShoulder'),
		'RIGHT ELBOW': t('frameEditor.standing.rightElbow'),
		'RIGHT ARM': t('frameEditor.standing.rightWrist'),
		'LEFT SHOULDER': t('frameEditor.standing.leftShoulder'),
		'LEFT ELBOW': t('frameEditor.standing.leftElbow'),
		'LEFT ARM': t('frameEditor.standing.leftWrist'),
		'RIGHT HIP': t('frameEditor.standing.rightHip'),
		'RIGHT KNEE': t('frameEditor.standing.rightKnee'),
		'RIGHT LEG': t('frameEditor.standing.rightAnkle'),
		'LEFT HIP': t('frameEditor.standing.leftHip'),
		'LEFT KNEE': t('frameEditor.standing.leftKnee'),
		'LEFT LEG': t('frameEditor.standing.leftAnkle'),
		'RIGHT EYE': t('frameEditor.standing.rightEye'),
		'LEFT EYE': t('frameEditor.standing.leftEye'),
		'RIGHT EAR': t('frameEditor.standing.rightEar'),
		'LEFT EAR': t('frameEditor.standing.leftEar')
	});

	function drawJoints(
		host: HTMLElement,
		{ ctx, documentToCanvas, dpr }: OverlayRenderContext,
		view: UnifiedJointView
	) {
		const style = getComputedStyle(host);
		for (const { label, point } of view.joints) {
			const selected = view.selected === label;
			const { x, y } = documentToCanvas(point);
			ctx.beginPath();
			ctx.arc(x, y, (selected ? 6 : 3) * dpr, 0, Math.PI * 2);
			ctx.lineWidth = 4 * dpr;
			ctx.strokeStyle = style.getPropertyValue('--bu-surface');
			ctx.stroke();
			ctx.lineWidth = (selected ? 2 : 1.5) * dpr;
			ctx.strokeStyle = style.getPropertyValue(selected ? '--bu-accent' : '--bu-text');
			ctx.stroke();
		}
	}

	function mountEditor(container: HTMLDivElement) {
		const target = untrack(() => intent);
		const Editor = definePixelEditor();
		const host = new Editor();
		host.options = {
			chrome: 'full',
			theme: untrack(() => ui.theme),
			projectDownload: false,
			documentMenuItems: () =>
				recoveries.map((entry) => ({
					label: t(
						entry.stale ? 'frameEditor.unified.discardStale' : 'frameEditor.unified.recover',
						{
							when: new Date(entry.updatedAt).toLocaleString()
						}
					),
					disabled: busy || (dirty && !entry.stale),
					run: () => {
						if (entry.stale) discarding = entry;
						else return recover(entry);
					}
				}))
		};
		container.append(host);
		let active = true;
		const dialog = container.closest('dialog');
		const saveFromContext = (event: KeyboardEvent) => {
			if (
				!loading &&
				!error &&
				!event.defaultPrevented &&
				!event.composedPath().includes(host) &&
				!event.isComposing &&
				!event.altKey &&
				(event.ctrlKey || event.metaKey) &&
				event.key.toLowerCase() === 's'
			) {
				event.preventDefault();
				void host.save().catch((failure: unknown) => {
					if (active) feedback = displayMessage(errorMessage(failure));
				});
			}
		};
		dialog?.addEventListener('keydown', saveFromContext);
		const drafts = unifiedDraftStore(target.projectId);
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
			const [opened, controller] = await Promise.all([
				loadProject(target.projectId),
				host.getController()
			]);
			if (!active) return;
			const baseline = opened.rec;
			let accepted = opened;
			let binding = await unifiedDraftBinding(baseline);
			const initialRecovery = await drafts.list(binding);
			if (!active) return;
			recoveries = initialRecovery;
			discard = async (entry) => {
				if (busy) return;
				busy = true;
				try {
					await drafts.discard(entry);
					recoveries = await drafts.list(binding);
				} catch (failure) {
					if (active) feedback = displayMessage(errorMessage(failure));
				} finally {
					if (active) {
						discarding = undefined;
						busy = false;
					}
				}
			};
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
			let draftToken: SnapshotToken | undefined;
			let pending: Promise<void> = Promise.resolve();
			let editing = false;
			let restoring = false;
			let settingTarget = false;
			let checkpoint: ReturnType<typeof drafts.checkpoint> | undefined;
			let publication: string | undefined;
			let publishing: ReturnType<HostEditorController['capture']> | undefined;
			let stagedBinding: string | undefined;
			const readCel = (address: CelAddress) => controller.readCel(address);
			const bodyId = baseline.manifest.rig.baseItem;

			const projectionFor = (restored?: Awaited<ReturnType<typeof drafts.resume>>) =>
				projectUnifiedEditor(opened.project, target, {
					outfit: doc.id === target.projectId ? { ...doc.items } : undefined,
					bodyFitting: baseline.bodyFitting,
					restored: restored?.edits,
					drafts: restored?.joints,
					clipName: ({ clip, facing, standing }) =>
						`${standing ? t('frameEditor.unified.standing') : displayMove(clip, baseline.manifest.rig.animations)} · ${displayDirection(facing)}`,
					layerName: (item, part) =>
						item.id === bodyId
							? t('fixFrames.body')
							: item.layers.length === 1
								? item.name
								: t('frameEditor.unified.piece', {
										name: item.name,
										piece: t(
											part.role === 'bg'
												? 'frameEditor.unified.backPiece'
												: 'frameEditor.unified.frontPiece'
										)
									}),
					messages: {
						palette: t('frameEditor.unified.palette'),
						moveRange: t('frameEditor.unified.rangeOutside'),
						mirror: t('frameEditor.unified.editSourceNotice')
					}
				});
			let projection = projectionFor();
			let bound: ReturnType<typeof projection.bind>;
			const joints = createUnifiedJoints({
				controller,
				button: {
					label: t('frameEditor.unified.jointTool'),
					about: t('frameEditor.unified.jointHelp'),
					key: 'J',
					icon: [
						'M7 18l10-12',
						'M6 18h.01M18 6h.01',
						'M6 22a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM18 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z'
					]
				},
				editLabel: t('frameEditor.unified.jointEdit'),
				hitRadiusCss: 12,
				resolve(editorState) {
					const location = bound?.locate(editorState.target);
					if (!location || !context || !controller.active) return;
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
					return {
						baseline: joint,
						cell,
						origin: { x: projection.bounds.x - pivot.x, y: projection.bounds.y - pivot.y },
						mirrored: context.facing !== facing,
						editable: context.facing === facing
					};
				},
				render: (ctx, view) => drawJoints(host, ctx, view),
				onSelectionChange: () => (jointView = joints.getView()),
				onRefusal: ({ reason }) => (feedback = reason.message)
			});
			pickJoint = (label) => joints.select(label);
			nudge = (dx, dy) => {
				joints.nudge(dx, dy);
			};

			function sync() {
				let current = controller.getState();
				const location = bound.locate(current.target);
				if (
					context &&
					!settingTarget &&
					lastFrame !== undefined &&
					lastFrame !== current.target.frameId &&
					!location?.hasCel
				) {
					const fallback = bound.target(
						context,
						current.activeOccurrence ?? 0,
						selected.itemId,
						selected.layerId
					);
					if (fallback) {
						settingTarget = true;
						controller.setTarget(fallback);
						settingTarget = false;
						current = controller.getState();
					}
				}
				lastFrame = current.target.frameId;
				const next = bound.locate(current.target);
				if (!settingTarget && next?.hasCel && next.itemId && !context?.standing) selected = next;
				editorState = current;
				jointView = current.hostTool ? joints.getView() : undefined;
			}

			pickContext = (next, position) => {
				controller.pause();
				if (context && context.key !== next.key) {
					positions.set(context.key, controller.getState().activeOccurrence ?? 0);
					range = undefined;
				}
				const index = position ?? positions.get(next.key) ?? 0;
				context = next;
				lastContext.set(clipKey(next), next);
				settingTarget = true;
				const clip = bound.clips.find(({ key }) => key === next.key);
				if (clip) controller.setActiveClip(clip.key, index);
				else controller.setActiveClip(null);
				const address = bound.target(next, index, selected.itemId, selected.layerId);
				if (address) controller.setTarget(address);
				controller.setDisplay(
					bound.display(next, readCel, (id) =>
						controller.getState().layers.find((layer) => layer.id === id)
					)
				);
				if (next.facing !== next.sourceFacing) controller.setOnionSkin(false);
				settingTarget = false;
				controller.invalidateOverlays();
				feedback = '';
				sync();
			};

			pickArtwork = (next) =>
				pickContext(
					lastContext.get(clipKey(next)) ??
						contexts.find((c) => clipKey(c) === clipKey(next) && c.facing === context?.facing) ??
						next
				);

			function install(p: typeof projection, occurrence: number) {
				projection = p;
				const mapping = controller.load(projection.session);
				bound = projection.bind(mapping, () => {
					const current = controller.getState();
					return context && range && current.activeOccurrence !== null
						? { contextKey: context.key, occurrence: current.activeOccurrence, ...range }
						: undefined;
				});
				controller.setClips(bound.clips);
				controller.setHostTools([joints.tool]);
				controller.setSaveControl({ label: t('frameEditor.unified.saveTitle', { name }) });
				contexts = projection.contexts;
				pickContext(projection.initial, occurrence);
				if (target.tool === 'joints') controller.setInteraction(joints.tool.interaction);
				else controller.setTool(target.tool);
				const color = bound.palette(controller.getState().target)[0];
				if (color) host.setColor(color);
				controller.fit();
				sync();
			}

			function autosave() {
				clearTimeout(timeout);
				draftSaved = false;
				timeout = setTimeout(() => {
					pending = pending
						.then(async () => {
							if (!active || editing || restoring || checkpoint) return;
							const token = controller.getState().token;
							const edits = bound.readEdits(changed.values(), readCel, accepted.project);
							const jointDrafts = rebaseUnifiedJointDrafts(
								baseline,
								accepted.rec,
								records,
								acceptedRecords
							);
							bodyChanged = edits.some(({ itemId }) => itemId === bodyId);
							if (edits.length || Object.keys(jointDrafts).length) {
								ref = await drafts.write(binding, { edits, joints: jointDrafts }, ref);
								draftToken = token;
								const recoverable = await drafts.recoverable(ref, binding);
								if (active && controller.sameState(token, controller.getState().token))
									draftSaved = recoverable;
							} else if (ref) {
								await drafts.clear(ref);
								ref = undefined;
							}
						})
						.catch((failure: unknown) => {
							if (active) feedback = displayMessage(errorMessage(failure));
						});
				}, 150);
			}

			recover = async (entry) => {
				if (busy || dirty || entry.stale || !active) return;
				busy = restoring = true;
				feedback = '';
				try {
					const restored = await drafts.resume(binding, entry);
					if (!active) return;
					unsubscribe?.();
					records = { ...restored.joints };
					ref = restored.ref;
					install(projectionFor(restored), target.occurrence);
					draftToken = controller.getState().token;
					for (const cel of controller.capture().cels)
						if (cel.writable) changed.set(JSON.stringify(cel.address), cel.address);
					recoveries = recoveries.filter(({ session }) => session !== entry.session);
					bodyChanged = restored.edits.some(({ itemId }) => itemId === bodyId);
					dirty = draftSaved = true;
					subscribe();
				} catch (failure) {
					feedback = displayMessage(errorMessage(failure));
				} finally {
					busy = restoring = false;
				}
			};

			async function save(c: HostEditorController) {
				if (editing || restoring || !dirty) return;
				let captured: ReturnType<HostEditorController['capture']> | undefined;
				let change: Parameters<typeof finishUnifiedFrameSave>[1] | undefined;
				editing = busy = true;
				clearTimeout(timeout);
				c.setSaveState({ status: 'saving' });
				const unavailable = () =>
					new LocalizedError(
						'These frames changed after you opened the editor. Your draft is still available.',
						'frameEditor.conflict'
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
					if (!checkpoint && (edits.length || Object.keys(jointDrafts).length)) {
						ref = await drafts.write(binding, { edits, joints: jointDrafts }, ref);
						draftToken = captured.token;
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
											'Save artwork and joint corrections for the same frame separately.',
											'frameEditor.unified.jointConflict'
										);
									Object.assign(staged, applied.next);
									stagedBinding = unifiedDraftContent(staged);
								}
							);
							if (result.status === 'empty-body')
								throw new LocalizedError(
									'Keep at least one visible body pixel.',
									'frameEditor.body.empty'
								);
							if (result.status === 'conflict' && result.cause instanceof LocalizedError)
								throw result.cause;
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
						draftToken = undefined;
						acceptedRecords = captured.drafts;
					} else if (ref) {
						await drafts.clear(ref);
						ref = undefined;
					}
					const acknowledged = c.acknowledgeSaved(captured.token);
					if (acknowledged.status !== 'saved') throw unavailable();
					dirty = acknowledged.dirty;
					bodyChanged = false;
					draftSaved = false;
					c.setSaveState({ status: 'saved', message: t('frameEditor.unified.saved', { name }) });
					if (change)
						await finishUnifiedFrameSave(target.projectId, change).catch(
							(failure: unknown) => (feedback = displayMessage(errorMessage(failure)))
						);
				} catch (failure) {
					const retryApplied = checkpoint && (await checkpoint.wasApplied().catch(() => undefined));
					if (retryApplied === false)
						checkpoint = publication = publishing = stagedBinding = undefined;
					const translated = displayMessage(errorMessage(failure));
					draftSaved = false;
					if (ref && draftToken && !retryApplied && c.sameState(draftToken, c.getState().token))
						draftSaved = await drafts.recoverable(ref, binding).catch(() => false);
					c.setSaveState({ status: 'error', message: translated });
				} finally {
					editing = busy = false;
					if (dirty && !draftSaved) autosave();
				}
			}

			function subscribe() {
				unsubscribe = controller.subscribe((event) => {
					if (!active) return;
					if (event.type === 'save-requested') {
						void save(controller);
						return;
					}
					if (event.type === 'refused') feedback = event.reason.message;
					if (event.type === 'commit') {
						for (const change of event.changes) {
							if (change.kind === 'pixels') {
								const { frameId, layerId } = change;
								changed.set(JSON.stringify({ frameId, layerId }), { frameId, layerId });
								if (bound.locate({ frameId, layerId })?.itemId === bodyId) bodyChanged = true;
							} else if (change.kind === 'draft') {
								for (const key of change.keys) {
									const value = controller.getDraft(key);
									if (value === undefined) delete records[key];
									else records[key] = value;
								}
							}
						}
						dirty = event.dirty || !!ref;
						autosave();
					}
					if (event.type === 'onion-skin' && event.on && context?.facing !== context?.sourceFacing)
						controller.setOnionSkin(false);
					if (
						event.type === 'target' ||
						event.type === 'tool' ||
						event.type === 'clip' ||
						event.type === 'commit' ||
						event.type === 'playback'
					)
						sync();
				});
			}

			install(projection, target.occurrence);
			removeOverlay = controller.addOverlay(joints.overlay);
			subscribe();
			loading = false;
		}
		return () => {
			active = false;
			clearTimeout(timeout);
			dialog?.removeEventListener('keydown', saveFromContext);
			unsubscribe?.();
			removeOverlay?.();
			host.remove();
		};
	}
</script>

<Sheet
	title={name ? t('frameEditor.unified.titleFor', { name }) : t('frameEditor.unified.title')}
	onclose={close}
	locked={busy}
	dirty={dirty && !draftSaved}
	className="unified-frame-editor"
	overlay
>
	{#if loading}
		<p role="status">{t('frameEditor.unified.loading')}</p>
	{/if}
	{#if error}
		<p class="bu-notice" role="alert" data-tone="danger">{error}</p>
	{/if}
	{#if context && !loading}
		<div class="editor-context">
			<select
				class="bu-input input"
				aria-label={t('frameEditor.unified.context')}
				value={moves.find((c) => c.clip === context?.clip && c.standing === context.standing)?.key}
				onchange={(event) => {
					const next = contexts.find((c) => c.key === event.currentTarget.value);
					if (next) pickArtwork(next);
				}}
			>
				{#each moves as move (move.key)}
					<option value={move.key}>
						{move.standing
							? t('frameEditor.unified.standing')
							: move.name.split(' · ').slice(0, -1).join(' · ')}
					</option>
				{/each}
			</select>
			<select
				class="bu-input input"
				aria-label={t('frameEditor.unified.direction')}
				value={context.key}
				onchange={(event) => {
					const next = contexts.find((c) => c.key === event.currentTarget.value);
					if (next) pickContext(next, Math.min(occurrence, next.occurrences.length - 1));
				}}
			>
				{#each facings as facing (facing.key)}
					<option value={facing.key}>{displayDirection(facing.facing)}</option>
				{/each}
			</select>
			{#if mirror && source}
				<button
					class="bu-action btn"
					type="button"
					onclick={() => source && pickContext(source, occurrence)}
				>
					{t('frameEditor.unified.editSource', { dir: displayDirection(source.facing) })}
				</button>
			{/if}
			{#if editorState?.hostTool}
				{#if jointView}
					<select
						class="bu-input input"
						aria-label={t('frameEditor.standing.chooseJoint')}
						value={jointView.selected ?? ''}
						onchange={(event) => pickJoint(event.currentTarget.value)}
					>
						<option value="" disabled>{t('frameEditor.standing.chooseJoint')}</option>
						{#each jointView.joints as joint (joint.label)}
							<option value={joint.label}>{jointNames[joint.label] ?? joint.label}</option>
						{/each}
					</select>
					<div class="nudges" role="group" aria-label={t('frameEditor.unified.jointEdit')}>
						{#each jointNudges as [Icon, dx, dy, label] (label)}
							<button
								class="bu-action btn icon"
								type="button"
								aria-label={label}
								title={label}
								disabled={!jointView?.editable || !jointView.selected}
								onclick={() => nudge(dx, dy)}><Icon size={18} /></button
							>
						{/each}
					</div>
				{:else}
					<span>{t('frameEditor.unified.noJoints')}</span>
				{/if}
			{:else if editorState?.tool === 'move' && !mirror && context.clip !== DEFAULT_MOVE && context.occurrences.length > 1}
				<div class="move-range" role="group" aria-label={t('frameEditor.unified.range')}>
					<select
						class="bu-input input"
						aria-label={t('frameEditor.unified.range')}
						value={range ? 'range' : 'current'}
						onchange={(event) =>
							(range =
								event.currentTarget.value === 'range'
									? { start: occurrence, end: occurrence }
									: undefined)}
					>
						<option value="current">{t('frameEditor.unified.rangeSingle')}</option>
						<option value="range">{t('frameEditor.unified.rangeSelected')}</option>
					</select>
					{#if range}
						<input
							class="bu-input input"
							type="number"
							min="1"
							max={context.occurrences.length}
							aria-label={t('frameEditor.unified.rangeStart')}
							value={range.start + 1}
							onchange={(event) => {
								if (range && event.currentTarget.validity.valid)
									range.start = event.currentTarget.valueAsNumber - 1;
							}}
						/>
						<input
							class="bu-input input"
							type="number"
							min="1"
							max={context.occurrences.length}
							aria-label={t('frameEditor.unified.rangeEnd')}
							value={range.end + 1}
							onchange={(event) => {
								if (range && event.currentTarget.validity.valid)
									range.end = event.currentTarget.valueAsNumber - 1;
							}}
						/>
						<span aria-live="polite">
							{occurrence < range.start || occurrence > range.end
								? t('frameEditor.unified.rangeOutside')
								: t('frameEditor.unified.rangeCount', {
										count: rangeCount,
										n: formatNumber(rangeCount)
									})}
						</span>
					{/if}
				</div>
			{/if}
		</div>
	{/if}
	<div class={['editor-mount', { hidden: !!error }]} {@attach mountEditor}></div>
	{#if bodyChanged || feedback || draftSaved}
		<div class="editor-status">
			{#if bodyChanged}<span>{t('frameEditor.unified.effect')}</span>{/if}
			{#if feedback}<span role="status">{feedback}</span>{/if}
			{#if draftSaved}<span role="status">{t('frameEditor.draftSaved')}</span>{/if}
		</div>
	{/if}
</Sheet>

{#if discarding}
	<ConfirmDialog
		title={t('common.discardChangesTitle')}
		action={t('common.discard')}
		{busy}
		oncancel={() => (discarding = undefined)}
		onconfirm={() => discarding && void discard(discarding)}
	>
		<p>{t('common.discardChangesBody')}</p>
	</ConfirmDialog>
{/if}

<style>
	:global(dialog.sheet.unified-frame-editor) {
		width: min(100%, 90rem);
		height: 100dvh;
		max-width: 100%;
		max-height: 100dvh;
	}
	/* The canvas and editor chrome own this sheet's notice space. Studio notices resume on return. */
	:global(.unified-frame-editor > .toast) {
		display: none;
	}

	:global(.unified-frame-editor .sheet-body) {
		min-height: 0;
		padding: 0;
		gap: 0;
		overflow: hidden;
		scrollbar-gutter: auto;
	}
	.editor-context,
	.editor-status,
	.move-range,
	.nudges {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.editor-context,
	.editor-status {
		padding: 0.2rem 0.5rem;
	}
	.editor-context select {
		min-width: 0;
		max-width: min(100%, 14rem);
	}
	.move-range input {
		width: 4rem;
	}
	.editor-mount {
		flex: 1 1 auto;
		min-height: 0;
		min-width: 0;
	}
	.editor-mount.hidden {
		display: none;
	}
	.editor-mount :global(pixel-editor) {
		display: block;
		width: 100%;
		height: 100%;
	}

	@media (max-width: 440px) {
		.editor-context {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.editor-context > select {
			width: 100%;
			max-width: 100%;
		}
		.editor-context > :nth-child(n + 3) {
			grid-column: 1 / -1;
		}
	}
</style>
