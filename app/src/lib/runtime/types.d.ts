export type Hex = `#${string}`;

export type CellKey = `${string}/${DirectionName}/${number}`;

export interface Manifest {
	format: 'pixeldoll/3';
	name: string;
	exportId?: string;
	app: string;
	rig: Rig;
	materials: Material[];
	slots: Slot[]; // array order = tie-break for equal z
	items: Item[]; // includes the base (saved slot "body", exported as "base")
	presets: Preset[]; // presets[0] = default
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

export type SlotIcon = SlotProfile | 'tag' | 'star' | 'gem';

export interface Slot {
	id: string;
	label?: string;
	origin?: Exclude<SlotProfile, 'accessory'>;
	profile?: SlotProfile;
	/** Custom categories only; a built-in or a slot without one draws its profile's icon. */
	icon?: SlotIcon;
	wardrobeOrder?: number;
	wardrobeHidden?: boolean;
	promptTemplate?: string;
	z: number;
	bgZ?: number;
	class: 'base' | 'rigid' | 'held' | 'worn';
	anchor?: string;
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
	status: 'draft' | 'accepted' | 'stale';
	mirror: 'flip' | 'generate';
	hides?: string[];
	/** Slots its slot's `clips` would tuck that this item shows whole instead (a crown over full hair). Off by default. */
	untucks?: string[];
	variantOf?: string; // B14 export only: baked "<item>~<under>" copy of item `variantOf` tucked under item `under` (slot.clips)
	under?: string;
	/** View and export only: the `<item>@stowed` variant of held item `variantOf`, drawn instead of it while the doll is
	 *  stowed (docs/manifest-spec.md): its stowed look, or its own layers when it stays in the hand. It has no covers, so
	 *  the tuck variant rule never picks it. */
	stowed?: true;
	/** Export-only body variant requiring every listed equipped item. Canonical owner stays `variantOf`. */
	underAll?: string[];
	materials: string[];
	regions?: 'shirt-shorts'; // B15 base only: garment grays carry their region in the blue LSB (even = shirt, odd = shorts)
	prompt: string;
	layers: Layer[];
	baseHash: Sha256;
	route?: 'skeleton-pose' | 'inpaint-grid' | 'ea2-anchor' | 'diff'; // manifest-spec v1.3
	key?: 'green' | 'magenta' | 'blue' | 'azure';
	dressed?: Partial<Record<DirectionName, Sha256>>; // skeleton-pose: dressed chroma keyframes
	/** Standing clip bound to retained dressed references, including items made before rig setup. */
	standing?: string;
	/** Held items, saved projects only: the look drawn instead of the hand art while the character is stowed. Views and
	 *  exports turn it into the `<item>@stowed` variant (compose/stow.ts); exported manifests never carry the field. */
	stow?: ItemStow;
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

export type StowTargetId = 'back';

export type StowCheck = 'detached' | 'length' | 'palette' | 'frame';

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

export interface UnfitNote {
	how: 'retimed' | 'similar' | 'standing' | 'size';
	anim?: string;
	dir?: DirectionName;
	from?: string;
}

export interface RefitNote {
	anim: string;
	dir: DirectionName;
	frames: number[];
	checks: ('angle' | 'body' | 'hidden' | 'smudge' | 'dark')[];
}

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

export type LayerRole = 'fg' | 'bg' | 'stow_back' | 'stow_back_outer';

export interface Layer {
	/** Source-ramp fragments in the original layer grid and pivot. */
	actionSheets?: Partial<Record<'lower' | 'upper', Record<string, string>>>;
	/** `stow` only on an item's stowed look (`Item.stow.layer`). */
	id: 'main' | 'fg' | 'bg' | 'stow';
	role: LayerRole;
	z: number;
	cells?: Record<string, Partial<Record<DirectionName, (Sha256 | null)[]>>>; // project; null = transparent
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

export type Engine = (readonly [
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
])[number];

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

export interface RoleCandidate {
	clip: string;
	directions: DirectionName[];
}

export type PlayRole = 'idle' | 'walk' | 'run' | 'attack' | 'jump' | 'attackUp' | 'attackDown';

export interface Project {
	manifest: Manifest;
	images: Map<string, Img>;
	/** Render-only owner-local palettes. Original content hashes and persisted PNGs never change. */
	layerImages?: Map<Layer, Map<string, Img>>;
}

export type DirectionName =
	'south' | 'south-east' | 'east' | 'north-east' | 'north' | 'north-west' | 'west' | 'south-west';

export type Sha256 = `sha256:${string}`;

export type AnchorId = 'head' | 'neck' | 'hand_r' | 'hand_l' | 'hip' | 'foot_r' | 'foot_l';

export interface RigDirection {
	id: DirectionName;
	mirrorOf?: DirectionName;
}

export interface Keypoint {
	label: string;
	x: number;
	y: number;
	/** skeleton-v3 hints, 0-255 nearness (about 128 at the body) and draw order; see armDepth in poses.ts. */
	depth?: number;
	z_index?: number;
}

export interface RestView {
	image: Sha256;
	/** Original compass artwork retained for PixelLab's eight-view registration. */
	registrationImage?: Sha256;
	keypoints: Keypoint[];
	registrationOnly?: true;
}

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

export interface RiderSeatPoint {
	x: number;
	y: number;
	body: Sha256;
	source: DirectionName;
}

export type MountSeatOffset = Pick<RiderSeatPoint, 'x' | 'y'>;

export type MountSeatOffsets = Partial<Record<DirectionName, MountSeatOffset>>;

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
}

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

export interface Img {
	w: number;
	h: number;
	data: Uint8ClampedArray;
}
