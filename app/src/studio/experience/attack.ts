// Directional attacks in the live views (docs/design/live-view-controls-plan.md). Aim is separate from travel: the attack
// faces where it is aimed and leaves the remembered walking facing alone. It never turns the body away from the aim.
import type { DirectionName } from '../../lib/store/manifest.ts';
import type { LiveClips } from './liveRoles.ts';
import { COMPASS, directionInfo, dot, nearestDirection, unit, type Vector } from './movement.ts';
import {
	roleCandidates,
	type BodySequence,
	type Presentation,
	type PresentationAvailability
} from './presentation.ts';
import { CLIP_RECIPES } from '../../lib/rig/derivedClips.ts';
import { attackFacing } from '../../lib/runtime/facing.js';

export type AttackFailure =
	{ kind: 'no-attack' } | { kind: 'no-direction'; move: string; direction: DirectionName | null };
export type AttackSector = 'up' | 'down' | 'level';
export type AttackChoice =
	{ sequence: BodySequence; sector: AttackSector } | { failure: AttackFailure };

/** An attack with nothing to play: the body holds `cell` of the pose it shows for as long as an attack made from that
 *  clip would last, so the attack still happens without snapping to Standing. */
export function heldAttack(pose: Presentation, cell: number): BodySequence | undefined {
	if (!pose.clip || !pose.direction) return;
	const ms = CLIP_RECIPES.attack.duration(pose.sequence?.duration ?? 0);
	return {
		clip: pose.clip,
		direction: pose.direction,
		frames: [{ cell, ms }],
		duration: ms,
		held: true,
		...(pose.sequence?.breath && {
			derived: pose.sequence.derived,
			breath: pose.sequence.breath
		})
	};
}

/** Degrees past the 45° boundary an aim must cross to change sector while an attack turns, so it never flickers there. */
const SECTOR_DEADBAND = 8;

/** Side-scroller aim more than 45° from level plays Attack up or Attack down. An attack turning mid-swing passes its
 * `current` sector and keeps it until the aim leaves the boundary's deadband. */
export function attackSector(aim: Vector, current?: AttackSector): AttackSector {
	const u = unit(aim);
	const sector = Math.abs(u.y) > Math.abs(u.x) + 1e-9 ? (u.y > 0 ? 'up' : 'down') : 'level';
	if (!current || sector === current) return sector;
	const angle = (Math.atan2(Math.abs(u.y), Math.abs(u.x)) * 180) / Math.PI;
	const near = Math.abs(angle - 45) < SECTOR_DEADBAND;
	return near && (current === 'level' || current === (u.y > 0 ? 'up' : 'down')) ? current : sector;
}

/**
 * The attack clip and facing for an aim in ground coordinates (x east, y north or up). Top-down faces the nearest
 * authored direction within 90° of the aim. Side-scroller keeps a side profile: a near-vertical aim keeps the current
 * horizontal facing, so small changes never flip the sprite. A zero aim attacks along `facing`.
 */
export function resolveAttack(
	a: PresentationAvailability,
	clips: LiveClips,
	aim: Vector,
	options: {
		side: boolean;
		facing: DirectionName | null;
		/** The sector of an attack turning mid-swing, held through the boundary's deadband. */
		sector?: AttackSector;
	}
): AttackChoice {
	const facing = directionInfo(options.facing ?? '')?.vector ?? { x: 0, y: -1 };
	let u = unit(aim);
	if (!u.x && !u.y) u = facing;
	const sector = options.side ? attackSector(u, options.sector) : 'level';
	const chain =
		sector === 'up' ? clips.attackUp : sector === 'down' ? clips.attackDown : clips.attack;
	// The first Attack clip with any art names the gap when none can face the aim.
	const missing = chain.find((clip) => a.animations.get(clip)?.size);
	// The attack faces the way every exported runtime faces it (facing.js), side profiles only in the Side-scroller.
	const { toward, pick } = attackFacing(roleCandidates(a, chain), u, options.facing, options.side);
	if (pick) return { sequence: a.animations.get(pick.clip)!.get(pick.direction)!, sector };
	return {
		failure: missing
			? // The aimed compass direction, not a facing the character happens to have.
				{
					kind: 'no-direction',
					move: missing,
					direction: nearestDirection(
						COMPASS.map((d) => d.id),
						toward
					)
				}
			: { kind: 'no-attack' }
	};
}
