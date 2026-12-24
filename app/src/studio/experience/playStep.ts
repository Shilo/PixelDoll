// One step of Play (Top-down and Side-scroller): travel, attack and jump timing, the shown clip and its frame. The stage
// steps it once per animation frame with live input; render_play_sequence steps it through a script, so both play alike.
import type { DirectionName, Preset, Project } from '../../lib/store/manifest.ts';
import type { LiveLayering, LiveRoleChoices } from '../../lib/store/playChoices.ts';
import { heldAttack, resolveAttack, type AttackChoice } from './attack.ts';
import { MOTION } from './config.ts';
import { airborne, flightHeight, flightPhase } from './jump.ts';
import { LiveActions } from './liveActions.ts';
import type { LiveClips } from './liveRoles.ts';
import { mountClockDelta, sampleMountFrame, type MountView } from './mounts.ts';
import {
	canFinishAttack,
	characterFlightLift,
	mountAttack,
	mountAttackClip,
	mountClips,
	type MountCharacter,
	type MountMotion
} from './characterMount.ts';
import type { MountResolution } from './mountSource.ts';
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
	actionSequence,
	advancePlayback,
	gaitCell,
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
	/** Riding: the mount shows and has loaded (playCarrier). */
	mounted: boolean;
	/** The mount ridden. */
	mount?: MountCharacter;
	/** Attacks are the mount's own, not its rider's. */
	mountAttacks?: boolean;
	/** Art pixels the player flies above the floor: the mount's flight while riding, else its own. 0 cannot fly. */
	lift?: number;
	/** On foot, the clips it flies with, tried in order per facing. */
	fly?: string[];
	riderPose?: string;
	items: Preset['items'];
	/** Attack layering, read when an attack starts. */
	layering: LiveLayering;
	/** The facing Top-down starts in (Preview's); Side-scroller starts facing east. */
	facing?: DirectionName;
}

/** Who flies, jumps and attacks for the player: the character on foot, or its mount once that has loaded. A mount that
 *  is loading, deleted or unreadable carries nobody, so every action stays the character's own. */
export function playCarrier(
	project: Project,
	roles: LiveRoleChoices | undefined,
	/** The mount shown, if any. */
	source: MountResolution | null | undefined,
	mountAttacks = false
): Pick<PlayScene, 'mounted' | 'mount' | 'mountAttacks' | 'lift' | 'fly'> {
	const mount = source?.kind === 'character' ? source.mount : undefined;
	const flyer = mount ?? { project, roles };
	const { animations } = flyer.project.manifest.rig;
	const { air, fly } = mountClips(animations, flyer.roles);
	return {
		mounted: !!mount,
		mount,
		mountAttacks: !!mount && mountAttacks && !!mountAttackClip(animations, mount.roles),
		lift: (mount ? air : fly) ? characterFlightLift(flyer.project) : 0,
		fly: (!mount && fly) || undefined
	};
}

export interface PlayInput {
	/** Requested travel in ground coordinates, at most 1 long. */
	velocity: Vector;
	/** Fly, where the scene can. */
	flying?: boolean;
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
	/** Locomotion alone: the gait or idle and its facing. On a mount that attacks, the facing its swing started in. */
	loco: Presentation;
	/** What is shown: the character's own attack or jump, or its locomotion. */
	presentation: Presentation;
	cell: number;
	/** The character's attack or jump shown, and its frame. */
	action?: BodySequence;
	actionCell: number | null;
	lower?: AttackLower;
	/** Travel this step, after a destination was reached. */
	velocity: Vector;
	travelRate: number;
	attackScale: number;
	arrived: boolean;
	/** The attack asked for this step and what it resolved to, in the mount's clips while the mount attacks. */
	attack?: AttackChoice;
	/** The playing attack turned to this sequence. */
	turned?: BodySequence;
	/** How far the mount's own ground clip advances: its Walk with travel, its Idle at its own pace, neither in a jump.
	 *  A flying mount runs at its own pace instead (mountClockDelta). */
	mountDelta: number;
	/** How fast a flying mount flaps against its clip's own pace (mountClockDelta): 1 hovering and up to cruising
	 *  speed, rising with any faster speed up to MOTION.sprintMultiplier at a full sprint. */
	flightRate: number;
	/** Art pixels above the floor from flight alone; a jump rises from here. */
	altitude: number;
	jumpPhase: number | null;
	/** How far through its own attack the mount is; null while it does not attack. */
	mountAttackPhase: number | null;
	mountMotion: Pick<MountMotion, 'moving' | 'sprinting' | 'jumping' | 'attack'> & {
		flying: boolean;
	};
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
	/** Art pixels above the floor from flight (PlayFrame.altitude). A script that starts in the air sets it. */
	altitude = 0;
	/** The mount ridden last step ('' unnamed), or null on foot. */
	#carrier: string | null = null;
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
		this.altitude = 0;
		this.#carrier = null;
		this.attackFallback = 'no-action';
		this.#layered = null;
		this.#lower = undefined;
		this.#mountClock = undefined;
		this.#mountGait = undefined;
		this.#mountPrevious = undefined;
		this.#mountId = undefined;
		this.#turn = undefined;
	}

	/** Where Play faces, turned to `turn` first if the character stands: travel and a mount's swing keep their own facing,
	 *  and Side-scroller turns only left or right. */
	face(
		directions: readonly DirectionName[],
		scene: Pick<PlayScene, 'side' | 'facing'>,
		turn?: DirectionName
	): DirectionName | undefined {
		const start = this.#turn ?? startFacing(directions, scene);
		const swung = this.actions.attack?.mount?.rider;
		const facing = start && mountFacing(swung ?? this.previous ?? null, start);
		if (!turn || swung || this.previous?.moving) return facing;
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
		// Stepping off, or losing or changing the mount, lets go of held attacks and jumps and ends its swing. Travel goes
		// on: a held direction keeps the character walking.
		const attacker = scene.mountAttacks ? scene.mount : undefined;
		const carrier = mounted ? (scene.mount?.id ?? '') : null;
		if (this.#carrier !== null && this.#carrier !== carrier) actions.letGo();
		this.#carrier = carrier;
		const begun = actions.attack;
		if (
			begun?.mount &&
			!(begun.mount.id === attacker?.id && canFinishAttack(attacker, begun.sequence))
		)
			actions.attack = null;
		// Flight closes in on the height of whatever flies now, so mounting in the air never snaps up or down.
		const flying = !!input.flying && !!scene.lift;
		this.altitude = flightHeight(this.altitude, flying ? scene.lift! : 0, dt / 1000);
		const aloft = !!scene.lift && (flying || this.altitude > 0),
			fly = aloft && !mounted ? scene.fly : undefined;
		// Locomotion keeps a separate facing from the action so the seat follows travel.
		const loco = resolveLive(a, {
			velocity,
			// Sprinting plays Run, or Walk faster (livePlaybackDelta scales Walk with the speed).
			clips: fly
				? { idle: fly, walk: fly }
				: { idle: roles.idle, walk: sprinting ? roles.run : roles.walk },
			riding: mounted,
			riderPose: scene.riderPose,
			items: scene.items,
			previous: this.previous,
			defaultDirection: this.#turn ?? startFacing(a.directions, scene)
		});
		const mountTravel = { velocity, facing: scene.facing, side };
		this.#turn = undefined;
		let attack: AttackChoice | undefined, turned: BodySequence | undefined;
		if (!paused) {
			const request = actions.step(dt);
			if (request && attacker) {
				// The mount attacks the way it faces: aim steers a rider's arm, not the mount's body.
				const { facing, sequence } = mountAttack(
					attacker,
					mountFacing(loco, scene.facing ?? 'south'),
					{
						moving: loco.moving,
						sprinting,
						flying: aloft,
						travel: this.#mountTurn(mountTravel)
					}
				);
				if (sequence) {
					attack = { sequence, sector: 'level' };
					actions.start(sequence, 'level', { id: attacker.id, rider: loco });
				} else {
					const { animations } = attacker.project.manifest.rig;
					const move = mountAttackClip(animations, attacker.roles)!;
					attack = { failure: { kind: 'no-direction', move, direction: facing } };
					actions.refused();
				}
			} else if (request) {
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
			if (swing && !swing.mount && aim && (aim.x || aim.y)) {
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
		const grounded = actions.grounded && !this.altitude;
		const attackScale = attackTravelScale({
			attacking: !!attackClip,
			grounded,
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

		// A mount finishes its swing the way it started, as a body on foot does, and its rider turns with it afterwards.
		const swung = actions.attack?.mount;
		const seen = swung ? { ...swung.rider, moving: loco.moving } : loco;
		let p: Presentation = input.pose ?? seen,
			actionCell: number | null = null;
		const jumping = airborne(actions.jump);
		const own = swung ? null : actions.attack;
		let leap: BodySequence | undefined, shown: BodySequence | undefined;
		if (!input.pose) {
			// The shown action: an attack, else the Jump art for the walking facing, else the walk itself.
			// Jump plays only in the walking facing, as in every exported runtime (roleFacing's exact rule). On a mount
			// the mount does the jumping: the rider keeps its riding pose. A hop in flight keeps the flight clip: there is no
			// floor to push off from or land on.
			leap =
				jumping && !mounted && !aloft ? actionSequence(a, roles.jump, loco.direction) : undefined;
			shown = own?.sequence ?? leap;
			if (shown) {
				// A held breath keeps its moved rows.
				const clip = shown.breath ? shown.derived! : shown.clip;
				p = resolvePreview(a, { clip, direction: shown.direction });
				actionCell = own ? actions.attackCell() : actions.jumpCell(shown);
			}
			// Without Jump art (or on a mount) the body holds its pose in the air and resumes its gait on landing.
			// Walk standing in for Run (no Run art in this facing) still steps with the faster ground speed.
			const gait =
				sprinting && seen.clip === roles.walk[0] ? { ...seen, requestedClip: seen.clip } : seen;
			// Flight on foot flaps like a flying mount: at its own pace hovering, faster sprinting, never restarting on a stop.
			this.clock = fly
				? advancePlayback({ ...loco, moving: true }, this.clock, dt * flightRate)
				: advancePlayback(
						seen,
						this.clock,
						jumping && !leap ? 0 : livePlaybackDelta(gait, velocity, dt, travelRate, roles.walk[0])
					);
		}
		const cell = actionCell ?? this.clock?.cell ?? p.cell;
		const clock = this.clock;
		if (this.#layered !== own) {
			this.#layered = own;
			const swing = own?.sequence;
			const fallback =
				swing && clock
					? liveActionFallback(
							scene.layering.on,
							grounded,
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
			loco: seen,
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
			mountDelta: jumping
				? 0
				: velocity.x || velocity.y
					? travelDelta(velocity, dt, travelRate)
					: Math.max(0, dt),
			flightRate,
			altitude: this.altitude,
			jumpPhase: jumping ? flightPhase(actions.jump) : null,
			mountAttackPhase: own ? null : actions.attackPhase,
			mountMotion: {
				moving: loco.moving,
				sprinting: loco.moving && sprinting,
				jumping,
				flying: aloft,
				...(swung && { attack: actions.attack!.sequence })
			},
			mountTravel
		};
	}

	/** The mount's travel with the way it faced last step. */
	#mountTurn(travel: PlayFrame['mountTravel']): NonNullable<MountMotion['travel']> {
		return { ...travel, previous: this.#mountPrevious, previousMountId: this.#mountId };
	}

	mountMotion(frame: PlayFrame): PlayFrame['mountMotion'] & Pick<MountMotion, 'travel'> {
		return { ...frame.mountMotion, travel: this.#mountTurn(frame.mountTravel) };
	}

	/** Both Play hosts use the mount's own timelines. Jump and Attack sample their own progress while its gait keeps
	 *  time. */
	mountFrame(view: MountView | undefined, frame: PlayFrame, dt: number): number | undefined {
		if (!view || view.mountId !== this.#mountId) {
			this.#mountClock = undefined;
			this.#mountGait = undefined;
			this.#mountPrevious = undefined;
			this.#mountId = view?.mountId;
		}
		if (!view) return undefined;
		this.#mountPrevious = view.gait;
		const attack = view.attacking ? frame.mountAttackPhase : null;
		if (view.gait && !view.lift) {
			this.#mountClock = undefined;
			const ground = view.travelPace ? travelDelta(frame.velocity, dt, frame.travelRate) : dt;
			this.#mountGait = advancePlayback(
				view.gait,
				this.#mountGait,
				frame.jumpPhase === null || view.jumping ? ground : 0
			);
			const phase = attack ?? (view.jumping ? frame.jumpPhase : null);
			return phase !== null
				? sampleMountFrame(view, 0, phase)
				: sampleMountFrame(view, this.#mountGait.elapsedMs);
		}
		this.#mountGait = undefined;
		// In the air the flap waits where it was and carries on after the swing.
		if (attack !== null) return sampleMountFrame(view, 0, attack);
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
