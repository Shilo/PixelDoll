// pixeldoll/3 manifest types (docs/manifest-spec.md §2). Rig types live in rig/rig.ts.
import type { Img } from '../image/png.ts';
import type { DirectionName, Rig, Sha256 } from '../rig/rig.ts';
import type { PlayChoices } from './playChoices.ts';
export type {
	ClipSource,
	DirectionName,
	Keypoint,
	RestView,
	Rig,
	RigAnimation,
	RigDirection,
	Sha256
} from '../rig/rig.ts';

export type Hex = `#${string}`;
export type CellKey = `${string}/${DirectionName}/${number}`;
export const CURRENT_FORMAT = 'pixeldoll/3' as const;
export const SHEET_LAYOUT = 'pixeldoll-sheets/4';
export const supportedFormat = (value: unknown): value is Manifest['format'] =>
	value === CURRENT_FORMAT;

export interface Manifest {
	format: typeof CURRENT_FORMAT;
	name: string;
	exportId?: string;
	app: string;
	rig: Rig;
	materials: Material[];
	slots: Slot[]; // array order = tie-break for equal z
	items: Item[]; // includes the base (saved slot "body", exported as "base")
	presets: Preset[]; // presets[0] = default
	/** @internal Studio-only; exports drop it and write what it resolves to. */
	play?: PlayChoices;
	export?: ExportInfo;
	/** Precut, source-color layers and frame-pair registration, present in enabled engine exports. */
	actionLayers?: ActionLayers;
}

export interface ActionLayers {
	planes: ActionPlane[];
	pairs: {
		walk: string;
		action: string;
		direction: DirectionName;
		upperCells: number;
		blocked: string[];
		/** Row-major by lower cell and then upper cell. A cell stores the fit correction after subtracting hip anchors. */
		cells: ({ x: number; y: number } | null)[];
	}[];
}

export interface ActionPlane {
	clip: string;
	part: 'lower' | 'upper';
	anchors: { direction: DirectionName; cells: ([number, number] | null)[] }[];
}

export interface Material {
	id: string;
	label: string;
	ramp: Hex[];
	variants: Record<string, Hex[]>;
	linkTo?: string;
	owner: string;
	/** v2 approved baseline, used when an outfit has no explicit selection. */
	defaultVariant?: string;
}

export type SlotProfile =
	| 'body'
	| 'feet'
	| 'legs'
	| 'torso_inner'
	| 'waist'
	| 'torso_outer'
	| 'shoulders'
	| 'arm_acc'
	| 'arms'
	| 'neck'
	| 'back'
	| 'facial_hair'
	| 'hair'
	| 'face_acc'
	| 'head'
	| 'off_hand'
	| 'main_hand'
	| 'underwear'
	| 'accessory';

/** A Wardrobe slot's drawing: its behavior profile, an animal's gear, or a generic icon for custom categories. */
export type SlotIcon = SlotProfile | 'saddle' | 'armor' | 'paw' | 'tail' | 'tag' | 'star' | 'gem';

export interface Slot {
	id: string;
	label?: string;
	origin?: Exclude<SlotProfile, 'accessory'>;
	profile?: SlotProfile;
	/** A slot without one draws its profile's icon. */
	icon?: SlotIcon;
	wardrobeOrder?: number;
	wardrobeHidden?: boolean;
	promptTemplate?: string;
	z: number;
	bgZ?: number;
	class: 'base' | 'rigid' | 'held' | 'worn';
	anchor?: string;
	/** @internal Custom categories only: the joint their items follow where they have no frames ("Moves with"); absent = the
	 *  default (the derived back point for the back profile, else `anchor`).
	 *  Follow only: generation, sharing and hand rules keep reading `anchor`. */
	joint?: 'head' | 'neck' | 'back' | 'hand_r' | 'hand_l' | 'hip' | 'foot_r' | 'foot_l';
	required?: boolean;
	hides?: string[];
	clips?: string[]; // B14: slots tucked under this slot's item (hair under a helmet: only what hangs below the brim shows); hides wins
	zOverrides?: ZOverride[];
	band?: boolean;
}
export interface ZOverride {
	layer: LayerRole;
	z: number;
	dir?: DirectionName;
	anim?: string;
	cell?: number;
}

export interface Item {
	/** Reviewed/generated target cells, including intentional transparent cells. Every equipment item has one; the base has none. */
	coverage?: CellKey[];
	/** Preview of a generating draft only (never saved): target cells whose calls have not landed yet. */
	pending?: CellKey[];
	id: string;
	name: string;
	exportId?: string;
	slot: string;
	/** @internal Original drawing settings when a saved item was moved as drawn to a different profile. */
	drawnFor?: string;
	/** @internal Restore the two-handed setting if this item returns to a held slot. */
	twoHandedOutsideSlot?: true;
	status: 'draft' | 'accepted' | 'stale';
	mirror: 'flip' | 'generate';
	hides?: string[];
	/** Slots its slot's `clips` would tuck that this item shows whole instead (a crown over full hair). Off by default. */
	untucks?: string[];
	variantOf?: string; // B14 export only: baked "<item>~<under>" copy of item `variantOf` tucked under item `under` (slot.clips)
	under?: string;
	/** View and export only: the `<item>@stowed` variant of held item `variantOf`, drawn instead of it while the doll is
	 *  stowed (docs/manifest-spec.md). It has no covers, so the tuck variant rule never picks it. */
	stowed?: true;
	/** Export-only body variant requiring every listed equipped item. Canonical owner stays `variantOf`. */
	underAll?: string[];
	materials: string[];
	regions?: 'shirt-shorts'; // B15 base only: garment grays carry their region in the blue LSB (even = shirt, odd = shorts)
	/** @internal Split base only: the garment grays that are not cloth (eyes, hair, feet) carry an odd red LSB, cloth an even
	 *  one. Absent on a body split before that mark: its Shirt and Shorts keep those grays. */
	bareGrays?: true;
	prompt: string;
	layers: Layer[];
	baseHash: Sha256;
	route?: 'skeleton-pose' | 'inpaint-grid' | 'ea2-anchor' | 'diff'; // manifest-spec v1.3
	key?: 'green' | 'magenta' | 'blue' | 'azure';
	dressed?: Partial<Record<DirectionName, Sha256>>; // skeleton-pose: dressed chroma keyframes
	/** Standing clip bound to retained dressed references, including items made before rig setup. */
	standing?: string;
	/** @internal Where the item has no frames: hide it, or show its Standing art moved ('move') or moved and turned ('turn') with its
	 *  slot's joint (docs/architecture/joint-follow.md). Absent = the slot's default. Exports bake the frames and drop it. */
	follow?: 'off' | 'move' | 'turn';
	/** Held items, saved projects only: the look drawn instead of the hand art while the character is stowed. Views and
	 *  exports turn it into the `<item>@stowed` variant (compose/stow.ts); exported manifests never carry the field. */
	stow?: ItemStow;
	/** @internal Held items: stay in the hand while the character is stowed (a torch, a shield on the arm). Views and exports draw
	 *  the item's own layers as its `<item>@stowed` variant then; a saved `stow` look waits until this is off. */
	keepInHand?: true;
	/** Base px this item hides per cell (ear tips under a hood), as sorted y * rig.cell.w + x indices; generated directions only
	 *  (a mirrored direction flips its source). Studio clears them while the item is worn; exports bake each valid equipment combination. */
	baseCut?: Record<string, Partial<Record<DirectionName, (number[] | null)[]>>>;
	anchorCell?: CellKey; // ea2-anchor: design-call cell passed as frame 1 to later calls
	provenance: Provenance[];
	designWarnings?: string[]; // explicitly accepted keyframe design issues, retained when move QA is replaced
	paletteRepairs?: ItemPaletteRepair[]; // explicit local edits; paid source provenance and historical QA remain intact
	/** Frames the user replaced from edited PNGs (Fix frames), oldest first: history for Undo and Restore originals, never read
	 *  by compose or export. Keeping the earlier hashes here also keeps their pixels stored. */
	frameEdits?: ItemFrameEdit[];
	qa?: ItemQa; // not read by compose/export
	/** The source item and the length of the provenance copied with it, before fitting on this character. */
	copiedFrom?: { id: string; name: string; item?: string; inheritedReceipts?: number };
	/** A free approximate re-fit of the copied item onto this body: the frames whose checks failed, to look at (may be empty). */
	refit?: RefitNote[];
	/** A free copy of another body's item worn as drawn there, without fitting: its pixels are unchanged and keep their place in
	 *  the frame, so it may float, clip or leave gaps. Lists what was approximated (may be empty). Never shared on, re-fitted or
	 *  extended. */
	unfitted?: UnfitNote[];
}
/** Where a held item is stowed. Only the back for now; each target is a row of `STOW_TARGETS` (compose/stow.ts). */
export type StowTargetId = 'back';
/** Flag-only checks on one facing of a stowed look ("Needs a look"); they never hide or block anything. */
export type StowCheck = 'detached' | 'length' | 'palette' | 'frame';
/** A held item's stowed look: one layer with cells only in each drawn facing's Standing clip (cell 0, more cells or clips
 *  only where drawn per move), the whole item placed on the back, on a canvas padded evenly around the rig cell when the
 *  item needs it. Views move it with the target's joint everywhere else. */
export interface ItemStow {
	target: StowTargetId;
	/** Its own layer ID `stow`, so Undo history and other records keyed by layer ID never resolve to a hand layer. */
	layer: Layer;
	/** A wide item (a shield): it hangs outside other stowed items, its face outward. */
	outer?: true;
	/** Facings whose checks flagged something, with the reasons. */
	checks?: Partial<Record<DirectionName, StowCheck[]>>;
	/** The held item's Standing cells (every layer) in the facing its sidecar showed when it was drawn (heldStanding):
	 *  when the item no longer has them, the look was drawn from earlier art and is flagged (stowStale). */
	from?: { dir: DirectionName; cells: (Sha256 | null)[] };
	provenance: Provenance[];
}
/** What an unfitted copy approximates: a move drawn with another frame count ('retimed', `from` that count), another move of the
 *  same kind ('similar', `from` that move), a standing move shown in the first frame of another move ('standing', `from` that
 *  move), or art drawn at another frame size ('size', `from` the source size in px). Frames without art stay empty: the item is
 *  hidden there, like any item's missing frames. */
export interface UnfitNote {
	how: 'retimed' | 'similar' | 'standing' | 'size';
	anim?: string;
	dir?: DirectionName;
	from?: string;
}
/** Frames of one move and direction of a re-fitted item whose checks failed: the forearm turns another way than on the source
 *  ('angle'), the grip no longer lies over the body ('body'), or the source's body hid part of the item there ('hidden'). A
 *  source design finding for a whole view ('smudge': gray smudges, 'dark': a dark patch) names that view's first frame. */
export interface RefitNote {
	anim: string;
	dir: DirectionName;
	frames: number[];
	checks: ('angle' | 'body' | 'hidden' | 'smudge' | 'dark')[];
}
/** Original and corrected layer references for an explicit free color edit. Historical source blobs need not remain loaded. */
export interface ItemPaletteRepair {
	version: 'neutral-owned-v1';
	materialId: string;
	anim: string;
	dir: DirectionName;
	frames: {
		cell: number;
		changedPixels: number;
		layers: { id: string; before: Sha256; after: Sha256 }[];
	}[];
}
/** One reviewed Fix frames import of one move. Each frame records its whole state before and after, so Undo and Restore put
 *  it back exactly: every layer that has (or gets) that direction's row, the item's hidden body px (`cut`), `added` when the
 *  import added it to coverage, `newRows` the layers whose row the import created, and `rest` the standing view generation
 *  posed from before the import when the body's Default frame is bound to it. */
export interface ItemFrameEdit {
	version: 'frames-v1';
	id: string;
	anim: string;
	frames: {
		dir: DirectionName;
		cell: number;
		layers: { id: Layer['id']; before: Sha256 | null; after: Sha256 | null }[];
		cut: { before: number[] | null; after: number[] | null };
		added?: true;
		rest?: Sha256;
		newRows?: Layer['id'][];
	}[];
}
/** Scalar checks for one evaluation; extrema or totals over its frames. */
export interface QaSummary {
	/** Contains reused cells without a new API measurement; aggregate numeric checks are incomplete. */
	unmeasured?: boolean;
	minKeyKept: number;
	maxKeyOutside: number;
	minAreaRatio: number;
	maxAreaCV: number;
	sizeReviewClips?: number; // clips whose area variation triggered G5
	maxPaletteDist: number;
	clipPx: number; // historical name: border-contact observations, not a measurement of pixels lost outside the frame
	handedness?: 'ok' | 'switched';
	shiftedFrames?: number; // cells whose silhouette fits the base better at a non-zero 1 px shift
	missingLowerFrames?: number; // distinct frames missing lower-garment coverage compared with their standing design
	footwearReviewFrames?: number; // distinct frames whose observed foot coverage needs review; one frame counts once even if both feet differ
	waistReviewFrames?: number; // visible waist-band omissions relative to a dressed reference that clearly has the requested detail
	extraPartsReviewFrames?: number; // posed frames that lost a large share to parts past their standing design, or kept too many (G18 review note)
	facingReviewFrames?: number; // observable upper-torso matches to the opposite standing view
	jointReviewFrames?: number; // posed on imported joints that look reversed or stretched; the fit may need a look
	detailReviewFrames?: number; // posed frames missing a same-color detail patch of their dressed design (G15 review note)
	rawKeyReviewFrames?: number; // held frames with exact new key-colored pixels before registration; informational, never changes status
	heldLoopReviewClips?: number; // held items with a shape or angle jump at the playback seam
	heldHangReviewClips?: number; // held clips excused from G9 because the item hangs below the hand (review note)
	motionReviewClips?: number; // observable item changes needing review when motion overrides a gait label
	fillReviewClips?: number; // G17: held or rigid clips with posed frames that lost the design's solid fill (outline only)
	grip?: { R: number; L: number; amb: number; none: number }; // held items, per cell
	strayPx?: number; // extraction/cleanup removals, including permission clipping; not a semantic artifact count
	status: 'pass' | 'warn' | 'fail' | 'accepted';
}
/** Gates G1–G14 and H4 (architecture §3.3). */
export interface ItemQa extends QaSummary {
	rerolls: number; // recorded retry history, not a count of current frames
	cells: Record<CellKey, CellQa>;
	clips: Record<string, QaSummary & { hand?: 'r' | 'l' | '?' }>; // anim/direction; replaceable current checks
	inherited?: { clips: string[]; summary?: QaSummary }; // moves without their own checks: a copy's indivisible summary, or none yet; kept until those moves are replaced
}
export interface CellQa {
	route:
		| 'posed'
		| 'ea2'
		| 'grid'
		| 'diff'
		| 'chroma'
		| 'propagated'
		| 'mirrored'
		| 'two-pass'
		| 'import';
	provenance?: number;
	area: number;
	keyKept?: number;
	rawKeyOutside?: {
		pixels: number;
		bounds: { x: number; y: number; w: number; h: number };
		space: 'raw-output-cell';
		nearestWristPx?: number;
	}; // raw padded layer canvas; no pose tolerance
	offset?: [number, number];
	repaired?: boolean; // held (S5): item lost by the pose, dressed keyframe pasted at the wrist move
	snappedPct?: number; // no palette snap yet
	jointReview?: true; // posed on imported joints that look reversed or stretched (counted in jointReviewFrames)
}
/** Draw role of a layer: the held item's front and back halves, or a stow target's role (views and exports): `stow_back`, or
 *  `stow_back_outer` for a wide look (ItemStow.outer). */
export type LayerRole = 'fg' | 'bg' | 'stow_back' | 'stow_back_outer';
export interface Layer {
	/** Source-ramp fragments in the original layer grid and pivot. */
	actionSheets?: Partial<Record<'lower' | 'upper', Record<string, string>>>;
	/** `stow` only on an item's stowed look (`Item.stow.layer`). */
	id: 'main' | 'fg' | 'bg' | 'stow';
	role: LayerRole;
	z: number;
	cells?: Record<string, Partial<Record<DirectionName, (Sha256 | null)[]>>>; // project; null = transparent
	/** Explicitly independent materialized mirror cells, bound to their stored artwork. */
	independentMirrors?: Partial<Record<CellKey, Sha256 | null>>;
	sheets?: Record<string, string>; // export manifest; anim -> sheet path
	sourceSheets?: Record<string, string>; // v2 original source-ramp sheets when canonical sheets render defaults
	cell?: { w: number; h: number }; // v1.3.1 oversize layer (held items: 96x96); default rig.cell; always written in manifest.json
	pivot?: { x: number; y: number }; // same body point in this layer's cell (rig.pivot + pad); default rig.pivot
}
export interface Provenance {
	endpoint: string;
	params: Record<string, unknown>;
	seed: number;
	requestHash: Sha256;
	jobId?: string;
	/** @internal The local receipt ID of a Try on request: the preview every look from it shares, or one look's finish. A
	 *  backup blanks the provider job IDs of a look batch but keeps this, so a request kept before and after a restore still
	 *  counts as one purchase. */
	lookRequest?: string;
	usage?: { generations?: number; usd?: number };
	createdAt: string;
	produced: CellKey[];
	/** Inputs of a fitted long item-view batch, used to keep its current artwork on continuation. */
	itemPoseInputs?: string;
	/** A paid attempt that a later re-roll replaced: kept after the current calls so recorded costs stay complete. */
	replaced?: true;
}
export interface Preset {
	id: string;
	name: string;
	items: Record<string, string | null>; // slot -> item id
	variants: Record<string, string>;
}
export const EXPORT_ENGINES = [
	'generic',
	'godot',
	'unity',
	'phaser',
	'phaser-ae',
	'javascript',
	'pixi',
	'gdevelop',
	'aseprite',
	'rpg-maker',
	'rpg-maker-xp'
] as const;
export type Engine = (typeof EXPORT_ENGINES)[number];
/** RPG Maker's two formats, which export fixed sheets without a runtime or mount.json. */
export const isRpgMaker = (engine?: string) => engine === 'rpg-maker' || engine === 'rpg-maker-xp';
export interface ExportInfo {
	exportedAt: string;
	layout: 'pixeldoll-sheets/4';
	/** The directions stored as sheet rows, top to bottom, in rig order. A rig direction missing here has a stored
	 *  `mirrorOf` source and is drawn from that row, flipped horizontally about the pivot. Absent: every rig direction
	 *  has its own row. */
	rows?: DirectionName[];
	engines: Engine[];
	pixelsPerUnit: number;
	baked?: string[];
	bakedCell?: { w: number; h: number }; // v1.3.1: baked composite cell = union of every exported layer around the pivot
	bakedPivot?: { x: number; y: number };
	/** Each Play mode action's clips in fallback order (the character's Play mode choices or Automatic detection, then
	 *  their fallbacks), as public clip IDs, each with the facings Play mode can play it in. `resolveRole`/`playRole`
	 *  turn an action to the nearest of those facings exactly as Play mode does. An absent action has no clip. */
	roles?: Partial<Record<PlayRole, RoleCandidate[]>>;
	/** Equipped gear a clip's facing leaves out, as Play mode hides gear with frames missing there: one row per clip and
	 *  facing with any, listing exported item IDs (never the body). Runtimes drop them before hides and tucks. */
	omissions?: { clip: string; direction: DirectionName; items: string[] }[];
}

/** One clip a Play mode action can play, and the facings it has art for. */
export interface RoleCandidate {
	clip: string;
	directions: DirectionName[];
}

/** Studio Play mode actions (Settings > Play mode); exports carry each one's clip per facing. */
export type PlayRole = 'idle' | 'walk' | 'run' | 'attack' | 'jump' | 'attackUp' | 'attackDown';

/** In-memory project: the manifest plus decoded cell images keyed by hash. */
export interface Project {
	manifest: Manifest;
	images: Map<string, Img>;
	/** Render-only owner-local palettes. Original content hashes and persisted PNGs never change. */
	layerImages?: Map<Layer, Map<string, Img>>;
}
