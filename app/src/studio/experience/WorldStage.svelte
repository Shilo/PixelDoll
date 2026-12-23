<script lang="ts">
	import { t, type WhisperKey } from 'whisper-i18n/svelte';
	import { onMount, tick, untrack } from 'svelte';
	import { displayNestedMessage } from '../../lib/i18n.ts';
	import { unifiedEditorLaunch } from '../unifiedEditorLaunch.svelte.ts';
	import { nextLiveHidden, type LiveHidden } from './liveHidden.ts';
	import StageToasts from './StageToasts.svelte';
	import {
		ui,
		doc,
		view,
		toast,
		stepPreviewFrame,
		activeStoredProject,
		leaveCreation,
		selectDrawn,
		wardrobeKey
	} from '../state.svelte.ts';
	import { message } from '../../lib/message.ts';
	import { projectBodyFitting } from '../../lib/frames/body-fitting.ts';
	import { ridesMount } from '../../lib/rig/mount-link.ts';
	import {
		experience,
		characters,
		panelIsOpen,
		setPanelOpen,
		sharedZoom,
		type WorldMode
	} from './state.svelte.ts';
	import { followView } from '../../lib/compose/follow.ts';
	import { stowView } from '../../lib/compose/stow.ts';
	import type { Ground, RenderOptions } from './ground.ts';
	import { MOTION, WORLDS, worldArt } from './config.ts';
	import { REFLECTION, drawReflection, reflectionCanvas, reflectionStyle } from './reflection.ts';
	import {
		type Layout,
		liveNoteRoom,
		liveNotesBeside,
		liveTouchRight,
		placeStillWorld,
		ringRadius,
		type Box
	} from './geometry.ts';
	import { actionBox, actionScale, scaledActions } from './actionArc.ts';
	import { floorRing, lineupLift, RING_STROKE } from './floorRing.ts';
	import { gearTargets } from './gearTargets.ts';
	import { DragTurn } from './dragTurn.ts';
	import { gearFeedback } from './gearFeedback.ts';
	import { drawSlotBracket, slotLabelPosition } from './slotMark.ts';
	import { slotBracket } from '../creation/slotBracket.ts';
	import { ArrowBigUp } from '../icons.ts';
	import StageLoading from './StageLoading.svelte';
	import { displayDirection, displayDirectionInSentence } from '../displayDirection.ts';
	import type { DirectionName, Item, Project } from '../../lib/store/manifest.ts';
	import {
		bakedFrame,
		rigFrame,
		composeCell,
		settleHands,
		unionFrame,
		type Frame
	} from '../../lib/compose/compose.ts';
	import {
		characterBodySize,
		paintedFrame,
		reachFrame,
		previewBounds,
		framePosition
	} from './bounds.ts';
	import { inspectionLineup, planLineup, slideLineup } from './lineup.ts';
	import {
		cameraFramePosition,
		sceneArtFits,
		sceneCamera,
		WORLD_BODY_HEIGHT,
		rigScale,
		liveGround,
		livePlacement,
		stageFit,
		zoomBox,
		zoomCeiling,
		zoomPoint,
		type SceneCamera
	} from './zoom.ts';
	import { sceneZoom } from './sceneZoom.ts';
	import { focusTile } from './tileFocus.ts';
	import { frameRecorder } from './paint.ts';
	import {
		mountedFrame,
		mountedLayers,
		placeRider,
		sampleMountFrame,
		type MountViewResult
	} from './mounts.ts';
	import type { Img } from '../../lib/image/png.ts';
	import { addMockupLayer } from '../variationMockup.svelte.ts';
	import { splitMountedRider } from './mountLegs.ts';
	import { activeRiderPose, legsKept } from './riderPose.ts';
	import type { MountMotion } from './characterMount.ts';
	import { pairHoldsItem } from './castMount.ts';
	import { mountMotion, resolveMount } from './mountSource.ts';
	import { currentLiveClips, currentLiveLayering, currentLiveRoleChoices } from './liveViews.ts';
	import { playAudioCue } from '../audio.svelte.ts';
	import { setStowed, showMount } from '../mountPreview.ts';
	import type { AttackFailure } from './attack.ts';
	import { mountFacing, playCarrier, PlayStep } from './playStep.ts';
	import { jumpReflection } from './jump.ts';
	import GameControls from './GameControls.svelte';
	import { displayMove } from '../displayMove.ts';
	import {
		MOUNT_MISSING_REASON,
		MOUNT_UNREADABLE_REASON,
		mountPlacement,
		placementIn
	} from './mountPlacement.ts';
	import { imageCanvas } from './imageCanvas.ts';
	import {
		buildPresentation,
		drawnCell,
		resolvePreview,
		withDerivedClips,
		renderPresentation,
		type PresentationAvailability,
		type Presentation
	} from './presentation.ts';
	import { displayLoadingItems, displayPresentationNotice } from './displayPresentation.ts';
	import { parseDerivedClipId } from '../../lib/rig/derivedClips.ts';
	import { formatList } from '../displayDirectionProblem.ts';
	import {
		IDLE,
		Joystick,
		joystickTravel,
		type JoystickLift,
		type JoystickSize,
		type JoystickSnapshot
	} from '../../lib/input/joystick.ts';
	import JoystickView from '../../lib/input/Joystick.svelte';
	import {
		directionInfo,
		keyboardVector,
		nearestDirection,
		unit,
		MOVEMENT_KEYS,
		pressedKey,
		type Vector
	} from './movement.ts';
	import { ARROW_GROUPS } from './focus.ts';
	let {
		missing = $bindable(null),
		fitting,
		tryOn,
		emptySlot,
		sourceDirections,
		place,
		inputLayout,
		panelFit,
		panelProgress,
		onframe,
		stageRoom,
		onmode,
		oncharacteractions
	}: {
		missing: { clip: string; direction: DirectionName; items: Item[] } | null;
		fitting?:
			| { direction: DirectionName; layer: Img | null }
			| {
					direction: DirectionName;
					clip: string;
					cell: number;
					slot: string;
					item?: string;
					solo?: boolean;
					project: Project;
			  };
		/** A Try on look worn in the live views: it plays every move like worn gear (joint follow included). */
		tryOn?: { slot: string; item: string; project: Project };
		emptySlot?: string;
		sourceDirections: DirectionName[];
		place: Layout;
		inputLayout: Layout;
		panelFit?: { open: Layout; closed: Layout };
		panelProgress: number | null;
		onframe?: () => void;
		stageRoom: number;
		onmode: (mode: WorldMode) => void;
		oncharacteractions: (source: HTMLElement, at: DOMRect) => void;
	} = $props();
	// Moves and states start from the body alone. An item preview clears the slot it will fill.
	const slotTarget = $derived(experience.slotMark);
	const previewItems = $derived(
		experience.creation?.flow === 'state' || experience.creation?.flow === 'move'
			? {}
			: emptySlot
				? { ...view.items, [emptySlot]: null }
				: view.items
	);
	/** The Stow toggle shows only while the character or its mount holds an item, and not while trying on (a Preview
	 *  comparison or a live Try on look), which always composes the hand look; the flag itself stays (experience.stowed). */
	const stowable = $derived(
		!!view.project &&
			pairHoldsItem(view.project, previewItems) &&
			!(fitting && 'project' in fitting) &&
			!tryOn
	);
	/** Whether the stage draws the stowed look now. */
	const stowShown = $derived(stowable && experience.stowed);
	let note = $state('');
	let liveHidden = $state.raw<LiveHidden>(null);
	/** Held items the stowed view hides: no stowed look, or none in this view. */
	let stowNote = $state('');
	/** Items of the mount that its move hides. They are not among the items this screen lists, so it names them. */
	let mountHiddenNote = $state('');
	/** The character and view the notes above were last drawn for. */
	let notesFor = $state('');
	let host: HTMLDivElement,
		canvas: HTMLCanvasElement,
		floor: HTMLCanvasElement,
		sky: HTMLCanvasElement;
	let slotLabel = $state<HTMLSpanElement>();
	let slotTranslation = $state<string>();

	// The facing and zoom controls float over only part of the stage. Measure their actual
	// footprint relative to the canvas, including when a phone keyboard offsets the scene.
	function slotArea() {
		const stage = { ...place.stage };
		if (place.playbackHeight) stage.b = Math.min(stage.b, place.playbackTop);
		const origin = canvas.getBoundingClientRect();
		const controls = host
			.closest('.experience')!
			.querySelectorAll(
				':scope > .source-cycle, :scope > .scene-zoom-controls .scene-zoom, :scope > .workspace-banner'
			);
		return {
			stage,
			obstacles: Array.from(controls, (control) => {
				const rect = control.getBoundingClientRect();
				return {
					l: rect.left - origin.left,
					r: rect.right - origin.left,
					t: rect.top - origin.top,
					b: rect.bottom - origin.top
				};
			})
		};
	}
	let loadingNote = $state(''),
		rendererWarning = $state<WhisperKey | null>(null);
	let pad: Joystick | null = null,
		padSize = $state.raw<JoystickSize>(MOTION.joystick.regular),
		stick = $state.raw(IDLE);
	/** The Side-scroller Move rail's lift lane in whole CSS px for a stick of this travel (JoystickLift), so its edges land
	 *  on pixels. */
	const liftLane = (travel: number): JoystickLift => {
		const { enter, exit, guard } = MOTION.joystick.lift;
		return {
			enter: Math.round(travel * enter),
			exit: Math.round(travel * exit),
			...(guard && { guard })
		};
	};
	// The touch Attack stick's aim while held (GameControls.svelte), in ground coordinates.
	let stickAim: Vector = { x: 0, y: 0 };
	// Sprint: the Sprint toggle, or either Shift key held (by physical key, so releasing one keeps the other's sprint).
	let sprintOn = $state(false);
	const shifts = new Set<string>();
	// Attack, Jump and Shift held by any input (keys, mouse, buttons, sticks), so every on-screen control shows its press.
	const held = $state({ attack: false, jump: false, shift: false });
	// Jump keys held, by physical key (Space, and W or Up in Side-scroller), so releasing one keeps another's jumps.
	const jumpKeys = new Set<string>();
	// The Move stick's lift is holding a jump (steer). Letting go of every held input drops it, so a thumb still up in the
	// lane takes the jump again on its next move instead of showing a lit lane that no longer jumps.
	let liftJumping = false;
	// Travel, attack and jump timing, stepped by the scene (playStep.ts).
	const play = new PlayStep(),
		actions = play.actions;
	// The last input that pressed the stage: touch shows thumb buttons, a mouse the icon bar.
	let touchInput = $state(matchMedia('(pointer: coarse)').matches);
	const liveView = $derived(experience.mode !== 'preview');
	// A creation screen freezes the stage on its own clip frame and facing (experience.frozen), read before the Studio's
	// playback state, which it never writes.
	const shownClip = $derived(experience.frozen?.clip ?? ui.anim);
	const shownDirection = $derived(experience.frozen?.direction ?? ui.dir);
	const creationPose = $derived.by(() => {
		const moves = view.project?.manifest.rig.animations ?? [];
		const source = experience.frozen;
		const count =
			source && !source.original
				? moves.find((c) => c.id === source.clip)?.frames.length
				: undefined;
		return [
			slotTarget?.label ?? t('creation.pose'),
			source?.original ? t('moveSheet.startFrom.savedSource') : displayMove(shownClip, moves),
			displayDirection(shownDirection),
			source && count && count > 1
				? t('stage.framePosition', { frame: source.frame + 1, total: count })
				: undefined
		]
			.filter(Boolean)
			.join(' · ');
	});
	const shownCell = $derived.by(() => {
		const frozen = experience.frozen;
		if (!frozen) return view.cell;
		const clip = view.project?.manifest.rig.animations.find(({ id }) => id === frozen.clip);
		return clip?.frames[frozen.frame]?.cell ?? 0;
	});
	function face(direction: DirectionName) {
		if (experience.frozen) experience.frozen.direction = direction;
		else ui.dir = direction;
	}
	// The touch cluster shrinks on stages too short for it, so it stays below the header and the view tabs.
	const clusterScale = $derived(actionScale(place.stage.b - place.stage.t));
	// Share the bottom edge with the live controls when there is room for readable text beside them.
	const noteRoom = $derived(liveNoteRoom(stageRoom, touchInput, stowable, clusterScale));
	const notesAboveControls = $derived(
		!liveNotesBeside(stageRoom, touchInput, stowable, clusterScale)
	);
	const touchControlsHeight = $derived(actionBox(scaledActions(clusterScale)).height);
	const touchRight = $derived(
		touchInput ? liveTouchRight(place, clusterScale, panelProgress ?? 1) : null
	);
	// A hint above the mouse bar or beside the touch buttons would cover the character's feet on a short stage.
	const topHint = $derived(liveView && place.phone && place.w < place.h && place.sheetHeight > 0);
	const noteWidth = $derived(
		topHint
			? touchRight === null
				? stageRoom
				: touchRight - place.edge
			: notesAboveControls
				? stageRoom
				: noteRoom
	);
	// Mouse travel: a left press sets a floor destination; while right is held the cursor only aims.
	let destination: Vector | null = null,
		mouse = { left: false, right: false },
		cursor: { x: number; y: number } | null = null,
		// Whether a mouse press began on the live stage; captured moves after it was let go steer nothing.
		mouseOwned = false,
		// A right press on the stage claims the one menu it opens: on press (macOS, Linux) or on release (Windows).
		menuClaim: 'none' | 'held' | 'released' = 'none',
		menuUsed = false;
	// Where the actor is on screen for aiming, and the scale of the movement dead zone.
	let actorAt: { x: number; y: number; r: number } | null = null;
	let travel: Vector = { x: 0, y: 0 };
	let sceneOptions: RenderOptions | null = null;
	const secondaryTouches = new Map<number, { button: HTMLButtonElement; x: number; y: number }>();
	let consumedTouch: { x: number; y: number; until: number } | null = null;
	const bodyAvailability = $derived.by(() => {
		void doc.rev;
		return view.project
			? buildPresentation(view.project, {
					loading: doc.loading,
					bodyFitting: activeStoredProject()?.bodyFitting
				})
			: null;
	});
	const referenceHeight = $derived.by(() => {
		void doc.rev;
		return view.project
			? (characterBodySize(view.project)?.h ?? WORLD_BODY_HEIGHT)
			: WORLD_BODY_HEIGHT;
	});

	const bodyBounds = $derived.by(() => {
		void doc.rev;
		return view.project ? previewBounds(view.project) : null;
	});
	const grounding = $derived(bodyBounds);
	const drawingFrame = $derived.by(() => {
		void doc.rev;
		return view.project ? bakedFrame(view.project.manifest) : null;
	});
	const bodyFrame = $derived.by(() => {
		void doc.rev;
		const p = view.project;
		return grounding?.body ?? (p ? paintedFrame(p, {}) : null);
	});
	// The open character rides something (mount-link.ts), so Show mount puts it on its mount.
	const rides = $derived.by(() => {
		void doc.rev;
		return ridesMount(view.project?.manifest.rig.mount);
	});
	const mountVisible = $derived(experience.mountShown && experience.screen !== 'creation' && rides);
	// The saved Idle, Walk, Attack and Jump of the open character (Live views settings).
	const roles = $derived(currentLiveClips(doc.id, view.project?.manifest.rig.animations ?? []));
	// Attack and Jump fall back to Walk's clips made into an attack or jump (derivedClips.ts), playable here like any clip.
	const availability = $derived(bodyAvailability && withDerivedClips(bodyAvailability, roles));
	// The live views draw a Try on look through the same presentation as worn gear, so it walks, follows its joint and
	// hides exactly where it would once kept.
	// One merged project per look, so joint follow (cached per project) is not redone for the whole character on
	// unrelated updates.
	const tryOnLook = $derived.by(() => {
		if (!tryOn || !view.project) return null;
		const { project, candidate } = withCandidate(view.project, tryOn);
		return candidate ? { project, candidate, slot: tryOn.slot } : null;
	});
	const tryOnView = $derived.by(() => {
		void doc.rev;
		if (!tryOnLook) return null;
		const { project, candidate, slot } = tryOnLook;
		const built = buildPresentation(project, {
			loading: doc.loading,
			bodyFitting: activeStoredProject()?.bodyFitting
		});
		return {
			availability: withDerivedClips(built, roles),
			items: settleHands(project.manifest, { ...previewItems, [slot]: candidate.id }, slot).items,
			name: candidate.name
		};
	});
	/** The character with a Try on candidate added beside its own items, its images merged in. */
	function withCandidate(base: Project, look: { slot: string; item?: string; project: Project }) {
		const candidate = look.project.manifest.items.find((entry) => entry.id === look.item);
		if (!candidate) return { project: base, candidate };
		return {
			candidate,
			project: {
				manifest: {
					...base.manifest,
					slots: base.manifest.slots.some((slot) => slot.id === look.slot)
						? base.manifest.slots
						: look.project.manifest.slots,
					items: [...base.manifest.items, candidate]
				},
				images: new Map([...look.project.images, ...base.images]),
				layerImages: look.project.layerImages
					? new Map([...(base.layerImages ?? []), ...look.project.layerImages])
					: base.layerImages
			}
		};
	}
	const riderPose = $derived(activeRiderPose(doc.id, view.project?.manifest));
	// A State is drawn seated: cutting legs by standing or estimated joints would cut the wrong pixels.
	const legMode = (clip: string | null) =>
		legsKept(view.project?.manifest, clip) ? 'none' : experience.mountLegs;
	let mountIssue = $state('');
	function displayMountIssue(failure: Extract<MountViewResult, { ok: false }>, direction: string) {
		if (failure.missingView) {
			const facing = directionInfo(direction);
			return t('worldStage.notice.mountViewMissing', {
				direction: facing ? displayDirection(facing.id) : direction
			});
		}
		switch (failure.reason) {
			case MOUNT_MISSING_REASON:
				return t('toolbar.mountGone');
			case MOUNT_UNREADABLE_REASON:
				return t('toolbar.mountUnread');
			default:
				return failure.reason;
		}
	}
	function mountedPresentation(
		direction: DirectionName | null,
		p: Presentation,
		motion?: Partial<MountMotion>
	) {
		const project = view.project;
		if (!mountVisible || !project) return null;
		return mountPlacement(project, direction, p, grounding, undefined, {
			...mountMotion(motion?.moving ?? p.moving),
			...motion,
			stowed: motion?.stowed ?? stowShown
		});
	}
	// Who the live views' actions belong to: the character, or its mount once it shows and has loaded.
	const carrier = $derived.by(() => {
		void doc.rev;
		const project = view.project;
		return project
			? playCarrier(
					project,
					currentLiveRoleChoices(doc.id),
					mountVisible ? resolveMount(project) : null,
					experience.mountAttacks[doc.id]
				)
			: null;
	});
	const canFly = $derived(!!carrier?.lift);
	// Fly belongs to this visit of a live view (reset), never to a saved preference: Play always opens on the floor.
	let flying = $state(false);
	/** The mount that was asked to fly and cannot, by ID: V does nothing on it, and mounting it in the air descends. It is
	 *  named only while it carries the character. */
	let flightlessMount = $state('');
	const refuseFlight = () => (flightlessMount = carrier?.mount?.id ?? '');
	$effect(() => {
		if (canFly) {
			flightlessMount = '';
			return;
		}
		// Riding something that cannot fly ends the flight, rather than leaving it to resume by itself on dismount.
		untrack(() => {
			if (flying) refuseFlight();
			flying = false;
		});
	});
	// How far any of the character's gear can reach: Preview uses this to check which neighbors fit.
	const reach = $derived.by(() => {
		void doc.rev;
		const p = view.project;
		if (mountedReach.size) return unionFrame([...mountedReach.values()]);
		return grounding?.reach ?? (p ? reachFrame(p) : null);
	});
	// Each facing's own reach bounds its click target.
	const facingReach = $derived.by(() => {
		void doc.rev;
		const p = view.project;
		return new Map(
			p
				? (availability?.directions ?? []).map(
						(d) => [d, grounding?.facings.get(d)?.reach ?? reachFrame(p, d)] as const
					)
				: []
		);
	});
	const shownReach = $derived.by(() => {
		void doc.rev;
		const project = view.project;
		return new Map(
			(availability?.directions ?? []).map((direction) => {
				const frame = tryOnView
					? paintedFrame(tryOnLook!.project, tryOnView.items, direction)
					: project
						? paintedFrame(
								stowShown ? stowView(followView(project)) : project,
								view.items,
								direction,
								undefined,
								stowShown
							)
						: null;
				const origin = grounding?.facings.get(direction);
				return [
					direction,
					frame ? { ...frame, x: frame.x + (origin?.x ?? 0), y: frame.y + (origin?.y ?? 0) } : null
				] as const;
			})
		);
	});
	const mountedReach = $derived.by(() => {
		const bounds = new Map<DirectionName, Frame>();
		if (!mountVisible || !availability) return bounds;
		// Preview's own Flying never applies in the live views, which measure from the floor.
		const motion = experience.mode === 'preview' ? undefined : { flying: false };
		for (const direction of lineupDirections.length ? lineupDirections : [shownDirection]) {
			const rider = resolvePreview(availability, { clip: shownClip, direction });
			const mounted = mountedPresentation(direction, rider, motion);
			const frame = rider.direction && facingReach.get(rider.direction);
			if (mounted?.view && frame)
				bounds.set(
					direction,
					mountedFrame(
						frame,
						mounted.ground,
						mounted.view,
						mounted.contact,
						mounted.riderGround,
						true
					)
				);
		}
		return bounds;
	});
	// Facings that can stand beside the selected one: they play the same move the same way (all animated, or all
	// still), so the lineup never shows a stand-in. A selected facing that itself falls back stands alone.
	const lineupDirections = $derived.by(() => {
		if (experience.frozen?.original) return sourceDirections;
		const a = availability;
		if (!a) return [];
		const selected = resolvePreview(a, { clip: shownClip, direction: shownDirection });
		if (selected.direction !== shownDirection || selected.kind === 'unavailable') return [];
		return a.directions.filter((direction) => {
			const p = resolvePreview(a, { clip: shownClip, direction });
			return p.direction === direction && p.kind === selected.kind && p.clip === selected.clip;
		});
	});
	function previewLineup(place: Layout, body: Frame, dpr: number) {
		const fit = stageFit(place, false, dpr);
		return planLineup({
			selected: shownDirection,
			body,
			width: place.stage.r - place.stage.l,
			dpr,
			available: lineupDirections,
			reach: reach ?? body,
			fixedScale: rigScale(fit, fit, referenceHeight, dpr)
		});
	}
	const panelRows = $derived(
		panelFit && bodyFrame && experience.mode === 'preview'
			? {
					open: previewLineup(panelFit.open, bodyFrame, ui.dpr),
					closed: previewLineup(panelFit.closed, bodyFrame, ui.dpr)
				}
			: null
	);
	const keys = new Set<string>();
	let hasMoved = false;
	// Preview's latest fit, so input reads the shared zoom as it is now rather than as the last frame drew it.
	let previewFit = 0;

	const reportedDiagnostics = new Set<string>();
	let attackNote = $state('');
	// The failure last sent to the app's toast in this character and view.
	let reportedFailure = '';
	function release() {
		endMove();
	}
	function endMove() {
		const id = stick.pointerId;
		if (id !== null && host?.hasPointerCapture(id)) host.releasePointerCapture(id);
		pad = null;
		steer(IDLE);
		secondaryTouches.clear();
	}
	/** Lost focus, a sheet or a cancel: held attacks and mouse travel stop; a playing attack or jump finishes. */
	function letGo() {
		actions.letGo();
		jumpKeys.clear();
		liftJumping = false;
		mouse = { left: false, right: false };
		mouseOwned = false;
		menuClaim = 'none';
		destination = null;
		host?.classList.remove('aiming');
	}
	let reset = () => {
		interruptions++;
		keys.clear();
		jumpKeys.clear();
		shifts.clear();
		clearHover();
		endTurn();
		release();
		letGo();
		play.reset();
		flying = false;
		flightlessMount = '';
		actorAt = null;
		reportedDiagnostics.clear();
		attackNote = '';
		reportedFailure = '';
		note = '';
		stowNote = '';
		mountHiddenNote = '';
		missing = null;
		liveHidden = null;
		hasMoved = false;
	};
	$effect(() => {
		void doc.id;
		void experience.mode;
		untrack(reset);
	});
	function describeAttackGap(failure: AttackFailure) {
		const attacker = carrier?.mountAttacks ? carrier.mount?.project : view.project;
		const moves = attacker?.manifest.rig.animations ?? [];
		return failure.kind === 'no-attack'
			? t('liveViews.noAttack')
			: t('liveViews.noAttackDirection', {
					move: displayMove(failure.move, moves),
					direction: failure.direction ? displayDirectionInSentence(failure.direction) : ''
				});
	}
	// What the stage reports now, in every view. Each message shows once per character and view, then fades (stageToasts.ts);
	// messages that come up together stack in this order. Only the live views name their controls and the look tried on.
	const session = $derived(`${doc.id} ${experience.mode}`);
	const messages = $derived.by(() => {
		// Until the stage draws this character and view, its notes are still the last one's.
		if (notesFor !== session) return [];
		const scene = rendererWarning === 'worldStage.sceneUnavailable';
		return [
			liveView &&
				(touchInput
					? t('liveViews.hintTouch')
					: t(experience.mode === 'side' ? 'liveViews.hintSide' : 'liveViews.hintTopDown')),
			liveView && tryOnView && t('itemDrafts.tryingOnName', { name: tryOnView.name }),
			mountIssue,
			carrier?.mount?.id === flightlessMount &&
				t('worldStage.notice.mountCannotFly', { name: carrier.mount.name }),
			liveHidden &&
				t('worldStage.notice.hiddenItemsInMove', {
					count: liveHidden.items.length,
					move: displayMove(liveHidden.clip, view.project?.manifest.rig.animations ?? [])
				}),
			mountHiddenNote,
			stowNote,
			...note.split('\n'),
			loadingNote,
			attackNote,
			rendererWarning && !scene ? t(rendererWarning) : ''
		].filter((text): text is string => !!text);
	});
	// Failures are not stage notes: they show in the app's toast, once per character and view. A character that failed to open
	// already says so there, so its error does not replace that toast.
	$effect(() => {
		// After reset (above), which forgets the last failure for a new character or view.
		void doc.id;
		void experience.mode;
		const opening = !!doc.error;
		const failure = doc.error
			? displayNestedMessage(doc.error)
			: rendererWarning === 'worldStage.sceneUnavailable'
				? t(rendererWarning)
				: '';
		untrack(() => {
			if (!failure || failure === reportedFailure) return;
			reportedFailure = failure;
			if (!(opening && ui.toasts.some(({ tone }) => tone === 'danger')))
				toast(failure, { tone: 'danger' });
		});
	});
	$effect(() => {
		void doc.rev;
		reportedDiagnostics.clear();
		attackNote = '';
	});
	// The top-down and side-scroller renderer stays out of the startup bundle until a live view first opens.
	let scene: typeof import('./ground.ts') | undefined,
		sceneLoad: Promise<void> | undefined,
		sceneError: WhisperKey | null = null;
	$effect(() => {
		if (experience.mode !== 'preview')
			sceneLoad ??= import('./ground.ts').then(
				(m) => {
					scene = m;
					sceneError = null;
				},
				(error) => {
					console.error(error);
					sceneLoad = undefined;
					sceneError = 'worldStage.sceneUnavailable';
				}
			);
	});
	$effect(() => {
		if (unifiedEditorLaunch.intent || ui.drawing) untrack(stop);
		else if (ui.sheet) {
			// Held movement keys carry on under the sheet (elsewhereKey); presses and stick input end.
			release();
			letGo();
			endTurn();
		}
	});
	/** The facings the keys and a drag choose from: none where the stage shows one fixed pose. */
	const turnDirections = () =>
		experience.mode !== 'preview' || (fitting && 'project' in fitting) || !availability || ui.sheet
			? []
			: experience.frozen
				? sourceDirections
				: availability.directions;
	function previewFacing() {
		if (document.activeElement !== host) return;
		const direction = nearestDirection(turnDirections(), keyboardVector(keys), shownDirection);
		if (direction) face(direction);
	}
	/** A press in Preview that turns the character (dragTurn.ts) once it moves too far to be a click or tap. */
	let turn: {
		pointerId: number;
		x: number;
		y: number;
		from: DirectionName;
		drag: DragTurn<DirectionName>;
		begun: boolean;
	} | null = null;
	/** `from`: the facing Escape puts back, before a mouse press on a companion took it. */
	function armTurn(e: PointerEvent, from = shownDirection) {
		if (!e.isPrimary || turnDirections().length < 2) return;
		const press = { x: e.clientX, y: e.clientY };
		const hero = picks.find((p) => p.direction === shownDirection);
		const beside = hero && !picks.some((p) => hits(e, p));
		const center = beside ? { x: (hero.l + hero.r) / 2, y: (hero.t + hero.b) / 2 } : null;
		turn = {
			pointerId: e.pointerId,
			...press,
			from,
			drag: new DragTurn(shownDirection, press, center),
			begun: false
		};
	}
	/** Whether this pointer is turning the character, so nothing else reads its movement. */
	function turnWith(e: PointerEvent) {
		if (turn?.pointerId !== e.pointerId) return false;
		// The button was let go outside the page.
		if (e.pointerType === 'mouse' && !(e.buttons & 1)) {
			endTurn();
			return false;
		}
		if (!turn.begun) {
			if (Math.hypot(e.clientX - turn.x, e.clientY - turn.y) <= TAP_REACH) return false;
			turn.begun = true;
			clearHover();
			host.classList.add('turning');
			// A finger is captured by the browser already; capturing it again would hand it over mid-drag.
			if (e.pointerType !== 'touch') host.setPointerCapture(e.pointerId);
		}
		const direction = turn.drag.move({ x: e.clientX, y: e.clientY }, turnDirections());
		if (direction !== shownDirection) face(direction);
		return true;
	}
	function endTurn(restore = false) {
		if (!turn) return;
		const { pointerId, from, begun } = turn;
		turn = null;
		if (!begun) return;
		host?.classList.remove('turning');
		if (host?.hasPointerCapture(pointerId)) host.releasePointerCapture(pointerId);
		if (restore) face(from);
	}
	function keyup(e: KeyboardEvent) {
		const k = pressedKey(e);
		if (!k) return;
		keys.delete(k);
		(Object.hasOwn(ACTION_KEYS, k) ? ACTION_KEYS[k].release : undefined)?.(e);
		if (jumpKeys.delete(e.code)) {
			// The jump had this key: a focused button must not take its release as a click (Space).
			e.preventDefault();
			if (!jumpKeys.size) releaseJump('key');
		}
		previewFacing();
	}
	/** Q and E attack where the character travels, or along its facing while it stands. */
	const keyAim = () => travel;
	const playing = () => experience.mode !== 'preview' && !ui.sheet;
	/** Up is free in Side-scroller, so W and Up jump there like Space; elsewhere they move. */
	const jumpKey = (k: string) =>
		experience.mode !== 'preview' &&
		(k === ' ' || (experience.mode === 'side' && (k === 'w' || k === 'arrowup')));
	function releaseJump(source: 'key' | 'button' | 'stick') {
		actions.releaseJump(source);
	}
	/** Jumps now and on every landing while the source (a jump key, the Jump button, the Move stick's lift) is held. In
	 *  flight it hops above the flight height. */
	function jump(source: 'key' | 'button' | 'stick') {
		if (!playing()) return;
		actions.holdJump(source);
		if (source !== 'key') playAudioCue('press');
	}
	/** V and the Fly button: takes off, or lands again. */
	function toggleFlight() {
		if (!playing()) return false;
		if (!canFly) {
			refuseFlight();
			return false;
		}
		flying = !flying;
		return true;
	}
	/** The touch Move stick's every change. In Side-scroller, lifting its thumb into the lane above the rail jumps, and
	 *  holding it there jumps again on each landing, like the Jump button (joystick.ts JoystickLift). */
	function steer(next: JoystickSnapshot) {
		if (next.lifted !== liftJumping) {
			liftJumping = next.lifted;
			if (next.lifted) jump('stick');
			else releaseJump('stick');
		}
		stick = next;
	}
	/** An attack along the travel or facing, repeating while the Attack button is held. */
	function attack(source: string, aim: () => Vector) {
		actions.hold(source, aim);
	}
	function attackButton() {
		if (!playing()) return;
		attack('button', keyAim);
		playAudioCue('press');
	}
	/** The touch Attack stick: attacks at once along the facing, then wherever the stick points while it is held. */
	function attackStick(snapshot: JoystickSnapshot, starting: boolean) {
		if (snapshot.pointerId === null) {
			actions.release('stick');
			return;
		}
		touchInput = true;
		stickAim = { x: snapshot.value.x, y: -snapshot.value.y };
		if (!playing()) return;
		if (!actions.holds('stick')) attack('stick', () => stickAim);
		if (starting) playAudioCue('press');
	}
	/** F and the Mount action, in every view; the live views wait for a jump to end, and mount in flight. A character that
	 *  rides nothing has nothing to show, so F leaves the shared choice alone, as its missing Mount button does. */
	function toggleMount() {
		if (ui.sheet || !rides || (experience.mode !== 'preview' && !actions.grounded)) return false;
		showMount(!experience.mountShown);
		return true;
	}
	function key(e: KeyboardEvent) {
		if (
			e.defaultPrevented ||
			e.target !== host ||
			ui.sheet ||
			e.ctrlKey ||
			e.metaKey ||
			e.altKey ||
			e.isComposing
		)
			return;
		const k = e.key.toLowerCase();
		if (k === 'escape' && turn?.begun) {
			e.preventDefault();
			endTurn(true);
			return;
		}
		if (k === 'escape' && document.fullscreenElement) return;
		if (
			experience.screen === 'creation' &&
			!MOVEMENT_KEYS.has(k) &&
			k !== 'escape' &&
			k !== 'backspace'
		)
			return;
		if (gameKey(e, k)) return;
		if (!e.repeat && ['1', '2', '3'].includes(k)) {
			e.preventDefault();
			onmode((['preview', 'topdown', 'side'] as const)[Number(k) - 1]);
		} else if (!e.repeat && (k === 'escape' || k === 'backspace')) {
			e.preventDefault();
			const popover = document.querySelector<HTMLElement>('[popover]:popover-open');
			if (popover) popover.hidePopover();
			else if (experience.screen === 'creation') leaveCreation();
			else characters();
		} else if (!e.repeat && k === ' ' && experience.mode === 'preview') {
			e.preventDefault();
			if (!(fitting && 'project' in fitting) && !experience.frozen) ui.playing = !ui.playing;
		} else if ((k === ',' || k === '.') && experience.mode === 'preview') {
			e.preventDefault();
			if (!(fitting && 'project' in fitting) && !experience.frozen)
				stepPreviewFrame(k === '.' ? 1 : -1);
		}
	}
	type ActionKey = {
		/** Preview has this key too; the rest act only in the live views. */
		preview?: true;
		press(e: KeyboardEvent): void;
		release?(e: KeyboardEvent): void;
	};
	const keyboardAttack: ActionKey = {
		press(e) {
			e.preventDefault();
			if (!e.repeat) actions.hold(pressedKey(e), keyAim);
		},
		release: (e) => actions.release(pressedKey(e))
	};
	/** The game's keys beyond movement (MOVEMENT_KEYS) and jumps (jumpKey), each described once. The stage, focused
	 *  controls (elsewhereKey, heldElsewhere) and key releases all read it, so a new game key goes here only. */
	const ACTION_KEYS: Record<string, ActionKey> = {
		shift: { press: (e) => shifts.add(e.code), release: (e) => shifts.delete(e.code) },
		q: keyboardAttack,
		e: keyboardAttack,
		v: {
			press(e) {
				e.preventDefault();
				if (!e.repeat) toggleFlight();
			}
		},
		f: {
			preview: true,
			press(e) {
				e.preventDefault();
				if (!e.repeat) toggleMount();
			}
		},
		r: {
			preview: true,
			press(e) {
				e.preventDefault();
				if (!e.repeat && stowable) setStowed(!experience.stowed);
			}
		}
	};
	function actionKey(k: string) {
		const action = Object.hasOwn(ACTION_KEYS, k) ? ACTION_KEYS[k] : undefined;
		return action && (action.preview || experience.mode !== 'preview') ? action : undefined;
	}
	/** Whether `k` plays the game in the current view rather than acting on the interface. */
	const isGameKey = (k: string) => jumpKey(k) || MOVEMENT_KEYS.has(k) || !!actionKey(k);
	/** The game's own keys, from the stage or, in the live views, from any focused control (elsewhereKey): movement,
	 *  jumps and ACTION_KEYS. Returns whether `k` is one of them. */
	function gameKey(e: KeyboardEvent, k: string) {
		if (jumpKey(k)) {
			e.preventDefault();
			if (!e.repeat && !jumpKeys.has(e.code)) {
				jumpKeys.add(e.code);
				jump('key');
			}
		} else if (MOVEMENT_KEYS.has(k)) {
			e.preventDefault();
			if (e.repeat && !keys.has(k)) return true;
			keys.add(k);
			previewFacing();
		} else {
			const action = actionKey(k);
			if (!action) return false;
			action.press(e);
		}
		return true;
	}
	type HitBox = { l: number; r: number; t: number; b: number };
	// Preview facings also use these bounds for left-click selection.
	let picks: (HitBox & { direction: DirectionName })[] = [];
	let pendingTap: {
		pointerId: number;
		x: number;
		y: number;
		direction: DirectionName | undefined;
		/** The Wardrobe tile of the item drawn under the press, which a release in place selects. */
		item?: { item: Item; key: string } | null;
	} | null = null;
	/** How far a press may move, in px, and still be a click or tap. */
	const TAP_REACH = 8;
	type PointerLocation = { clientX: number; clientY: number };
	const hits = (e: PointerLocation, box: HitBox) =>
		e.clientX >= box.l && e.clientX <= box.r && e.clientY >= box.t && e.clientY <= box.b;
	const picked = (e: PointerLocation) =>
		experience.mode === 'preview' && !ui.sheet
			? picks.find((p) => p.direction !== shownDirection && hits(e, p))?.direction
			: undefined;
	// The Preview hero as last drawn: the canvas transform and art position that map a pointer to one of its pixels.
	type Hero = {
		zoom: Pick<SceneCamera, 'anchor' | 'value' | 'offset'>;
		x: number;
		y: number;
		scale: number;
		result: ReturnType<typeof renderPresentation>;
		clip: string;
		direction: DirectionName;
		sequence: Presentation['sequence'];
		available: PresentationAvailability;
		outfit: typeof previewItems;
	};
	let heroHit: Hero | null = null;
	let targets: ReturnType<typeof gearTargets> | undefined;
	function discardTargets() {
		targets = undefined;
		if (pendingTap?.item) pendingTap = null;
		pressedItem = null;
	}
	function heroTargets(hit: Hero) {
		return (targets ??= gearTargets(
			hit.clip,
			hit.direction,
			hit.sequence,
			hit.sequence && hit.available.fittingAt ? hit : undefined
		));
	}
	function heroPixel(e: PointerLocation, slop: number) {
		const hit = heroHit,
			pose = hit?.result.composition;
		if (!hit || !pose || experience.mode !== 'preview' || ui.sheet) return null;
		const rect = canvas.getBoundingClientRect();
		if (!rect.width || !rect.height) return null;
		const { anchor, value, offset } = hit.zoom;
		const x =
				(anchor.x + (e.clientX - rect.left - offset.x - anchor.x) / value - hit.x) / hit.scale,
			y = (anchor.y + (e.clientY - rect.top - offset.y - anchor.y) / value - hit.y) / hit.scale,
			reach = slop / (hit.scale * value),
			frame = hit.result.frame;
		if (x < -reach || y < -reach || x > frame.w + reach || y > frame.h + reach) return null;
		const painted =
			x >= 0 &&
			y >= 0 &&
			x < frame.w &&
			y < frame.h &&
			!!hit.result.image?.data[(Math.floor(y) * frame.w + Math.floor(x)) * 4 + 3];
		return heroTargets(hit).at(pose, x - frame.x, y - frame.y, reach, painted);
	}
	// Try on owns a temporary tile, never a saved item with the same slot.
	function targetKey(item: Item) {
		if (fitting && 'project' in fitting) return item.id === fitting.item ? item.id : null;
		return wardrobeKey(item);
	}
	// The latest hero selection; an older one still waiting on layout gives way to it.
	let selecting = 0;
	/** A release commits the press, even when the animation has moved the gear away. */
	async function selectAt(item: Item, keyAtPress: string) {
		if (!heroHit || ui.sheet || experience.mode !== 'preview' || targetKey(item) !== keyAtPress)
			return;
		const run = ++selecting;
		const comparing = !!(fitting && 'project' in fitting);
		// Claim this press before its click can be mistaken for an outside dismissal.
		if (comparing) gearFeedback.revealLook?.(keyAtPress);
		// A closed panel has no layout to reveal a tile in (a phone hides it): open it first, then select.
		if (!panelIsOpen()) {
			ui.tab = 'wardrobe';
			setPanelOpen(true);
			await tick();
			if (run !== selecting) return;
		}
		const key = comparing ? keyAtPress : selectDrawn(item);
		if (!key) return;
		// Touch has no hover: mark the picked item on the hero for a moment so the tap shows what it chose.
		if (!comparing) gearFeedback.tap(item.slot);
		await tick();
		// Wait for the panel grid to settle and the touch's synthesized mouse press to finish before focusing.
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		if (run !== selecting || ui.sheet || experience.mode !== 'preview') return;
		if (comparing ? targetKey(item) !== key : ui.selected !== key) return;
		const selector = `[data-tile="${CSS.escape(key)}"]`;
		const tile = document.querySelector<HTMLElement>(
			comparing
				? `[data-item-draft-panel] ${selector} button.item-tile[aria-pressed="true"]`
				: `#wardrobe-list ${selector}`
		);
		if (tile) focusTile(tile);
	}
	const MOUSE_REACH = 5,
		TOUCH_REACH = 12;
	const pressedTile = (e: PointerEvent) => {
		const mouse = e.pointerType === 'mouse';
		if (mouse) pointAt(e);
		const item = mouse ? hoveredItem : heroPixel(e, TOUCH_REACH);
		const key = item && targetKey(item);
		pressedItem = key ? item : null;
		return item && key ? { item, key } : null;
	};
	// Only Preview offers the character menu; in the live views a right press always attacks.
	function openActorMenu(e: MouseEvent) {
		if (e.defaultPrevented || e.button !== 2 || ui.sheet || doc.loading) return;
		if (experience.mode !== 'preview' || !picks.some((p) => hits(e, p))) return;
		e.preventDefault();
		endTurn();
		oncharacteractions(host, new DOMRect(e.clientX, e.clientY, 1, 1));
	}
	function down(e: PointerEvent) {
		const live = experience.mode !== 'preview';
		// Another device's press leaves the turn in progress alone.
		if (turn?.begun) return;
		if (ui.sheet || (e.button !== 0 && !(live && e.pointerType === 'mouse' && e.button === 2)))
			return;
		host.focus({ preventScroll: true });
		gearFeedback.clear();
		touchInput = e.pointerType !== 'mouse';
		const direction = fitting && 'project' in fitting ? undefined : picked(e);
		if (experience.mode === 'preview' && e.pointerType === 'touch') {
			if (hoveredItem) clearHover();
			if (!e.isPrimary) pressedItem = null;
			pendingTap = e.isPrimary
				? {
						pointerId: e.pointerId,
						x: e.clientX,
						y: e.clientY,
						direction,
						item: direction ? null : pressedTile(e)
					}
				: null;
			armTurn(e);
			return;
		}
		const from = shownDirection;
		if (direction) face(direction);
		// A click that does not turn the character may select the item drawn under it, once released in place.
		else if (!live && e.isPrimary)
			pendingTap = {
				pointerId: e.pointerId,
				x: e.clientX,
				y: e.clientY,
				direction: undefined,
				item: pressedTile(e)
			};
		if (!live) return armTurn(e, from);
		if (e.pointerType === 'mouse') {
			host.setPointerCapture(e.pointerId);
			mouseOwned = true;
			mouseButtons(e);
			return;
		}
		// The first finger anywhere on the stage moves, with a stick that appears under it and follows it until it lifts.
		if (pad) return;
		host.setPointerCapture(e.pointerId);
		const { regular, compact, compactQuery, deadZone } = MOTION.joystick;
		padSize = matchMedia(compactQuery).matches ? compact : regular;
		const side = experience.mode === 'side',
			travel = joystickTravel(padSize);
		pad = new Joystick({
			axis: side ? 'x' : 'xy',
			travel,
			deadZone,
			follow: true,
			lift: side ? liftLane(travel) : undefined
		});
		steer(pad.begin(e.pointerId, { x: e.clientX, y: e.clientY }));
	}
	/** The floor point under the cursor; a press at the character's feet stops mouse travel. */
	function setDestination(e: { clientX: number; clientY: number }) {
		const screen = { x: e.clientX, y: e.clientY };
		const feet = scene && sceneOptions ? scene.project(play.position, sceneOptions) : null;
		const near = feet && actorAt && Math.hypot(screen.x - feet.x, screen.y - feet.y) <= actorAt.r;
		const point =
			!near && scene && sceneOptions
				? scene.unproject(screen, sceneOptions, play.position.y)
				: null;
		// A point the character already stands on is no destination, so a held press at its feet never jitters there.
		destination =
			point &&
			Math.hypot(
				point.x - play.position.x,
				experience.mode === 'side' ? 0 : point.y - play.position.y
			) > MOTION.arrival
				? point
				: null;
	}
	/** From the character toward the cursor in ground coordinates; on the character, its facing. */
	function mouseAim(): Vector {
		if (!cursor || !actorAt) return { x: 0, y: 0 };
		const dx = cursor.x - actorAt.x,
			dy = actorAt.y - cursor.y;
		if (Math.hypot(dx, dy) <= actorAt.r) return { x: 0, y: 0 };
		// Top-down aims at the floor point under the cursor, the same point a left click walks to. Side-scroller keeps
		// the screen direction, since aiming up or down there picks Attack up or Attack down.
		const floor =
			experience.mode === 'topdown' && scene && sceneOptions
				? scene.unproject(cursor, sceneOptions, play.position.y)
				: null;
		return floor
			? { x: floor.x - play.position.x, y: floor.y - play.position.y }
			: { x: dx, y: dy };
	}
	/**
	 * Mouse buttons by their held state, since a second button pressed or released during the first sends a move, not a
	 * down or up (W3C chorded buttons). Left sets a destination, and while held keeps steering it to the floor under the
	 * cursor every frame (the scene moves under a still cursor); right attacks toward the cursor while held and
	 * owns the cursor until released, so the character keeps walking to the left-button destination meanwhile.
	 */
	function mouseButtons(e: PointerEvent) {
		if (ui.sheet || !mouseOwned) return;
		cursor = { x: e.clientX, y: e.clientY };
		const left = (e.buttons & 1) !== 0,
			right = (e.buttons & 2) !== 0;
		if (right !== mouse.right) {
			mouse.right = right;
			if (right) {
				menuClaim = 'held';
				menuUsed = false;
				attack('mouse', mouseAim);
			} else {
				// A menu still to come opens on this release; one already suppressed on the press is done.
				menuClaim = menuUsed ? 'none' : 'released';
				requestAnimationFrame(() => {
					if (menuClaim === 'released') menuClaim = 'none';
				});
				actions.release('mouse');
			}
			host.classList.toggle('aiming', right);
		}
		if (left !== mouse.left) {
			mouse.left = left;
			if (left) setDestination(e);
		}
		if (!left && !right) {
			mouseOwned = false;
			if (host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId);
		}
	}
	// The companion under the pointer shows a faint ring: clicking it selects that facing.
	let hovered: DirectionName | undefined;
	let pointer: PointerLocation | undefined, hoverOrigin: PointerLocation | undefined;
	// A mouse over an item drawn on the hero frames it: clicking selects it in the Wardrobe.
	let hoveredItem: Item | null = null,
		pressedItem: Item | null = null,
		finePointer = false;
	function updateHover() {
		hovered = pointer ? picked(pointer) : undefined;
		host.classList.toggle('pick', !!hovered || !!hoveredItem);
	}
	function updateItemHover(previous?: PointerLocation) {
		const point = finePointer && !hovered ? pointer : undefined;
		const item = point ? heroPixel(point, MOUSE_REACH) : null;
		// Test the latest step on one frame so even a one-pixel seam crossing counts.
		// Keep the original anchor through animation drift so slow movement can escape.
		if (previous && point && hoverOrigin && item !== hoveredItem) {
			const dx = point.clientX - hoverOrigin.clientX,
				dy = point.clientY - hoverOrigin.clientY;
			if (
				dx * dx + dy * dy < MOUSE_REACH * MOUSE_REACH &&
				item === heroPixel(previous, MOUSE_REACH)
			)
				return;
		}
		const next = item && targetKey(item) ? item : null;
		hoverOrigin = next ? point : undefined;
		if (next === hoveredItem) return;
		hoveredItem = next;
		host.classList.toggle('pick', !!hovered || !!hoveredItem);
		if (hoveredItem) host.dataset.hoverItem = hoveredItem.variantOf ?? hoveredItem.id;
		else delete host.dataset.hoverItem;
	}
	function clearHover() {
		pendingTap = null;
		pressedItem = null;
		hoverOrigin = undefined;
		pointer = undefined;
		hovered = undefined;
		hoveredItem = null;
		host?.classList.remove('pick');
		if (host) delete host.dataset.hoverItem;
	}
	function pointAt(e: PointerEvent) {
		if (
			e.pointerType === 'mouse' &&
			finePointer &&
			hoveredItem &&
			pointer?.clientX === e.clientX &&
			pointer.clientY === e.clientY
		)
			return;
		const previous = pointer;
		pointer = { clientX: e.clientX, clientY: e.clientY };
		finePointer = e.pointerType === 'mouse';
		updateHover();
		updateItemHover(previous);
	}
	function drag(e: PointerEvent) {
		if (turnWith(e)) return;
		if (
			pendingTap?.pointerId === e.pointerId &&
			Math.hypot(e.clientX - pendingTap.x, e.clientY - pendingTap.y) > TAP_REACH
		) {
			pendingTap = null;
			pressedItem = null;
		}
		pointAt(e);
		if (e.pointerType === 'mouse' && experience.mode !== 'preview') {
			// Leaving the playfield (over a panel or bar) ends held mouse travel and attacks until a new press.
			const over = document.elementFromPoint(e.clientX, e.clientY);
			if (mouseOwned && over && !host.contains(over)) {
				letGo();
				if (host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId);
			} else if (mouseOwned) mouseButtons(e);
			else cursor = { x: e.clientX, y: e.clientY };
		}
		if (pad) {
			const next = pad.move(e.pointerId, { x: e.clientX, y: e.clientY });
			// Invalid input cancels the stick: end the press too, or the dead pad would refuse every new one.
			if (!pad.pressed && stick.pointerId === e.pointerId) endMove();
			else steer(next);
		}
	}
	function up(e: PointerEvent) {
		pressedItem = null;
		// Taking the capture over from the part of the stage under a finger is no release.
		if (turn?.pointerId === e.pointerId && (e.type !== 'lostpointercapture' || e.target === host))
			endTurn(e.type === 'pointercancel');
		if (pendingTap?.pointerId === e.pointerId) {
			const tap = pendingTap;
			pendingTap = null;
			if (
				e.type === 'pointerup' &&
				e.button === 0 &&
				Math.hypot(e.clientX - tap.x, e.clientY - tap.y) <= TAP_REACH
			) {
				if (!tap.direction) {
					if (tap.item && !picked(e)) void selectAt(tap.item.item, tap.item.key);
				} else if (!(fitting && 'project' in fitting) && picked(e) === tap.direction)
					face(tap.direction);
			}
		}
		if (e.pointerType === 'mouse' && experience.mode !== 'preview') {
			if (e.type === 'pointerup') mouseButtons(e);
			else if (mouse.left || mouse.right) letGo();
		}
		if (stick.pointerId !== e.pointerId) return;
		// A flick can reach the lane only in its last event: count where the finger let go before ending.
		if (pad && e.type === 'pointerup') steer(pad.move(e.pointerId, { x: e.clientX, y: e.clientY }));
		endMove();
	}
	/** Bumped when held input is interrupted, so held game controls (the Attack stick, a held Jump) let go too. */
	let interruptions = $state(0);
	function stop() {
		interruptions++;
		pendingTap = null;
		pressedItem = null;
		endTurn();
		gearFeedback.clear();
		shifts.clear();
		endWalk();
		release();
		letGo();
		clearHover();
	}
	const stageBounds = $derived(
		`${inputLayout.stage.l},${inputLayout.stage.r},${inputLayout.stage.t},${inputLayout.stage.b},${inputLayout.panelOnly}`
	);
	// A walk held on the keyboard continues through a plain mouse click on a control outside the stage (a wardrobe tile,
	// a tab). The click takes focus; while it does (`handoff`), movement keys stay the stage's, and one frame after the
	// button is released the stage takes focus back, so the held keys and the next ones still move the character. A
	// sheet, menu or dialog the click opens keeps focus, and elsewhereKey steers with the keys instead. Whatever needs the
	// keyboard, or can keep a key release from the page, ends the walk: a field, another key, middle click (autoscroll),
	// a touch or pen press (a long press). A right click can open a context menu while movement keys stay held.
	// Standing still, a plain click leaves focus on the control (so Tab continues from it), but movement keys pressed on
	// that control (`clicked`), arrows included, still steer, until the keyboard is used on the interface.
	let handoff = false,
		handback = 0,
		clicking: Node | null = null,
		clicked: Element | null = null;
	// Let go of held presses before the stage moves under them (the panel opening or closing). A pre-effect runs
	// synchronously while the component initializes, so the first run only records the bounds; the teardown drops a
	// pending focus handback when the stage unmounts.
	let seenBounds = '';
	$effect.pre(() => {
		const bounds = stageBounds;
		if (seenBounds && bounds !== seenBounds) untrack(stop);
		seenBounds = bounds;
		return () => cancelAnimationFrame(handback);
	});
	const typing = (target: EventTarget | null) =>
		target instanceof Element && !!target.closest('input, textarea, select, [contenteditable]');
	function pressOutside(e: PointerEvent) {
		cancelAnimationFrame(handback);
		handoff = false;
		clicking = null;
		clicked = null;
		// A touch or pen can act on another control while the mouse is parked on the hero.
		// Drop its position too, or the next outfit repaint can bring that hover back.
		if (experience.mode === 'preview' && e.pointerType !== 'mouse' && finePointer) clearHover();
		// A touch used to enter a live view should show the thumb controls before the first press on the stage.
		if (experience.mode !== 'preview' || e.pointerType === 'touch' || e.pointerType === 'pen')
			touchInput = e.pointerType !== 'mouse';
		if (
			experience.mode === 'preview' ||
			ui.sheet ||
			!(e.target instanceof Node) ||
			host?.contains(e.target)
		)
			return;
		const mouseOutsideField = e.pointerType === 'mouse' && !typing(e.target);
		const plain = mouseOutsideField && e.button === 0;
		if (!keys.size) clicking = plain ? e.target : null;
		else if (plain || (mouseOutsideField && e.button === 2)) handoff = true;
		else keys.clear();
	}
	/** Claimed attacks suppress the native menu. Studio menus keep movement keys held. */
	function contextMenu(e: MouseEvent) {
		// A keyboard-opened menu (Shift+F10, the Menu key) reports button 0 and always stays native.
		if (
			menuClaim !== 'none' &&
			e.button === 2 &&
			e.target instanceof Node &&
			host?.contains(e.target)
		) {
			e.preventDefault();
			menuUsed = true;
			if (menuClaim === 'released') menuClaim = 'none';
			return;
		}
		if (e.button !== 2 || experience.mode === 'preview') endWalk();
		else {
			// Let the target handle the menu first. A native menu can swallow the key release.
			setTimeout(() => {
				if (!e.defaultPrevented) {
					endWalk();
					releaseKeyActions();
				}
			}, 0);
		}
	}
	function releaseKeyActions() {
		shifts.clear();
		jumpKeys.clear();
		actions.release('q');
		actions.release('e');
		releaseJump('key');
	}
	function endWalk() {
		cancelAnimationFrame(handback);
		handoff = false;
		keys.clear();
	}
	/** A second mouse button pressed while the first is down sends no pointerdown of its own. */
	function otherButton(e: MouseEvent) {
		if (!(e.target instanceof Node) || host?.contains(e.target)) return;
		// Firefox opens its native menu for Shift+right-click without sending contextmenu.
		if (e.button === 2 && e.shiftKey && navigator.userAgent.includes('Firefox/')) {
			endWalk();
			releaseKeyActions();
		} else if (e.button !== 0 && e.button !== 2 && keys.size) endWalk();
	}
	function pressEnded(e: PointerEvent) {
		// A press that left the stage before it turned anything ends out here.
		if (turn?.pointerId === e.pointerId && !turn.begun) turn = null;
		if (clicking) {
			const pressed = clicking;
			clicking = null;
			// The control's own click follows this event. Focus it moved elsewhere (a menu's first row) keeps its keys.
			cancelAnimationFrame(handback);
			handback = requestAnimationFrame(() => {
				const focused = document.activeElement;
				clicked =
					focused && focused !== document.body && focused.contains(pressed) ? focused : null;
			});
			return;
		}
		if (!handoff) return;
		// The control's own click follows this event: the keys stay the stage's until it has run.
		cancelAnimationFrame(handback);
		handback = requestAnimationFrame(() => {
			handoff = false;
			if (document.activeElement === host) return;
			if (experience.mode === 'preview' || typing(document.activeElement)) keys.clear();
			else if (!popupOpen()) host?.focus({ preventScroll: true });
		});
	}
	const popupOpen = () =>
		!!ui.sheet || !!document.querySelector('[popover]:popover-open, dialog[open]');
	/** In a live view the game's keys come first, whatever has focus: movement keys steer even under a sheet, menu or
	 *  dialog, and the other game keys (Space, ACTION_KEYS) play while none is open, instead of pressing the focused
	 *  button. A field keeps every key, and a tab list, menu, tile collection (tileFocus) or other arrow group reached
	 *  with the keyboard keeps its arrows, at its edges too. Controls that handle a key themselves prevent its default
	 *  first, so this listens in the bubbling phase. */
	function elsewhereKey(e: KeyboardEvent) {
		const k = pressedKey(e);
		if (
			!(MOVEMENT_KEYS.has(k) || (!popupOpen() && isGameKey(k))) ||
			e.defaultPrevented ||
			experience.mode === 'preview' ||
			e.ctrlKey ||
			e.metaKey ||
			e.altKey ||
			e.isComposing ||
			(e.target === host && !ui.sheet) ||
			typing(e.target) ||
			(k.startsWith('arrow') &&
				e.target instanceof Element &&
				e.target.closest(ARROW_GROUPS + ', [data-tile-nav] button.item-tile'))
		)
			return;
		gameKey(e, k);
	}
	/** Keys pressed while a click holds focus. Movement keys, held or new, are the stage's and never reach the clicked
	 *  control (an arrow would move its tab or scroll its list). Any other key is the keyboard used on the interface. */
	function heldElsewhere(e: KeyboardEvent) {
		// Keyboard navigation and activation take over from a parked mouse, as touch does.
		if (
			pointer &&
			finePointer &&
			!pendingTap &&
			e.target !== host &&
			experience.mode === 'preview' &&
			!e.repeat &&
			!e.isComposing
		)
			clearHover();
		const k = pressedKey(e);
		if (!k || e.target === host) return;
		const modified = e.ctrlKey || e.metaKey || e.altKey;
		// Repeats from a key already steering the world must not also change the menu's focused row.
		if (
			e.repeat &&
			!modified &&
			keys.has(k) &&
			e.target instanceof Element &&
			e.target.closest('[role="menu"]')
		) {
			e.preventDefault();
			e.stopImmediatePropagation();
			return;
		}
		if (!handoff) {
			if (!clicked || e.target !== clicked || experience.mode === 'preview') return;
			if (MOVEMENT_KEYS.has(k) && !modified && !e.isComposing) {
				// Before the clicked control (a tab list's arrows) or Studio's arrow groups act on it.
				e.stopImmediatePropagation();
				gameKey(e, k);
			} else if (
				modified ||
				(k.length === 1 && !isGameKey(k)) ||
				['tab', 'enter', 'escape', 'contextmenu', 'home', 'end'].includes(k)
			)
				clicked = null;
			return;
		}
		// Game keys play on (elsewhereKey takes the ones that are not movement).
		if (MOVEMENT_KEYS.has(k) && !modified) {
			e.stopImmediatePropagation();
			gameKey(e, k);
		} else if (
			modified ||
			(k.length === 1 && !isGameKey(k)) ||
			['tab', 'enter', 'escape', 'contextmenu'].includes(k)
		)
			// A key that acts on the interface (not a lock, media or input-method key): the keyboard is in use there.
			endWalk();
	}
	// Non-primary touch taps do not consistently produce native clicks. Keep the
	// first world finger's capture while a deliberate second tap operates a button.
	function secondaryDown(e: PointerEvent) {
		const button =
			e.target instanceof Element ? e.target.closest<HTMLButtonElement>('button') : null;
		if (
			pad &&
			e.pointerType === 'touch' &&
			!e.isPrimary &&
			button &&
			!button.disabled &&
			!('gameAction' in button.dataset)
		)
			secondaryTouches.set(e.pointerId, { button, x: e.clientX, y: e.clientY });
	}
	function secondaryUp(e: PointerEvent) {
		const touch = secondaryTouches.get(e.pointerId);
		secondaryTouches.delete(e.pointerId);
		if (!touch || e.type === 'pointercancel') return;
		const under = document.elementFromPoint(e.clientX, e.clientY)?.closest('button');
		if (
			under !== touch.button ||
			touch.button.disabled ||
			Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > 8
		)
			return;
		e.preventDefault();
		touch.button.click();
		consumedTouch = { x: e.clientX, y: e.clientY, until: performance.now() + 500 };
	}
	function compatibilityClick(e: MouseEvent) {
		if (
			e.isTrusted &&
			consumedTouch &&
			performance.now() < consumedTouch.until &&
			Math.hypot(e.clientX - consumedTouch.x, e.clientY - consumedTouch.y) < 8
		) {
			consumedTouch = null;
			e.preventDefault();
			e.stopImmediatePropagation();
		}
	}
	onMount(() => {
		experience.play = play;
		document.addEventListener('pointerdown', secondaryDown, true);
		document.addEventListener('pointerup', secondaryUp, true);
		document.addEventListener('pointercancel', secondaryUp, true);
		document.addEventListener('click', compatibilityClick, true);
		let ground: Ground | undefined;
		// The actors are drawn into a recording and painted only when the frame changes (paint.ts).
		const paint = frameRecorder(canvas.getContext('2d')!),
			g = paint.context,
			source = document.createElement('canvas'),
			sg = source.getContext('2d')!;
		const skyContext = sky.getContext('2d')!;
		let skyStamp = '',
			skyAsset = '',
			disposed = false;
		const restored = () => paint.invalidate();
		canvas.addEventListener('contextrestored', restored);
		// Saved start images are rig cells, with no baked equipment padding.
		const originalFrame = (
			a: NonNullable<typeof availability>,
			direction: DirectionName
		): ReturnType<typeof renderPresentation> | undefined => {
			const views = experience.frozen?.original;
			if (!views) return;
			return {
				image: views.get(direction) ?? null,
				frame: rigFrame(a.project.manifest.rig),
				hiddenItems: [],
				stowHidden: [],
				loadingItems: [],
				loading: null,
				issue: null,
				issueKey: null
			};
		};
		// One cached canvas per companion facing; recomposed only when its frame, outfit or project changes.
		const companions = new Map<
			DirectionName,
			{
				key: string;
				availability: unknown;
				original?: ReadonlyMap<DirectionName, Img>;
				canvas: HTMLCanvasElement | null;
				result: ReturnType<typeof renderPresentation>;
				presentation: Presentation;
			}
		>();
		const companion = (
			a: NonNullable<typeof availability>,
			direction: DirectionName,
			playing: number
		) => {
			const p = resolvePreview(a, { clip: shownClip, direction }),
				cell = p.kind === 'animation' ? playing : p.cell,
				key = JSON.stringify([p.kind, p.clip, cell, previewItems, doc.rev, stowShown]);
			const cached = companions.get(direction);
			if (
				cached?.key === key &&
				cached.availability === a &&
				cached.original === experience.frozen?.original
			)
				return cached;
			const result =
					originalFrame(a, direction) ??
					renderPresentation(a, previewItems, p, cell, undefined, undefined, stowShown),
				image = result.image;
			let canvas = cached?.canvas ?? null;
			if (image) {
				canvas ??= document.createElement('canvas');
				canvas.width = image.w;
				canvas.height = image.h;
				canvas
					.getContext('2d')!
					.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.w, image.h), 0, 0);
				paint.redrawn();
			}
			const entry = {
				key,
				availability: a,
				original: experience.frozen?.original,
				canvas: image ? canvas : null,
				result,
				presentation: p
			};
			companions.set(direction, entry);
			return entry;
		};
		// The theme's accent for the lineup ring and slot brackets.
		let accent = '',
			onAccent = '',
			accentTheme = '';
		// The mount's own clock: its gait runs on its own timeline while the rider plays the selected move.
		let mountElapsed = 0;
		const legResults = new Map<
			DirectionName,
			{
				key: string;
				image: Img;
				availability: NonNullable<typeof availability>;
				result: ReturnType<typeof splitMountedRider>;
			}
		>();
		const mountCanvases = new WeakMap<Img, HTMLCanvasElement>();
		const mountCanvas = (image: Img) => imageCanvas(image, mountCanvases);
		const prepareActor = (
			available: NonNullable<typeof availability>,
			presentation: Presentation,
			mounted: ReturnType<typeof mountedPresentation>,
			result: ReturnType<typeof renderPresentation>,
			source: HTMLCanvasElement,
			project = available.project
		) => {
			let legs: ReturnType<typeof splitMountedRider> | null = null;
			if (mounted?.view && result.image && presentation.clip && presentation.direction) {
				const { clip, direction } = presentation;
				const mode = legMode(clip);
				const key = JSON.stringify([clip, result.composition?.cell, mode, result.frame]);
				const cached = legResults.get(direction);
				if (
					cached?.key === key &&
					cached.image === result.image &&
					cached.availability === available
				) {
					legs = cached.result;
				} else {
					legs = splitMountedRider(
						project,
						result.image,
						result.frame,
						clip,
						direction,
						result.composition,
						mode
					);
					legResults.set(direction, {
						key,
						image: result.image,
						availability: available,
						result: legs
					});
				}
			}
			return {
				mounted: mounted?.view ? placementIn(mounted, result.frame) : mounted,
				source: legs ? mountCanvas(legs.image) : source,
				legs
			};
		};
		const markItem = (
			box: Box,
			left: number,
			top: number,
			scale: number,
			camera: SceneCamera,
			dpr: number
		) => {
			g.save();
			// Like the New item target: drawn in the CSS pixels of the controls it keeps clear of, projected through the zoom.
			g.setTransform(dpr, 0, 0, dpr, 0, 0);
			drawSlotBracket(
				g,
				{ ...slotArea(), camera },
				{
					l: left + box.l * scale,
					t: top + box.t * scale,
					r: left + box.r * scale,
					b: top + box.b * scale
				},
				dpr,
				{ accent, onAccent }
			);
			g.restore();
		};
		let paintedOriginal: ReadonlyMap<DirectionName, Img> | undefined;
		let paintedFitting: typeof fitting;
		let paintedProject: Project | undefined;
		const drawActor = (
			actor: ReturnType<typeof prepareActor>,
			left: number,
			top: number,
			scale: number,
			mountIndex?: number
		) => {
			const mounted = actor.mounted;
			if (!mounted?.view) {
				g.drawImage(
					actor.source,
					left,
					top,
					actor.source.width * scale,
					actor.source.height * scale
				);
				return null;
			}
			const index = mountIndex ?? sampleMountFrame(mounted.view, mountElapsed);
			const pose = mounted.view.frames[index];
			const placement = placeRider(mounted.ground, mounted.contact, pose);
			for (const layer of mountedLayers(pose, placement, actor.source, actor.legs?.behind)) {
				const image = 'data' in layer.image ? mountCanvas(layer.image) : layer.image;
				g.drawImage(
					image,
					left + layer.x * scale,
					top + layer.y * scale,
					image.width * scale,
					image.height * scale
				);
			}
			return index;
		};
		let raf = 0,
			last = performance.now(),
			renderKey = '',
			lastProject: unknown,
			cameraStamp = '',
			imageCache: ReturnType<typeof renderPresentation> | null = null;
		let markedGear: string | undefined;
		const animate = (now: number) => {
			// Sample the rail before drawing so the actor and backdrop use this frame's stage bounds.
			onframe?.();
			const dt = Math.min(50, now - last);
			last = now;
			picks = [];
			const previous: Hero | null = heroHit;
			heroHit = null;
			let gearMark: string | undefined;
			const a = tryOnView?.availability ?? availability,
				shownItems = tryOnView?.items ?? previewItems,
				dpr = devicePixelRatio || 1;
			const width = innerWidth,
				height = innerHeight;
			const mark = !place.panelOnly && experience.mode === 'preview' && slotTarget;
			const slotRoom = mark && slotArea();
			const labelSize = mark && slotLabel?.getBoundingClientRect();
			let labelTranslation: string | undefined;
			if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
				canvas.width = Math.round(width * dpr);
				canvas.height = Math.round(height * dpr);
				renderKey = '';
				paint.invalidate();
			}
			if (accentTheme !== document.documentElement.dataset.theme) {
				accentTheme = document.documentElement.dataset.theme ?? '';
				const style = getComputedStyle(host);
				accent = style.getPropertyValue('--bu-accent').trim();
				onAccent = style.getPropertyValue('--bu-on-accent').trim();
			}
			g.setTransform(dpr, 0, 0, dpr, 0, 0);
			g.clearRect(0, 0, width, height);
			g.imageSmoothingEnabled = false;
			// Preview reserves ring clearance. Live views reserve flight and action space.
			const anchor = { x: place.feet.x, y: place.feet.y };
			const live = experience.mode !== 'preview';
			const fittingPose = fitting && 'project' in fitting ? fitting : undefined;
			const stageDirection = fittingPose?.direction ?? shownDirection;
			const inspecting = !live && experience.sceneZoom !== null;
			const sliding =
				panelRows && panelProgress !== null
					? slideLineup(panelRows.open, panelRows.closed, panelProgress, dpr)
					: null;
			// Preview fills a wide stage with a lineup of facings; the live views keep one moving actor.
			const fittedRow =
				!live && bodyFrame ? (sliding ?? previewLineup(place, bodyFrame, dpr)) : null;
			// Try on draws one actor in the same slot and scale as the selected Preview facing.
			const framingRow =
				fitting && !fittingPose
					? undefined
					: inspecting && fittedRow && bodyFrame
						? inspectionLineup({
								available: lineupDirections,
								selected: shownDirection,
								body: bodyFrame,
								reach: reach ?? bodyFrame,
								scale: fittedRow.scale
							})
						: fittedRow;
			const row = fitting ? undefined : framingRow;
			const cameraFit = stageFit(place, live, dpr);

			const shared = sharedZoom('studio', cameraFit);
			const worldFactor = cameraFit ? shared.scale / cameraFit : 1;
			const actorScale = place.slide
				? stageFit(place, live, dpr, (endpoint) =>
						rigScale(endpoint, experience.sceneZoom ?? endpoint, referenceHeight, dpr)
					)
				: rigScale(cameraFit, shared.scale, referenceHeight, dpr);
			const fit = actorScale / worldFactor;

			const gearAbove = live ? Math.max(reach?.y ?? 0, bodyFrame?.y ?? 0) : 0;
			if (live) {
				if (touchRight !== null)
					anchor.x = Math.min(anchor.x, Math.floor((place.stage.l + place.edge + touchRight) / 2));
				anchor.y = liveGround(place, cameraFit);
			}
			const magnification = worldFactor;
			const art = worldArt(ui.theme);
			const { backdrop, panY } = live
				? livePlacement(place, art, anchor, cameraFit, worldFactor)
				: { backdrop: placeStillWorld(place, art), panY: 0 };
			// Reserve the same ground line whether or not a companion or ring is visible.
			if (!live)
				anchor.y -= Math.ceil(
					lineupLift(
						place,
						WORLD_BODY_HEIGHT * 0.65,
						cameraFit,
						{ eye: backdrop.eye, scale: backdrop.scale, focal: art.focal },
						dpr
					)
				);
			const clearance = {
				l: place.stage.l + 8,
				r: place.stage.r - 8,
				t: place.stage.t + (place.compactPlayback ? 66 : 16),
				b: place.playbackTop - 2
			};
			// Each input uses the same world units, independent of sprite resolution.
			if (cameraFit > 0) previewFit = cameraFit;
			if (cameraFit > 0 && !onframe) {
				if (experience.zoomFits.studio !== cameraFit) experience.zoomFits.studio = cameraFit;
				if (experience.zoomFits[experience.mode] !== cameraFit)
					experience.zoomFits[experience.mode] = cameraFit;
				const ceiling = zoomCeiling(experience.zoomCeiling, cameraFit);
				if (ceiling !== experience.zoomCeiling) experience.zoomCeiling = ceiling;
			}
			const zoom = sceneCamera({
				value: magnification,
				panY,
				anchor,
				framing: live ? undefined : clearance,
				centerX: inspecting ? (clearance.l + clearance.r) / 2 : undefined,
				backdrop,
				plate: art,
				viewport: { l: 0, t: 0, r: width, b: place.h },
				center: live ? anchor : { x: anchor.x, y: anchor.y - (WORLD_BODY_HEIGHT * cameraFit) / 2 }
			});
			const drawPosition = (
				frame: { x: number; y: number },
				point: { x: number; y: number },
				scale: number
			) => {
				// Snap the projected ground before subtracting a fractional frame offset.
				const physical = scale * (live ? 1 : zoom.value) * dpr;
				if (Math.abs(physical - Math.round(physical)) > 1e-9) {
					const origin = inspecting
						? cameraFramePosition({ x: 0, y: 0 }, point, scale, zoom, dpr)
						: { x: Math.round(point.x * dpr) / dpr, y: Math.round(point.y * dpr) / dpr };
					return { x: origin.x - frame.x * scale, y: origin.y - frame.y * scale };
				}
				return inspecting
					? cameraFramePosition(frame, point, scale, zoom, dpr)
					: framePosition(frame, point, scale, dpr);
			};
			const horizontal = { ...clearance, t: -Infinity, b: Infinity };
			const visibleFacings = (row?.facings ?? [stageDirection]).filter((direction) => {
				if (direction === stageDirection || !inspecting) return true;
				const box =
					mountedReach.get(direction) ??
					shownReach.get(direction) ??
					facingReach.get(direction) ??
					reach ??
					bodyFrame;
				if (!box) return false;
				const reference = grounding?.facings.get(direction);
				const pivot = {
					x: (drawingFrame?.x ?? 0) + (reference?.x ?? 0),
					y: (drawingFrame?.y ?? 0) + (reference?.y ?? 0)
				};
				const point = {
					x: anchor.x + (row?.offsets[row.facings.indexOf(direction)] ?? 0),
					y: anchor.y
				};
				const drawn = drawPosition(pivot, point, fit);
				const ground = { x: drawn.x + pivot.x * fit, y: drawn.y + pivot.y * fit };
				const bounds = {
					l: ground.x - box.x * fit,
					r: ground.x + (box.w - box.x) * fit,
					t: 0,
					b: 0
				};
				const ring = drawPosition({ x: 0, y: 0 }, point, 1);
				const radius =
					ringRadius(bodyFrame?.w ?? box.w, fit, magnification) +
					(RING_STROKE / 2 + 1 / dpr) / magnification;
				return (
					sceneArtFits(bounds, zoom, horizontal) &&
					sceneArtFits({ l: ring.x - radius, r: ring.x + radius, t: 0, b: 0 }, zoom, horizontal)
				);
			});
			const stamp = JSON.stringify(zoom);
			if (stamp !== cameraStamp) {
				cameraStamp = stamp;
				experience.sceneCamera = zoom;
			}
			if (!live) {
				if (zoom.value !== 1 || zoom.offset.x !== 0 || zoom.offset.y !== 0) {
					g.translate(zoom.anchor.x + zoom.offset.x, zoom.anchor.y + zoom.offset.y);
					g.scale(zoom.value, zoom.value);
					g.translate(-zoom.anchor.x, -zoom.anchor.y);
				}
			}
			host.dataset.sceneZoom = String(shared.scale);
			host.dataset.standingHeight = String(actorScale * referenceHeight);
			host.dataset.sceneFit = String(shared.fit);
			host.dataset.sceneCamera = String(zoom.value);
			host.dataset.sceneAnchor = `${zoom.anchor.x},${zoom.anchor.y}`;
			host.dataset.sceneOffset = `${zoom.offset.x},${zoom.offset.y}`;
			host.dataset.sceneMin = String(shared.min);
			host.dataset.sceneMax = String(shared.max);
			// A press on the stage that has not been dragged yet steers nothing: the keyboard keeps the walk.
			const sprinting = live && (sprintOn || shifts.size > 0);
			held.attack = live && actions.holding;
			held.jump = live && actions.jumping;
			held.shift = live && shifts.size > 0;
			// The live views keep running under a sheet: held keys still walk there (elsewhereKey).
			const paused = document.hidden;
			let velocity =
				stick.origin && (stick.value.x || stick.value.y)
					? { x: stick.value.x, y: -stick.value.y }
					: keyboardVector(keys, experience.mode === 'side');
			// A held left button walks on toward the floor under the cursor, even while the mouse stays still.
			if (live && !paused && mouse.left && !mouse.right && cursor)
				setDestination({ clientX: cursor.x, clientY: cursor.y });
			// Direction keys and the stick own travel, even while opposite keys cancel out.
			if (keys.size || stick.origin) destination = null;
			const goal =
				destination && live
					? {
							x: destination.x - play.position.x,
							y: experience.mode === 'side' ? 0 : destination.y - play.position.y
						}
					: null;
			if (goal) velocity = unit(goal);
			// Try on shows its still in place of the action.
			const still: Presentation | undefined =
				fittingPose && a
					? {
							kind: 'still',
							moving: false,
							requestedClip: fittingPose.clip,
							intendedDirection: fittingPose.direction,
							direction: fittingPose.direction,
							clip: fittingPose.clip,
							cell: fittingPose.cell,
							issue: null,
							issueKey: null,
							loading: a.loading
						}
					: undefined;
			const step =
				live && a
					? play.advance(
							{
								availability: a,
								roles,
								side: experience.mode === 'side',
								...(carrier ?? { mounted: false }),
								riderPose,
								items: shownItems,
								layering: currentLiveLayering(doc.id),
								facing: shownDirection
							},
							{
								velocity,
								goal,
								flying,
								sprinting,
								paused,
								// Zoomed in, each world unit spans more of the screen, so the camera leads closer to the actor
								// and a steady walk drifts no further on screen than at the fit.
								cameraLead: 1 - (1 - MOTION.cameraLead) / Math.max(1, worldFactor),
								pose: still
							},
							dt
						)
					: null;
			const loco = step?.loco ?? null;
			if (step) {
				velocity = step.velocity;
				if (step.arrived) destination = null;
				const choice = step.attack;
				if (choice) {
					host.dataset.attack =
						'sequence' in choice
							? `${choice.sequence.clip} ${choice.sequence.direction}`
							: `missing ${choice.failure.kind === 'no-direction' ? (choice.failure.direction ?? '') : ''}`;
					if ('sequence' in choice) {
						attackNote = '';
					} else {
						attackNote = describeAttackGap(choice.failure);
					}
				}
				if (step.turned) host.dataset.attack = `${step.turned.clip} ${step.turned.direction}`;
			} else if (paused) velocity = { x: 0, y: 0 };
			host.dataset.attackTravelScale = String(step?.attackScale ?? 1);
			travel = velocity;
			const options: RenderOptions = (sceneOptions = {
				width,
				height,
				dpr,
				theme: ui.theme,
				mode: experience.mode,
				anchor,
				camera: play.camera,
				eye: backdrop.eye,
				zoom: live
					? {
							value: zoom.backdrop.scale / backdrop.scale,
							anchor: zoom.anchor,
							offset: zoom.offset
						}
					: undefined
			});
			const world = WORLDS[ui.theme],
				skyUrl = world.backgrounds[experience.mode],
				s = live ? scene : undefined;
			const horizon = s?.projection(options).horizon;
			const nextSky = [
				skyUrl,
				width,
				height,
				dpr,
				horizon ?? 'preview',
				zoom.backdrop.scale,
				zoom.backdrop.x,
				zoom.backdrop.y
			].join('|');
			if (nextSky !== skyStamp) {
				skyStamp = nextSky;
				const skyWidth = Math.round(width * dpr),
					skyHeight = Math.round(height * dpr);
				// Camera motion needs a repaint, while only a viewport change needs a new backing store.
				if (sky.width !== skyWidth) sky.width = skyWidth;
				if (sky.height !== skyHeight) sky.height = skyHeight;
				const asset = s && horizon !== undefined ? skyUrl : '';
				// Keep the previous projection while reframing the same sky. A new view or theme needs its own image.
				if (skyAsset !== asset) {
					skyAsset = asset;
					skyContext.resetTransform();
					skyContext.clearRect(0, 0, skyWidth, skyHeight);
				}
				if (s && horizon !== undefined)
					void s
						.loadBackground(skyUrl)
						.then((image) => {
							if (disposed || skyStamp !== nextSky) return;
							// The backdrop's own placement: uniform scale, image horizon on the eye line and the floor's horizon.
							const sky = zoom.backdrop;
							skyContext.setTransform(dpr, 0, 0, dpr, 0, 0);
							skyContext.imageSmoothingEnabled = false;
							skyContext.clearRect(0, 0, width, height);
							skyContext.save();
							skyContext.beginPath();
							skyContext.rect(0, 0, width, Math.max(horizon + 24, 1));
							skyContext.clip();
							skyContext.drawImage(
								image,
								sky.x,
								sky.y,
								sky.scale * image.width,
								sky.scale * image.height
							);
							skyContext.restore();
						})
						.catch((error) => console.error('world sky', error));
			}
			if (scene) {
				ground ??= new scene.Ground(floor);
				ground.render(options);
			}
			// Floor warnings only concern the live views; Preview never draws the floor.
			rendererWarning = live ? (ground?.warning ?? sceneError) : null;
			experience.mountLegIssue = '';
			delete host.dataset.mountLegIssue;
			if (a) {
				const p: Presentation =
					still ??
					step?.presentation ??
					resolvePreview(
						a,
						fitting
							? { clip: 'walk', direction: fitting.direction }
							: { clip: shownClip, direction: shownDirection }
					);
				const actionCell = step?.actionCell ?? null;
				experience.presentation = p.kind;
				const cell = fitting
					? 'cell' in fitting
						? fitting.cell
						: 0
					: step
						? step.cell
						: p.kind === 'animation'
							? shownCell
							: p.cell;
				const lower = step?.lower;
				const nextKey = JSON.stringify([
					p.kind,
					p.clip,
					p.direction,
					experience.frozen?.original && shownDirection,
					cell,
					shownItems,
					doc.rev,
					stowShown,
					fitting?.direction,
					lower && [lower.pose.clip, lower.pose.direction, lower.cell, lower.waist]
				]);
				if (
					lastProject !== a ||
					nextKey !== renderKey ||
					fitting !== paintedFitting ||
					experience.frozen?.original !== paintedOriginal
				) {
					paintedOriginal = experience.frozen?.original;
					paintedFitting = fitting;
					paintedProject = undefined;
					imageCache =
						originalFrame(a, shownDirection) ??
						renderPresentation(a, shownItems, p, cell, undefined, lower, stowShown);
					if (fittingPose) {
						const { project, candidate } = withCandidate(a.project, fittingPose);
						const items = candidate
							? settleHands(
									project.manifest,
									fittingPose.solo
										? { [fittingPose.slot]: candidate.id }
										: { ...view.items, [fittingPose.slot]: candidate.id },
									fittingPose.slot
								).items
							: view.items;
						const selection = projectBodyFitting(
							project,
							items,
							activeStoredProject()?.bodyFitting,
							`${fittingPose.clip}/${fittingPose.direction}/${fittingPose.cell}`
						);
						paintedProject = selection.project;
						const frame = bakedFrame(selection.project.manifest);
						imageCache = {
							...imageCache,
							frame,
							composition: { ...selection, cell },
							image: composeCell(
								selection.project,
								selection.items,
								fittingPose.clip,
								fittingPose.direction,
								fittingPose.cell,
								frame
							),
							hiddenItems: [],
							// The comparison composes unstowed, so no item is hidden by Stow here.
							stowHidden: [],
							loadingItems: []
						};
					} else if (fitting && 'layer' in fitting && fitting.layer && imageCache.image)
						imageCache.image = addMockupLayer(imageCache.image, imageCache.frame, fitting.layer);
					if (lower) play.rendered(imageCache);
					renderKey = nextKey;
					lastProject = a;
					if (imageCache.image) {
						source.width = imageCache.image.w;
						source.height = imageCache.image.h;
						sg.putImageData(
							new ImageData(
								new Uint8ClampedArray(imageCache.image.data),
								source.width,
								source.height
							),
							0,
							0
						);
						paint.redrawn();
					}
				}
				const result = imageCache,
					img = result?.image;
				// Live play names hidden items in its toast (nextLiveHidden).
				const hiddenIds =
					live && p.clip
						? [...new Set((result?.hiddenItems ?? []).map((item) => item.variantOf ?? item.id))]
						: [];

				const hidden = nextLiveHidden(liveHidden, {
					live,
					moving: !!loco,
					clip: p.clip,
					hidden: hiddenIds
				});
				if (hidden !== liveHidden) liveHidden = hidden;
				// A view switch resets the indicator even if the new view reuses the same painted frame.
				if (!live) {
					const items = result?.hiddenItems;
					if (!a.loading && p.clip && p.direction && items?.length) {
						if (
							missing?.clip !== p.clip ||
							missing.direction !== p.direction ||
							(items !== missing.items &&
								(items.length !== missing.items.length ||
									items.some((item, i) => item !== missing?.items[i])))
						)
							missing = { clip: p.clip, direction: p.direction, items };
					} else if (missing) missing = null;
				}
				// Live play names hidden items in its own toast instead.
				const notes =
					!paintedOriginal && p.notice && !(live && p.notice.kind === 'hidden-items')
						? [displayPresentationNotice(p.notice, view.project?.manifest.rig.animations)]
						: [];
				host.dataset.walkCell = live && loco?.moving && play.clock ? String(play.clock.cell) : '';
				host.dataset.attackCell = actionCell === null || !actions.attack ? '' : String(actionCell);
				host.dataset.attackLayered = String(!!lower && imageCache?.attackLayered === true);
				host.dataset.attackFallback = play.attackFallback;
				const legs = live ? play.legs : undefined;
				host.dataset.attackLegs = legs
					? `${legs.pose.direction} ${legs.backward ? 'backward' : 'forward'} ${legs.cell}`
					: '';
				const mountDirection = mountFacing(loco, stageDirection);
				const mounted = mountedPresentation(
					mountDirection,
					p,
					step ? play.mountMotion(step) : undefined
				);
				host.dataset.mountFacing = mountVisible ? (mounted?.view?.direction ?? mountDirection) : '';
				mountIssue =
					mounted && !mounted.view ? displayMountIssue(mounted.failure, mounted.direction) : '';
				// One Stow choice covers the pair, so one notice names what it hides on either.
				const stowedAway = [
					...new Set(
						[...(result?.stowHidden ?? []), ...(mounted?.view?.stowHidden ?? [])].map(
							(item) => item.name
						)
					)
				];
				const nextStowNote = stowedAway.length
					? t('worldStage.notice.hiddenWhileStowed', {
							count: stowedAway.length,
							names: formatList(stowedAway)
						})
					: '';
				if (nextStowNote !== stowNote) stowNote = nextStowNote;
				const undrawn = mounted?.view?.hiddenItems,
					mountSource = undrawn && view.project ? resolveMount(view.project) : null;
				const nextMountHiddenNote =
					undrawn && mounted.view.clip
						? t('worldStage.notice.hiddenOnMount', {
								names: formatList([...new Set(undrawn.map((item) => item.name))]),
								// A move made from another's frames lacks that one's art.
								move: displayMove(
									parseDerivedClipId(mounted.view.clip)?.source ?? mounted.view.clip,
									mountSource?.kind === 'character'
										? mountSource.mount.project.manifest.rig.animations
										: []
								)
							})
						: '';
				if (nextMountHiddenNote !== mountHiddenNote) mountHiddenNote = nextMountHiddenNote;
				const playMountIndex = step
					? play.mountFrame(mounted?.view ?? undefined, step, dt)
					: undefined;
				if (mounted?.view && !live && !ui.sheet && !document.hidden && ui.playing)
					mountElapsed += dt;
				delete host.dataset.mountLegs;
				delete host.dataset.mountLegSource;
				const actor = result ? prepareActor(a, p, mounted, result, source, paintedProject) : null;
				const legResult = actor?.legs;
				if (legResult) {
					const axial =
						experience.mountLegs === 'far' && (p.direction === 'north' || p.direction === 'south');
					host.dataset.mountLegIssue = legResult.issue ?? '';
					experience.mountLegIssue = legResult.issue
						? axial
							? t('worldStage.notice.legsAxial')
							: t('worldStage.notice.legsPose')
						: '';
					if (legResult.issue) {
						if (
							experience.mountLegs !== 'far' ||
							(p.direction !== 'north' && p.direction !== 'south')
						)
							mountIssue = t('worldStage.notice.legsUnavailable');
					} else host.dataset.mountLegs = legMode(p.clip);
					if (legResult.source) host.dataset.mountLegSource = legResult.source;
				}
				const loadings = new Set(result ? displayLoadingItems(result.loadingItems) : []);
				if ((velocity.x || velocity.y) && !hasMoved) hasMoved = true;
				// Missing artwork belongs in the stage notes. Escalate malformed data or input once a toast can show it.
				if (
					live &&
					hasMoved &&
					!ui.sheet &&
					p.notice?.kind === 'diagnostic' &&
					p.issueKey &&
					!reportedDiagnostics.has(p.issueKey) &&
					toast(p.notice.text, { tone: 'warning', report: true })
				)
					reportedDiagnostics.add(p.issueKey);
				if (img && result) {
					const frame = result.frame,
						point = s
							? s.project(play.position, options)
							: options.zoom
								? zoomPoint(anchor, options.zoom.anchor, options.zoom.value, options.zoom.offset)
								: anchor;
					const fit = bodyFrame ?? frame,
						scale = live ? actorScale : actorScale / worldFactor;
					const snap = (n: number) => Math.round(n * dpr) / dpr;
					const facings = visibleFacings,
						at = (d: DirectionName) =>
							point.x + (fittingPose ? 0 : (row?.offsets[row.facings.indexOf(d)] ?? 0));
					const origin = (d: DirectionName) => grounding?.facings.get(d),
						selectedOrigin = origin(
							(mounted?.view && mountDirection) || p.direction || shownDirection
						);
					const { x, y } = drawPosition(
						{ x: frame.x + (selectedOrigin?.x ?? 0), y: frame.y + (selectedOrigin?.y ?? 0) },
						{ x: at(stageDirection), y: point.y },
						scale
					);
					// A jump lifts the drawn actor (and its mount) off the floor point; the pivot never moves.
					// One standing height for the whole flight, so turning or attacking in the air never changes the lift.
					const standing =
						(bodyBounds?.facings.get(shownDirection)?.standingHeight ?? fit.h) * scale;
					const altitude = step?.altitude ?? 0;
					// How high the player is, and how much of that the drawing still needs: a flying mount's own view already
					// stands above its ground (characterMount.ts), so only taking off, landing and jumping move it.
					const rise = live ? actions.jump.height * standing + altitude * scale : 0;
					const lift = live ? snap(rise - (mounted?.view?.lift ?? 0) * scale) : 0;
					actorAt = live
						? { x: point.x, y: point.y - rise - standing / 2, r: Math.max(12, standing / 5) }
						: null;
					picks =
						live || fittingPose
							? []
							: facings.map((direction) => {
									const box =
										mountedReach.get(direction) ?? facingReach.get(direction) ?? reach ?? fit;
									const pivot = {
										x: frame.x + (origin(direction)?.x ?? 0),
										y: frame.y + (origin(direction)?.y ?? 0)
									};
									const drawn = drawPosition(pivot, { x: at(direction), y: point.y }, scale);
									const left = drawn.x + (pivot.x - box.x) * scale;
									const top = drawn.y + (pivot.y - box.y) * scale;
									return {
										direction,
										...zoomBox(
											{
												l: left,
												r: left + box.w * scale,
												t: top,
												b: top + box.h * scale
											},
											zoom.anchor,
											zoom.value,
											zoom.offset
										)
									};
								});
					updateHover();
					const others = facings
						.filter((direction) => direction !== stageDirection)
						.map((direction) => {
							const entry = companion(a, direction, shownCell);
							if (entry.result.notice && !(live && entry.result.notice.kind === 'hidden-items'))
								notes.push(
									displayPresentationNotice(
										entry.result.notice,
										view.project?.manifest.rig.animations
									)
								);
							for (const text of displayLoadingItems(entry.result.loadingItems)) loadings.add(text);
							const ground = origin(direction);
							const actor = entry.canvas
								? prepareActor(
										a,
										entry.presentation,
										mountedPresentation(direction, entry.presentation),
										entry.result,
										entry.canvas
									)
								: null;
							if (actor?.mounted && !actor.mounted.view)
								notes.push(displayMountIssue(actor.mounted.failure, actor.mounted.direction));
							if (
								actor?.legs?.issue &&
								!(
									experience.mountLegs === 'far' &&
									(direction === 'north' || direction === 'south')
								)
							) {
								mountIssue = t('worldStage.notice.legsUnavailable');
								experience.mountLegIssue = t('worldStage.notice.legsPose');
							}
							return {
								direction,
								entry,
								actor,
								ground,
								...drawPosition(
									{
										x: entry.result.frame.x + (ground?.x ?? 0),
										y: entry.result.frame.y + (ground?.y ?? 0)
									},
									{ x: at(direction), y: point.y },
									scale
								)
							};
						});
					// A mounted rider leaves the floor, so Preview's floor reflection would be wrong.
					const floorProjection = s?.projection(options);
					const reflected = jumpReflection(rise / standing, REFLECTION.fadeHeight);
					if (
						REFLECTION.enabled &&
						REFLECTION[experience.mode] &&
						!mounted?.view &&
						reflected > 0
					) {
						const reflect = (
							image: typeof img,
							frame: typeof result.frame,
							ground: typeof selectedOrigin,
							left: number,
							top: number
						) => {
							const groundRow = frame.y + (ground?.y ?? 0);
							// Styled by the real floor row, below a lifted actor's feet.
							const style = reflectionStyle(
								top + lift + groundRow * scale,
								floorProjection?.horizon ?? backdrop.eye,
								floorProjection?.focal ?? backdrop.scale * art.focal
							);
							drawReflection(
								g,
								reflectionCanvas(image, groundRow, ground?.standingHeight ?? fit.h),
								{ x: left, y: top, scale, groundRow, lift },
								{ ...style, opacity: style.opacity * reflected }
							);
						};
						for (const other of others) {
							const image = other.entry.result.image;
							if (image) reflect(image, other.entry.result.frame, other.ground, other.x, other.y);
						}
						reflect(img, frame, selectedOrigin, x, y - lift);
					}
					// A lineup marks its selected facing with a thin accent ring on the floor, anchored to the feet so it
					// never moves with the walk or collides with tall gear; the sprite is drawn over its back half. A circle
					// on the world floor looks as flat as the floor is foreshortened there: rows below the horizon over focal.
					if (row && facings.length > 1)
						for (const [d, alpha] of [
							[shownDirection, 0.85],
							[hovered, 0.3]
						] as const) {
							if (!d || !facings.includes(d) || (alpha < 0.5 && d === shownDirection)) continue;
							const ringZoom = inspecting ? magnification : 1;
							const { rx, ry, rise, stroke } = floorRing(
								fit.w,
								origin(d)?.standingHeight ?? 0,
								scale,
								ringZoom,
								point.y - backdrop.eye,
								backdrop.scale * art.focal,
								dpr
							);
							g.save();
							g.globalAlpha = alpha;
							g.strokeStyle = accent;
							g.lineWidth = stroke;
							g.beginPath();
							const center = inspecting
								? drawPosition({ x: 0, y: 0 }, { x: at(d), y: point.y - rise }, 1)
								: { x: snap(at(d)), y: snap(point.y) - rise };
							g.ellipse(center.x, center.y, rx, ry, 0, 0, Math.PI * 2);
							g.stroke();
							g.restore();
						}
					// A quiet floor cue: where a click sends the character.
					if (live && s && destination) {
						const target = s.project(destination, options);
						g.save();
						g.globalAlpha = 0.6;
						g.strokeStyle = accent;
						g.lineWidth = 1.5;
						g.beginPath();
						g.ellipse(snap(target.x), snap(target.y), 9, 3.5, 0, 0, Math.PI * 2);
						g.stroke();
						g.restore();
					}
					for (const other of others)
						if (other.actor) drawActor(other.actor, other.x, other.y, scale);
					const mountIndex = actor ? drawActor(actor, x, y - lift, scale, playMountIndex) : null;
					// The hero drawn from its own composition can name the item under a click (selectAt).
					if (
						!live &&
						!ui.sheet &&
						(!fitting || fittingPose) &&
						!tryOnView &&
						!paintedOriginal &&
						!mounted?.view &&
						result.composition &&
						p.clip &&
						p.direction
					) {
						const outfit = fittingPose ? result.composition.items : shownItems;
						heroHit = {
							zoom,
							x,
							y,
							scale,
							result,
							clip: p.clip,
							direction: p.direction,
							sequence: p.sequence,
							available: a,
							outfit
						};
						// Selection survives playback, but never another outfit, pose, or project revision.
						const changed =
							!previous ||
							previous.available !== a ||
							previous.outfit !== outfit ||
							previous.clip !== p.clip ||
							previous.direction !== p.direction ||
							previous.sequence !== p.sequence ||
							previous.result.composition?.stowed !== result.composition.stowed;
						if (changed) discardTargets();
						if (
							pointer &&
							finePointer &&
							(changed ||
								previous.x !== x ||
								previous.y !== y ||
								previous.scale !== scale ||
								previous.zoom.value !== zoom.value ||
								previous.zoom.offset.x !== zoom.offset.x ||
								previous.zoom.offset.y !== zoom.offset.y ||
								previous.zoom.anchor.x !== zoom.anchor.x ||
								previous.zoom.anchor.y !== zoom.anchor.y)
						)
							updateItemHover();
						const pointing = pressedItem ?? hoveredItem;
						const slot = gearFeedback.active
							? gearFeedback.target(now, doc.id, outfit, changed, pointing?.slot)
							: pointing?.slot;
						if (slot && !place.panelOnly && !experience.creation && !mark) {
							const id = outfit[slot];
							const box = heroTargets(heroHit).bounds(result.composition, slot, id);
							if (box) {
								markItem(box, x + frame.x * scale, y + frame.y * scale, scale, zoom, dpr);
								gearMark = id ?? 'slot:' + slot;
							}
						}
					}
					// Both item creators use the same slot target. Name it once, even on art without landmarks.
					const marked: DirectionName[] = [];
					if (mark && slotRoom && view.project && p.clip) {
						const { manifest } = view.project;
						// Only the artwork zooms. Project the targets into the same CSS pixels as the controls.
						g.setTransform(dpr, 0, 0, dpr, 0, 0);
						const area = { ...slotRoom, camera: zoom };
						const figures = [
							{ direction: stageDirection, x, y: y - lift, frame, riding: !!mounted?.view },
							...others.map((other) => ({
								direction: other.direction,
								x: other.x,
								y: other.y,
								frame: other.entry.result.frame,
								riding: !!other.actor?.mounted?.view
							}))
						];
						for (const figure of figures) {
							const box =
								!figure.riding &&
								slotBracket(
									manifest,
									mark.slot,
									p.clip,
									figure.direction,
									drawnCell(p.sequence, cell).cell
								);
							const ox = figure.x + (figure.frame.x - manifest.rig.pivot.x) * scale;
							const oy = figure.y + (figure.frame.y - manifest.rig.pivot.y) * scale;
							if (figure.direction === stageDirection && !figure.riding && labelSize) {
								const top =
									point.y - Math.max(standing, (shownReach.get(stageDirection)?.y ?? 0) * scale);
								const position = slotLabelPosition(
									{
										...area,
										obstacles: [
											...area.obstacles,
											...picks.filter((pick) => pick.direction !== stageDirection)
										]
									},
									{
										x: box ? ox + box.labelCenter * scale : at(stageDirection),
										y: box ? Math.min(top, oy + box.labelTop * scale) : top
									},
									standing,
									labelSize
								);
								if (position) labelTranslation = `${position.x}px ${position.y}px`;
							}
							if (!box) continue;
							drawSlotBracket(
								g,
								area,
								{
									l: ox + box.x0 * scale,
									t: oy + box.y0 * scale,
									r: ox + box.x1 * scale,
									b: oy + box.y1 * scale
								},
								dpr,
								{ accent, onAccent }
							);
							marked.push(figure.direction);
						}
					}
					host.dataset.slotMark = mark ? marked.join(' ') : '';
					host.dataset.mountedLineup = facings
						.filter((direction) =>
							direction === stageDirection
								? mountIndex !== null
								: others.some(
										(other) =>
											other.entry.presentation.direction === direction && other.actor?.mounted?.view
									)
						)
						.join(' ');
					if (mounted?.view && mountIndex !== null) {
						host.dataset.mountContact = mounted.contact.source;
						host.dataset.mount = `character ${mounted.view.direction} ${mountIndex}`;
						host.dataset.mountClip = mounted.view.clip ?? '';
					} else {
						delete host.dataset.mount;
						delete host.dataset.mountClip;
						delete host.dataset.mountContact;
					}
					host.dataset.position = `${play.position.x.toFixed(2)},${play.position.y.toFixed(2)}`;
					host.dataset.camera = `${play.camera.x.toFixed(2)},${play.camera.y.toFixed(2)}`;
					host.dataset.presentation = p.kind;
					host.dataset.facing = p.direction ?? '';
					host.dataset.clip = p.clip ?? '';
					host.dataset.jump = live ? actions.jump.height.toFixed(3) : '';
					host.dataset.altitude = live ? altitude.toFixed(1) : '';
					host.dataset.attacker =
						live && actions.attack ? (step?.mountMotion.attack ? 'mount' : 'rider') : '';
					host.dataset.sprint = sprinting ? 'true' : '';
					host.dataset.cell = live || fittingPose ? String(cell) : '';
					// Where the live actor stands and how high its reach goes on screen, for framing checks.
					host.dataset.feetY = live ? point.y.toFixed(1) : '';
					// The gear's top as drawn now: the reach above the feet without the jump allowance, raised as it flies or jumps.
					host.dataset.reachTop = live ? (point.y - rise - gearAbove * scale).toFixed(1) : '';
					host.dataset.destination = destination
						? `${destination.x.toFixed(2)},${destination.y.toFixed(2)}`
						: '';
					host.dataset.lineup = facings.join(' ');
				}
				note = [...new Set(notes)].join('\n'); // each facing of the lineup can report the same thing
				loadingNote = [...loadings].join(' · ');
				notesFor = `${doc.id} ${experience.mode}`;
			}
			if (!picks.length) updateHover();
			if (gearMark !== markedGear) {
				markedGear = gearMark;
				if (gearMark) host.dataset.gearMark = gearMark;
				else delete host.dataset.gearMark;
			}
			if (!heroHit && gearFeedback.active) gearFeedback.clear();
			// No hero to point at this frame (play, a mount, a fitting): drop a mouse's item frame and pointer cursor.
			if (!heroHit && previous) {
				discardTargets();
				if (hoveredItem) updateItemHover();
			}
			slotTranslation = labelTranslation;
			paint.commit();
			raf = requestAnimationFrame(animate);
		};
		$effect(() => {
			if (unifiedEditorLaunch.intent || ui.drawing) return;
			last = performance.now();
			raf = requestAnimationFrame(animate);
			return () => cancelAnimationFrame(raf);
		});
		return () => {
			disposed = true;
			gearFeedback.clear();
			experience.mountLegIssue = '';
			experience.sceneCamera = null;
			experience.play = null;
			canvas.removeEventListener('contextrestored', restored);
			ground?.destroy();
			document.removeEventListener('pointerdown', secondaryDown, true);
			document.removeEventListener('pointerup', secondaryUp, true);
			document.removeEventListener('pointercancel', secondaryUp, true);
			document.removeEventListener('click', compatibilityClick, true);
		};
	});
</script>

<svelte:window
	onkeyup={keyup}
	onkeydown={elsewhereKey}
	onblur={stop}
	onresize={stop}
	onpointerdowncapture={pressOutside}
	onpointerupcapture={pressEnded}
	onpointercancelcapture={pressEnded}
	onmousedowncapture={otherButton}
	oncontextmenucapture={contextMenu}
	onkeydowncapture={heldElsewhere}
/>
<svelte:document onvisibilitychange={stop} />
<!-- A focused game surface owns directional input; controls remain native outside it. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	class="world-stage bu-focus"
	{@attach (node) => {
		void stageBounds;
		const mode = experience.mode;
		const enabled = !ui.sheet;
		return sceneZoom(node, {
			get zoom() {
				return sharedZoom('studio', previewFit);
			},
			get stored() {
				return experience.sceneZoom;
			},
			get enabled() {
				return enabled && experience.mode === mode;
			},
			onpinch: () => {
				pad = null;
				steer(IDLE);
				pendingTap = null;
				pressedItem = null;
				endTurn();
				secondaryTouches.clear();
			},
			onchange: (scale) => {
				experience.sceneZoom = scale;
			},
			modifiedWheel: 'zoom'
		});
	}}
	id="world-stage"
	bind:this={host}
	role="application"
	tabindex="0"
	aria-label={experience.screen === 'creation'
		? creationPose
		: experience.mode === 'preview'
			? t(
					fitting && 'project' in fitting
						? 'itemDrafts.fittingStage'
						: rides
							? 'worldStage.characterPreviewWASDOrArrowsChangeFacing'
							: 'worldStage.characterPreviewOnFoot'
				)
			: experience.mode === 'side'
				? t('liveViews.stageSide')
				: t('liveViews.stageTopDown')}
	onkeydown={key}
	onfocusout={(e) => {
		if (handoff) return;
		// Focus moving to a control, sheet, menu or dialog leaves the held movement keys walking (elsewhereKey).
		if (experience.mode === 'preview' || typing(e.relatedTarget)) keys.clear();
		releaseKeyActions();
	}}
	onpointerdown={down}
	oncontextmenu={openActorMenu}
	onpointermove={drag}
	onpointerup={up}
	onpointercancel={up}
	onpointerleave={clearHover}
	onlostpointercapture={up}
	ondragstart={(e) => e.preventDefault()}
	class:live={experience.mode !== 'preview'}
>
	<div class="world-input" aria-hidden="true"></div>
	<canvas class="world-sky" bind:this={sky} aria-hidden="true"></canvas>
	<canvas class="world-ground" bind:this={floor} aria-hidden="true"></canvas>
	<canvas class="world-actors" bind:this={canvas} aria-hidden="true"></canvas>
	{#if slotTarget && !place.panelOnly && experience.mode === 'preview'}
		<span
			bind:this={slotLabel}
			class="slot-label bu-floating bu-small"
			aria-hidden="true"
			style:translate={slotTranslation}
			style:visibility={slotTranslation ? 'visible' : 'hidden'}>{slotTarget.label}</span
		>
	{/if}
	{#if doc.loading}<StageLoading
			area={{ ...place.stage, b: place.playbackTop }}
			recover={false}
		/>{/if}
</div>
<!-- One stack of toasts (StageToasts). Live views keep it clear of the live controls; Preview keeps it above
     the playback bar, whose top is --playback-top. -->
<div
	class={['world-notes', { 'live-world-notes': liveView, 'top-hint': topHint }]}
	style:bottom={!liveView && experience.playbackHeight
		? 'max(calc(var(--stage-bottom) + 16px), calc(100% - var(--playback-top) + 8px))'
		: undefined}
	style:--live-notes-clearance={liveView && notesAboveControls
		? `${touchInput ? touchControlsHeight + 20 : 68}px`
		: undefined}
	style:max-width={liveView ? `${Math.min(420, noteWidth)}px` : undefined}
>
	<!-- Each character and view starts afresh: its messages show again. -->
	{#key session}<StageToasts {messages} />{/key}
</div>
<JoystickView
	class="world-stick"
	snapshot={stick}
	size={padSize}
	axis={experience.mode === 'side' ? 'x' : 'xy'}
	lift={experience.mode === 'side' ? liftLane(joystickTravel(padSize)).enter : 0}
>
	{#snippet marker()}<ArrowBigUp aria-hidden="true" />{/snippet}
</JoystickView>
{#if experience.mode !== 'preview' && view.project && !ui.sheet}{#key interruptions}
		<GameControls
			touch={touchInput}
			side={experience.mode === 'side'}
			{held}
			mounted={experience.mountShown}
			mountable={rides}
			mountAttacks={!!carrier?.mountAttacks}
			flying={canFly ? flying : null}
			sprinting={sprintOn}
			{stowable}
			stowed={experience.stowed}
			scale={clusterScale}
			onattack={attackButton}
			onattackrelease={() => actions.release('button')}
			onstick={attackStick}
			onjump={() => jump('button')}
			onjumprelease={() => releaseJump('button')}
			onfly={() => {
				if (toggleFlight()) playAudioCue('press');
			}}
			onsprint={() => {
				sprintOn = !sprintOn;
				playAudioCue('press');
			}}
			onmount={() => {
				if (toggleMount()) playAudioCue('press');
			}}
			onstow={() => {
				setStowed(!experience.stowed);
				playAudioCue('press');
			}}
		/>{/key}
{/if}

<style>
	.slot-label {
		position: fixed;
		inset: 0 auto auto 0;
		z-index: 2;
		width: max-content;
		white-space: nowrap;
		padding: 2px var(--bu-space-2);
		pointer-events: none;
	}
	/* The stage ends at the panel's top edge. Growing this overlay upward leaves both boxes in place. */
	.world-notes.live-world-notes {
		position: absolute;
		left: var(--edge);
		bottom: clamp(8px, calc(100% - 64px), var(--live-notes-clearance, 16px));
	}
	.world-notes.top-hint {
		top: 8px;
		bottom: auto;
	}
	:global(.world-stage.turning) .world-input {
		cursor: var(--bu-cursor-grabbing);
	}
	/* A held right button aims at the cursor. */
	:global(.world-stage.live.aiming) .world-input {
		cursor: var(--bu-cursor-aim);
	}
</style>
