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

/** @param {FacingVector} v @returns {FacingVector | null} the unit vector, zero for zero, null when not finite */
function unitAim(v) {
	if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) return null;
	const length = Math.hypot(v.x, v.y);
	return length > 1e-6 ? { x: v.x / length, y: v.y / length } : { x: 0, y: 0 };
}

/**
 * The facing a character starts in: south, else east, else its first facing.
 * @template {string} T
 * @param {readonly T[]} declared
 * @returns {T | null}
 */
export function startFacing(declared) {
	return (
		declared.find((id) => compassFacing(id) === 'south') ??
		declared.find((id) => compassFacing(id) === 'east') ??
		declared[0] ??
		null
	);
}

/**
 * The character's own facing for a gait: the declared facing nearest the travel, or, standing still, the first of
 * `history` it declares, else its starting facing.
 * @template {string} T
 * @param {readonly T[]} declared
 * @param {FacingVector} travel ground vector; zero when standing still
 * @param {readonly (string | null | undefined)[]} history the facing shown now first
 * @returns {T | null}
 */
export function gaitIntent(declared, travel, history) {
	const u = unitAim(travel);
	if (!u) return null;
	if (u.x || u.y) return nearestFacing(declared, u, history);
	for (const preference of history) {
		const match =
			preference && declared.find((id) => compassFacing(id) === compassFacing(preference));
		if (match) return match;
	}
	return startFacing(declared);
}

/**
 * The attack clip and facing for an aim, as Play mode picks them. A zero aim attacks along the facing shown now. A
 * side-scroller shows only side profiles: the aim's side, or the side shown now when aimed near vertically.
 * @template {string} T
 * @param {readonly { clip: string, directions: readonly T[] }[]} candidates
 * @param {FacingVector} aim ground vector
 * @param {string | null | undefined} current the facing shown now
 * @param {boolean} [side]
 * @returns {{ toward: FacingVector, pick: { clip: string, direction: T } | null }}
 */
export function attackFacing(candidates, aim, current, side = false) {
	const facing = facingVector(current) ?? FACING_VECTORS.south;
	const u = unitAim(aim) ?? { x: 0, y: 0 };
	const along = u.x || u.y ? u : facing;
	const toward = side
		? { x: Math.abs(along.x) > 0.25 ? Math.sign(along.x) : Math.sign(facing.x) || 1, y: 0 }
		: along;
	const shown = side
		? candidates.map(({ clip, directions }) => ({
				clip,
				directions: directions.filter((id) => {
					const v = facingVector(id);
					return !!v && v.x === toward.x && v.y === 0;
				})
			}))
		: candidates;
	return { toward, pick: roleFacing(shown, 'attack', toward, null, [current]) };
}

/**
 * How playing a role's pick continues from the clip playing now, as Play mode's clock does. A gait that keeps its clip
 * and whether it is moving keeps its progress through a turn (turn); one that starts or stops moving on the same clip
 * starts over (restart). `moving` is what to remember for the next call: true for walk and run, false for idle, null
 * for other roles. `draw`: an attack takes stowed items back out first (setStowed(false)), as Play mode does.
 * @param {string} role
 * @param {string} clip the pick's clip
 * @param {string | null | undefined} playing the clip playing now
 * @param {boolean | null | undefined} movingNow what the last call returned as `moving`
 */
export function roleStep(role, clip, playing, movingNow) {
	const rule = Object.hasOwn(ROLE_RULES, role)
		? ROLE_RULES[/** @type {keyof typeof ROLE_RULES} */ (role)]
		: undefined;
	if (rule !== 'gait')
		return { turn: false, restart: false, moving: null, draw: rule === 'attack' };
	const moving = role !== 'idle';
	const same = clip === playing && typeof movingNow === 'boolean';
	return {
		turn: same && moving === movingNow,
		restart: same && moving !== movingNow,
		moving,
		draw: false
	};
}

/** A role request's direction as text, for messages. @param {unknown} direction */
export const roleAskText = (direction) =>
	typeof direction === 'string' ? direction : JSON.stringify(direction);

/**
 * The clip and facing a Play mode action plays, as PixelDoll's Play mode picks them: the character's Play mode choices
 * and fallbacks from `export.roles`, turned to the nearest facing that has art. `direction` is a compass id or a
 * movement or aim vector in screen space ({ x: right, y: down }); a zero vector keeps the facing shown now.
 * `previous` is the facing shown now and `previousIntended` the facing last asked for; they settle exact ties. `side`
 * plays attacks in side profiles, as the Side-scroller does. Returns null for an unknown action or facing, or when no
 * candidate can face that way.
 * @param {FacingManifest} manifest
 * @param {string} role
 * @param {string | FacingVector} direction
 * @param {string | null} [previous]
 * @param {string | null} [previousIntended]
 * @param {boolean} [side]
 * @returns {{ clip: string, direction: string, intended: string | null } | null}
 */
export function resolveRole(
	manifest,
	role,
	direction,
	previous = null,
	previousIntended = null,
	side = false
) {
	const roles = manifest.export?.roles;
	if (!roles || !Object.hasOwn(roles, role) || !Object.hasOwn(ROLE_RULES, role)) return null;
	const candidates = roles[/** @type {keyof typeof roles} */ (role)];
	const aim =
		direction && typeof direction === 'object'
			? { x: Number(direction.x), y: -Number(direction.y) }
			: facingVector(direction);
	if (!Array.isArray(candidates) || !aim || !unitAim(aim)) return null;
	const rule = ROLE_RULES[/** @type {keyof typeof ROLE_RULES} */ (role)];
	const declared = manifest.rig.directions.map((d) => d.id);
	if (rule === 'attack') {
		const { pick } = attackFacing(candidates, aim, previous, side);
		return pick && { ...pick, intended: null };
	}
	const history = [previous, previousIntended];
	const intended = gaitIntent(declared, aim, history);
	if (rule === 'exact') {
		const pick = roleFacing(candidates, 'exact', aim, intended);
		return pick && { ...pick, intended };
	}
	const travel = unitAim(aim);
	const toward = travel && (travel.x || travel.y) ? travel : (facingVector(intended) ?? aim);
	const pick = roleFacing(candidates, 'gait', toward, intended, history);
	return pick && { ...pick, intended };
}
