// Rig contract (manifest-spec §2 `Rig`), per-cell hashes, baseHash and validation.
import { sha256, stableStringify } from '../image/hash.ts';
import type { Img } from '../image/png.ts';
import type { MountLink } from './mount-link.ts';
import type { Layer } from '../store/manifest.ts';

export type DirectionName =
	'south' | 'south-east' | 'east' | 'north-east' | 'north' | 'north-west' | 'west' | 'south-west';
export const DIRECTIONS: DirectionName[] = [
	'south',
	'south-east',
	'east',
	'north-east',
	'north',
	'north-west',
	'west',
	'south-west'
];
/** Thumbnail facings, most front-facing first: a character drawn only east and west, or only north, still gets a portrait. */
export const PORTRAIT_FACINGS: readonly DirectionName[] = [
	'south',
	'south-east',
	'south-west',
	'east',
	'west',
	'north-east',
	'north-west',
	'north'
];
export type Sha256 = `sha256:${string}`;
export type AnchorId = 'head' | 'neck' | 'hand_r' | 'hand_l' | 'hip' | 'foot_r' | 'foot_l';
export const ANCHORS: AnchorId[] = ['head', 'neck', 'hand_r', 'hand_l', 'hip', 'foot_r', 'foot_l'];

export interface RigDirection {
	id: DirectionName;
	mirrorOf?: DirectionName;
}
/** API keypoint (manifest-spec v1.3): x/y 0..1 of the cell, the character's left/right, z omitted. */
export interface Keypoint {
	label: string;
	x: number;
	y: number;
	/** skeleton-v3 hints, 0-255 nearness (about 128 at the body) and draw order; see armDepth in poses.ts. */
	depth?: number;
	z_index?: number;
}
/** Padded rest rotation: first frame of every clip and the source of every item keyframe. */
export interface RestView {
	image: Sha256;
	/** Original compass artwork retained for PixelLab's eight-view registration. */
	registrationImage?: Sha256;
	keypoints: Keypoint[];
	registrationOnly?: true;
}
/** How one clip-direction was made. Stored, never regenerated (PixelLab is not bit-repeatable). */
export interface ClipSource {
	route: 'skeleton-v3' | 'pixminimax' | 'v3' | 'import';
	reference: Sha256;
	referenceKeypoints?: Keypoint[];

	keypoints?: Keypoint[][]; // [cell][18]: the sequence sent to raw skeleton-v3; items are posed with exactly this
	motion?: string; // "managed-skeleton-v3:walking-8-frames" | "authored:slash" | "pixminimax:<text>"
	measured?: Keypoint[][]; // [cell][18]: re-estimated on the frozen frames (QA, anchors)
	processing?: {
		version: 'near-rest-v1';
		rawPaletteFit: number;
		rawOutliers: number;
		changedPixels: number;
		remainingOutliers: number;
		changedFrames: number[];
		rawInputHashes: Sha256[];
		inputHashes: Sha256[];
	};
	/** Motion sources only: PixelLab sent the start frame back first and it was dropped by position, with the IoU of its
	 *  opaque silhouette against the standing the motion started from (evidence only, never a gate). */
	motionEcho?: { maskIoU: number };
	/** Motion sources only: frames of the motion whose joint check found none, bridged from their measured neighbors (evidence
	 *  only, never a gate; the body render's own frames were all measured). */
	motionBridged?: number[];
	provenance: number[]; // indexes into the base item's provenance
}
export type ItemDrawing = 'anchor' | 'skeleton' | 'sheet';
/** Editable contact in body-frame pixel-edge coordinates, tied to the displayed artwork. */
export interface RiderSeatPoint {
	x: number;
	y: number;
	body: Sha256;
	source: DirectionName;
}
/** Displayed mount-facing correction in sprite pixels, positive right and down. */
export type MountSeatOffset = Pick<RiderSeatPoint, 'x' | 'y'>;
export type MountSeatOffsets = Partial<Record<DirectionName, MountSeatOffset>>;

/** A local correction bound to one saved source cell and its original measured points. */
export interface AnimationJointObservation {
	readonly version: 1;
	readonly id: string;
	readonly parentId: string | null;
	readonly image: Sha256;
	readonly binding: string;
	readonly edits: readonly Readonly<Pick<Keypoint, 'label' | 'x' | 'y'>>[];
}

export interface RigAnimation {
	/** Internal key of every frame, job and draft of the move; never changes. Exports use `exportId` when set. */
	id: string;
	kind?: 'state' | 'move';
	/** Display name the user gave the move; absent = derived from `id`. */
	name?: string;
	/** Game-facing ID in exports (`play(id)`); absent = `id`. */
	exportId?: string;
	/** Export metadata: views with base frames; absent in editable rigs until sheets are built. */
	directions?: DirectionName[];
	seatPoints?: Partial<Record<DirectionName, RiderSeatPoint>>;
	/** Exported contact in signed pixels from the rider pivot, in the displayed facing. */
	riderSeat?: Partial<Record<DirectionName, { x: number; y: number }>>;
	cells: number;
	/** Serialized playback metadata; app previews and sharing always loop. */
	loop: boolean;
	/** Explicit Add a move choice; omitted when global Export preferences supply the default. */
	moveLoop?: boolean;
	/** Explicit Add a move choice of how items are drawn on this move: on its own frames ('anchor'), posed as a separate
	 *  body ('skeleton') or on every view's frames in one reviewed sheet ('sheet'); omitted when Settings > Creation supplies
	 *  the default. */
	itemDrawing?: ItemDrawing;
	frames: { cell: number; ms: number }[];
	source?: {
		endpoint: string;
		mode?: string;
		template_animation_id?: string;
		action_description?: string;
	};
	sources?: Partial<Record<DirectionName, ClipSource>>; // v1.3: generated directions only (mirrors derive)
	jointObservations?: Partial<Record<DirectionName, Record<number, AnimationJointObservation>>>;
}
/** points[anim][dir][cell] = [x, y] pixel index (column, row). Mirrored directions included. */
export type AnchorTrack = Record<string, Partial<Record<DirectionName, [number, number][]>>>;
export interface Rig {
	sideFacingAngle?: 22.5 | 45;
	view?: 'low top-down' | 'high top-down' | 'side';
	template?: string;
	cell: { w: number; h: number };
	pivot: { x: number; y: number }; // pixel-edge coords
	directions: RigDirection[];
	animations: RigAnimation[];
	mountSeatOffsets?: MountSeatOffsets;
	/** @internal Studio-only; exports drop it and write mount.json. */
	mount?: MountLink;
	baseItem: string;
	baseHash: Sha256;
	pad?: { x: number; y: number }; // translation applied at freeze (48 px base padded to 64: x 8, y 12)
	/** Export world unit (pixels per unit) kept when Frame size changed the cell; default: the cell width. */
	pixelsPerUnit?: number;
	/** Rows each direction's standing art sits below the view PixelLab registered for it (Adjust frame moved the character
	 *  since): managed motion frames, drawn from the registered views, are placed this much lower. Absent = 0; reset by a new
	 *  registration. */
	artOffset?: Partial<Record<DirectionName, number>>;
	rest?: Partial<Record<DirectionName, RestView>>; // original standing views, including unused views retained for account reconnection
	anchors?: Partial<Record<AnchorId, AnchorTrack>>;
}

/** The one-frame move of the standing views that characters are created and imported with (UI "Default"). Not `rest`, which
 * names the item pipeline's pseudo cells (items.ts restKey); the reserved id a user's move can never take. */
export const DEFAULT_MOVE = 'default';
/** A humanoid (mannequin) body: estimate-skeleton and Skeleton V3 fit only its 18 humanoid joints, so a four-legged
 *  (quadruped template) body is neither measured nor posed on them. Absent means a mannequin (older and setup rigs). */
export const humanoidBody = (rig: Pick<Rig, 'template'>) =>
	!rig.template || rig.template === 'mannequin';

export function pinnedArtwork(rig: Rig): Sha256[] {
	return [
		...Object.values(rig.rest ?? {}).flatMap((rest) =>
			rest?.registrationImage ? [rest.registrationImage] : []
		),
		...rig.animations.flatMap((animation) =>
			Object.values(animation.sources ?? {}).flatMap((source) =>
				source?.referenceKeypoints ? [source.reference] : []
			)
		)
	];
}
/** Stored standing provenance remains valid when local garment-region encoding changes only the base's color hashes. */
export function matchesStanding(
	rig: Rig,
	anim: RigAnimation,
	dir: DirectionName,
	image: Sha256 | null | undefined
): boolean {
	const rest = rig.rest?.[dir]?.image,
		source = anim.sources?.[dir];
	return (
		anim.cells === 1 &&
		!!image &&
		!!rest &&
		(image === rest || (source?.motion === 'imported-rest' && source.reference === rest))
	);
}
/** Pixels per world unit for engine exports: the cell width, or the width a resized character had (Frame size). */
export const exportUnit = (rig: Pick<Rig, 'cell' | 'pixelsPerUnit'>) =>
	rig.pixelsPerUnit ?? rig.cell.w;
export const cellKey = (anim: string, dir: DirectionName, cell: number) => `${anim}/${dir}/${cell}`;
export const defaultMs = (anim: string) => (anim.includes('idle') ? 150 : 100);
export const playlist = (cells: number, ms: number) =>
	Array.from({ length: cells }, (_, cell) => ({ cell, ms }));

export const cellHash = async (im: Img): Promise<Sha256> =>
	`sha256:${await sha256(new Uint8Array(im.data.buffer, im.data.byteOffset, im.data.byteLength))}`;

/** Canonical cell order: animations, then directions, then cell index (rig array order). */
export function cellKeys(rig: Pick<Rig, 'directions' | 'animations'>): string[] {
	return rig.animations.flatMap((a) =>
		rig.directions.flatMap((d) => Array.from({ length: a.cells }, (_, i) => cellKey(a.id, d.id, i)))
	);
}

export function storedCellHashes(
	rig: Pick<Rig, 'directions' | 'animations'>,
	cells: Layer['cells']
): Record<string, Sha256> {
	const hashes: Record<string, Sha256> = {};
	for (const key of cellKeys(rig)) {
		const [anim, dir, index] = key.split('/') as [string, DirectionName, string];
		const hash = cells?.[anim]?.[dir]?.[Number(index)];
		if (hash) hashes[key] = hash;
	}
	return hashes;
}

/** sha256 over the cell hashes joined by "\n" in canonical order. */
export async function baseHashOf(
	rig: Pick<Rig, 'directions' | 'animations'>,
	hashes: Record<string, Sha256>
): Promise<Sha256> {
	return `sha256:${await sha256(
		cellKeys(rig)
			.map((k) => hashes[k] ?? 'missing')
			.join('\n')
	)}`;
}

const ID = /^[a-z0-9][a-z0-9_-]*$/;
export const validAnimationId = (id: string): boolean => ID.test(id);

/** The rig without move names and export IDs, which never change artwork or fitting. */
export const rigContent = ({
	mountSeatOffsets: _mountSeatOffsets,
	mount: _mount,
	...rig
}: Rig): Rig => ({
	...rig,
	animations: rig.animations.map(
		({ name: _name, exportId: _exportId, seatPoints: _seatPoints, ...animation }) => animation
	)
});

/** Playback preferences, move names and appearance descriptions do not change paid artwork inputs. */
export const rigArtworkVersion = (
	{ mountSeatOffsets: _mountSeatOffsets, mount: _mount, ...rig }: Rig,
	character: unknown
): string =>
	stableStringify({
		rig: {
			...rig,
			animations: rig.animations.map(
				({
					loop: _loop,
					moveLoop: _moveLoop,
					itemDrawing: _itemDrawing,
					name: _name,
					exportId: _exportId,
					seatPoints: _seatPoints,
					...animation
				}) => animation
			)
		},
		character:
			character && typeof character === 'object' && 'id' in character && 'looks' in character
				? character.id || undefined
				: character
	});

/** Preserve archived playback metadata and the saved item-drawing choice through artwork/pose publication. */
export function retainPlaybackChoices(next: Rig, current: Rig): void {
	for (const animation of next.animations) {
		const saved = current.animations.find((a) => a.id === animation.id);
		if (saved?.moveLoop !== undefined) animation.moveLoop = saved.moveLoop;
		animation.loop = animation.moveLoop ?? saved?.loop ?? true;
		if (!saved) continue;
		if (saved.itemDrawing) animation.itemDrawing = saved.itemDrawing;
		else delete animation.itemDrawing;
	}
}

/** Invariants of a frozen rig. Returns human-readable errors (empty = valid). */
export function validateRig(rig: Rig, hashes?: Record<string, Sha256>): string[] {
	const e: string[] = [];
	const { w, h } = rig.cell;
	if (w !== h || !Number.isInteger(w) || w < 32 || w > 256)
		e.push(`cell ${w}x${h}: must be a square of 32–256 whole pixels`);
	const { x, y } = rig.pivot;
	if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > w || y < 0 || y > h)
		e.push(`pivot ${x},${y} outside 0..${w}`);
	if (
		rig.pixelsPerUnit !== undefined &&
		!(Number.isFinite(rig.pixelsPerUnit) && rig.pixelsPerUnit > 0)
	)
		e.push(`pixelsPerUnit ${rig.pixelsPerUnit}: must be a positive number`);
	for (const [dir, rows] of Object.entries(rig.artOffset ?? {}))
		if (!DIRECTIONS.includes(dir as DirectionName) || !Number.isInteger(rows))
			e.push(`artOffset ${dir} ${rows}: must be whole rows of a known direction`);
	const ids = rig.directions.map((d) => d.id);
	if (!rig.directions.length) e.push('no directions');
	if (new Set(ids).size !== ids.length) e.push('duplicate direction');
	for (const d of rig.directions) {
		if (!DIRECTIONS.includes(d.id)) e.push(`unknown direction ${d.id}`);
		if (d.mirrorOf && !rig.directions.some((s) => s.id === d.mirrorOf && !s.mirrorOf))
			e.push(`${d.id}.mirrorOf ${d.mirrorOf} is not a generated direction of the rig`);
	}
	if (!rig.animations.length) e.push('no animations');
	if (new Set(rig.animations.map((a) => a.id)).size !== rig.animations.length)
		e.push('duplicate animation id');
	for (const a of rig.animations) {
		if (!ID.test(a.id)) e.push(`animation id "${a.id}" must match ${ID}`);
		if (!Number.isInteger(a.cells) || !(a.cells >= 1)) e.push(`${a.id}: no cells`);
		if (typeof a.loop !== 'boolean') e.push(`${a.id}: loop must be true or false`);
		if (a.moveLoop !== undefined && typeof a.moveLoop !== 'boolean')
			e.push(`${a.id}: moveLoop must be true or false`);
		if (
			a.itemDrawing !== undefined &&
			a.itemDrawing !== 'anchor' &&
			a.itemDrawing !== 'skeleton' &&
			a.itemDrawing !== 'sheet'
		)
			e.push(`${a.id}: itemDrawing must be anchor, skeleton or sheet`);
		if (!a.frames.length) e.push(`${a.id}: empty playlist`);
		for (const f of a.frames)
			if (
				!Number.isInteger(f.cell) ||
				!(f.cell >= 0 && f.cell < a.cells) ||
				!Number.isInteger(f.ms) ||
				f.ms <= 0
			)
				e.push(`${a.id}: bad frame ${JSON.stringify(f)}`);
	}
	if (!/^sha256:[0-9a-f]{64}$/.test(rig.baseHash)) e.push('baseHash missing');
	for (const [id, track] of Object.entries(rig.anchors ?? {}))
		for (const a of rig.animations)
			for (const d of rig.directions) {
				const pts = track?.[a.id]?.[d.id];
				if (pts && pts.length !== a.cells)
					e.push(`anchor ${id} ${a.id}/${d.id}: ${pts.length} points for ${a.cells} cells`);
			}
	if (hashes) for (const k of cellKeys(rig)) if (!hashes[k]) e.push(`cell ${k} missing`);
	return e;
}

export async function selfTest() {
	const im: Img = { w: 1, h: 1, data: new Uint8ClampedArray([1, 2, 3, 255]) };
	const h = await cellHash(im);
	console.assert(
		h === `sha256:${await sha256(new Uint8Array([1, 2, 3, 255]))}`,
		'cellHash = sha256 of RGBA'
	);
	const rig: Rig = {
		cell: { w: 64, h: 64 },
		pivot: { x: 32, y: 60 },
		directions: [{ id: 'south' }, { id: 'east' }, { id: 'west', mirrorOf: 'east' }],
		animations: [{ id: 'idle', cells: 2, loop: true, frames: playlist(2, defaultMs('idle')) }],
		baseItem: 'base',
		baseHash: 'sha256:x'
	};
	console.assert(
		cellKeys(rig).join() ===
			'idle/south/0,idle/south/1,idle/east/0,idle/east/1,idle/west/0,idle/west/1',
		'cellKeys order'
	);
	const hashes = Object.fromEntries(cellKeys(rig).map((k) => [k, h]));
	rig.baseHash = await baseHashOf(rig, hashes);
	console.assert(
		validateRig(rig, hashes).length === 0,
		`valid rig: ${validateRig(rig, hashes).join('; ')}`
	);
	const swapped = { ...hashes, 'idle/south/0': 'sha256:other' as Sha256 };
	console.assert((await baseHashOf(rig, swapped)) !== rig.baseHash, 'baseHash depends on cells');
	const bad: Rig = {
		...rig,
		cell: { w: 31, h: 31 },
		directions: [{ id: 'west', mirrorOf: 'east' }],
		animations: [{ id: 'Walk', cells: 2, loop: true, frames: [{ cell: 2, ms: 0 }] }]
	};
	console.assert(
		validateRig(bad).length === 5,
		`invalid rig errors: ${validateRig(bad).join('; ')}`
	);
	console.assert(rig.animations[0].frames[0].ms === 150 && defaultMs('walk') === 100, 'default ms');
}
