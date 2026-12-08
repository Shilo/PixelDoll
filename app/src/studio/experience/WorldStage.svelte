<script lang="ts">
	import { t, type WhisperKey } from 'svelte-whisper';
	import { onMount, untrack } from 'svelte';
	import { displayNestedMessage } from '../../lib/i18n.ts';
	import { unifiedEditorLaunch } from '../unifiedEditorLaunch.svelte.ts';
	import { nextLiveHidden, type LiveHidden } from './liveHidden.ts';
	import LiveToasts from './LiveToasts.svelte';
	import { ui, doc, view, toast, stepPreviewFrame, activeStoredProject } from '../state.svelte.ts';
	import { projectBodyFitting } from '../../lib/frames/body-fitting.ts';
	import { experience, characters, sharedZoom, type WorldMode } from './state.svelte.ts';
	import type { Ground, RenderOptions } from './ground.ts';
	import { MOTION, WORLDS, worldArt } from './config.ts';
	import {
		REFLECTION,
		drawReflection,
		reflectionCanvas,
		reflectionStyle,
		floorFlatness
	} from './reflection.ts';
	import {
		EYE,
		heroRoom,
		type Layout,
		liveFeetY,
		liveFrame,
		liveRoom,
		placeWorld,
		ringRadius
	} from './geometry.ts';
	import { floorRing, RING_GAP, RING_STROKE } from './floorRing.ts';
	import { ArrowBigUp, LoaderCircle } from '../icons.ts';
	import StageLoading from './StageLoading.svelte';
	import { displayDirection, displayDirectionInSentence } from '../displayDirection.ts';
	import type { DirectionName, Item, Project } from '../../lib/store/manifest.ts';
	import {
		bakedFrame,
		composeCell,
		settleHands,
		unionFrame,
		type Frame
	} from '../../lib/compose/compose.ts';
	import { paintedFrame, reachFrame, actorScale, previewBounds, framePosition } from './bounds.ts';
	import { inspectionLineup, planLineup, slideLineup } from './lineup.ts';
	import {
		cameraFramePosition,
		sceneArtFits,
		sceneCamera,
		zoomBox,
		zoomCeiling,
		zoomPoint
	} from './zoom.ts';
	import { sceneZoom } from './sceneZoom.ts';
	import { frameRecorder } from './paint.ts';
	import {
		MOUNT_HEIGHT_REASON,
		mountSupportsFacing,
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
	import { currentLiveClips, currentLiveLayering } from './liveViews.ts';
	import { playAudioCue } from '../audio.svelte.ts';
	import { showMount } from '../mountPreview.ts';
	import { heldAttack, resolveAttack, type AttackFailure } from './attack.ts';
	import { roleFacing } from '../../lib/runtime/facing.js';
	import { LiveActions } from './liveActions.ts';
	import { airborne, JUMP, jumpReflection } from './jump.ts';
	import GameControls from './GameControls.svelte';
	import { displayMove } from '../displayMove.ts';
	import { mountPlacement } from './mountPlacement.ts';
	import { imageCanvas } from './imageCanvas.ts';
	// The floor ring: about a third of the body's width each way from the feet, flattened as the floor is there
	// (rows below the horizon over the world's focal length), and kept this far above the playback bar.
	const ringFlatness = (belowHorizon: number, worldScale: number, focal: number) =>
		floorFlatness(belowHorizon, worldScale * focal);
	import {
		buildPresentation,
		resolvePreview,
		resolveLive,
		roleCandidates,
		withDerivedClips,
		renderPresentation,
		liveActionFallback,
		actionGait,
		gaitCell,
		advancePlayback,
		livePlaybackDelta,
		RIDE_MOVE,
		RIDING_STATE,
		type Presentation
	} from './presentation.ts';
	import { displayLoadingItems, displayPresentationNotice } from './displayPresentation.ts';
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
		integrateMovement,
		attackTravelScale,
		travelSpeed,
		travelDelta,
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
		place: Layout;
		inputLayout: Layout;
		panelFit?: { open: Layout; closed: Layout };
		panelProgress: number | null;
		onframe?: () => void;
		stageRoom: number;
		onmode: (mode: WorldMode) => void;
		oncharacteractions: (source: HTMLElement, at: DOMRect) => void;
	} = $props();
	const previewItems = $derived(emptySlot ? { ...view.items, [emptySlot]: null } : view.items);
	let note = $state('');
	let liveHidden = $state.raw<LiveHidden>(null);
	let host: HTMLDivElement,
		canvas: HTMLCanvasElement,
		floor: HTMLCanvasElement,
		sky: HTMLCanvasElement;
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
	// Attack and jump timing, stepped by the scene (liveActions.ts).
	const actions = new LiveActions();
	// The last input that pressed the stage: touch shows thumb buttons, a mouse the icon bar.
	let touchInput = $state(matchMedia('(pointer: coarse)').matches);
	// Share the bottom edge with the live controls when there is room for readable text beside them.
	const noteRoom = $derived(stageRoom - (touchInput ? 204 : 196));
	const notesAboveControls = $derived(noteRoom < 80);
	const liveView = $derived(experience.mode !== 'preview');
	const touchControlsHeight =
		MOTION.actions.stick.base + MOTION.actions.gap + MOTION.actions.buttons.jump.size;
	// Mouse travel: a left press sets a floor destination; while right is held the cursor only aims.
	let destination: Vector | null = null,
		mouse = { left: false, right: false },
		cursor: { x: number; y: number } | null = null,
		// Whether a mouse press began on the live stage; captured moves after it was let go steer nothing.
		mouseOwned = false,
		// A right press on the stage claims the one menu it opens: on press (macOS, Linux) or on release (Windows).
		menuClaim: 'none' | 'held' | 'released' = 'none',
		menuUsed = false;
	// Where the actor is on screen, for aiming at the cursor and clicking on it to stop.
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
	const mountVisible = $derived(experience.testMount);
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
	const previewMount = $derived.by(() => {
		if (experience.mode !== 'preview' || !availability) return null;
		return mountedPresentation(
			ui.dir,
			resolvePreview(availability, { clip: ui.anim, direction: ui.dir })
		);
	});
	const mountBounds = $derived.by(() => {
		if (!previewMount?.view || !bodyFrame || !availability) return null;
		return unionFrame(
			(lineupDirections.length ? lineupDirections : [ui.dir]).flatMap((direction) => {
				const mounted = mountedPresentation(
					direction,
					resolvePreview(availability, { clip: ui.anim, direction })
				);
				return mounted?.view
					? [mountedFrame(bodyFrame, mounted.ground, mounted.view, mounted.contact)]
					: [];
			})
		);
	});
	const fitFrame = $derived(mountBounds ?? bodyFrame);
	let mountIssue = $state('');
	function displayMountIssue(failure: Extract<MountViewResult, { ok: false }>, direction: string) {
		if (failure.missingView) {
			const facing = directionInfo(direction);
			return t('worldStage.notice.mountViewMissing', {
				direction: facing ? displayDirection(facing.id) : direction
			});
		}
		return failure.reason === MOUNT_HEIGHT_REASON
			? t('worldStage.notice.mountHeight')
			: failure.reason;
	}
	function mountedPresentation(direction: DirectionName | null, p: Presentation) {
		const project = view.project;
		if (!mountVisible || !project) return null;
		return mountPlacement(project, direction, p, grounding);
	}
	// How far any of the character's gear can reach: Preview's lineup sizes and spaces its facings by it.
	const reach = $derived.by(() => {
		void doc.rev;
		const p = view.project;
		if (mountedReach.size) return unionFrame([...mountedReach.values()]);
		return grounding?.reach ?? (p ? reachFrame(p) : null);
	});
	// How far the live actor can reach in any facing it may turn to: every wardrobe item standing, and riding when the
	// mount shows (its rider raised by the mount), so neither facing, outfit nor mounting reframes the scene mid-play.
	const liveEnvelope = $derived.by(() => {
		void doc.rev;
		const p = view.project;
		if (experience.mode === 'preview' || !p) return null;
		const frames = [grounding?.reach ?? reachFrame(p)];
		// A tried-on look reaches like a kept one would.
		if (tryOnLook)
			frames.push(paintedFrame(tryOnLook.project, { [tryOnLook.slot]: tryOnLook.candidate.id }));
		// Each mounted pose sits the rider on its own contact: the shown clip and the Attack and Jump it may play.
		if (!mountVisible || !availability) return unionFrame(frames);
		const mountFacings = availability.directions.filter(mountSupportsFacing);
		const clips = [
			...new Set([
				riderPose,
				RIDE_MOVE,
				RIDING_STATE,
				...roles.idle,
				...roles.walk,
				...roles.attack,
				...roles.attackUp,
				...roles.attackDown,
				...roles.jump
			])
		].filter((clip): clip is string => !!clip && availability?.animations.has(clip) === true);
		if (mountVisible && availability) {
			for (const direction of availability.directions) {
				for (const clip of clips) {
					if (!availability.animations.get(clip)?.has(direction)) continue;
					const rider = resolvePreview(availability, { clip, direction });
					const frame = rider.direction && facingReach.get(rider.direction);
					if (!frame) continue;
					for (const facing of mountFacings) {
						const mounted = mountedPresentation(facing, rider);
						if (mounted?.view)
							frames.push(
								mountedFrame(
									frame,
									mounted.ground,
									mounted.view,
									mounted.contact,
									mounted.riderGround
								)
							);
					}
				}
			}
		}
		return unionFrame(frames);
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
						? paintedFrame(project, view.items, direction)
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
		for (const direction of lineupDirections.length ? lineupDirections : [ui.dir]) {
			const rider = resolvePreview(availability, { clip: ui.anim, direction });
			const mounted = mountedPresentation(direction, rider);
			const frame = rider.direction && facingReach.get(rider.direction);
			if (mounted?.view && frame)
				bounds.set(
					direction,
					mountedFrame(frame, mounted.ground, mounted.view, mounted.contact, mounted.riderGround)
				);
		}
		return bounds;
	});
	// Facings that can stand beside the selected one: they play the same move the same way (all animated, or all
	// still), so the lineup never shows a stand-in. A selected facing that itself falls back stands alone.
	const lineupDirections = $derived.by(() => {
		const a = availability;
		if (!a) return [];
		const selected = resolvePreview(a, { clip: ui.anim, direction: ui.dir });
		if (selected.direction !== ui.dir || selected.kind === 'unavailable') return [];
		return a.directions.filter((direction) => {
			const p = resolvePreview(a, { clip: ui.anim, direction });
			return p.direction === direction && p.kind === selected.kind && p.clip === selected.clip;
		});
	});
	function previewLineup(place: Layout, body: Frame, dpr: number, room = heroRoom(place)) {
		return planLineup({
			available: lineupDirections,
			selected: ui.dir,
			body,
			reach: reach ?? body,
			room,
			width: place.stage.r - place.stage.l,
			dpr
		});
	}
	const panelRows = $derived(
		panelFit && fitFrame && experience.mode === 'preview'
			? {
					open: previewLineup(panelFit.open, fitFrame, ui.dpr),
					closed: previewLineup(panelFit.closed, fitFrame, ui.dpr)
				}
			: null
	);
	const keys = new Set<string>();
	let position: Vector = { x: 0, y: 0 },
		camera: Vector = { x: 0, y: 0 },
		previous: Presentation | undefined;
	let hasMoved = false;
	// Preview's latest fit, so input reads the shared zoom as it is now rather than as the last frame drew it.
	let previewFit = 0;
	let clock: ReturnType<typeof advancePlayback> | undefined;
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
		release();
		letGo();
		actions.reset();
		actorAt = null;
		position = { x: 0, y: 0 };
		camera = { x: 0, y: 0 };
		previous = undefined;
		clock = undefined;
		reportedDiagnostics.clear();
		attackNote = '';
		reportedFailure = '';
		note = '';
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
		const moves = view.project?.manifest.rig.animations ?? [];
		return failure.kind === 'no-attack'
			? t('liveViews.noAttack')
			: t('liveViews.noAttackDirection', {
					move: displayMove(failure.move, moves),
					direction: failure.direction ? displayDirectionInSentence(failure.direction) : ''
				});
	}
	// What the live stage reports now. Each message shows once per character and view, then fades (liveToasts.ts); messages
	// that come up together stack in this order.
	const messages = $derived.by(() => {
		if (!liveView) return [];
		const scene = rendererWarning === 'worldStage.sceneUnavailable';
		return [
			touchInput
				? t('liveViews.hintTouch')
				: experience.mode === 'side'
					? t('liveViews.hintSide')
					: t('liveViews.hintTopDown'),
			tryOnView && t('itemDrafts.tryingOnName', { name: tryOnView.name }),
			mountIssue,
			liveHidden &&
				t('worldStage.notice.hiddenItemsInMove', {
					count: liveHidden.items.length,
					move: displayMove(liveHidden.clip, view.project?.manifest.rig.animations ?? [])
				}),
			...note.split('\n'),
			loadingNote,
			attackNote,
			rendererWarning && !scene ? t(rendererWarning) : ''
		].filter((text): text is string => !!text);
	});
	// Failures are not stage notes: in the live views they show in the app's toast, once per character and view. A character
	// that failed to open already says so there, so its error does not replace that toast.
	$effect(() => {
		// After reset (above), which forgets the last failure for a new character or view.
		void doc.id;
		void experience.mode;
		const opening = liveView && !!doc.error;
		const failure = !liveView
			? ''
			: doc.error
				? displayNestedMessage(doc.error)
				: rendererWarning === 'worldStage.sceneUnavailable'
					? t(rendererWarning)
					: '';
		untrack(() => {
			if (!failure || failure === reportedFailure) return;
			reportedFailure = failure;
			if (!(opening && ui.toast && ui.toastTone === 'danger')) toast(failure, { tone: 'danger' });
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
		if (unifiedEditorLaunch.intent) untrack(stop);
		else if (ui.sheet) {
			// Held movement keys carry on under the sheet (elsewhereKey); presses and stick input end.
			release();
			letGo();
		}
	});
	function previewFacing() {
		if (
			experience.mode !== 'preview' ||
			(fitting && 'project' in fitting) ||
			!availability ||
			ui.sheet ||
			document.activeElement !== host
		)
			return;
		const direction = nearestDirection(availability.directions, keyboardVector(keys), ui.dir);
		if (direction) ui.dir = direction;
	}
	function keyup(e: KeyboardEvent) {
		const k = pressedKey(e);
		if (!k) return;
		keys.delete(k);
		(Object.hasOwn(ACTION_KEYS, k) ? ACTION_KEYS[k].release : undefined)?.(e);
		if (jumpKeys.delete(e.code)) {
			// The jump had this key: a focused button must not take its release as a click (Space).
			e.preventDefault();
			if (!jumpKeys.size) actions.releaseJump('key');
		}
		previewFacing();
	}
	/** E attacks where the character travels, or along its facing while it stands. */
	const keyAim = () => travel;
	const playing = () => experience.mode !== 'preview' && !ui.sheet;
	/** Up is free in Side-scroller, so W and Up jump there like Space; elsewhere they move. */
	const jumpKey = (k: string) =>
		experience.mode !== 'preview' &&
		(k === ' ' || (experience.mode === 'side' && (k === 'w' || k === 'arrowup')));
	/** Jumps now and on every landing while the source (a jump key, the Jump button, the Move stick's lift) is held. */
	function jump(source: 'key' | 'button' | 'stick') {
		if (!playing()) return;
		actions.holdJump(source);
		if (source !== 'key') playAudioCue('press');
	}
	/** The touch Move stick's every change. In Side-scroller, lifting its thumb into the lane above the rail jumps, and
	 *  holding it there jumps again on each landing, like the Jump button (joystick.ts JoystickLift). */
	function steer(next: JoystickSnapshot) {
		if (next.lifted !== liftJumping) {
			liftJumping = next.lifted;
			if (next.lifted) jump('stick');
			else actions.releaseJump('stick');
		}
		stick = next;
	}
	/** An attack along the travel or facing, repeating while the Attack button is held. */
	function attackButton() {
		if (!playing()) return;
		actions.hold('button', keyAim);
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
		if (!actions.holds('stick')) actions.hold('stick', () => stickAim);
		if (starting) playAudioCue('press');
	}
	/** F and the Mount action, in every view; the live views mount only on the floor. */
	function toggleMount() {
		if (ui.sheet || (experience.mode !== 'preview' && !actions.grounded)) return false;
		showMount(!experience.testMount);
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
		if (k === 'escape' && document.fullscreenElement) return;
		if (gameKey(e, k)) return;
		if (!e.repeat && ['1', '2', '3'].includes(k)) {
			e.preventDefault();
			onmode((['preview', 'topdown', 'side'] as const)[Number(k) - 1]);
		} else if (!e.repeat && (k === 'escape' || k === 'backspace')) {
			e.preventDefault();
			const popover = document.querySelector<HTMLElement>('[popover]:popover-open');
			if (popover) popover.hidePopover();
			else characters();
		} else if (!e.repeat && k === ' ' && experience.mode === 'preview') {
			e.preventDefault();
			if (!(fitting && 'project' in fitting)) ui.playing = !ui.playing;
		} else if ((k === ',' || k === '.') && experience.mode === 'preview') {
			e.preventDefault();
			if (!(fitting && 'project' in fitting)) stepPreviewFrame(k === '.' ? 1 : -1);
		}
	}
	type ActionKey = {
		/** Preview has this key too; the rest act only in the live views. */
		preview?: true;
		press(e: KeyboardEvent): void;
		release?(e: KeyboardEvent): void;
	};
	/** The game's keys beyond movement (MOVEMENT_KEYS) and jumps (jumpKey), each described once. The stage, focused
	 *  controls (elsewhereKey, heldElsewhere) and key releases all read it, so a new game key goes here only. */
	const ACTION_KEYS: Record<string, ActionKey> = {
		shift: { press: (e) => shifts.add(e.code), release: (e) => shifts.delete(e.code) },
		e: {
			press(e) {
				e.preventDefault();
				if (!e.repeat) actions.hold('key', keyAim);
			},
			release: () => actions.release('key')
		},
		f: {
			preview: true,
			press(e) {
				e.preventDefault();
				if (!e.repeat) toggleMount();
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
	} | null = null;
	type PointerLocation = { clientX: number; clientY: number };
	const hits = (e: PointerLocation, box: HitBox) =>
		e.clientX >= box.l && e.clientX <= box.r && e.clientY >= box.t && e.clientY <= box.b;
	const picked = (e: PointerLocation) =>
		experience.mode === 'preview' && !ui.sheet
			? picks.find((p) => p.direction !== ui.dir && hits(e, p))?.direction
			: undefined;
	// Only Preview offers the character menu; in the live views a right press always attacks.
	function openActorMenu(e: MouseEvent) {
		if (e.defaultPrevented || e.button !== 2 || ui.sheet || doc.loading) return;
		if (experience.mode !== 'preview' || !picks.some((p) => hits(e, p))) return;
		e.preventDefault();
		oncharacteractions(host, new DOMRect(e.clientX, e.clientY, 1, 1));
	}
	function down(e: PointerEvent) {
		const live = experience.mode !== 'preview';
		if (ui.sheet || (e.button !== 0 && !(live && e.pointerType === 'mouse' && e.button === 2)))
			return;
		host.focus({ preventScroll: true });
		touchInput = e.pointerType !== 'mouse';
		const direction = fitting && 'project' in fitting ? undefined : picked(e);
		if (experience.mode === 'preview' && e.pointerType === 'touch') {
			pendingTap = e.isPrimary
				? { pointerId: e.pointerId, x: e.clientX, y: e.clientY, direction }
				: null;
			return;
		}
		if (direction) ui.dir = direction;
		if (!live) return;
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
	/** The floor point under the cursor; a press on the character itself stops mouse travel. */
	function setDestination(e: { clientX: number; clientY: number }) {
		const near = actorAt && Math.hypot(e.clientX - actorAt.x, e.clientY - actorAt.y) <= actorAt.r;
		const point =
			!near && scene && sceneOptions
				? scene.unproject({ x: e.clientX, y: e.clientY }, sceneOptions, position.y)
				: null;
		// A point the character already stands on is no destination, so a held press at its feet never jitters there.
		destination =
			point &&
			Math.hypot(point.x - position.x, experience.mode === 'side' ? 0 : point.y - position.y) >
				MOTION.arrival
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
				? scene.unproject(cursor, sceneOptions, position.y)
				: null;
		return floor ? { x: floor.x - position.x, y: floor.y - position.y } : { x: dx, y: dy };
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
				actions.hold('mouse', mouseAim);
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
	let pointer: { clientX: number; clientY: number } | undefined;
	function updateHover() {
		hovered = pointer ? picked(pointer) : undefined;
		host.classList.toggle('pick', !!hovered);
	}
	function clearHover() {
		pointer = undefined;
		hovered = undefined;
		host?.classList.remove('pick');
	}
	function drag(e: PointerEvent) {
		if (
			pendingTap?.pointerId === e.pointerId &&
			Math.hypot(e.clientX - pendingTap.x, e.clientY - pendingTap.y) > 8
		)
			pendingTap = null;
		pointer = { clientX: e.clientX, clientY: e.clientY };
		updateHover();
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
		if (pendingTap?.pointerId === e.pointerId) {
			const tap = pendingTap;
			pendingTap = null;
			if (
				e.type === 'pointerup' &&
				Math.hypot(e.clientX - tap.x, e.clientY - tap.y) <= 8 &&
				tap.direction &&
				!(fitting && 'project' in fitting) &&
				picked(e) === tap.direction
			)
				ui.dir = tap.direction;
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
	// keyboard, or can keep a key release from the page, ends the walk: a field, another key, another mouse button (a
	// native menu, autoscroll), a touch or pen press (a long press).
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
		const plain = e.pointerType === 'mouse' && e.button === 0 && !typing(e.target);
		if (!keys.size) clicking = plain ? e.target : null;
		else if (plain) handoff = true;
		else keys.clear();
	}
	/** Suppress the browser menu for claimed attacks. A menu opened any other way ends a keyboard walk. */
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
		endWalk();
	}
	function endWalk() {
		cancelAnimationFrame(handback);
		handoff = false;
		keys.clear();
	}
	/** A second mouse button pressed while the first is down sends no pointerdown of its own. */
	function otherButton(e: MouseEvent) {
		if (e.button !== 0 && keys.size && e.target instanceof Node && !host?.contains(e.target))
			endWalk();
	}
	function pressEnded() {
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
	 *  button. A field keeps every key, and a tab list, menu or other arrow group reached with the keyboard keeps
	 *  its arrows. Controls that handle a key themselves prevent its default first, so this listens in the bubbling
	 *  phase. */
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
			(k.startsWith('arrow') && e.target instanceof Element && e.target.closest(ARROW_GROUPS))
		)
			return;
		gameKey(e, k);
	}
	/** Keys pressed while a click holds focus. Movement keys, held or new, are the stage's and never reach the clicked
	 *  control (an arrow would move its tab or scroll its list). Any other key is the keyboard used on the interface. */
	function heldElsewhere(e: KeyboardEvent) {
		const k = pressedKey(e);
		if (!k || e.target === host) return;
		const modified = e.ctrlKey || e.metaKey || e.altKey;
		if (!handoff) {
			if (!clicked || e.target !== clicked || experience.mode === 'preview') return;
			if (MOVEMENT_KEYS.has(k) && !modified && !e.isComposing) {
				// Before the clicked control (a tab list's arrows) or Studio's arrow groups act on it.
				e.stopImmediatePropagation();
				gameKey(e, k);
			} else if (
				modified ||
				(k.length === 1 && !isGameKey(k)) ||
				['tab', 'enter', 'escape', 'contextmenu'].includes(k)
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
		// One cached canvas per companion facing; recomposed only when its frame, outfit or project changes.
		const companions = new Map<
			DirectionName,
			{
				key: string;
				availability: unknown;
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
			const p = resolvePreview(a, { clip: ui.anim, direction }),
				cell = p.kind === 'animation' ? playing : p.cell,
				key = JSON.stringify([p.kind, p.clip, cell, previewItems, doc.rev]);
			const cached = companions.get(direction);
			if (cached?.key === key && cached.availability === a) return cached;
			const result = renderPresentation(a, previewItems, p, cell),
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
				canvas: image ? canvas : null,
				result,
				presentation: p
			};
			companions.set(direction, entry);
			return entry;
		};
		// The theme's accent for the lineup ring, read when the page's applied theme changes.
		let accent = '',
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
			return { mounted, source: legs ? mountCanvas(legs.image) : source, legs };
		};
		let paintedFitting: typeof fitting;
		let paintedProject: Project | undefined;
		const drawActor = (
			actor: ReturnType<typeof prepareActor>,
			left: number,
			top: number,
			scale: number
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
			const index = sampleMountFrame(mounted.view, mountElapsed);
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
		let layeredAttack: typeof actions.attack;
		let attackLower:
			| {
					pose: Presentation;
					/** The walking facing; the legs follow its clock while it lasts. */
					travel: Presentation['direction'];
					backward: boolean;
					/** The whole body walks (an attack made from the walk), with no attack layered above. */
					whole: boolean;
					cell: number;
					waist: number;
			  }
			| undefined;
		let attackLayerFallback = 'no-action';
		const animate = (now: number) => {
			// Sample the rail before drawing so the actor and backdrop use this frame's stage bounds.
			onframe?.();
			const dt = Math.min(50, now - last);
			last = now;
			picks = [];
			const a = tryOnView?.availability ?? availability,
				shownItems = tryOnView?.items ?? previewItems,
				dpr = devicePixelRatio || 1;
			const width = innerWidth,
				height = innerHeight;
			if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
				canvas.width = Math.round(width * dpr);
				canvas.height = Math.round(height * dpr);
				renderKey = '';
				paint.invalidate();
			}
			if (accentTheme !== document.documentElement.dataset.theme) {
				accentTheme = document.documentElement.dataset.theme ?? '';
				accent = getComputedStyle(host).getPropertyValue('--bu-accent').trim();
			}
			g.setTransform(dpr, 0, 0, dpr, 0, 0);
			g.clearRect(0, 0, width, height);
			g.imageSmoothingEnabled = false;
			// The feet sit just above the playback bar in every view; only a Preview lineup lifts them to clear its ring.
			const anchor = { x: place.feet.x, y: place.feet.y };
			const live = experience.mode !== 'preview';
			const fittingPose = fitting && 'project' in fitting ? fitting : undefined;
			const stageDirection = fittingPose?.direction ?? ui.dir;
			const room = heroRoom(place);
			const inspecting = !live && experience.sceneZoom !== null;
			const sliding =
				panelRows && panelProgress !== null
					? slideLineup(panelRows.open, panelRows.closed, panelProgress, dpr)
					: null;
			// Preview fills a wide stage with a lineup of facings; the live views keep one moving actor.
			const fittedRow =
				!live && fitFrame ? (sliding?.lineup ?? previewLineup(place, fitFrame, dpr, room)) : null;
			// Try on draws one actor in the same slot and scale as the selected Preview facing.
			const framingRow =
				fitting && !fittingPose
					? undefined
					: inspecting && fittedRow && fitFrame
						? inspectionLineup({
								available: lineupDirections,
								selected: ui.dir,
								body: fitFrame,
								reach: reach ?? fitFrame,
								scale: fittedRow.scale
							})
						: fittedRow;
			const row = fitting ? undefined : framingRow;
			// The live views stand the body at the stage's middle with its whole reach in view: every wardrobe item (worn
			// or not, so dressing never reframes the scene), the mount and the jump's apex (geometry.ts liveFrame).
			const standing = bodyBounds?.facings.get(ui.dir)?.standingHeight ?? fitFrame?.h ?? 0;
			const envelope = live && fitFrame ? (liveEnvelope ?? fitFrame) : null;
			const liveReach = envelope
				? {
						above: Math.max(envelope.y, fitFrame!.y) + standing * JUMP.height,
						body: standing,
						below: Math.max(0, envelope.h - envelope.y)
					}
				: null;
			const fit =
				framingRow?.scale ??
				(fitFrame
					? liveReach
						? // Never larger than Preview's own fit of the body, unless Preview has no room at all (a squat window).
							Math.min(
								actorScale(fitFrame, room, dpr) || Infinity,
								actorScale(liveFrame(fitFrame, liveReach), liveRoom(place), dpr)
							)
						: actorScale(fitFrame, room, dpr)
					: 0);
			const shared = sharedZoom('studio', fit);
			// The gear's height above the feet, without the jump allowance (art px).
			const gearAbove = envelope ? Math.max(envelope.y, fitFrame!.y) : 0;
			if (liveReach)
				anchor.y = liveFeetY(place, {
					above: liveReach.above * shared.scale,
					body: liveReach.body * shared.scale,
					below: liveReach.below * shared.scale
				});
			const magnification = !fit ? 1 : shared.scale / fit;
			// The world image, sky and side floor share one horizon: the eye line of the characters as drawn
			// (geometry.ts placeWorld), so a lineup's smaller scale pulls the whole world back with it.
			const heroNow = fitFrame ? Math.round(fitFrame.y * fit) : experience.heroHeight;
			const projectionHeight =
				fitFrame && sliding && !inspecting ? fitFrame.y * sliding.fit : heroNow;
			const art = worldArt(ui.theme);
			let backdrop = placeWorld(place, art, anchor, projectionHeight),
				lift = 0;
			// A lineup's floor ring reaches below the feet; raise the characters (and the world with them) so the ring
			// keeps a comfortable gap above the playback bar.
			const ringWeight =
				sliding && panelRows?.open.facings.length === 1 && panelRows.closed.facings.length > 1
					? 1 - (panelProgress ?? 1)
					: fittedRow && fittedRow.facings.length > 1
						? 1
						: 0;
			if (fitFrame && ringWeight > 0) {
				const ringFit = sliding && !inspecting ? sliding.fit : fit;
				const below =
					ringRadius(fitFrame.w, ringFit) *
					ringFlatness(EYE * projectionHeight, backdrop.scale, art.focal);
				const clearance =
					below + RING_STROKE / 2 + 1 / dpr + RING_GAP - (place.playbackTop - place.feet.y);
				lift = Math.ceil(Math.max(0, clearance) * ringWeight);
				if (lift) {
					anchor.y -= lift;
					backdrop = placeWorld(place, art, anchor, projectionHeight);
				}
			}
			if (lift !== experience.lift) experience.lift = lift;
			const clearance = {
				l: place.stage.l + 8,
				r: place.stage.r - 8,
				t: place.stage.t + (place.compactPlayback ? 66 : 16),
				b: place.playbackTop - 2
			};
			// Use the selected facing, not a lineup's center: even-count lineups place it away from the middle.
			const focus = {
				x: anchor.x + (framingRow?.offsets[framingRow.facings.indexOf(ui.dir)] ?? 0),
				y: anchor.y
			};
			// The selected facing's fit in CSS px per art px; the shared zoom is absolute (zoom.ts).
			if (fit > 0) previewFit = fit;
			if (fit > 0 && !onframe) {
				if (experience.zoomFits.studio !== fit) experience.zoomFits.studio = fit;
				if (experience.zoomFits[experience.mode] !== fit)
					experience.zoomFits[experience.mode] = fit;
				const ceiling = zoomCeiling(experience.zoomCeiling, fit);
				if (ceiling !== experience.zoomCeiling) experience.zoomCeiling = ceiling;
			}
			const reference = grounding?.facings.get(ui.dir);
			const bodyReference = bodyBounds?.facings.get(ui.dir);
			const framePivot = {
				x: (drawingFrame?.x ?? 0) + (reference?.x ?? 0),
				y: (drawingFrame?.y ?? 0) + (reference?.y ?? 0)
			};
			const drawn = framePosition(framePivot, focus, fit, dpr);
			const groundedFocus = inspecting
				? focus
				: {
						x: drawn.x + framePivot.x * fit,
						y: drawn.y + framePivot.y * fit
					};
			const zoom = sceneCamera({
				value: magnification,
				anchor: groundedFocus,
				// The live views frame the actor themselves (liveFeetY at the drawn scale), so they zoom around its feet.
				framing: live ? undefined : clearance,
				centerX: inspecting ? (clearance.l + clearance.r) / 2 : undefined,
				backdrop,
				plate: art,
				viewport: { l: 0, t: 0, r: width, b: backdrop.coverBottom },
				center: live
					? groundedFocus
					: {
							x: groundedFocus.x + (mountBounds ? (mountBounds.w / 2 - mountBounds.x) * fit : 0),
							y:
								groundedFocus.y -
								(mountBounds
									? (mountBounds.y - mountBounds.h / 2) * fit
									: ((bodyReference?.standingHeight ?? fitFrame?.h ?? 0) * fit) / 2)
						}
			});
			const drawPosition = (
				frame: { x: number; y: number },
				point: { x: number; y: number },
				scale: number
			) =>
				inspecting
					? cameraFramePosition(frame, point, scale, zoom, dpr)
					: framePosition(frame, point, scale, dpr);
			const horizontal = { ...clearance, t: -Infinity, b: Infinity };
			const visibleFacings = (row?.facings ?? [stageDirection]).filter((direction) => {
				if (direction === stageDirection || !inspecting) return true;
				const box =
					mountedReach.get(direction) ??
					shownReach.get(direction) ??
					facingReach.get(direction) ??
					reach ??
					fitFrame;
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
					ringRadius(fitFrame?.w ?? box.w, fit, magnification) +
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
			const baseSpeed =
				travelSpeed(experience.mode === 'side' ? 'side' : 'topdown', mountVisible) *
				(sprinting ? MOTION.sprintMultiplier : 1);
			// Resolve a new action before movement so the shown frame and travel use the same rate.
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
							x: destination.x - position.x,
							y: experience.mode === 'side' ? 0 : destination.y - position.y
						}
					: null;
			if (goal) velocity = unit(goal);
			if (paused) velocity = { x: 0, y: 0 };
			// Locomotion never remembers the action facing. Mount travel is resolved from this pose.
			const loco =
				live && a
					? resolveLive(a, {
							velocity,
							// Sprinting plays Run, or Walk faster (livePlaybackDelta scales Walk with the speed).
							clips: { idle: roles.idle, walk: sprinting ? roles.run : roles.walk },
							riding: mountVisible,
							riderPose,
							items: shownItems,
							previous,
							defaultDirection:
								experience.mode === 'side'
									? (nearestDirection(a.directions, { x: 1, y: 0 }, ui.dir) ?? undefined)
									: ui.dir
						})
					: null;
			if (loco && a && !paused) {
				const request = actions.step(dt);
				if (request) {
					const choice = resolveAttack(a, roles, request, {
						side: experience.mode === 'side',
						facing: loco.direction
					});
					host.dataset.attack =
						'sequence' in choice
							? `${choice.sequence.clip} ${choice.sequence.direction}`
							: `missing ${choice.failure.kind === 'no-direction' ? (choice.failure.direction ?? '') : ''}`;
					if ('sequence' in choice) {
						actions.start(choice.sequence, choice.sector);
						attackNote = '';
					} else {
						// No clip can play it: the body holds the pose it shows for the attack's length.
						const held =
							loco &&
							heldAttack(loco, loco.kind === 'animation' ? (clock?.cell ?? loco.cell) : loco.cell);
						if (held) actions.start(held);
						else actions.refused();
						attackNote = describeAttackGap(choice.failure);
					}
				}
				// A held attack turns with its aim mid-swing and carries on from the same frame. An aim it has no art for,
				// or a centered one, keeps the facing it has; once let go, the swing finishes where it was last aimed.
				const swing = actions.attack,
					aim = actions.heldAim();
				if (swing && aim && (aim.x || aim.y)) {
					const turned = resolveAttack(a, roles, aim, {
						side: experience.mode === 'side',
						facing: swing.sequence.direction,
						sector: swing.sector
					});
					if ('sequence' in turned && turned.sequence !== swing.sequence) {
						actions.turn(turned.sequence, turned.sector);
						host.dataset.attack = `${turned.sequence.clip} ${turned.sequence.direction}`;
					}
				}
			}
			const attackClip = actions.attack?.sequence.clip;
			const attackScale = attackTravelScale({
				attacking: !!attackClip,
				grounded: actions.grounded,
				mounted: mountVisible,
				ridingPose: [attackClip, loco?.clip].some(
					(clip) => !!clip && (clip === riderPose || clip === RIDE_MOVE || clip === RIDING_STATE)
				)
			});
			const speed = baseSpeed * attackScale;
			const travelRate = speed / MOTION.walkSpeed.topdown;
			host.dataset.attackTravelScale = String(attackScale);
			if (goal && !paused) {
				const reach = (speed * dt) / 1000;
				if (reach > 0 && Math.hypot(goal.x, goal.y) <= reach) {
					velocity = { x: goal.x / reach, y: goal.y / reach };
					destination = null;
				}
			}
			travel = velocity;
			if (live)
				({ position, camera } = integrateMovement(
					position,
					camera,
					velocity,
					dt / 1000,
					speed,
					MOTION.cameraResponse,
					// Zoomed in, each world unit spans more of the screen, so the camera leads closer to the actor and
					// a steady walk drifts no further on screen than at the fit.
					1 - (1 - MOTION.cameraLead) / Math.max(1, magnification)
				));
			const options: RenderOptions = (sceneOptions = {
				width,
				height,
				dpr,
				theme: ui.theme,
				mode: experience.mode,
				anchor,
				camera,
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
				let p: Presentation,
					actionCell: number | null = null;
				if (fittingPose) {
					const { clip, direction, cell } = fittingPose;
					p = {
						kind: 'still',
						moving: false,
						requestedClip: clip,
						intendedDirection: direction,
						direction,
						clip,
						cell,
						issue: null,
						issueKey: null,
						loading: a.loading
					};
				} else
					p =
						loco ??
						resolvePreview(
							a,
							fitting
								? { clip: 'walk', direction: fitting.direction }
								: { clip: ui.anim, direction: ui.dir }
						);
				if (!fittingPose && loco) {
					const flying = airborne(actions.jump);
					// The shown action: an attack, else the Jump art for the walking facing, else the walk itself.
					// Jump plays only in the walking facing, as in every exported runtime (roleFacing's exact rule).
					const leap =
						flying && loco.direction
							? roleFacing(roleCandidates(a, roles.jump), 'exact', { x: 0, y: 0 }, loco.direction)
							: null;
					const flight = leap ? a.animations.get(leap.clip)?.get(leap.direction) : undefined;
					const shown = actions.attack?.sequence ?? flight;
					if (shown) {
						p = resolvePreview(a, { clip: shown.clip, direction: shown.direction });
						actionCell = actions.attack ? actions.attackCell() : actions.jumpCell(shown);
					}
					// Without Jump art the body holds its pose in the air and resumes its gait on landing.
					// Walk standing in for Run (no Run art in this facing) still steps with the faster ground speed.
					const gait =
						sprinting && loco.clip === roles.walk[0] ? { ...loco, requestedClip: loco.clip } : loco;
					clock = advancePlayback(
						loco,
						clock,
						flying && !flight ? 0 : livePlaybackDelta(gait, velocity, dt, travelRate, roles.walk[0])
					);
				}
				experience.presentation = p.kind;
				let cell = fitting
					? 'cell' in fitting
						? fitting.cell
						: 0
					: live
						? (actionCell ?? clock?.cell ?? p.cell)
						: p.kind === 'animation'
							? view.cell
							: p.cell;
				if (layeredAttack !== actions.attack) {
					layeredAttack = actions.attack;
					const layering = currentLiveLayering(doc.id);
					const swing = actions.attack?.sequence;
					const fallback =
						swing && loco && clock
							? liveActionFallback(
									layering.on,
									actions.grounded,
									mountVisible,
									loco,
									p,
									roles.walk[0],
									!!swing.held
								)
							: 'no-action';
					// Attacking away from the travel walks backward under the swing (actionGait). An attack made from the
					// walk's own frames has no upper body to layer: backing away, the whole body walks backward instead.
					let gait =
						!fallback && loco && clock && p.direction ? actionGait(a!, loco, p.direction) : null;
					if (swing?.derived && !gait?.backward) gait = null;
					attackLayerFallback = fallback ?? (swing?.derived ? 'derived' : gait ? '' : 'direction');
					attackLower =
						gait && loco && clock
							? {
									...gait,
									whole: !!swing?.derived,
									travel: loco.direction,
									cell: gaitCell(gait.pose, clock, gait.backward),
									waist: layering.waist
								}
							: undefined;
				}
				if (
					attackLower &&
					loco?.moving &&
					loco.clip === attackLower.pose.clip &&
					loco.direction === attackLower.travel &&
					clock
				)
					attackLower.cell = gaitCell(attackLower.pose, clock, attackLower.backward);
				if (attackLower?.whole) {
					p = attackLower.pose;
					cell = attackLower.cell;
				}
				const lower = attackLower?.whole ? undefined : attackLower;
				const nextKey = JSON.stringify([
					p.kind,
					p.clip,
					p.direction,
					cell,
					shownItems,
					doc.rev,
					fitting?.direction,
					lower && [lower.pose.clip, lower.pose.direction, lower.cell, lower.waist]
				]);
				if (lastProject !== a || nextKey !== renderKey || fitting !== paintedFitting) {
					paintedFitting = fitting;
					paintedProject = undefined;
					imageCache = renderPresentation(a, shownItems, p, cell, undefined, lower);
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
							loadingItems: []
						};
					} else if (fitting && 'layer' in fitting && fitting.layer && imageCache.image)
						imageCache.image = addMockupLayer(imageCache.image, imageCache.frame, fitting.layer);
					if (lower && !imageCache.attackLayered) {
						attackLayerFallback = imageCache.attackFallback ?? '';
						// Fitting may differ on only one sampled cell. Try layering again on the next pair.
						if (!imageCache.attackLayered && attackLayerFallback !== 'fitting')
							attackLower = undefined;
					}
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
					p.notice && !(live && p.notice.kind === 'hidden-items')
						? [displayPresentationNotice(p.notice, view.project?.manifest.rig.animations)]
						: [];
				host.dataset.walkCell = live && loco?.moving && clock ? String(clock.cell) : '';
				host.dataset.attackCell = actionCell === null || !actions.attack ? '' : String(actionCell);
				host.dataset.attackLayered = String(!!lower && imageCache?.attackLayered === true);
				host.dataset.attackFallback = attackLayerFallback;
				host.dataset.attackLegs = attackLower
					? `${attackLower.pose.direction} ${attackLower.backward ? 'backward' : 'forward'} ${attackLower.cell}`
					: '';
				const intendedMount = loco?.intendedDirection ?? loco?.direction ?? stageDirection;
				const mountFacing = mountSupportsFacing(intendedMount)
					? intendedMount
					: (loco?.direction ?? stageDirection);
				host.dataset.mountFacing = mountVisible ? mountFacing : '';
				const mounted = mountedPresentation(mountFacing, p);
				mountIssue =
					mounted && !mounted.view ? displayMountIssue(mounted.failure, mounted.direction) : '';
				if (mounted?.view && (live || !ui.sheet) && !document.hidden)
					mountElapsed += live
						? airborne(actions.jump)
							? 0 // the mount's gait holds in the air
							: travelDelta(velocity, dt, travelRate)
						: ui.playing
							? dt
							: 0;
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
							? s.project(position, options)
							: options.zoom
								? zoomPoint(anchor, options.zoom.anchor, options.zoom.value, options.zoom.offset)
								: anchor;
					const fit = fitFrame ?? frame,
						scale = live ? shared.scale : (framingRow?.scale ?? actorScale(fit, room, dpr)),
						hero = heroNow;
					if (hero !== experience.heroHeight) experience.heroHeight = hero;
					const snap = (n: number) => Math.round(n * dpr) / dpr;
					const facings = visibleFacings,
						at = (d: DirectionName) =>
							point.x +
							(fittingPose ? focus.x - anchor.x : (row?.offsets[row.facings.indexOf(d)] ?? 0));
					const origin = (d: DirectionName) => grounding?.facings.get(d),
						selectedOrigin = origin((mounted?.view && mountFacing) || p.direction || ui.dir);
					const { x, y } = drawPosition(
						{ x: frame.x + (selectedOrigin?.x ?? 0), y: frame.y + (selectedOrigin?.y ?? 0) },
						{ x: at(stageDirection), y: point.y },
						scale
					);
					// A jump lifts the drawn actor (and its mount) off the floor point; the pivot never moves.
					// One standing height for the whole flight, so turning or attacking in the air never changes the lift.
					const standing = (bodyBounds?.facings.get(ui.dir)?.standingHeight ?? fit.h) * scale;
					const lift = live ? snap(actions.jump.height * standing) : 0;
					actorAt = live
						? { x: point.x, y: point.y - lift - standing / 2, r: Math.max(12, standing / 5) }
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
							const entry = companion(a, direction, view.cell);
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
					const reflected = jumpReflection(live ? actions.jump.height : 0, REFLECTION.fadeHeight);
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
							[ui.dir, 0.85],
							[hovered, 0.3]
						] as const) {
							if (!d || !facings.includes(d) || (alpha < 0.5 && d === ui.dir)) continue;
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
					const mountIndex = actor ? drawActor(actor, x, y - lift, scale) : null;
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
						host.dataset.mount = `${mounted.view.fixture} ${mounted.view.direction} ${mountIndex}`;
					} else {
						delete host.dataset.mount;
						delete host.dataset.mountContact;
					}
					host.dataset.position = `${position.x.toFixed(2)},${position.y.toFixed(2)}`;
					host.dataset.camera = `${camera.x.toFixed(2)},${camera.y.toFixed(2)}`;
					host.dataset.presentation = p.kind;
					host.dataset.facing = p.direction ?? '';
					host.dataset.clip = p.clip ?? '';
					host.dataset.jump = live ? actions.jump.height.toFixed(3) : '';
					host.dataset.sprint = sprinting ? 'true' : '';
					host.dataset.cell = live || fittingPose ? String(cell) : '';
					// Where the live actor stands and how high its reach goes on screen, for framing checks.
					host.dataset.feetY = live ? point.y.toFixed(1) : '';
					// The gear's top as drawn now: the reach above the feet without the jump allowance, raised by the lift.
					host.dataset.reachTop = live ? (point.y - lift - gearAbove * scale).toFixed(1) : '';
					host.dataset.destination = destination
						? `${destination.x.toFixed(2)},${destination.y.toFixed(2)}`
						: '';
					host.dataset.lineup = facings.join(' ');
				}
				note = [...new Set(notes)].join('\n'); // each facing of the lineup can report the same thing
				loadingNote = [...loadings].join(' · ');
				previous = loco ?? p;
			}
			if (!picks.length) updateHover();
			paint.commit();
			raf = requestAnimationFrame(animate);
		};
		$effect(() => {
			if (unifiedEditorLaunch.intent) return;
			last = performance.now();
			raf = requestAnimationFrame(animate);
			return () => cancelAnimationFrame(raf);
		});
		return () => {
			disposed = true;
			experience.mountLegIssue = '';
			experience.sceneCamera = null;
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
	aria-label={experience.mode === 'preview'
		? t(
				fitting && 'project' in fitting
					? 'itemDrafts.fittingStage'
					: 'worldStage.characterPreviewWASDOrArrowsChangeFacing'
			)
		: experience.mode === 'side'
			? t('liveViews.stageSide')
			: t('liveViews.stageTopDown')}
	onkeydown={key}
	onfocusout={(e) => {
		if (handoff) return;
		// Focus moving to a control, sheet, menu or dialog leaves the held movement keys walking (elsewhereKey).
		if (experience.mode === 'preview' || typing(e.relatedTarget)) keys.clear();
		shifts.clear();
		jumpKeys.clear();
		actions.release('key');
		actions.releaseJump('key');
	}}
	onpointerdown={down}
	oncontextmenu={openActorMenu}
	onpointermove={drag}
	onpointerup={up}
	onpointercancel={up}
	onpointerleave={clearHover}
	onlostpointercapture={up}
	class:live={experience.mode !== 'preview'}
>
	<div class="world-input" aria-hidden="true"></div>
	<canvas class="world-sky" bind:this={sky} aria-hidden="true"></canvas>
	<canvas class="world-ground" bind:this={floor} aria-hidden="true"></canvas>
	<canvas class="world-actors" bind:this={canvas} aria-hidden="true"></canvas>
	{#if doc.loading}<StageLoading />{/if}
</div>
<!-- One bottom-anchored stack. Live views show toasts (LiveToasts) that clear the live controls; Preview keeps its notes
     above the playback bar, whose top is --playback-top. -->
{#if liveView}<div
		class="world-notes live-world-notes"
		style:--live-notes-clearance={notesAboveControls
			? `${touchInput ? touchControlsHeight + 20 : 68}px`
			: undefined}
		style:max-width={`${Math.min(420, notesAboveControls ? stageRoom : noteRoom)}px`}
	>
		<!-- Each character and view starts afresh: its messages show again. -->
		{#key `${doc.id} ${experience.mode}`}<LiveToasts {messages} />{/key}
	</div>{:else if mountIssue || loadingNote || note || doc.error}<div
		class="world-notes"
		style:bottom={experience.playbackHeight
			? 'max(calc(var(--stage-bottom) + 16px), calc(100% - var(--playback-top) + 8px))'
			: undefined}
	>
		{#if mountIssue}<p class="world-hint" role="status">{mountIssue}</p>{/if}
		{#if loadingNote}<p class="world-coverage world-loading-items" role="status">
				<LoaderCircle size={14} class="spin" aria-hidden="true" />{loadingNote}
			</p>{/if}
		{#if note}
			<p class="world-coverage world-stage-note preview-note">{note}</p>
		{/if}
		{#if doc.error}
			<p class="world-live-note world-document-error" role="alert">
				{displayNestedMessage(doc.error)}
			</p>
		{/if}
	</div>{/if}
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
			mounted={experience.testMount}
			sprinting={sprintOn}
			onattack={attackButton}
			onattackrelease={() => actions.release('button')}
			onstick={attackStick}
			onjump={() => jump('button')}
			onjumprelease={() => actions.releaseJump('button')}
			onsprint={() => {
				sprintOn = !sprintOn;
				playAudioCue('press');
			}}
			onmount={() => {
				if (toggleMount()) playAudioCue('press');
			}}
		/>{/key}
{/if}

<style>
	/* The stage ends at the panel's top edge. Growing this overlay upward leaves both boxes in place. */
	.world-notes.live-world-notes {
		position: absolute;
		left: var(--edge);
		bottom: clamp(8px, calc(100% - 64px), var(--live-notes-clearance, 16px));
	}
	.world-document-error {
		color: var(--bu-danger);
	}
	.world-stage-note {
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	/* A held right button aims at the cursor. */
	:global(.world-stage.live.aiming) .world-input {
		cursor: crosshair;
	}
</style>
