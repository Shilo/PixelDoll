/**
 * Facing and Play mode action selection, shared by PixelDoll's Play mode and every exported runtime. Ground coordinates:
 * x points east, y points north. Native runtimes (Godot, Unity) port these rules; keep them aligned.
 * @typedef {import('./types.d.ts').Manifest} FacingManifest
 * @typedef {{ x: number, y: number }} FacingVector
 * @typedef {{ clip: string, directions: readonly string[] }} RoleCandidate
 * @typedef {'gait' | 'attack' | 'exact'} RoleRule
 */

const FACING_DIAGONAL = Math.SQRT1_2;
/** Compass facings and their ground vectors. */
export const FACING_VECTORS = Object.freeze({
	south: Object.freeze({ x: 0, y: -1 }),
	east: Object.freeze({ x: 1, y: 0 }),
	north: Object.freeze({ x: 0, y: 1 }),
	west: Object.freeze({ x: -1, y: 0 }),
	'south-east': Object.freeze({ x: FACING_DIAGONAL, y: -FACING_DIAGONAL }),
	'north-east': Object.freeze({ x: FACING_DIAGONAL, y: FACING_DIAGONAL }),
	'south-west': Object.freeze({ x: -FACING_DIAGONAL, y: -FACING_DIAGONAL }),
	'north-west': Object.freeze({ x: -FACING_DIAGONAL, y: FACING_DIAGONAL })
});
/** An exact tie with no remembered facing turns to a side view first (north-east faces east), then front, then back. */
const FACING_TIE_ORDER = [
	'east',
	'west',
	'south',
	'north',
	'south-east',
	'north-east',
	'south-west',
	'north-west'
];
/** @param {string} id */
const facingKey = (id) => id.toLowerCase().replaceAll('-', '');

/**
 * The compass facing an id names, ignoring case and hyphens ("SouthEast" names south-east), or null.
 * @param {string | null | undefined} id
 * @returns {string | null}
 */
export function compassFacing(id) {
	if (typeof id !== 'string') return null;
	const key = facingKey(id);
	return Object.keys(FACING_VECTORS).find((facing) => facingKey(facing) === key) ?? null;
}

/**
 * The ground vector of a facing id, or null for an unknown one.
 * @param {string | null | undefined} id
 * @returns {FacingVector | null}
 */
export function facingVector(id) {
	const facing = compassFacing(id);
	return facing ? FACING_VECTORS[/** @type {keyof typeof FACING_VECTORS} */ (facing)] : null;
}

/** @param {FacingVector} a @param {FacingVector} b */
const facingDot = (a, b) => a.x * b.x + a.y * b.y;

/**
 * The facing among `directions` nearest in angle to `vector`. On an exact tie it keeps the first of `history` (the
 * current facing, then earlier ones) that is tied, else a side view, then front, then back. Returns the id as listed.
 * @template {string} T
 * @param {readonly T[]} directions
 * @param {FacingVector} vector
 * @param {readonly (string | null | undefined)[]} [history]
 * @returns {T | null}
 */
export function nearestFacing(directions, vector, history = []) {
	const valid = [...new Set(directions)].filter((id) => facingVector(id));
	if (!valid.length || !Number.isFinite(vector.x) || !Number.isFinite(vector.y)) return null;
	const length = Math.hypot(vector.x, vector.y);
	const u = length > 0 ? { x: vector.x / length, y: vector.y / length } : { x: 0, y: 0 };
	const scores = valid.map((id) => facingDot(u, /** @type {FacingVector} */ (facingVector(id))));
	const best = Math.max(...scores);
	const ties = valid.filter((_, i) => best - scores[i] <= 1e-8);
	for (const preference of history) {
		const match = preference && ties.find((id) => compassFacing(id) === compassFacing(preference));
		if (match) return match;
	}
	const rank = (/** @type {T} */ id) =>
		FACING_TIE_ORDER.indexOf(/** @type {string} */ (compassFacing(id)));
	return ties.sort((a, b) => rank(a) - rank(b))[0];
}

/**
 * The first candidate clip, in fallback order, that can face the way asked, and the facing it plays in.
 * - gait (idle, walk, run): the clip's facing nearest `toward` within 90° of `intended` (the character's own facing
 *   nearest the travel), `intended` itself when the clip has it. A clip only facing away falls through to the next.
 * - attack: the clip's facing nearest the aim `toward`, strictly less than 90° from it.
 * - exact (jump): only the `intended` facing itself.
 * @template {string} T
 * @param {readonly { clip: string, directions: readonly T[] }[]} candidates
 * @param {RoleRule} rule
 * @param {FacingVector} toward
 * @param {T | null} intended
 * @param {readonly (string | null | undefined)[]} [history] tie-break facings, current first
 * @returns {{ clip: string, direction: T } | null}
 */
export function roleFacing(candidates, rule, toward, intended, history = []) {
	const facing = facingVector(intended) ?? { x: 0, y: -1 };
	for (const { clip, directions } of candidates) {
		if (rule === 'exact') {
			if (intended && directions.includes(intended)) return { clip, direction: intended };
			continue;
		}
		const eligible = directions.filter((id) => {
			const vector = facingVector(id);
			return (
				!!vector &&
				(rule === 'attack' ? facingDot(vector, toward) > 1e-6 : facingDot(vector, facing) >= -1e-8)
			);
		});
		const direction =
			rule === 'gait' && intended && eligible.includes(intended)
				? intended
				: nearestFacing(eligible, toward, history);
		if (direction) return { clip, direction };
	}
	return null;
}

/** How each Play mode action picks its facing (roleFacing). */
export const ROLE_RULES = Object.freeze({
	idle: 'gait',
	walk: 'gait',
	run: 'gait',
	jump: 'exact',
	attack: 'attack',
	attackUp: 'attack',
	attackDown: 'attack'
});

/**
 * The clip and facing a Play mode action plays when asked to face `direction`, as PixelDoll's Play mode picks them:
 * the character's Play mode choices and fallbacks from `export.roles`, turned to the nearest facing that has art.
 * `previous` is the facing shown now and `previousIntended` the facing last asked for; they only settle exact ties.
 * Returns null for an unknown action or facing, or when no candidate can face that way.
 * @param {FacingManifest} manifest
 * @param {string} role
 * @param {string} direction
 * @param {string | null} [previous]
 * @param {string | null} [previousIntended]
 * @returns {{ clip: string, direction: string, intended: string | null } | null}
 */
export function resolveRole(manifest, role, direction, previous = null, previousIntended = null) {
	const roles = manifest.export?.roles;
	if (!roles || !Object.hasOwn(roles, role) || !Object.hasOwn(ROLE_RULES, role)) return null;
	const candidates = roles[/** @type {keyof typeof roles} */ (role)];
	const toward = facingVector(direction);
	if (!Array.isArray(candidates) || !toward) return null;
	const rule = ROLE_RULES[/** @type {keyof typeof ROLE_RULES} */ (role)];
	const declared = manifest.rig.directions.map((d) => d.id);
	const intended =
		rule === 'gait'
			? nearestFacing(declared, toward, [previous, previousIntended])
			: rule === 'exact'
				? (declared.find((id) => compassFacing(id) === compassFacing(direction)) ?? null)
				: null;
	const pick = roleFacing(
		candidates,
		rule,
		toward,
		intended,
		rule === 'attack' ? [previous] : [previous, previousIntended]
	);
	return pick && { ...pick, intended };
}
