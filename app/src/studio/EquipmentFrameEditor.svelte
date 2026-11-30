<script lang="ts">
	import {
		definePixelEditor,
		type CelAddress,
		type CommittedSnapshot,
		type HostCelInput,
		type HostEditorController,
		type HostEditorState,
		type OverlayRenderContext,
		type ParkedView,
		type SnapshotToken
	} from '@pixeldoll/editor';
	import { untrack } from 'svelte';
	import { formatNumber, t } from 'svelte-whisper';
	import type { Img } from '../lib/image/png.ts';
	import { sha256 } from '../lib/image/hash.ts';
	import { cellImg, composeCell, layerFrame } from '../lib/compose/compose.ts';
	import {
		openEquipmentFrame,
		prepareEquipmentFrame,
		equipmentFrameVersion
	} from '../lib/frames/save.ts';
	import { prepareBodyFitting } from '../lib/frames/body-fitting.ts';
	import {
		bodyEditorUnavailable,
		openBodyEditor,
		prepareBodyFrameSave,
		type BodyEditorIntent
	} from '../lib/frames/body-editor.ts';
	import type { FrameEditorIntent } from '../lib/frames/editor.ts';
	import {
		openStandingEditor,
		standingEditorReference,
		standingEditorUnavailable,
		type StandingEditorIntent
	} from '../lib/frames/standing-editor.ts';
	import { recolor } from '../lib/dress/dress.ts';
	import { flipH } from '../lib/rig/mirror.ts';
	import type { Sha256 } from '../lib/rig/rig.ts';
	import { LABELS } from '../lib/rig/poses.ts';
	import {
		createStandingInteraction,
		type StandingJointView
	} from '../lib/rig/standing-interaction.ts';
	import type { StandingRevisionDraft } from '../lib/rig/standing-revision.ts';
	import type { StoredProject } from '../lib/store/project.ts';
	import { displayError } from '../lib/i18n.ts';
	import { displayDirection } from './displayDirection.ts';
	import { displayMove } from './displayMove.ts';
	import {
		bodyEditorEnabled,
		doc,
		framesBlocked,
		replaceFrames,
		saveEditorBody,
		saveEditorStanding,
		ui
	} from './state.svelte.ts';
	import Sheet from './Sheet.svelte';
	import {
		clearEquipmentFrameDraft,
		createEquipmentFrameDraftSnapshot,
		equipmentFrameCheckpoint,
		EquipmentFrameDraftError,
		listEquipmentFrameDraftSnapshots,
		resumeEquipmentFrameDraftSnapshot,
		saveEquipmentFrameDraftSnapshot,
		type EquipmentFrameDraftInfo,
		type EquipmentFrameDraftScope,
		type EquipmentFrameDraftSnapshot
	} from '../lib/frames/editor-draft.ts';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { localDeveloperToolsEnabled } from './developerMode.svelte.ts';

	let {
		intent,
		close
	}: { intent: FrameEditorIntent | BodyEditorIntent | StandingEditorIntent; close: () => void } =
		$props();
	const standingOnly = $derived('kind' in intent && intent.kind === 'standing');
	let session = $state.raw<Awaited<ReturnType<typeof openEquipmentFrame>>>();
	let bodySession = $state.raw<Awaited<ReturnType<typeof openBodyEditor>>>();
	let direct = $state.raw<Awaited<ReturnType<typeof openStandingEditor>>['target']>();
	let record: StoredProject;
	let loading = $state(true);
	let ready = $state(false);
	let saving = $state(false);
	let asWorn = $state(false);
	let dirty = $state(false);
	let undoable = $state(false);
	let redoable = $state(false);
	let problem = $state<unknown>();
	let notice = $state('');
	let tool = $state<'move' | 'pencil' | 'eraser'>('move');
	let part = $state('');
	let color = $state('');
	let shades = $state<string[]>([]);
	let controller: HostEditorController;
	let layerIds = $state.raw(new Map<string, string>());
	let layersById = new Map<string, string>();
	let frameIds = new Map<number, string>();
	let cellsById = new Map<string, number>();
	let cell = $state(0);
	let element: InstanceType<ReturnType<typeof definePixelEditor>>;
	let holding = false;
	let recovery = $state.raw<EquipmentFrameDraftInfo[]>([]);
	let draft = $state.raw<EquipmentFrameDraftInfo>();
	let proposedDiscard = $state.raw<EquipmentFrameDraftInfo>();
	let recovering = $state(false);
	let restoredToken: SnapshotToken | undefined;
	let draftStatus = $state<'pending' | 'saved' | 'failed'>();
	let draftFailure: unknown;
	let scope: EquipmentFrameDraftScope;
	let autosave = Promise.resolve();
	let draftSequence = 0;
	const standingKey = 'standing-reference';
	let standing = $state.raw<{
		address: CelAddress;
		baseline: StandingRevisionDraft;
		joints: NonNullable<ReturnType<typeof createStandingInteraction>>;
	}>();
	let parked = $state.raw<{ view: ParkedView; tool: HostEditorState['tool']; asWorn: boolean }>();
	const jointsActive = $derived(!!standing && (standingOnly || !!parked));
	let selectedJoint = $state<string | null>(null);
	let standingDirty = $state(false);
	const working = new Map<number, Map<string, Img>>();
	const partKey = (id: string) => 'part/' + id;
	const tools = ['move', 'pencil', 'eraser'] as const;
	const directions = [
		[-1, 0, 'frameEditor.left', 'ArrowLeft'],
		[1, 0, 'frameEditor.right', 'ArrowRight'],
		[0, -1, 'frameEditor.up', 'ArrowUp'],
		[0, 1, 'frameEditor.down', 'ArrowDown']
	] as const;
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

	function updateHistory() {
		const state = controller.getState();
		dirty = state.dirty;
		undoable = state.canUndo;
		redoable = state.canRedo;
		standingDirty = controller.getDraft(standingKey) !== undefined;
	}

	function mount(container: HTMLDivElement) {
		const projectId = untrack(() => doc.id);
		const target = untrack(() => ({ ...intent }));
		const showStanding = untrack(localDeveloperToolsEnabled);
		const Editor = definePixelEditor();
		const editor = new Editor();
		editor.options = { chrome: 'none', theme: untrack(() => ui.theme) };
		editor.style.cssText = 'display:block;width:100%;height:100%';
		container.append(editor);
		const begin = () => (holding = true);
		container.addEventListener('pointerdown', begin);
		container.addEventListener('keydown', editorKey, true);
		let active = true;
		let unsubscribe: (() => void) | undefined;
		let removeOverlay: (() => void) | undefined;
		void (async () => {
			try {
				let open;
				if (!('kind' in target)) open = openEquipmentFrame(projectId, target);
				else if (target.kind === 'standing') {
					if (!showStanding) throw standingEditorUnavailable();
					open = openStandingEditor(target);
				} else {
					if (!bodyEditorEnabled() || target.projectId !== projectId) throw bodyEditorUnavailable();
					const blocked = framesBlocked();
					if (blocked) throw blocked;
					open = openBodyEditor(target);
				}
				const [opened, c] = await Promise.all([open, editor.getController()]);
				if (!active) return;
				const equipment = 'frame' in opened ? opened : undefined;
				const body = 'bodyFrame' in opened ? opened : undefined;
				direct = 'target' in opened ? opened.target : undefined;
				record = opened.rec;
				const { rig } = record.manifest;
				const frame = equipment?.frame ?? body?.bodyFrame;
				const frames = equipment?.frames ?? (body ? [body.bodyFrame] : []);
				const bounds = frame?.bounds ?? direct!.bounds;
				const direction = frame?.source.id ?? direct!.scope.sourceFacing;
				if (direct) scope = direct.scope;
				else if (equipment)
					scope = {
						projectId,
						itemId: equipment.frame.item.id,
						clip: equipment.frame.clip.id,
						sourceFacing: direction
					};
				const cels: HostCelInput[] = [];
				const palette = new Set<string>();
				const standingReference =
					direct ??
					(showStanding && equipment
						? standingEditorReference(
								equipment.project,
								projectId,
								direction,
								record.standingRevisions?.[direction]
							)
						: undefined);
				const origin = { x: bounds.x - rig.pivot.x, y: bounds.y - rig.pivot.y };
				const standingArtwork = standingReference?.artwork;
				if (standingArtwork)
					cels.push({
						layer: 'context',
						frame: standingKey,
						...origin,
						width: standingArtwork.w,
						height: standingArtwork.h,
						data: standingArtwork.data
					});
				const contextLayer = equipment?.project.manifest.items.find(
					(item) => item.id === rig.baseItem
				)?.layers[0];
				const reference = contextLayer && layerFrame(rig, contextLayer);
				for (const view of frames) {
					const key = String(view.cell);
					if (equipment && contextLayer && reference) {
						const artwork = cellImg(
							equipment.project,
							contextLayer,
							view.clip.id,
							view.source.id,
							view.cell
						);
						if (artwork)
							cels.push({
								layer: 'context',
								frame: key,
								x: view.bounds.x - reference.x,
								y: view.bounds.y - reference.y,
								width: artwork.w,
								height: artwork.h,
								data: artwork.data
							});
					}
					for (const { id, x, y, image } of view.parts) {
						cels.push({
							layer: partKey(id),
							frame: key,
							x,
							y,
							width: image.w,
							height: image.h,
							data: image.data
						});
						for (let i = 0; i < image.data.length; i += 4)
							if (image.data[i + 3]) palette.add(shade(image.data, i));
					}
				}
				const parts = frame?.parts ?? [];
				const first = parts[0]?.id ?? '';
				const mapping = c.load({
					width: bounds.w,
					height: bounds.h,
					layers: [
						...(body ? [] : [{ key: 'context', name: t('fixFrames.body') }]),
						...parts.map((p) => ({ key: partKey(p.id), name: body ? t('fixFrames.body') : p.id }))
					],
					frames: [
						...frames.map((view) => ({ key: String(view.cell) })),
						...(standingArtwork ? [{ key: standingKey }] : [])
					],
					cels,
					target: frame
						? { layer: partKey(first), frame: String(frame.cell) }
						: { layer: 'context', frame: standingKey },
					policy: {
						preset: 'fixed-structure',
						capabilities: { palette: false, layerProperties: false, paste: false },
						tools,
						writable: (a) =>
							a.frameId === standing?.address.frameId
								? t('frameEditor.standing.protected')
								: cellsById.has(a.frameId) && layersById.has(a.layerId),
						moveGroup: (a) =>
							[...layersById.keys()].map((layerId) => ({ layerId, frameId: a.frameId })),
						preflight: (proposal) => {
							for (const change of proposal.changes)
								if (change.kind === 'pixels') {
									const pixels = proposal.readProposed(change)?.data;
									if (pixels)
										for (let i = 0; i < pixels.length; i += 4)
											if (pixels[i + 3] && !palette.has(shade(pixels, i)))
												return t(
													body ? 'frameEditor.body.colorRefused' : 'frameEditor.colorRefused'
												);
								}
							return true;
						}
					}
				});
				layerIds = new Map(parts.map(({ id }) => [id, mapping.layers[partKey(id)]]));
				layersById = new Map([...layerIds].map(([id, layerId]) => [layerId, id]));
				frameIds = new Map(frames.map(({ cell }) => [cell, mapping.frames[String(cell)]]));
				cellsById = new Map([...frameIds].map(([cell, frameId]) => [frameId, cell]));
				cell = frame?.cell ?? 0;
				element = editor;
				controller = c;
				session = equipment;
				bodySession = body;
				if (standingReference) {
					const address = { layerId: mapping.layers.context, frameId: mapping.frames[standingKey] };
					const joints = createStandingInteraction({
						controller: c,
						input: standingReference.input,
						draftKey: standingKey,
						view: { address, direction, origin },
						hitRadiusCss: 12,
						toolLabel: t('frameEditor.standing.joint'),
						editLabel: t('frameEditor.standing.edit'),
						render: (context, view) => renderJoints(editor, context, view),
						onSelectionChange: (label) => (selectedJoint = label),
						onRefusal: (result) => (notice = result.reason.message)
					});
					if (joints) {
						standing = { address, baseline: standingReference.baseline, joints };
						removeOverlay = c.addOverlay(joints.overlay);
					}
				}
				if (direct && !standing) throw standingEditorUnavailable();
				if (!body)
					recovery = await listRecoverableDrafts().catch(() => {
						draftStatus = 'failed';
						return [];
					});
				if (!active) return;
				part = first;
				shades = [...palette].sort();
				color = shades[0] ?? '';
				if (color) editor.setColor(color);
				c.setTool('move');
				if (direct && standing) c.setInteraction(standing.joints.interaction);
				c.fit();
				unsubscribe = c.subscribe((event) => {
					if (event.type === 'save-requested') void save();
					if (event.type === 'commit' || event.type === 'dirty') updateHistory();
					if (event.type === 'commit' && !body) {
						const changed = new Set(
							event.changes.flatMap((entry) => {
								const index = entry.kind === 'pixels' ? cellsById.get(entry.frameId) : undefined;
								return index === undefined ? [] : [index];
							})
						);
						const changedStanding = event.changes.some(
							(entry) => entry.kind === 'draft' && entry.keys.includes(standingKey)
						);
						if (changed.size || changedStanding) {
							for (const index of changed) working.delete(index);
							for (const [index, parts] of collectEdits(changed)) working.set(index, parts);
							// A claimed snapshot is already durable. Track the restored pixels for later edits.
							if (restoredToken && c.sameState(event.token, restoredToken))
								restoredToken = undefined;
							else
								queueDraftSnapshot({
									edits: new Map(working),
									standing: c.getDraft(standingKey) as StandingRevisionDraft | undefined
								});
						}
					}
					if (event.type === 'tool') {
						if (jointsActive && standing && !event.hostTool)
							c.setInteraction(standing.joints.interaction);
						const next = event.tool;
						if (!jointsActive && (next === 'move' || next === 'pencil' || next === 'eraser'))
							tool = next;
					}
					if (event.type === 'refused') notice = event.reason.message;
				});
				ready = true;
			} catch (error) {
				if (active) problem = error;
			} finally {
				if (active) loading = false;
			}
		})();
		return () => {
			active = false;
			unsubscribe?.();
			removeOverlay?.();
			container.removeEventListener('pointerdown', begin);
			container.removeEventListener('keydown', editorKey, true);
			editor.remove();
		};
	}

	function editorKey(event: KeyboardEvent) {
		if ((!standing && !bodySession) || event.ctrlKey || event.metaKey || event.altKey) return;
		// The embedded editor's frame shortcuts traverse every host frame, including the reference.
		if (event.key === ',' || event.key === '.') {
			event.preventDefault();
			event.stopPropagation();
			if (jointsActive || !session) return;
			const { frames } = session;
			const index = frames.findIndex((view) => view.cell === cell);
			const step = event.key === ',' ? -1 : 1;
			chooseFrame(frames[(index + step + frames.length) % frames.length].cell);
		} else if (
			event.key.toLowerCase() === 'o' ||
			(event.key === 'Enter' && (jointsActive || tool === 'move'))
		) {
			// Built-in playback and onion skin cannot exclude the standing frame.
			event.preventDefault();
			event.stopPropagation();
		} else if (jointsActive) {
			const direction = directions.find(([, , , key]) => key === event.key);
			if (direction) {
				event.preventDefault();
				event.stopPropagation();
				nudge(direction[0], direction[1]);
			}
		}
	}

	function renderJoints(
		editor: HTMLElement,
		context: OverlayRenderContext,
		view: StandingJointView
	) {
		const { ctx, dpr, documentToCanvas } = context;
		const styles = getComputedStyle(editor);
		const surface = styles.getPropertyValue('--bu-surface');
		const text = styles.getPropertyValue('--bu-text');
		const accent = styles.getPropertyValue('--bu-accent');
		function draw(point: StandingJointView['joints'][number]['point'], selected: boolean) {
			const { x, y } = documentToCanvas(point);
			ctx.beginPath();
			ctx.arc(x, y, (selected ? 5 : 3) * dpr, 0, 2 * Math.PI);
			ctx.fillStyle = selected ? accent : text;
			ctx.strokeStyle = surface;
			ctx.lineWidth = (selected ? 2 : 1.5) * dpr;
			ctx.fill();
			ctx.stroke();
		}
		for (const joint of view.joints) if (joint.label !== view.selected) draw(joint.point, false);
		const selected = view.joints.find((joint) => joint.label === view.selected);
		if (selected) draw(selected.point, true);
	}

	function toggleStanding() {
		if (!standing || holding || saving || recovering) return;
		notice = '';
		if (parked) {
			const previous = parked;
			parked = undefined;
			controller.setInteraction(null);
			controller.restoreView(previous.view);
			controller.setTool(previous.tool);
			if (previous.asWorn) toggleOutfit();
			return;
		}
		controller.pause();
		parked = { view: controller.saveView(), tool: controller.getState().tool, asWorn };
		if (asWorn) toggleOutfit();
		controller.setTarget(standing.address);
		controller.setInteraction(standing.joints.interaction);
		controller.fit();
	}

	function shade(data: Uint8ClampedArray, i: number) {
		return (
			'#' + [data[i], data[i + 1], data[i + 2]].map((n) => n.toString(16).padStart(2, '0')).join('')
		);
	}

	function chooseTool(next: typeof tool) {
		notice = '';
		controller.setTool(next);
		tool = next;
	}

	function nudge(dx: number, dy: number) {
		notice = '';
		if (jointsActive) {
			standing?.joints.nudge(dx, dy);
			return;
		}
		controller.execute({
			type: 'translate',
			cels: [...layerIds.values()].map((layerId): CelAddress => ({
				layerId,
				frameId: frameIds.get(cell)!
			})),
			dx,
			dy
		});
	}

	function chooseFrame(next: number) {
		if (holding) {
			notice = t('frameEditor.release');
			return;
		}
		notice = '';
		controller.setTarget({ layerId: layerIds.get(part)!, frameId: frameIds.get(next)! });
		cell = next;
	}

	function collectEdits(changed?: ReadonlySet<number>, snapshot?: CommittedSnapshot) {
		const captures =
			snapshot &&
			new Map(snapshot.cels.map((cel) => [JSON.stringify([cel.layerKey, cel.frameKey]), cel]));
		const updates = new Map<number, Map<string, Img>>();
		for (const view of session?.frames ?? []) {
			if (changed && !changed.has(view.cell)) continue;
			const parts = new Map<string, Img>();
			for (const part of view.parts) {
				const source = (
					captures
						? captures.get(JSON.stringify([partKey(part.id), String(view.cell)]))
						: controller.readCel({
								layerId: layerIds.get(part.id)!,
								frameId: frameIds.get(view.cell)!
							})
				)!;
				parts.set(part.id, { w: source.width, h: source.height, data: source.data });
			}
			if (
				view.parts.some(
					({ id, image }) => !parts.get(id)!.data.every((value, i) => value === image.data[i])
				)
			)
				updates.set(view.cell, parts);
		}
		return updates;
	}

	function toggleOutfit() {
		if (!session) return;
		if (asWorn) {
			controller.setDisplay(null);
			asWorn = false;
			return;
		}
		const { frame, project, rec } = session;
		const look = $state.snapshot(doc.variants);
		const outfit = { ...doc.items, [frame.item.slot]: frame.item.id };
		const fitted = prepareBodyFitting(project, outfit, rec.bodyFitting);
		controller.setDisplay({
			readOnlyMessage: t('frameEditor.source'),
			render(frameId) {
				const selected = cellsById.get(frameId) ?? cell;
				const sourceFrameId = frameIds.get(selected)!;
				const view = fitted(`${frame.clip.id}/${frame.facing.id}/${selected}`);
				const images = new Map(view.project.images);
				const layers = frame.item.layers.map((layer) => {
					const cel = controller.readCel({
						layerId: layerIds.get(layer.id)!,
						frameId: sourceFrameId
					})!;
					const image = { w: cel.width, h: cel.height, data: cel.data };
					const sourceHash = `sha256:editor/source/${layer.id}` as Sha256;
					const rows = { ...layer.cells?.[frame.clip.id] };
					const source = [...(rows[frame.source.id] ?? [])];
					source[selected] = sourceHash;
					rows[frame.source.id] = source;
					images.set(sourceHash, image);
					if (frame.facing.id !== frame.source.id && rows[frame.facing.id]) {
						const mirrorHash = `sha256:editor/mirror/${layer.id}` as Sha256;
						const mirror = [...rows[frame.facing.id]!];
						mirror[selected] = mirrorHash;
						rows[frame.facing.id] = mirror;
						images.set(mirrorHash, flipH(image));
					}
					return { ...layer, cells: { ...layer.cells, [frame.clip.id]: rows } };
				});
				const manifest = {
					...view.project.manifest,
					items: view.project.manifest.items.map((item) =>
						item.id === frame.item.id ? { ...item, layers } : item
					)
				};
				const shown = composeCell(
					recolor({ manifest, images }, look),
					view.items,
					frame.clip.id,
					frame.facing.id,
					selected,
					frame.bounds
				);
				return { width: shown.w, height: shown.h, data: shown.data };
			}
		});
		asWorn = true;
	}
	const draftStamp = async (cells: Iterable<number>) =>
		session
			? 'frame-editor-v2:' + (await sha256(equipmentFrameVersion(session, cells)))
			: 'standing-editor-v1:' + (await sha256(JSON.stringify(direct!.baseline)));

	async function listRecoverableDrafts() {
		const entries = await listEquipmentFrameDraftSnapshots(scope);
		return entries.filter(({ hasStanding, cellIndices }) =>
			direct ? hasStanding && !cellIndices.length : !hasStanding || standing
		);
	}

	function queueDraftSnapshot(snapshot: EquipmentFrameDraftSnapshot) {
		const sequence = ++draftSequence;
		const hasChanges = snapshot.edits.size > 0 || snapshot.standing !== undefined;
		draftStatus = 'pending';
		autosave = autosave.then(async () => {
			if (sequence !== draftSequence) return;
			try {
				if (hasChanges) {
					const baseline = await draftStamp(snapshot.edits.keys());
					if (sequence !== draftSequence) return;
					draft = draft
						? await saveEquipmentFrameDraftSnapshot(scope, draft, baseline, snapshot)
						: await createEquipmentFrameDraftSnapshot(scope, baseline, snapshot);
				} else if (draft) {
					await clearEquipmentFrameDraft(scope, draft);
					draft = undefined;
				}
				if (sequence === draftSequence) draftStatus = hasChanges ? 'saved' : undefined;
			} catch (error) {
				if (sequence === draftSequence) {
					draftFailure = error;
					draftStatus = 'failed';
				}
			}
		});
		return sequence;
	}

	async function recover(entry: EquipmentFrameDraftInfo) {
		if (recovering || dirty) return;
		const { token } = controller.getState();
		recovering = true;
		problem = undefined;
		try {
			await autosave;
			const recovered = await resumeEquipmentFrameDraftSnapshot(
				scope,
				entry,
				await draftStamp(entry.cellIndices),
				standing?.baseline
			);
			const cels = [...recovered.edits].flatMap(([index, parts]) => {
				const frameId = frameIds.get(index);
				const view = session?.frames.find((candidate) => candidate.cell === index);
				if (!frameId || parts.size !== layerIds.size || !view)
					throw new Error(t('frameEditor.conflict'));
				return [...parts].map(([id, image]) => {
					const layerId = layerIds.get(id);
					const native = view.parts.find((candidate) => candidate.id === id);
					if (!layerId || !native || image.w !== native.image.w || image.h !== native.image.h)
						throw new Error(t('frameEditor.conflict'));
					return {
						layerId,
						frameId,
						x: native.x,
						y: native.y,
						width: image.w,
						height: image.h,
						data: image.data
					};
				});
			});
			const label = t('frameEditor.recover');
			const write = { type: 'write' as const, cels, label };
			const applied = controller.execute(
				recovered.standing
					? {
							type: 'transaction',
							label,
							commands: [
								...(cels.length ? [write] : []),
								{ type: 'draft', set: { [standingKey]: recovered.standing }, label }
							]
						}
					: write,
				token
			);
			if (!applied.ok) throw new Error(applied.reason.message);
			if (applied.changed) restoredToken = applied.token;
			draft = recovered.draft;
			recovery = recovery.filter(({ sessionId }) => sessionId !== entry.sessionId);
			draftStatus = 'saved';
			const firstCell = recovered.edits.keys().next().value;
			if (applied.changed && firstCell !== undefined) chooseFrame(firstCell);
		} catch {
			// Refresh revisions if another tab wrote or claimed this entry.
			recovery = await listRecoverableDrafts().catch(() => recovery);
			problem = new Error(t('frameEditor.conflict'));
		} finally {
			recovering = false;
		}
	}

	async function discard() {
		const entry = proposedDiscard;
		if (!entry || recovering) return;
		recovering = true;
		try {
			await autosave;
			const current = draft?.sessionId === entry.sessionId ? draft : entry;
			await clearEquipmentFrameDraft(scope, current);
			recovery = recovery.filter(({ sessionId }) => sessionId !== current.sessionId);
			if (draft?.sessionId === current.sessionId) close();
		} catch {
			problem = new Error(t('frameEditor.conflict'));
		} finally {
			proposedDiscard = undefined;
			recovering = false;
		}
	}

	async function save() {
		if (!ready || saving || recovering) return;
		if (holding) {
			notice = t('frameEditor.release');
			return;
		}
		if (!controller.getState().dirty) return;
		saving = true;
		problem = undefined;
		notice = '';
		try {
			const snapshot = controller.capture();
			if (bodySession) {
				const body = bodySession;
				const [part] = body.bodyFrame.parts;
				const source = snapshot.cels.find(
					(cel) => cel.layerKey === partKey(part.id) && cel.frameKey === String(body.bodyFrame.cell)
				);
				await saveEditorBody(
					body.rec.id,
					() => prepareBodyFrameSave(body, source, crypto.randomUUID()),
					() => controller.acknowledgeSaved(snapshot.token)
				);
				if (!controller.getState().dirty) close();
				return;
			}
			const edits = collectEdits(undefined, snapshot);
			const standingDraft = snapshot.drafts[standingKey] as StandingRevisionDraft | undefined;
			let sequence = draftSequence;
			await autosave;
			if (sequence !== draftSequence) throw new EquipmentFrameDraftError('conflict');
			if ((edits.size || standingDraft) && draftStatus === 'failed') {
				sequence = queueDraftSnapshot({ edits, standing: standingDraft });
				await autosave;
				if (sequence !== draftSequence) throw new EquipmentFrameDraftError('conflict');
			}
			const checkpoint = draft;
			const acknowledge = () => {
				if (draft === checkpoint) draft = undefined;
				if (sequence === draftSequence) draftStatus = undefined;
				controller.acknowledgeSaved(snapshot.token);
			};
			const equipment = session;
			const prepared =
				equipment && edits.size
					? await prepareEquipmentFrame(equipment, edits, checkpoint)
					: undefined;
			if (sequence !== draftSequence) throw new EquipmentFrameDraftError('conflict');
			if (standingDraft || prepared?.plan.changed.length) {
				if (draftStatus === 'failed') throw draftFailure;
				if (!checkpoint) throw new EquipmentFrameDraftError('conflict');
				if (standingDraft)
					await saveEditorStanding(
						record,
						standingDraft,
						equipmentFrameCheckpoint(scope, checkpoint),
						prepared,
						acknowledge
					);
				else if (prepared && equipment)
					await replaceFrames(prepared, equipment.frame.item.name, acknowledge);
			} else {
				if (checkpoint) await clearEquipmentFrameDraft(scope, checkpoint);
				acknowledge();
			}
			if (!controller.getState().dirty) close();
		} catch (error) {
			problem =
				error instanceof EquipmentFrameDraftError && error.code === 'conflict'
					? new Error(t('frameEditor.conflict'))
					: error;
		} finally {
			saving = false;
		}
	}
</script>

{#snippet nudges(disabled: boolean)}
	<div class="tools">
		{#each directions as [x, y, label] (label)}
			<button type="button" class="bu-action btn" {disabled} onclick={() => nudge(x, y)}>
				{t(label)}
			</button>
		{/each}
	</div>
{/snippet}

<svelte:window
	onpointerup={() => (holding = false)}
	onpointercancel={() => (holding = false)}
	onblur={() => (holding = false)}
/>

<Sheet
	title={t(standingOnly ? 'frameEditor.standing.edit' : 'frameEditor.title')}
	wide
	overlay
	dirty={dirty && draftStatus !== 'saved'}
	locked={saving || recovering}
	onclose={close}
>
	{#if loading}<p role="status">
			{t(standingOnly ? 'common.loading' : 'frameEditor.loading')}
		</p>{/if}
	{#if direct}
		<p>{t('frameEditor.standing.context', { dir: displayDirection(direct.scope.sourceFacing) })}</p>
		{#if direct.requested !== direct.scope.sourceFacing}
			<p class="muted">
				{t('directionCompass.mirroredDirection', {
					name: displayDirection(direct.requested),
					source: displayDirection(direct.scope.sourceFacing)
				})}
			</p>
		{/if}
	{:else if bodySession}
		{@const frame = bodySession.bodyFrame}
		<p>
			{t('fixFrames.body')} · {displayMove(frame.clip.id, [frame.clip])} · {t(
				'fixFrames.frameLabel',
				{ dir: displayDirection(frame.source.id), n: formatNumber(frame.cell + 1) }
			)}
		</p>
	{:else if session}
		{@const frame = session.frame}
		{#if parked}
			<p>{t('frameEditor.standing.context', { dir: displayDirection(frame.source.id) })}</p>
		{:else}
			<p>
				{frame.item.name} · {displayMove(frame.clip.id, [frame.clip])} · {t(
					'fixFrames.frameLabel',
					{
						dir: displayDirection(frame.source.id),
						n: formatNumber(cell + 1)
					}
				)}
			</p>
			{#if frame.facing.id !== frame.source.id}<p class="muted">
					{t('fixFrames.notes.mirrored', {
						dir: displayDirection(frame.facing.id),
						of: displayDirection(frame.source.id)
					})}
				</p>{/if}
		{/if}
	{/if}
	{#if ready && standing && !standingOnly}
		<div class="tools">
			<button
				class="bu-action btn"
				type="button"
				disabled={saving || recovering}
				onclick={toggleStanding}
			>
				{t(parked ? 'frameEditor.standing.return' : 'frameEditor.standing.edit')}
			</button>
		</div>
	{/if}
	<div
		{@attach mount}
		class="editor"
		hidden={!loading && !ready}
		inert={!ready || saving || recovering}
		style:visibility={ready ? 'visible' : 'hidden'}
	></div>
	{#if ready && !jointsActive && session && session.frames.length > 1}
		<select
			class="bu-input input"
			aria-label={t('fixFrames.frameLabel', {
				dir: displayDirection(session.frame.source.id),
				n: formatNumber(cell + 1)
			})}
			value={cell}
			disabled={saving}
			onchange={(event) => chooseFrame(Number(event.currentTarget.value))}
		>
			{#each session.frames as view (view.cell)}
				<option value={view.cell}
					>{t('fixFrames.frameLabel', {
						dir: displayDirection(view.source.id),
						n: formatNumber(view.cell + 1)
					})}</option
				>
			{/each}
		</select>
	{/if}
	{#if ready && !jointsActive && !bodySession}
		<button class="bu-action btn" type="button" disabled={saving} onclick={toggleOutfit}>
			{t(asWorn ? 'frameEditor.source' : 'frameEditor.outfit')}
		</button>
	{/if}
	{#if ready && jointsActive && standing}
		<label class="joint-picker">
			{t('frameEditor.standing.joint')}
			<select
				class="bu-input input"
				value={selectedJoint ?? ''}
				disabled={saving || recovering}
				onchange={(event) => standing?.joints.select(event.currentTarget.value || null)}
			>
				<option value="">{t('frameEditor.standing.chooseJoint')}</option>
				{#each LABELS as label (label)}
					<option value={label}>{jointNames[label]}</option>
				{/each}
			</select>
		</label>
		{@render nudges(!selectedJoint || saving || recovering)}
	{:else if ready && !asWorn}
		<div class="tools">
			{#each tools as id (id)}
				<button
					type="button"
					class="bu-action btn"
					aria-pressed={tool === id}
					disabled={saving || (id === 'pencil' && !shades.length)}
					onclick={() => chooseTool(id)}
				>
					{t(
						id === 'move'
							? 'frameEditor.move'
							: id === 'pencil'
								? 'frameEditor.pencil'
								: 'frameEditor.eraser'
					)}
				</button>
			{/each}
			{#if layerIds.size > 1 && tool !== 'move'}
				<select
					class="bu-input input"
					aria-label={t('fixFrames.target')}
					bind:value={part}
					onchange={() => chooseFrame(cell)}
				>
					{#each [...layerIds.keys()] as id (id)}<option value={id}>{id}</option>{/each}
				</select>
			{/if}
			{#if tool === 'pencil' && shades.length}
				<select
					class="bu-input input"
					aria-label={t('frameEditor.color')}
					bind:value={color}
					onchange={() => element.setColor(color)}
				>
					{#each shades as hex (hex)}<option value={hex}>{hex}</option>{/each}
				</select>
			{/if}
		</div>
		{#if tool === 'move'}{@render nudges(saving)}{/if}
	{/if}
	{#if ready && (!asWorn || standingDirty)}
		<div class="tools">
			<button
				class="bu-action btn"
				type="button"
				disabled={!undoable || saving}
				onclick={() => controller.undo()}>{t('common.undo')}</button
			>
			<button
				class="bu-action btn"
				type="button"
				disabled={!redoable || saving}
				onclick={() => controller.redo()}>{t('common.redo')}</button
			>
		</div>
	{/if}
	{#if ready && (standingOnly || !parked) && !dirty && recovery.length}
		<div class="tools">
			{#each recovery as entry (entry.sessionId)}
				<button
					class="bu-action btn"
					type="button"
					disabled={recovering}
					onclick={() => recover(entry)}
				>
					{t('frameEditor.recover')} · {new Date(entry.updatedAt).toLocaleString()}
				</button>
				<button
					class="bu-action btn"
					type="button"
					disabled={recovering}
					onclick={() => (proposedDiscard = entry)}
				>
					{t('common.discard')}
				</button>
			{/each}
		</div>
	{/if}
	{#if dirty && draftStatus === 'saved'}
		<p role="status">{t('frameEditor.draftSaved')}</p>
	{:else if draftStatus === 'failed'}
		<p class="bu-notice" data-tone="warning" role="status">{t('frameEditor.draftFailed')}</p>
	{/if}
	{#if notice}<p role="status">{notice}</p>{/if}
	{#if problem}<p class="bu-notice" data-tone="danger" role="alert">{displayError(problem)}</p>{/if}
	{#snippet footer()}
		{#if bodySession}
			<p class="foot-note">{t('frameEditor.body.effect')}</p>
		{:else if standingDirty || jointsActive}
			<p class="foot-note">{t('frameEditor.standing.effect')}</p>
		{/if}
		{#if dirty && draft && draftStatus === 'saved'}
			<button
				class="bu-action btn"
				type="button"
				disabled={saving}
				onclick={() => (proposedDiscard = draft)}>{t('common.discard')}</button
			>
		{/if}
		<button
			class="bu-action btn primary"
			data-variant="primary"
			type="button"
			disabled={!ready || !dirty || saving || recovering}
			onclick={save}>{t(saving ? 'frameEditor.saving' : 'frameEditor.save')}</button
		>
	{/snippet}
</Sheet>
{#if proposedDiscard}
	<ConfirmDialog
		title={t('common.discardChangesTitle')}
		action={t('common.discard')}
		busy={recovering}
		onconfirm={discard}
		oncancel={() => (proposedDiscard = undefined)}
	>
		<p>{t('common.discardChangesBody')}</p>
	</ConfirmDialog>
{/if}

<style>
	.editor {
		width: 100%;
		height: clamp(12rem, 48dvh, 30rem);
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		margin-block: 0.45rem;
	}
	.joint-picker {
		display: grid;
		gap: 0.35rem;
		margin-block: 0.45rem;
	}
</style>
