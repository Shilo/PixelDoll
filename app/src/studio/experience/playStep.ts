// One step of Play (Top-down and Side-scroller): travel, attack and jump timing, the shown clip and its frame. The stage
// steps it once per animation frame with live input; render_play_sequence steps it through a script, so both play alike.
import type { DirectionName, Preset } from '../../lib/store/manifest.ts';
import { heldAttack, resolveAttack, type AttackChoice } from './attack.ts';
import { MOTION } from './config.ts';
import { airborne, flightPhase } from './jump.ts';
import { LiveActions } from './liveActions.ts';
import type { LiveClips } from './liveRoles.ts';
import type { LiveLayering } from './liveSettings.ts';
import { mountClockDelta, sampleMountFrame, type MountView } from './mounts.ts';
import type { MountMotion } from './characterMount.ts';
import {
	attackTravelScale,
	directionInfo,
	integrateMovement,
	nearestDirection,
	travelDelta,
	travelSpeed,
	type Vector
} from './movement.ts';
import {
	actionGait,
	advancePlayback,
	gaitCell,
	jumpSequence,
	liveActionFallback,
	livePlaybackDelta,
	resolveLive,
	resolvePreview,
	RIDE_MOVE,
	RIDING_STATE,
	type BodySequence,
	type PlaybackClock,
	type Presentation,
	type PresentationAvailability,
	type RenderedPresentation
} from './presentation.ts';

/** What Play shows and how: the character's playable art with its derived clips (withDerivedClips), its Play roles and
 *  the scene's view. */
export interface PlayScene {
	availability: PresentationAvailability;
	roles: LiveClips;
	side: boolean;
	/** The mount shows. */
	mounted: boolean;
	riderPose?: string;
	items: Preset['items'];
	/** Attack layering, read when an attack starts. */
	layering: LiveLayering;
	/** The facing Top-down starts in (Preview's); Side-scroller starts facing east. */
	facing?: DirectionName;
}

export interface PlayInput {
	/** Requested travel in ground coordinates, at most 1 long. */
	velocity: Vector;
	/** What is left to a travel destination: travel stops exactly on it. */
	goal?: Vector | null;
	sprinting?: boolean;
	/** A hidden page: no travel and no new attacks; the shown clip keeps time. */
	paused?: boolean;
	/** The camera's lead (integrateMovement). */
	cameraLead?: number;
	/** A still shown instead of the character's action (Try on); travel and timing still step. */
	pose?: Presentation;
}

/** The walk drawn under a layered attack's upper body. */
export interface AttackLower {
	pose: Presentation;
	cell: number;
	waist: number;
}

/** The legs under an attack: the walk of the attack's facing, played backward when attacking away from the travel. */
export interface AttackLegs extends AttackLower {
	/** The walking facing; the legs follow its clock while it lasts. */
	travel: Presentation['direction'];
	backward: boolean;
}

export interface PlayFrame {
	/** Locomotion alone: the gait or idle and its facing. */
	loco: Presentation;
	/** What is shown: an attack, a jump or the locomotion. */
	presentation: Presentation;
	cell: number;
	/** The attack or jump shown, and its frame. */
	action?: BodySequence;
	actionCell: number | null;
	lower?: AttackLower;
	/** Travel this step, after a destination was reached. */
	velocity: Vector;
	travelRate: number;
	attackScale: number;
	arrived: boolean;
	/** The attack asked for this step and what it resolved to. */
	attack?: AttackChoice;
	/** The playing attack turned to this sequence. */
	turned?: BodySequence;
	/** How far the mount's own ground clip advances: its Walk with travel, its Idle at its own pace, neither in a jump.
	 *  A flying mount runs at its own pace instead (mountClockDelta). */
	mountDelta: number;
	/** How fast a flying mount flaps against its clip's own pace (mountClockDelta): 1 hovering and up to cruising
	 *  speed, rising with any faster speed up to MOTION.sprintMultiplier at a full sprint. */
	flightRate: number;
	jumpPhase: number | null;
	mountMotion: Pick<MountMotion, 'moving' | 'sprinting' | 'jumping'>;
	/** Travel before a click destination trims the last step. */
	mountTravel: Pick<NonNullable<MountMotion['travel']>, 'velocity' | 'facing' | 'side'>;
}

/** The rider's travel facing, used for its grounding and seat adjustments. */
export const mountFacing = (loco: Presentation | null, fallback: DirectionName) =>
	loco?.intendedDirection ?? loco?.direction ?? fallback;

const startFacing = (
	directions: readonly DirectionName[],
	{ side, facing }: Pick<PlayScene, 'side' | 'facing'>
) => (side ? (nearestDirection(directions, { x: 1, y: 0 }, facing) ?? undefined) : facing);

export class PlayStep {
	readonly actions = new LiveActions();
	clock: PlaybackClock | undefined;
	previous: Presentation | undefined;
	position: Vector = { x: 0, y: 0 };
	camera: Vector = { x: 0, y: 0 };
	/** Why the playing attack is drawn whole instead of over the walk ('' when layered). */
	attackFallback = 'no-action';
	#layered: LiveActions['attack'] = null;
	#lower: AttackLegs | undefined;
	#mountClock: { view: MountView; duration: number; elapsed: number } | undefined;
	#mountGait: PlaybackClock | undefined;
	#mountPrevious: Presentation | undefined;
	#mountId: string | undefined;
	/** The facing face() turned to, taken by the next step. */
	#turn: DirectionName | undefined;

	/** The legs under the playing attack, if any. */
	get legs(): Readonly<AttackLegs> | undefined {
		return this.#lower;
	}

	reset() {
		this.actions.reset();
		this.clock = undefined;
		this.previous = undefined;
		this.position = { x: 0, y: 0 };
		this.camera = { x: 0, y: 0 };
		this.attackFallback = 'no-action';
		this.#layered = null;
		this.#lower = undefined;
		this.#mountClock = undefined;
		this.#mountGait = undefined;
		this.#mountPrevious = undefined;
		this.#mountId = undefined;
		this.#turn = undefined;
	}

	/** Where Play faces, turned to `turn` first if the character stands: travel keeps its own facing, and Side-scroller
	 *  turns only left or right. */
	face(
		directions: readonly DirectionName[],
		scene: Pick<PlayScene, 'side' | 'facing'>,
		turn?: DirectionName
	): DirectionName | undefined {
		const start = this.#turn ?? startFacing(directions, scene);
		const facing = start && mountFacing(this.previous ?? null, start);
		if (!turn || this.previous?.moving) return facing;
		const x = Math.sign(directionInfo(turn)?.vector.x ?? 0);
		const to = scene.side ? x && nearestDirection(directions, { x, y: 0 }, facing) : turn;
		if (!to) return facing;
		// The character and its mount each keep the way they last faced, so both start over from this one.
		this.previous = this.#mountPrevious = undefined;
		return (this.#turn = to);
	}

	/** Advances by `dt` ms of play. */
	advance(scene: PlayScene, input: PlayInput, dt: number): PlayFrame {
		const { availability: a, roles, side, mounted } = scene;
		const { goal, paused, sprinting = false } = input;
		let velocity = paused ? { x: 0, y: 0 } : input.velocity;
		const actions = this.actions;
		// Locomotion keeps a separate facing from the action so the seat follows travel.
		const loco = resolveLive(a, {
			velocity,
			// Sprinting plays Run, or Walk faster (livePlaybackDelta scales Walk with the speed).
			clips: { idle: roles.idle, walk: sprinting ? roles.run : roles.walk },
			riding: mounted,
			riderPose: scene.riderPose,
			items: scene.items,
			previous: this.previous,
			defaultDirection: this.#turn ?? startFacing(a.directions, scene)
		});
		this.#turn = undefined;
		let attack: AttackChoice | undefined, turned: BodySequence | undefined;
		if (!paused) {
			const request = actions.step(dt);
			if (request) {
				attack = resolveAttack(a, roles, request, { side, facing: loco.direction });
				if ('sequence' in attack) actions.start(attack.sequence, attack.sector);
				else {
					// No clip can play it: the body holds the pose it shows for the attack's length.
					const held = heldAttack(
						loco,
						loco.kind === 'animation' ? (this.clock?.cell ?? loco.cell) : loco.cell
					);
					if (held) actions.start(held);
					else actions.refused();
				}
			}
			// A held attack turns with its aim mid-swing and carries on from the same frame. An aim it has no art for,
			// or a centered one, keeps the facing it has; once let go, the swing finishes where it was last aimed.
			const swing = actions.attack,
				aim = actions.heldAim();
			if (swing && aim && (aim.x || aim.y)) {
				const turn = resolveAttack(a, roles, aim, {
					side,
					facing: swing.sequence.direction,
					sector: swing.sector
				});
				if ('sequence' in turn && turn.sequence !== swing.sequence) {
					actions.turn(turn.sequence, turn.sector);
					turned = turn.sequence;
				}
			}
		}
		const attackClip = actions.attack?.sequence.clip;
		const attackScale = attackTravelScale({
			attacking: !!attackClip,
			grounded: actions.grounded,
			mounted,
			ridingPose: [attackClip, loco.clip].some(
				(clip) =>
					!!clip && (clip === scene.riderPose || clip === RIDE_MOVE || clip === RIDING_STATE)
			)
		});
		const cruise = travelSpeed(side ? 'side' : 'topdown', mounted);
		const speed = cruise * (sprinting ? MOTION.sprintMultiplier : 1) * attackScale;
		const travelRate = speed / MOTION.walkSpeed.topdown;
		// The commanded speed against this view's cruising speed, before arriving trims the last step, so a click's
		// final step does not cut a wingbeat short. Hovering and cruising flap at the clip's own pace.
		// A stick strength movement would reject (NaN or Infinity) leaves it hovering, so it flaps as it hovers.
		const strength = Math.hypot(velocity.x, velocity.y);
		const flightRate = Math.min(
			MOTION.sprintMultiplier,
			Math.max(1, Number.isFinite(strength) ? (speed / cruise) * Math.min(1, strength) : 1)
		);
		const mountVelocity = velocity;
		let arrived = false;
		if (goal && !paused) {
			const reach = (speed * dt) / 1000;
			if (reach > 0 && Math.hypot(goal.x, goal.y) <= reach) {
				velocity = { x: goal.x / reach, y: goal.y / reach };
				arrived = true;
			}
		}
		({ position: this.position, camera: this.camera } = integrateMovement(
			this.position,
			this.camera,
			velocity,
			dt / 1000,
			speed,
			MOTION.cameraResponse,
			input.cameraLead ?? MOTION.cameraLead
		));

		let p: Presentation = input.pose ?? loco,
			actionCell: number | null = null;
		const flying = airborne(actions.jump);
		let flight: BodySequence | undefined, shown: BodySequence | undefined;
		if (!input.pose) {
			// The shown action: an attack, else the Jump art for the walking facing, else the walk itself.
			// Jump plays only in the walking facing, as in every exported runtime (roleFacing's exact rule). On a mount
			// the mount does the jumping: the rider keeps its riding pose.
			flight = flying && !mounted ? jumpSequence(a, roles.jump, loco.direction) : undefined;
			shown = actions.attack?.sequence ?? flight;
			if (shown) {
				p = resolvePreview(a, { clip: shown.clip, direction: shown.direction });
				actionCell = actions.attack ? actions.attackCell() : actions.jumpCell(shown);
			}
			// Without Jump art (or on a mount) the body holds its pose in the air and resumes its gait on landing.
			// Walk standing in for Run (no Run art in this facing) still steps with the faster ground speed.
			const gait =
				sprinting && loco.clip === roles.walk[0] ? { ...loco, requestedClip: loco.clip } : loco;
			this.clock = advancePlayback(
				loco,
				this.clock,
				flying && !flight ? 0 : livePlaybackDelta(gait, velocity, dt, travelRate, roles.walk[0])
			);
		}
		const cell = actionCell ?? this.clock?.cell ?? p.cell;
		const clock = this.clock;
		if (this.#layered !== actions.attack) {
			this.#layered = actions.attack;
			const swing = actions.attack?.sequence;
			const fallback =
				swing && clock
					? liveActionFallback(
							scene.layering.on,
							actions.grounded,
							mounted,
							loco,
							p,
							roles.walk[0],
							!!swing.held
						)
					: 'no-action';
			// Attacking away from the travel walks backward under the swing (actionGait). An attack made from the
			// walk's own frames splits the same way: its upper body swings at the attack's pace over the walking legs.
			const gait = !fallback && clock && p.direction ? actionGait(a, loco, p.direction) : null;
			this.attackFallback = fallback ?? (gait ? '' : 'direction');
			this.#lower =
				gait && clock
					? {
							...gait,
							travel: loco.direction,
							cell: gaitCell(gait.pose, clock, gait.backward),
							waist: scene.layering.waist
						}
					: undefined;
		}
		const legs = this.#lower;
		if (
			legs &&
			loco.moving &&
			loco.clip === legs.pose.clip &&
			loco.direction === legs.travel &&
			clock
		)
			legs.cell = gaitCell(legs.pose, clock, legs.backward);
		const lower = legs;
		this.previous = loco;
		return {
			loco,
			presentation: p,
			cell,
			action: shown,
			actionCell,
			lower,
			velocity,
			travelRate,
			attackScale,
			arrived,
			attack,
			turned,
			mountDelta: flying
				? 0
				: velocity.x || velocity.y
					? travelDelta(velocity, dt, travelRate)
					: Math.max(0, dt),
			flightRate,
			jumpPhase: flying ? flightPhase(actions.jump) : null,
			mountMotion: { moving: loco.moving, sprinting: loco.moving && sprinting, jumping: flying },
			mountTravel: { velocity: mountVelocity, facing: scene.facing, side }
		};
	}

	mountMotion(frame: PlayFrame): Pick<MountMotion, 'moving' | 'sprinting' | 'jumping' | 'travel'> {
		return {
			...frame.mountMotion,
			travel: {
				...frame.mountTravel,
				previous: this.#mountPrevious,
				previousMountId: this.#mountId
			}
		};
	}

	/** Both Play hosts use the mount's own timelines. Jump samples the arc while its gait keeps time. */
	mountFrame(view: MountView | undefined, frame: PlayFrame, dt: number): number | undefined {
		if (!view || view.mountId !== this.#mountId) {
			this.#mountClock = undefined;
			this.#mountGait = undefined;
			this.#mountPrevious = undefined;
			this.#mountId = view?.mountId;
		}
		if (!view) return undefined;
		this.#mountPrevious = view.gait;
		if (view.gait && !view.lift) {
			this.#mountClock = undefined;
			const ground = view.travelPace ? travelDelta(frame.velocity, dt, frame.travelRate) : dt;
			this.#mountGait = advancePlayback(
				view.gait,
				this.#mountGait,
				frame.jumpPhase === null || view.jumping ? ground : 0
			);
			return view.jumping && frame.jumpPhase !== null
				? sampleMountFrame(view, 0, frame.jumpPhase)
				: sampleMountFrame(view, this.#mountGait.elapsedMs);
		}
		this.#mountGait = undefined;
		if (view.jumping && frame.jumpPhase !== null) return sampleMountFrame(view, 0, frame.jumpPhase);
		const previous = this.#mountClock;
		const duration = view.frames.reduce((sum, entry) => sum + entry.ms, 0);
		const continuing =
			previous?.view.clip === view.clip &&
			previous?.view.lift === view.lift &&
			previous?.view.moving === view.moving;
		const ground = frame.jumpPhase !== null ? 0 : view.travelPace ? frame.mountDelta : dt;
		const elapsed =
			previous && continuing
				? ((previous.elapsed / previous.duration) * duration +
						mountClockDelta(view, ground, dt, frame.flightRate)) %
					duration
				: 0;
		this.#mountClock = { view, duration, elapsed };
		return sampleMountFrame(view, elapsed);
	}

	/** After the frame is drawn with `lower`: an attack the art could not layer plays whole. */
	rendered(result: Pick<RenderedPresentation, 'attackLayered' | 'attackFallback'>) {
		if (!this.#lower || result.attackLayered) return;
		this.attackFallback = result.attackFallback ?? '';
		// Fitting may differ on only one sampled cell. Try layering again on the next pair.
		if (this.attackFallback !== 'fitting') this.#lower = undefined;
	}
}
