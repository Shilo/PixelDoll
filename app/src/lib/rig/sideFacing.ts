import type { DirectionName, Rig } from './rig.ts';

export type SideFacingAngle = NonNullable<Rig['sideFacingAngle']>;
export type HorizontalFacing = 'east' | 'west';

export const isHorizontalFacing = (direction: DirectionName): direction is HorizontalFacing =>
	direction === 'east' || direction === 'west';

export const southDiagonal = (direction: HorizontalFacing) =>
	direction === 'east' ? 'south-east' : 'south-west';

export const sideFacingAvailable = (view: Rig['view'], directions: readonly DirectionName[]) =>
	view === 'side' && directions.length > 0 && directions.every(isHorizontalFacing);

/** Art can face toward the viewer while the game still moves horizontally. */
export const artFacing = (rig: Pick<Rig, 'sideFacingAngle'>, direction: DirectionName) =>
	rig.sideFacingAngle === 45 && isHorizontalFacing(direction)
		? southDiagonal(direction)
		: direction;
