# PixelDoll manifest spec — `pixeldoll/3`

Author: A1 · Date: 2026-10-20; updated 2026-10-22 · Status: format 3, retaining the v1.3.1 rig contract (per-layer cell + pivot for oversize layers, S5/B8). Pipeline and rationale: [`architecture.md`](architecture.md).

One schema serves two files:

- **`project.json`** inside the project zip (backup/share; the app's own document). Layers reference cells by hash (`cells`),
  and QA + provenance are complete.
- **`manifest.json`** inside the export zip (consumed by engines). Layers reference sheets by path (`sheets`).
  `cells` is dropped and item IDs are projected into the game-facing namespace. How the art was made and checked stays in
  `project.json`: items carry no `qa`, `frameEdits`, `paletteRepairs`, `dressed`, `standing`, `anchorCell`, `route` or `key`,
  and every `provenance` list is empty. A value that fits 100 characters, and any list of plain values, is written on one
  line, so parse the file rather than reading it line by line.

The API key never appears in either file.

Items reassigned in Studio retain their full layer layout even when the destination normally uses a different layout.
Editable projects record original drawing settings in `Item.drawnFor` and preserve a held item's two-handed setting
while it lives outside a hand slot. These authoring fields stay in `project.json`. Exported layers carry their own frame
geometry and depths.

Projects use `pixeldoll/3`, and the app reads no other version: data saved by earlier previews is deleted or rejected. Every item has independent materials: material IDs remain globally unique, while source RGB ramps need only be disjoint within the same owner. Two items may therefore share both original pixels and RGB values and still recolor independently. Engines must apply material swaps to the owning item, including its tucked variants.

`Material.defaultVariant` is the approved baseline when an outfit has no explicit color selection. For affected items, canonical `Layer.sheets` render that baseline for all supplied engine runtimes, while optional `Layer.sourceSheets` point to the original source-ramp PNGs with the `.source.png` suffix. Palette-aware consumers must start from `sourceSheets` when present. Original material ramps remain disjoint even when two selected variants share a color. Editable `project.json` always retains original raw cells and the complete material definitions.

An item copied from another character is an ordinary item with its own IDs and materials; its cells reference the same content-addressed images, so deleting the source does not affect it. An `Item.design` field written by earlier previews is ignored.

Animation `loop` records playback in exported files. Studio Export honors `moveLoop` when the Add a move sheet saved a Loop setting: Idle, Walk and Run default to looping, and other new moves default to playing once. For other clips, Export applies the global Play animation once defaults, matching exact lowercase animation IDs. Imported metadata does not change global preferences. App previews, live views and sharing always loop. Format, dressed sheets and selected animation names are stored separately in IndexedDB under `studio-export-settings`, owned by `lib/store/export-settings.ts`. Dressed sheets are optional extra PNGs; separate layers and outfit definitions remain included either way.

Animation `itemDrawing` records the Add a move sheet's Items on this move choice: `"anchor"` draws an item's saved standing design onto the move's own frames (`/edit-animation-v2`), `"skeleton"` poses it on a separate body along the move's stored joints (`/animate-with-skeleton-v3`), and `"sheet"` draws every drawn view of the move in one `/edit-images-v2` sheet (a row per view: the view's standing design, then its frames cut to one crop window), reviewed before it is saved. When it is absent, Settings > Creation > Moves decides (default `"skeleton"`). The sheet applies only to worn or rigid items with a standing design in every drawn view, on 80-128 px rigs without diagonal views, when the sheet fits 512 px; otherwise held items are posed and other items are drawn on the move's frames. Items made by frame editing are always drawn on the move's frames (or the sheet), and an item that cannot be (no standing design for the view, another body, or a held layer padded beyond the frame) is posed. It is a Studio choice for future item requests only: it changes no artwork, and exports and runtimes ignore it.

---

## 1. Conventions

- **Pixels are integers.** Origin top-left, +x right, +y down. The pivot is a point in **pixel-edge coordinates** (`0..w`,
  `0..h`): `{x: 32, y: 60}` on a 64 cell is the line between columns 31/32 at the bottom edge of row 59.
- **Directions** use PixelLab's `Direction` enum: `south, south-east, east, north-east, north, north-west, west, south-west`.
- **Internal IDs** match `^[a-z0-9][a-z0-9_-]*$`, are unique within their list, and do not change on rename.
- **Export IDs** are `exportId` values on the character manifest and its items. Studio derives defaults from display names.
  It applies Unicode NFKD normalization, removes combining marks, lowercases, replaces runs outside `a-z` and `0-9` with
  underscores and trims them. An unusable item name falls back to the slot's export name, then `item`. A character without
  a usable name uses `character`. IDs are at most 40 characters including a collision suffix (`_2`, `_3` and so on), and
  cannot be reserved Windows path names. Item IDs are unique within the character, including the body. New characters
  reserve their IDs in the saved library. The Rename sheet can explicitly edit an ID. Changing a display name keeps its
  assigned ID. Older implicit item IDs and automatic character IDs with a record suffix get a readable default on load.
- **Moves** (`rig.animations[]`) may carry a display `name` and an `exportId` with the same rules, unique among the
  character's moves. Standing (internal ID `default`) always exports as `standing`; no explicit move Export ID can
  be `standing` or `default`. A saved move whose internal ID is literally `standing` and that has no explicit Export ID
  exports as the first free `standing-move`, `standing-move_2`… instead, skipping explicit Export IDs already in use. A new move
  whose ID another move already exports as gets the first free `_2`, `_3`… Export ID. Internal IDs never change.
  Play-once export settings follow move Export IDs. **Outfits** have no separate Export ID: renaming one changes `presets[].id` (never `current`), since
  nothing else stores it.
- The editable `project.json` preserves internal IDs and Export IDs separately. In `manifest.json`, game-facing item IDs
  replace internal IDs consistently in equipment, presets, material owners and generated layer paths. Material IDs use the
  owning item's Export ID followed by `_1`, `_2` and so on, in saved material order. Item material lists, palette links,
  repair metadata and outfit color selections use the same projected IDs. Move Export
  IDs replace internal move IDs in every move-keyed field (frames, sheets, keypoints, depth exceptions, coverage and
  records). PixelLab provenance such as `source.template_animation_id` keeps the PixelLab name. Runtime callers use
  those exported IDs directly. Changing an Export ID can require updating existing game references; changing a display
  name does not. PixelLab character, request and job identifiers are unaffected.
- Editable imports get a new character Export ID from the chosen name. Restoring the same character preserves its saved ID.
  Aliases already published on different devices may collide after sync. The Rename sheet warns about collisions, and project
  folder publishing checks whether the name is already taken. Phaser isolates
  loaded assets by URL as well as using public equipment IDs. Very long derived sheet and resource filenames use bounded
  stems; read paths from the manifest or generated loader rather than reconstructing them. RPG Maker uses `~` between the
  character Export ID and an additional outfit ID.
- Export ZIP download names use display names. Game files and their generated layer paths use Export IDs.
- **Cell key** for per-cell data: `"<anim>/<dir>/<cell>"`, e.g. `"walk/south/3"`.
- **Hashes**: `"sha256:<hex>"` of the raw RGBA bytes (row-major, w·h·4), not of the PNG file, so re-encoding does not change it.
- **Colors**: `"#rrggbb"` lower case. Exported PNGs preserve straight RGBA, including partial alpha.

---

## 2. TypeScript types (`app/src/lib/store/manifest.ts`)

```ts
export type DirectionName =
  | "south"
  | "south-east"
  | "east"
  | "north-east"
  | "north"
  | "north-west"
  | "west"
  | "south-west";
export type Sha256 = `sha256:${string}`;
export type Hex = `#${string}`;
export type CellKey = `${string}/${DirectionName}/${number}`;
export type AnchorId =
  "head" | "neck" | "hand_r" | "hand_l" | "hip" | "foot_r" | "foot_l";
/** estimate-skeleton / skeleton-v3 labels; LEFT/RIGHT = the character's side; ARM = wrist, LEG = ankle. */
export type JointLabel =
  | "NOSE"
  | "NECK"
  | `${"RIGHT" | "LEFT"} ${"SHOULDER" | "ELBOW" | "ARM" | "HIP" | "KNEE" | "LEG" | "EYE" | "EAR"}`;
export interface Keypoint {
  label: JointLabel;
  x: number;
  y: number;
} // normalized 0..1 of the rig cell; no z_index

export interface Manifest {
  format: "pixeldoll/3";
  name: string;
  app: string; // "PixelDoll 0.1.0"
  rig: Rig;
  materials: Material[];
  slots: Slot[]; // array order = tie-break for equal z (earlier draws first)
  items: Item[]; // includes the base: the one item in the base slot ("body" saved, "base" exported)
  presets: Preset[]; // saved outfits; presets[0] is the default
  play?: PlayChoices; // Studio only: Play mode choices and how it rides, absent at their defaults; exports drop it
  export?: ExportInfo; // only in an exported manifest.json
}

/** A clip that no longer exists plays Automatic. */
export interface PlayChoices {
  roles?: Partial<Record<PlayRole | "fly", string>>; // clip id per action
  layering?: { on: boolean; waist: number }; // Walk while attacking and its waist line, in px
  ridingPose?: string; // clip id
  mountAttacks?: true; // Attack with: Mount
}

// ---------- rig ----------
export interface Rig {
  cell: { w: number; h: number }; // square, 32–256 whole pixels per side
  pivot: { x: number; y: number }; // pixel-edge coords, same for every cell and layer
  directions: RigDirection[]; // order = sheet row order
  rest: Partial<Record<DirectionName, RestView>>; // original standing views; may include unselected views for reconnection
  animations: Clip[]; // order = export order
  baseItem: string; // id of the item in the base slot
  baseHash: Sha256; // hash over all base cell hashes (anim, dir, cell order)
  pad?: { x: number; y: number }; // translation applied at freeze (48 px base padded to 64: {x: 8, y: 12}, 4 px floor)
  pixelsPerUnit?: number; // export world unit kept by Adjust frame (the cell width before the first resize); absent = cell width
  artOffset?: Partial<Record<DirectionName, number>>; // rows each standing view sits below its PixelLab registration (Adjust frame); authoring only
  anchors?: Partial<Record<AnchorId, AnchorTrack>>;
}
export interface RigDirection {
  id: DirectionName;
  mirrorOf?: DirectionName; // generated by flipping that direction; compact exports omit its rows (export.rows)
}
/** Original rest rotation at rig.cell size. Unselected originals are retained for account reconnection;
 * only selected unique sources require keypoints and drive clips/items. Unused keypoints may be empty. */
export interface RestView {
  image: Sha256; // frozen PNG (padded, never rescaled)
  keypoints: Keypoint[]; // 18 joints (managed skeletons["2d_references"][dir] or estimate-skeleton)
}
export interface Clip {
  id: string; // "default" in Studio, "standing" after export; "idle", "walk", "slash"
  kind?: "state" | "move"; // runtime exports declare the role; a State has one saved cell per facing
  cells: number; // stored poses per direction = sheet columns
  loop: boolean; // serialized playback metadata resolved at export
  moveLoop?: boolean; // per-move export choice; otherwise use global defaults
  itemDrawing?: "anchor" | "skeleton" | "sheet"; // Studio only: how items are later drawn on this move; otherwise Settings decides
  riderSeat?: Partial<Record<DirectionName, { x: number; y: number }>>; // manifest.json only
  frames: { cell: number; ms: number }[]; // playlist; cells may repeat (holds, ping-pong)
  sources: Partial<Record<DirectionName, ClipSource>>; // generated directions only (mirrors derive)
}
/** How one clip-direction was made. Stored, never regenerated (PixelLab is not bit-repeatable). */
export interface ClipSource {
  route: "skeleton-v3" | "pixminimax" | "v3" | "import";
  reference: Sha256; // alignment reference and first_frame unless a custom start was supplied (normally rig.rest[dir].image)
  referenceKeypoints?: Keypoint[]; // pins the exact non-Standing source; its PNG travels in editable ZIPs
  keypoints?: Keypoint[][]; // [cell][18]: requested sequence, or measured sequence on frozen imported art
  motion?: string; // e.g. "managed-skeleton-v3:walking-8-frames", "managed-template:bark",
  // "template-action:pixminimax:walk", "authored:slash", or "estimated"
  measured?: Keypoint[][]; // [cell][18]: re-estimated on the frozen frames (anchors, QA)
  provenance: number[]; // indexes into the base item's provenance
}
/** points[anim][dir][cell] = [x, y] in pixel coords. Mirrored directions included. */
export type AnchorTrack = Record<
  string,
  Partial<Record<DirectionName, [number, number][]>>
>;

// ---------- color ----------
export interface Material {
  id: string; // "skin", "hair", "sword_metal"
  label: string;
  ramp: Hex[]; // shadow -> highlight; disjoint per owner in /2, globally in /1
  variants: Record<string, Hex[]>; // same length as ramp; recolor = exact index swap
  linkTo?: string; // follow another material's selected variant (beard -> hair)
  owner: string; // item id that introduced it ("base" for skin/eyes/shirt/shorts)
  defaultVariant?: string; // approved baseline when the outfit has no explicit selection
}

// ---------- slots ----------
export type SlotProfile =
  | "body"
  | "feet"
  | "legs"
  | "torso_inner"
  | "waist"
  | "torso_outer"
  | "shoulders"
  | "arms"
  | "arm_acc"
  | "neck"
  | "back"
  | "facial_hair"
  | "hair"
  | "face_acc"
  | "head"
  | "off_hand"
  | "main_hand"
  | "underwear"
  | "accessory";

export interface Slot {
  id: string; // "head", "main_hand"; see "Category names in exports" below
  label?: string;
  z: number; // z of the item's main/fg layer
  bgZ?: number; // present = items in this slot are split into fg/bg layers
  class: "base" | "rigid" | "held" | "worn"; // QA (rigid headwear: anchor spread; held: grip side) and mask band
  anchor?: AnchorId; // anchor for placement/handedness QA
  required?: boolean; // true only for "body"
  hides?: string[]; // default: slots whose layers are hidden while this slot has a visible item
  clips?: string[]; // B14: slots tucked under this slot's item (head: ["hair"]); see invariant 11
  zOverrides?: ZOverride[]; // sparse exceptions; the default off_hand adds fg above main_hand in generated
  //   (not mirrored) west, south-west and north-west views, where the left hand is near
  band?: boolean; // project only: clip extraction to the slot's keypoint y-band (held: false)
  origin?: Exclude<SlotProfile, "accessory">; // project only: built-in behavior this category started from
  profile?: SlotProfile; // project only: supported generation behavior, independent of id and label
  icon?:
    SlotProfile | "saddle" | "armor" | "paw" | "tail" | "tag" | "star" | "gem"; // project only: Wardrobe icon
  wardrobeOrder?: number; // project only: non-negative integer browsing order, never render order
  wardrobeHidden?: boolean; // project only: not shown in Wardrobe
  promptTemplate?: string; // project only: optional creative hint, not extraction instructions
}
export interface ZOverride {
  layer: "fg" | "bg" | "stow_back" | "stow_back_outer"; // stow roles: derived for held slots with a stowed variant (invariant 13)
  z: number;
  dir?: DirectionName; // omitted = all
  anim?: string; // omitted = all
  cell?: number; // stored cell index (a pose), omitted = all
}

// ---------- items ----------
export interface Item {
  id: string;
  name: string;
  slot: string;
  status: "draft" | "accepted" | "stale"; // stale = baseHash != rig.baseHash
  mirror: "flip" | "generate";
  hides?: string[]; // replaces slot.hides when present
  untucks?: string[]; // slots in its slot's clips this item shows whole (a crown over full hair); default: tucked
  variantOf?: string; // B14, export only: this item is the baked "<variantOf>~<under>" copy of item variantOf,
  under?: string; //   tucked under item `under` (invariant 11)
  stowed?: true; // export only: this item is the "<variantOf>@stowed" look of held item variantOf, drawn instead of
  //   it while the doll is stowed (invariant 13)
  keepInHand?: true; // project only, held items: the item stays in the hand while the doll is stowed; exports drop it and
  //   ship its own layers as the "<item>@stowed" variant (invariant 13)
  materials: string[]; // recolor regions present in this item's pixels
  regions?: "shirt-shorts"; // base only (B15): garment grays carry their region in the blue LSB (even = shirt, odd = shorts)
  bareGrays?: true; // split base only: garment grays that are not cloth (eyes, hair, feet) carry an odd red LSB, cloth an even one
  prompt: string; // the user's item description
  layers: Layer[]; // 1 layer ("main", role fg) or 2 ("fg" + "bg"); a stowed variant: 1 ("main", a stow role), or its owner's when kept in the hand
  baseHash: Sha256; // base the layers were extracted against
  route?: "skeleton-pose" | "inpaint-grid" | "ea2-anchor" | "diff"; // architecture §4; absent on the base
  key?: "green" | "magenta" | "blue" | "azure"; // chroma key used (all routes except diff); blue for green + pink/red, azure for green + purple
  dressed?: Partial<Record<DirectionName, Sha256>>; // skeleton-pose: dressed chroma keyframes; re-posed for new clips
  baseCut?: Record<string, Partial<Record<DirectionName, (number[] | null)[]>>>; // round 3: base px this item hides per cell
  //   (ear tips under a hood), sorted y·rig.cell.w + x indices; invariant 12
  anchorCell?: CellKey; // ea2-anchor: dressed cell passed as frame 1 to later calls
  provenance: Provenance[];
  qa?: ItemQa; // absent on the base
  coverage?: CellKey[]; // equipment only (required there): target cells, including intentionally transparent cells
  copiedFrom?: { id: string; name: string; item?: string }; // character (and its item) this item was copied from without
  //   generating; its provenance holds that character's paid calls
  refit?: RefitNote[]; // a free approximate re-fit onto this body: frames whose checks failed (may be empty)
  stow?: {
    target: "back";
    layer: Layer;
    outer?: true; // wide look (a shield): its variant has role stow_back_outer and hangs outside the others
    from?: { dir: DirectionName; cells: (Sha256 | null)[] }; // held Standing art it was drawn from (flags a stale look)
    checks?: Partial<Record<DirectionName, string[]>>;
    provenance: Provenance[];
  };
  //   project only, held items: the stowed look (layer id "stow", one drawn Standing cell per facing), its free checks
  //   and paid calls; exports drop it and ship invariant 13's "<item>@stowed" variant instead
}
export interface RefitNote {
  // frames of one move and direction of a re-fit whose checks failed
  anim: string;
  dir: DirectionName;
  frames: number[];
  checks: ("angle" | "body" | "hidden" | "smudge" | "dark")[]; // forearm turned, grip off the body, source body hid part
  //   of the item; or the source design's gray smudges or dark patch in that view
}
export interface Layer {
  id: "main" | "fg" | "bg";
  role: "fg" | "bg" | "stow_back" | "stow_back_outer"; // stow roles only on a stowed variant's layer
  z: number; // resolved static z (slot ladder or item override)
  cells?: Record<string, Partial<Record<DirectionName, (Sha256 | null)[]>>>; // project.json; null = transparent cell
  sheets?: Record<string, string>; // manifest.json; anim id -> path of the sheet PNG
  sourceSheets?: Record<string, string>; // original source-ramp sheets when sheets render defaultVariant
  cell?: { w: number; h: number }; // v1.3.1: this layer's cell; default rig.cell. Held items: {w: 96, h: 96} [S5]
  pivot?: { x: number; y: number }; // v1.3.1: the SAME body point in this layer's cell; default rig.pivot.
  //   96 held layer: rig.pivot + (16, 16). manifest.json always writes both.
}

export interface Provenance {
  endpoint: string; // "/inpaint-image-pro-flash"
  params: Record<string, unknown>; // request body; images -> {"sha256": "..."}, stored keypoint arrays -> a path
  // string such as "rig.animations[walk].sources.south"; never the key
  seed: number;
  requestHash: Sha256; // hash(endpoint + params + input hashes + seed): result cache key
  jobId?: string; // background_job_id
  usage?: { generations?: number; usd?: number };
  createdAt: string; // ISO 8601
  produced: CellKey[]; // cells this call produced directly
  replaced?: true; // a paid attempt a re-roll replaced; listed after the current calls so recorded costs stay complete
}
/** Gates of architecture §4.5; worst value over all cells/clips of the item. */
export interface ItemQa {
  minKeyKept: number; // >= 0.97
  maxKeyOutside: number; // observed outside-body share; evaluation config supplies route-specific tolerance
  shiftedFrames: number; // frames whose best integer shift != 0; must be 0
  minAreaRatio: number; // cell area / clip median, >= 0.5
  maxAreaCV: number; // observed variation; contextual quality thresholds may allow more
  sizeReviewClips?: number; // clips whose area variation triggered the G5 review
  maxPaletteDist: number; // worst clip/call segment vs evaluation's design palette, <= 15
  clipPx: number; // historical name: border-contact count for review, not pixels proven cropped
  grip?: { R: number; L: number; amb: number; none: number }; // held items (gripSide counts)
  rawKeyReviewFrames?: number; // held frames with new body-key pixels before registration; review observation
  heldLoopReviewClips?: number; // held clips with a shape or angle change at the playback seam
  anchorSpread?: number; // head items, px, <= 3 front/back
  strayPx: number; // removed by the largest-component filter (logged)
  rerolls: number;
  status: "pass" | "warn" | "fail" | "accepted"; // accepted = human override
  cells: Record<CellKey, CellQa>;
  clips: Record<string, QaSummary & { hand?: "r" | "l" | "?" }>; // animation/direction; current replaceable checks
  inherited?: { clips: string[]; summary?: QaSummary }; // moves without their own checks: a free copy's indivisible
  //   summary, or none for an item never checked; kept until those moves are replaced
}
// QaSummary contains ItemQa's scalar checks/status, excluding rerolls, cells, clips and inherited.
// New move edits reduce the current parts; recorded retry history remains cumulative. Manual acceptance overrides
// only non-clean parts. While inherited moves remain, status cannot pass.
// Each evaluation uses its own design palette; the paid retry gates remain per call. An exported manifest.json carries no QA.
export interface CellQa {
  route: "posed" | "grid" | "ea2" | "diff" | "mirrored" | "import";
  provenance?: number; // index into item.provenance (source call)
  area: number; // layer px
  keyKept?: number;
  rawKeyOutside?: {
    pixels: number;
    bounds: { x: number; y: number; w: number; h: number };
    space: "raw-output-cell";
    nearestWristPx?: number;
  }; // original padded output coordinates; no alignment/tolerance
  offset?: [number, number]; // posed cells: 1 px re-registration applied to the PixelLab output
  repaired?: boolean; // B9 held: item lost on a near-rest pose frame, dressed keyframe pasted at the wrist move
  snappedPct: number; // 0..100 of layer px within the item's ramps
}

// ---------- presets / export ----------
export interface Preset {
  id: string;
  name: string;
  items: Record<string, string | null>; // slot id -> item id (null = empty)
  variants: Record<string, string>; // material id -> variant name
}
export interface ExportInfo {
  exportedAt: string;
  layout: "pixeldoll-sheets/4";
  rows?: DirectionName[]; // the directions stored as sheet rows, top to bottom; absent: every rig direction has its own row
  engines: (
    | "generic"
    | "godot"
    | "unity"
    | "phaser"
    | "phaser-ae"
    | "javascript"
    | "gdevelop"
    | "aseprite"
  )[]; // RPG Maker zips ship no manifest.json
  pixelsPerUnit: number; // Unity; default = rig.pixelsPerUnit ?? rig.cell.w
  baked?: string[]; // preset ids with baked composites
  bakedCell?: { w: number; h: number }; // v1.3.1: cell of every baked sheet = union of all exported layers around the pivot
  bakedPivot?: { x: number; y: number }; //   (64 rig + 96 sword -> 96x96, pivot rig.pivot + 16); = rig cell/pivot without oversize
  roles?: Partial<Record<PlayRole, { clip: string; directions: string[] }[]>>; // role -> clips in fallback order
  omissions?: { clip: string; direction: DirectionName; items: string[] }[]; // clips and facings with incomplete item art
}
type PlayRole =
  "idle" | "walk" | "run" | "jump" | "attack" | "attackUp" | "attackDown";
```

`export.roles` records how PixelDoll's Play mode plays each action, so a game plays it the same way. Each role lists
its candidate clips in fallback order, from the character's Play mode choices (or Automatic detection) and their
fallbacks: Idle falls back to Standing, Walk to Idle, Run to Walk, and Attack up and Attack down to Attack. Attack
and Jump fall back to Run's candidates (Run, then Walk's) other than Standing, each made into an attack or jump from its own frames: a wind-up, the widest
stride and a recovery, found by time so any frame count, timing or starting pose works (`lib/rig/derivedClips.ts`).
The export ships each one as an ordinary one-shot clip named after its source (`walk-attack`, `idle-jump`) whose
cells are copies of the source's cells, so no runtime needs new code. An Idle set to **Gentle breathing** ships as the
looping clip `standing-breathing`: four frames made from Standing's one frame, each layer's rows moved down by up to 1 px
(`lib/compose/breath.ts`), so only the exports hold those images. Past the last candidate, Play mode holds the pose
shown; `resolveRole` returns null there (`playRole` throws without changing the doll), so a game can do the same. Each
candidate names a public (exported) clip id and the facings Play mode can show it in (the same body artwork checks, so
a mirrored facing follows the facing it mirrors) that this export includes. A candidate with no such facing is left
out, a role with no candidate is left out, and the whole field is absent when no role has one.

Runtimes resolve a role at play time with the shared rules in `runtime/facing.js`, the same code Play mode runs
(Godot and Unity port it):

- The request is a compass direction or a movement or aim vector (screen axes in the JavaScript runtimes and Godot,
  x right and y down; Unity's Vector2, y up). Gait roles (idle, walk, run) first take the declared facing nearest the
  travel, or, for a zero vector, the facing shown (else the facing last asked for, else south, else east, else the
  first facing). They then play the first candidate with art within 90 degrees of that facing, using that facing
  itself when the clip has it and otherwise the clip's facing nearest the travel. A clip whose art all faces away falls
  through to the next candidate.
- Attack roles play the first candidate with a facing strictly within 90 degrees of the aim, turned to the nearest one;
  a zero aim attacks along the facing shown. With the side-scroller setting, an attack keeps a side profile: it faces
  the aim's side, or the side shown when aimed within about 15 degrees of vertical, and only exact east or west art
  counts.
- Jump plays only in the character's facing nearest the request, when the jump clip has art there.
- Nearest means smallest angle. An exact tie keeps the facing shown now, then (for idle, walk, run and jump) the facing
  last asked for, then prefers a side view (east, west), then south, then north, then diagonals. A character drawn only
  facing east and west walks east when asked for north-east and keeps its current side when asked for north.
- Playing a gait keeps Play mode's clock: turning on the same clip keeps its frame, and starting or stopping on the
  same clip (Walk and Idle sharing one) starts it over. A direct `play` forgets the gait.

Runtimes expose `resolveRole(role, direction)` and `playRole(role, direction, restart)` (Godot `resolve_role` /
`play_role`, Unity `ResolveRole` / `PlayRole`), returning the clip and facing chosen, and a side-scroller setting
(`sideScroller`, Godot `side_scroller`). Unity reads the field flattened as `roles[]` of `{ role, clip, directions }`
rows, in order, in `pixeldoll_unity.json`. Studio-only additions stay out of the API: mounting, run and walk playback
speed, jump timing, the facing Preview shows as a last tie-break, and Play mode's choice of Attack up or Attack down
from the aim (a game picks the role).

`export.omissions` lists art gaps that the runtimes hide. There is one row for each exported clip and facing with at
least one incomplete item. `items` names exported item ids, a tuck or stowed variant judged on its own art; the body and its variants
are never listed. A runtime hides a listed item for the whole clip in that facing, before applying slot hides and tucks. The item
stays equipped and shows again in clips and facings where it is complete, and a hidden item stops hiding other slots for
those frames. For a playAction draw, the action clip's row applies to the whole frame. An item is complete for a clip
and facing when every layer has each reachable cell (a stored `null` is authored transparency and counts; a missing entry
does not; a facing with no cells reads its mirror source) and, when it has a `coverage` record, that record lists each cell
or its mirror source. Gear without a record is judged by its cells. Export notes name exactly the items and views this rule hides,
and the Play mode preview shows the same items hidden. Gaps an item fills by following its joint
([joint follow](architecture/joint-follow.md)) are baked into its cells before export, so they are complete and not listed.

### Rider seat contact

The optional `rig.mountSeatOffsets` map stores the **Seat position** values from Studio in signed
sprite pixels by the facing the pair travels in (a mount with fewer views may draw a nearby one). Positive x moves the seat right and positive y moves it down.
Studio allows whole-pixel corrections from −32 to 32 on each axis. Applying Automatic removes
that facing’s entry. A missing entry is equivalent to `{x: 0, y: 0}`, and both keep automatic
placement: the correction is relative to the contact, not a body coordinate.
These values are character settings shared across clips and are included in the editor copy and
engine manifest. The Mount settings editor offers the character’s declared directions.
The manifest can hold offsets for all eight mount facings. The host adds the correction
to its saddle point before aligning the rider:
`riderPivot = saddlePoint + mountSeatOffsets[facing] - riderContactFromPivot`. Apply the same
correction when the rider looks in a different direction than the mount. Game integrations
choose their own scale and can opt into these values. Use `riderSeat` for the rider contact
when available. For other clips the host supplies its own contact, such as a rig hip anchor.
Studio uses its own automatic contact estimates when displaying a mounted character.

On a saved one-cell State or Move, `rig.animations[].riderSeat` in `manifest.json` maps
reviewed facings to signed pixel offsets from the character pivot. Positive x is right and
positive y is down. The entry uses the public clip ID. Mirrored views have their own optional
entry, expressed in the displayed facing. Missing entries mean that the export has no reviewed
point for that facing.

For a saddle at `{x: 104, y: 80}`, a seat correction of `{x: 2, y: -1}`, and a rider contact
of `{x: -3, y: -12}`, place the rider pivot at `{x: 109, y: 91}`. Work in the same units,
then use the renderer's normal layer, trim and baked pivot handling. The same offset applies
to padded equipment and baked sheets. Repeat the calculation as the saddle moves. The host owns
saddle coordinates, playback and draw order.

The editable copy and library backups keep `seatPoints` on the internal clip. Each point is in
body-frame pixel-edge coordinates and records its body hash and drawn source facing. A replacement
cell or mirror source invalidates a mismatched point. A lossless frame adjustment translates
in-bounds points with the art. Mount display preferences do not travel with the project.

### 2.1 Oversize layers (v1.3.1)

Stored outfit equipment references must name an existing non-variant item in the matching slot;
missing items, wrong-slot references and unknown slots reject export. Frozen-body normalization
still applies. Known stale items remain warnings and are removed from the exported outfit.
The export boundary accepts only the current manifest format, without migration.

Immutable IDs remain unchanged in exported JSON. Windows device-name path segments use a leading
underscore in layer/source sheets and baked paths (`con` becomes `_con`); valid IDs cannot start
with an underscore, so the escaping is collision-free. Follow each layer's stored sheet paths.

Held items need room outside the body cell (8 px above it in an overhead slash, 5 px below it in a walk [S5]), so a layer may
have its own `cell` and `pivot`. Layers line up **by pivot**: a layer's cell sits at `rig.pivot − layer.pivot` in rig-cell
coordinates (the 96 sword at (−16, −16)). Grid, frame names, playlists and the clock are unchanged, so engines still sync by
frame index or name; only each layer's rect and pivot differ. Conventions:

- **Preview** (`composeCell` default) clips oversize layers to the rig cell. **Baked composites** use `export.bakedCell` /
  `bakedPivot` = the smallest frame holding every exported layer around the shared pivot, one size per export (all presets),
  so an engine reads one fixed cell for all baked sheets. Engine node positions do not change: every layer's pivot lands on the
  node origin.
- **Mirrored directions** flip the whole layer cell, so an oversize cell must be centered on the rig cell
  (`2 · (rig.pivot.x − layer.pivot.x) + layer.cell.w = rig.cell.w`; inv. 10).
- **World scale** stays the base's: Unity PPU = `export.pixelsPerUnit` (default `rig.pixelsPerUnit ?? rig.cell.w`) for every layer, never the
  layer's width, or a 96 sword renders at 2/3 scale.
- `Slot` defaults (held 96, back 96 optional, others 64) are an item-pipeline choice; the manifest only stores the layer's.
  Since B9 the item pipeline gives every `skeleton-pose` held item (`main_hand`, `off_hand`) `cell {96, 96}` and
  `pivot = rig.pivot + (16, 16)` automatically (`lib/items` `padOf`); anchor-route held items stay on the rig cell.

### Category names in exports

Saved characters (`project.json`, backups) keep each category's permanent key. An exported `manifest.json`, its
Aseprite layer names and engine calls such as `equip(slot, item)` name every built-in category
after its English label in snake case: Base `base` (saved `body`), Body `body` (saved `torso_inner`), Outerwear
`outerwear` (`torso_outer`), Face `face` (`face_acc`), Hands `hands` (`arms`) and Arms `arms` (`arm_acc`); the other
built-ins already match. A custom category keeps its key unless that is a built-in export name, then it exports with
the first free suffix (`face_2`). Runtimes find the base as the slot of `rig.baseItem`. The frozen item always
exports as `base` in slot `base`. Gear with the name Base takes the first free suffix, starting at `base_2`.
Item, slot and material IDs are separate namespaces. For example, a gear item `base_1` can coexist with
the body's first material `base_1`. Materials use `<item>_<n>`.

---

## 3. Invariants (validated before every export; export refuses on failure)

1. Every layer of every exported item has a sheet for **every** rig animation. A cell where the item is absent is a
   **transparent cell**, never a missing one (engines desync silently otherwise [R3, R4 R-6]).
2. Sheet size **per layer** = `cells × layer.cell.w` by `rows × layer.cell.h` (`layer.cell` defaults to `rig.cell`;
   v1.3.1). Rows follow `export.rows` when present, otherwise `rig.directions`; columns follow cell index. Sheets are
   untrimmed. Every cell image of a layer has exactly the layer's cell size; cell and pivot are integers.
   **Compact mirrors (`export.rows`).** By default an export omits each mirrored direction whose cells are, in
   every exported grid (layer, palette, action and outfit sheets), the exact horizontal flip of its source's cells, and
   only when every layer pivot sits on its cell's horizontal center (`2 · pivot.x = cell.w`). `export.rows` then lists the
   stored directions in rig order. A reader resolves a direction to its own row, or to its `mirrorOf` source's row drawn
   flipped horizontally about the layer pivot (`sheetFacing` in `paperdoll.js`). Clip availability, depth overrides,
   anchors, action offsets and Play mode roles stay keyed by the requested direction. Any differing cell keeps that
   direction's rows. The Export setting **Include mirrored frames** keeps every row and omits
   `export.rows`. Direction strips, the `.aseprite` document and RPG Maker sheets never rely on this flip: each mirrored view they include is stored as its own image.
3. Every `frames[].cell < cells`. Every `frames[].ms` is a positive integer.
4. `item.baseHash === rig.baseHash` for exported items (stale items are excluded with a warning).
5. Material IDs are globally unique. Ramps are pairwise disjoint within an owner; `variants[*].length === ramp.length`. Source and variant colors use six-digit `#RRGGBB` values.
6. Exactly one item is in the base slot (the slot of class `base`); it is `rig.baseItem` and has public ID `base` in the export. Every item has either one `main` layer with role `fg`, or an `fg`/`bg` pair with matching roles; a stowed variant (invariant 13) has one `main` layer with a stow role (`stow_back`, or `stow_back_outer` for a wide look), or its owner's layers when the item stays in the hand. Import and export reject other layouts because native playback uses the foreground body as its clock.
7. Draw order: ascending resolved z; ties broken by `slots` order, then `role` (bg, then fg, then any other role), then item id. Slot, layer and override depths must be signed 32-bit integers; native consumers store integer depths.
8. Resolved z for a cell = the most specific matching `zOverride` (cell > anim > dir > none; on equal specificity the later entry
   wins), else `layer.z`.
9. A visible item hides every layer of each slot in `item.hides ?? slot.hides` (hidden layers are not drawn; their cells still exist).
   When two equipped items hide each other's slot, the item in the later slot (in `slots` order) stays visible and the other
   item's `hides` do not apply, so the two never both vanish. Held slots identify left or right hands through `hand_l` or
   `hand_r`. For a held item, a canonical `off_hand` or `main_hand` hide target also covers custom held slots on that hand.
   A two-handed item hides an opposite-hand slot. Studio clears conflicting equipment; a runtime that equips both applies
   the same visibility rules, including the slot-order rule for mutual hiding.
10. If any direction is mirrored, every layer cell is centered on the rig cell: `2 · (rig.pivot.x − layer.pivot.x) + layer.cell.w
= rig.cell.w` (v1.3.1; a flip of an off-center cell would move the item).
11. Tuck-under (B14): while an item of slot S is worn, the layers of every item in `slots[S].clips` drop their px at or above the
    covering item's lowest opaque row, per column (columns beside the cover use the nearest covered column); `hides` wins.
    A covering item whose `untucks` lists the slot does not tuck it, and exports bake no copy for that pair.
    Exports bake one item `"<item>~<cover>"` (`variantOf`, `under`) per pair; a runtime draws that item instead of `<item>`
    whenever `<cover>` is equipped (Godot `_shown`, Phaser `shown`, Unity `Shown`). Mirrored rows stay flips (tucking commutes).
    Preview/import can represent multiple covering slots, but export currently refuses combinations where two distinct,
    populated clipping slots can cover a visible target together. Per-pair baked variants cannot represent their combined mask.
    Alternative items in one covering slot, stale/empty covering slots, and covers that always hide the target do not trigger this restriction.
12. Hidden body px (round 3): while an item with `baseCut` is worn, the base's px listed for that cell are not drawn (a
    mirrored direction flips its source's list; one entry per cell, null or strictly increasing indices into the rig cell, only
    generated directions). They are px PixelLab erased under the item (a hood or great helm wider than the head hides the ear
    tips). Exports bake `"<base>~<item>"` (`variantOf: base`, `under: item`) and every runtime swaps to it like a tucked item.
    Optional field: older readers ignore it and draw the whole body. With two such items in different slots worn together the
    Studio hides both sets; a runtime draws one baked body, so export warns.
    Like `hides`, an equipped item cuts even while another item hides it (every runtime swaps by what is equipped).
13. Stowed looks: a held item may ship a variant `"<item>@stowed"` (`variantOf: <item>`, `stowed: true`, no `under`, the
    owner's slot and materials, one `main` layer with the target's role: `stow_back` for the back, `stow_back_outer` for a wide look such as a shield). Its cells exist for every
    clip and facing where the look can show: one drawn Standing cell per facing moved with the derived back joint (neck plus
    0.35 of the way to the hip midpoint, `docs/architecture/joint-follow.md`), or drawn cells where they exist. Where nothing
    places it the variant has no cells and `export.omissions` lists it. In a Move (never a State) without any joint in that
    facing, the body's own pixels place it, else on an upright body its outline, counted as approximate in the export notes
    (joint-follow.md, Body match and rule 3). While the doll is stowed (`setStowed(true)`), a
    runtime draws, for each equipped item in a held slot, its stowed variant instead of the item, or nothing when it has none;
    hides, two-handed rules and tucks keep reading equipment. A stowed variant has no covers, so the tuck rule (invariant 11)
    never selects it. Its depth comes from slot `zOverrides` on its role, which exports derive per facing for each held slot
    that has a stowed variant (back: z 95 in north, north-east and north-west, over the body and a cape; z 6 elsewhere,
    under the body; `stow_back_outer` uses z 96 and z 5, outside the others). Each role has its own overrides, so a look's
    depth never depends on the other items in its slot. An item set to stay in the hand (a torch, a shield on the arm)
    ships its own layers and coverage as the variant instead, so it draws exactly as it does unstowed. Runtimes without the rule simply never draw the variant. Baked outfits, RPG Maker sheets and the first
    `.aseprite` outfit show the hand look.

Export `pixelsPerUnit`, when supplied, must be positive and finite; fractional values are supported.
Godot maps manifest depths to compact native ranks because `CanvasItem.z_index` has a bounded range. Ordering and cell overrides
are preserved; use the character root's depth for positioning among scene objects rather than treating manifest depths as native indices.

---

## 4. Example `manifest.json` (exported; arrays shortened where marked)

The items also show the records only `project.json` keeps (`route`, `key`, `dressed`, `provenance`, `qa`), for reference.

```jsonc
{
  "format": "pixeldoll/3",
  "name": "hero",
  "app": "PixelDoll 0.1.0",
  "rig": {
    "cell": { "w": 64, "h": 64 },
    "pivot": { "x": 32, "y": 59 },
    "pad": { "x": 8, "y": 12 },
    "directions": [
      { "id": "south" },
      { "id": "east" },
      { "id": "north" },
      { "id": "west", "mirrorOf": "east" },
    ],
    "rest": {
      "south": {
        "image": "sha256:a1…",
        "keypoints": [
          { "label": "NOSE", "x": 0.505, "y": 0.25 },
          { "label": "NECK", "x": 0.505, "y": 0.353 },
        ],
      },
      // shortened: 18 joints; also "east", "north"
    },
    "animations": [
      {
        "id": "walk",
        "cells": 8,
        "loop": true,
        "frames": [
          { "cell": 0, "ms": 100 },
          { "cell": 1, "ms": 100 },
          { "cell": 2, "ms": 100 },
          { "cell": 3, "ms": 100 },
          { "cell": 4, "ms": 100 },
          { "cell": 5, "ms": 100 },
          { "cell": 6, "ms": 100 },
          { "cell": 7, "ms": 100 },
        ],
        "sources": {
          "south": {
            "route": "skeleton-v3",
            "reference": "sha256:a1…",
            "motion": "managed-skeleton-v3:walking-8-frames",
            "keypoints": [[{ "label": "NOSE", "x": 0.505, "y": 0.26 }]], // shortened: [8 cells][18 joints]
            "provenance": [1, 2],
          },
          // shortened: "east", "north"; west mirrors east
        },
      },
      {
        "id": "slash",
        "cells": 8,
        "loop": false,
        "frames": [
          { "cell": 0, "ms": 80 },
          { "cell": 1, "ms": 80 },
          { "cell": 2, "ms": 60 },
          { "cell": 3, "ms": 60 },
          { "cell": 4, "ms": 60 },
          { "cell": 5, "ms": 80 },
          { "cell": 6, "ms": 100 },
          { "cell": 7, "ms": 120 },
        ],
        "sources": {
          "south": {
            "route": "skeleton-v3",
            "reference": "sha256:a1…",
            "motion": "authored:slash",
            "keypoints": [[{ "label": "RIGHT ARM", "x": 0.36, "y": 0.64 }]], // shortened
            "provenance": [3],
          },
        },
      },
      // shortened: "idle", "hurt"
    ],
    "baseItem": "base",
    "baseHash": "sha256:5f1c…",
    "anchors": {
      "head": {
        "walk": {
          "south": [
            [32, 14],
            [32, 13],
            [32, 13],
            [32, 14],
            [32, 14],
            [32, 13],
            [32, 13],
            [32, 14],
          ],
        },
      },
    }, // shortened
  },
  "materials": [
    {
      "id": "skin",
      "label": "Skin",
      "owner": "base",
      "ramp": [
        "#3b1f1a",
        "#7a3e2e",
        "#b56a4c",
        "#d98f6b",
        "#f2b896",
        "#fbdcc4",
      ],
      "variants": {
        "tan": [
          "#2e1913",
          "#5f3121",
          "#8e5236",
          "#b0704f",
          "#cf9572",
          "#e8b99a",
        ],
      },
    },
    // shortened: "eyes", "shirt" and "shorts" base materials
    {
      "id": "hair",
      "label": "Hair",
      "owner": "hair_short",
      "ramp": ["#1a1410", "#3a2a1e", "#5c4430", "#80603f"],
      "variants": { "blond": ["#5a4220", "#9a7535", "#c9a24e", "#ecd27a"] },
    },
    {
      "id": "iron",
      "label": "Iron",
      "owner": "helmet_iron",
      "ramp": ["#2b2f36", "#4d535d", "#7a828e", "#b3bac4"],
      "variants": {},
    },
    {
      "id": "cape_cloth",
      "label": "Cape",
      "owner": "cape_red",
      "ramp": ["#4a0d12", "#7d1820", "#b02832", "#d9514f"],
      "variants": { "blue": ["#0d1a4a", "#1b2f7d", "#2a48b0", "#5179d9"] },
    },
  ],
  "slots": [
    { "id": "base", "z": 10, "class": "base", "required": true },
    { "id": "back", "z": 90, "bgZ": 4, "class": "worn", "anchor": "neck" },
    { "id": "hair", "z": 110, "bgZ": 3, "class": "head", "anchor": "head" },
    { "id": "head", "z": 130, "class": "head", "anchor": "head" },
    {
      "id": "main_hand",
      "z": 150,
      "bgZ": 6,
      "class": "held",
      "anchor": "hand_r",
      "zOverrides": [{ "layer": "bg", "dir": "north", "z": 1 }],
    },
    // shortened: the default ladder has 16 slots (architecture §5)
  ],
  "items": [
    {
      "id": "base",
      "name": "Base body",
      "slot": "base",
      "status": "accepted",
      "mirror": "flip",
      "materials": ["skin", "shirt", "shorts"],
      "prompt": "bald human character, plain gray t-shirt and plain gray shorts, barefoot, arms slightly away",
      "baseHash": "sha256:5f1c…",
      "layers": [
        {
          "id": "main",
          "role": "fg",
          "z": 10,
          "sheets": {
            "idle": "layers/base/idle.png",
            "walk": "layers/base/walk.png",
          },
        },
      ],
      "provenance": [
        {
          "endpoint": "/create-character-v3",
          "seed": 4321,
          "jobId": "…",
          "requestHash": "sha256:…",
          "params": {
            "description": "bald human character, plain gray t-shirt…",
            "image_size": { "width": 48, "height": 48 },
            "view": "low top-down",
            "template_id": "mannequin",
            "no_background": true,
          },
          "usage": { "generations": 2 },
          "createdAt": "2026-10-21T09:05:00Z",
          "produced": [],
        },
        {
          "endpoint": "/create-character-v3",
          "seed": 0,
          "jobId": "…",
          "requestHash": "sha256:…",
          "params": {
            "reference_image": { "sha256": "a1…" },
            "direction_images": {
              "east": { "sha256": "…" },
              "north": { "sha256": "…" },
            },
            "n_directions": 4,
          },
          "usage": { "generations": 0.25 },
          "createdAt": "2026-10-21T09:08:00Z",
          "produced": [],
        },
        {
          "endpoint": "/characters/animations",
          "seed": 7,
          "jobId": "…",
          "requestHash": "sha256:…",
          "params": {
            "character_id": "…",
            "mode": "skeleton-v3",
            "template_animation_id": "walking-8-frames",
            "directions": ["south"],
          },
          "usage": { "generations": 3 },
          "createdAt": "2026-10-21T09:12:00Z",
          "produced": [],
        },
        {
          "endpoint": "/animate-with-skeleton-v3",
          "seed": 7,
          "jobId": "…",
          "requestHash": "sha256:…",
          "params": {
            "first_frame": { "sha256": "a1…" },
            "first_frame_keypoints": "rig.rest.south",
            "keypoints": "rig.animations[walk].sources.south",
            "description": "bald man in a plain gray t-shirt and gray shorts, empty hands, no weapon",
            "action": "walk",
            "direction": "south",
            "view": "low top-down",
            "no_background": true,
          },
          "usage": { "generations": 3 },
          "createdAt": "2026-10-21T09:20:00Z",
          "produced": ["walk/south/0", "walk/south/7"],
        }, // shortened
      ],
    },
    {
      "id": "helmet_iron",
      "name": "Iron helmet",
      "slot": "head",
      "status": "accepted",
      "mirror": "flip",
      "hides": ["hair"],
      "materials": ["iron"],
      "prompt": "a simple gray steel knight helmet, face visible",
      "baseHash": "sha256:5f1c…",
      "route": "skeleton-pose",
      "key": "green",
      "dressed": {
        "south": "sha256:d1…",
        "east": "sha256:d2…",
        "north": "sha256:d3…",
      },
      "layers": [
        {
          "id": "main",
          "role": "fg",
          "z": 130,
          "sheets": {
            "idle": "layers/helmet_iron/idle.png",
            "walk": "layers/helmet_iron/walk.png",
          },
        },
      ],
      "coverage": [
        "idle/south/0",
        "walk/south/0" /* shortened: every target cell of the generated directions */,
      ],
      "provenance": [
        {
          "endpoint": "/edit-animation-v2",
          "seed": 7,
          "jobId": "…",
          "requestHash": "sha256:…",
          "params": {
            "description": "This pixel art character is a solid bright green mannequin… Add only a simple gray steel knight helmet…",
            "frames": [{ "sha256": "…" }, { "sha256": "…" }, { "sha256": "…" }], // chroma rest views S, E, N
            "image_size": { "width": 64, "height": 64 },
            "no_background": true,
          },
          "usage": { "generations": 10 },
          "createdAt": "2026-10-21T10:40:00Z",
          "produced": [],
        },
        {
          "endpoint": "/animate-with-skeleton-v3",
          "seed": 7,
          "jobId": "…",
          "requestHash": "sha256:…",
          "params": {
            "first_frame": { "sha256": "d1…" },
            "first_frame_keypoints": "rig.rest.south",
            "keypoints": "rig.animations[walk].sources.south",
            "action": "walk",
            "direction": "south",
            "view": "low top-down",
            "no_background": true,
          },
          "usage": { "generations": 3 },
          "createdAt": "2026-10-21T10:46:00Z",
          "produced": ["walk/south/0", "walk/south/7"],
        }, // shortened; + one pose call per clip-direction
      ],
      "qa": {
        "minKeyKept": 0.986,
        "maxKeyOutside": 0.013,
        "shiftedFrames": 0,
        "minAreaRatio": 0.9,
        "maxAreaCV": 0.06,
        "maxPaletteDist": 1.3,
        "clipPx": 0,
        "anchorSpread": 0.7,
        "strayPx": 5,
        "rerolls": 0,
        "status": "pass",
        "cells": {
          "walk/south/3": {
            "route": "posed",
            "provenance": 1,
            "area": 122,
            "keyKept": 0.99,
            "snappedPct": 98,
          },
          "walk/west/3": {
            "route": "mirrored",
            "provenance": 0,
            "area": 133,
            "snappedPct": 98,
          },
          // shortened: one entry per cell
        },
        "clips": {
          "walk/south": {
            /* the same scalar checks for this move and direction */
          },
        },
      },
    },
    {
      "id": "cape_red",
      "name": "Red cape",
      "slot": "back",
      "status": "accepted",
      "mirror": "flip",
      "materials": ["cape_cloth"],
      "prompt": "a long red cloth cape hanging from the shoulders",
      "baseHash": "sha256:5f1c…",
      "route": "skeleton-pose",
      "key": "green",
      "dressed": {
        "south": "sha256:c1…",
        "east": "sha256:c2…",
        "north": "sha256:c3…",
      },
      "layers": [
        {
          "id": "fg",
          "role": "fg",
          "z": 90,
          "sheets": {
            "idle": "layers/cape_red/idle.png",
            "walk": "layers/cape_red/walk.png",
          },
        },
        {
          "id": "bg",
          "role": "bg",
          "z": 4,
          "sheets": {
            "idle": "layers/cape_red/idle.behind.png",
            "walk": "layers/cape_red/walk.behind.png",
          },
        },
      ],
      "provenance": [
        /* 1 × /edit-animation-v2 dress + 12 × /animate-with-skeleton-v3 pose (shortened) */
      ],
      "qa": {
        "minKeyKept": 0.974,
        "maxKeyOutside": 0.028,
        "shiftedFrames": 0,
        "minAreaRatio": 0.71,
        "maxAreaCV": 0.06,
        "maxPaletteDist": 1.0,
        "clipPx": 0,
        "strayPx": 33,
        "rerolls": 1,
        "status": "pass",
        "cells": {},
        "clips": {},
      },
    },
  ],
  "presets": [
    {
      "id": "default",
      "name": "Knight",
      "items": {
        "base": "base",
        "head": "helmet_iron",
        "back": "cape_red",
        "hair": null,
        "main_hand": null,
      },
      "variants": { "skin": "tan" },
    },
  ],
  "export": {
    "exportedAt": "2026-10-20T21:00:00Z",
    "layout": "pixeldoll-sheets/4",
    "engines": ["generic", "godot", "phaser", "unity"],
    "pixelsPerUnit": 64,
    "baked": ["default"],
  },
}
```

---

## 5. Package layout (`pixeldoll-sheets/4`)

In the path templates below, ID segments matching Windows device names (`con`, `prn`, `aux`, `nul`,
`com0` through `com9`, `lpt0` through `lpt9`, case-insensitively) gain a leading underscore.
Unity special folder names (`editor`, `resources`, `plugins`, `gizmos`, `streamingassets`, and `cvs`) are escaped the same way.
Manifest IDs do not change. For example, outfit `aux` and move `con` resolve to
`outfits/_aux/_con.png`; ordinary IDs keep their spelling. Layer sheets carry explicit paths in
`sheets`, `sourceSheets` and `actionSheets`. The filename suffix order is
`<clip>[.behind][.lower|.upper][.source].png`. The front and single layers use the bare clip stem. Clip IDs cannot
contain dots. GameMaker strips use a letter-led, bounded stem containing only lowercase letters, digits and
underscores, built from the character, item, clip and direction. GameMaker drops the folder and names sprites
project-wide, so a stem that normalizes like an earlier one in the export takes the first free `_2`, `_3`… suffix,
in export order, counting strips left out because they are empty. The stem ends with the first 4 hex digits of
`fileStemHash` of the exact character export ID, so characters whose IDs normalize alike (`fire-knight`, `fire_knight`)
or join alike (`knight` + `red_cape`, `knight_red` + `cape`) keep distinct names in one GameMaker project, for example
`knight_red_cape_walk_south_c6e2_strip6.png`. The terminal `_strip<N>` gives GameMaker the number of stored cells. Baked integrations derive paths from `export.baked` and animation IDs
using this rule (`bakedSheetPath` in `app/src/lib/export/paths.ts`).

The downloaded ZIP uses the character's display name, for example `Jorge.pixeldoll.zip`.
Scoped downloads add the item, outfit, move, or State's display name after a spaced hyphen,
for example `Jorge - Chapeu de aniversario ushanka 6.pixeldoll.zip`. The Export sheet adds the
format, as in `Jorge-godot.pixeldoll.zip`. Artwork-only recovery downloads end in
`-recovered-artwork.zip`. Download names preserve case and Unicode and are made safe for local
filesystems. Inside the archive, manifests and asset paths use the export IDs.

```
<name>.pixeldoll.zip
  manifest.json                                   # authoritative; everything below is derived from it
  README.txt                                      # quick start, contents, warnings and accepted artwork findings
  AGENTS.md, CLAUDE.md                         # engine integration instructions and @AGENTS.md
  layers/<item>/<anim>[.behind].png               # untrimmed layer grids
                                                  #   rows = export.rows ?? rig.directions, cols = cells
  layers/<item>/<anim>[.behind].source.png        # original palette ramps, when needed
  layers/<item>/<anim>[.behind].<lower|upper>.png  # optional moving attack fragments
  outfits/<preset>/<anim>.png              # optional flattened outfits on export.bakedCell
  .pixeldoll/project.json, .pixeldoll/cells/<rgba-sha256>.png # optional editable source (§7)
  godot/      <item>_<layer>.tres, library.tres, Paperdoll.tscn, paperdoll.gd, README.txt
  unity/      Editor/PixelDollImporter.cs, Runtime/Paperdoll.cs, Editor/Runtime asmdefs, README.txt
  phaser/     PaperdollContainer.js, types.d.ts, README.txt
  phaser-ae/  paperdoll.js, paperdoll.d.ts, types.d.ts, assets.json, README.txt
  javascript/ paperdoll.mjs, paperdoll.d.mts, types.d.ts, example.html, README.txt
  pixi/       pixi-paperdoll.mjs, pixi-paperdoll.d.mts, JavaScript runtime files, example.html, README.txt
  gdevelop/   game.json, Paperdoll.js, images/<registered-frame>.png, README.txt
  strips/<item>/<character>_<item>_<anim>_<dir>[_behind][_<n>]_<code>_strip<N>.png # optional PNG + JSON strips
  aseprite/   <name>.aseprite, README.txt          # B11: layered, zero-code path (§6.5)
```

RPG Maker zips (§6.8) instead hold only `$<name>.png` (MZ, MV, VX layout) or `<name>.png` (XP layout) per outfit at the
root, `README.txt`, the agent map (`AGENTS.md`, `CLAUDE.md`) and editable source when requested.
The native walking sheets are the runtime assets.

The [export style guide](architecture/export-style-guide.md) defines these paths for ZIPs and linked
character folders. ZIPs embed their engine adapter. Linked folders with a shared runtime place the
adapter beside the character, and omit editable source.

The agent files are static text from `app/src/lib/export/agent-docs.ts`: they never include the character's name,
prompts, keys or artwork, so every export ships the same map and a fresh agent can integrate the ZIP without PixelDoll's
source. `AGENTS.md` names that engine's entry file and points at its `README.txt` for the full API.

Why per-animation sheets: an all-animation sheet passes 4096 px quickly (8 dirs × 12 anims × 64 px [R3]); per-animation sheets are
at most 16 × 64 = 1024 px wide and 8 × 64 = 512 px tall at the v1 limits. Frame names everywhere: **`<anim>_<dir>_<cell>`**
(e.g. `walk_south_3`). Animation keys everywhere: **`<anim>_<dir>`**.

---

## 6. Per-engine mapping

### 6.1 Pivot conversion (from `pivot {x, y}` in a `w × h` cell; per LAYER since v1.3.1: its own `cell` + `pivot`)

| Target             | Value                                                                                                                                                                                                                                        |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Godot 4            | `centered = false`, `offset = Vector2(-x, -y)`                                                                                                                                                                                               |
| Unity              | normalized from **bottom-left**: `pivot = (x / w, 1 − y / h)`; sprite rect `y_unity = texH − (row + 1) · h`                                                                                                                                  |
| Phaser 3/4         | atlas frame `"pivot": {"x": x / w, "y": y / h}` (auto `setOrigin` [R3])                                                                                                                                                                      |
| Phaser AE          | sprite center = pivot point + `(w / 2 − x, h / 2 − y)` (AE positions sprites by their center)                                                                                                                                                |
| Aseprite           | slice `"pivot"` (pixels, relative to the slice bounds = the cell)                                                                                                                                                                            |
| Mirrored direction | its own row (`/2`), or its source's row flipped about the centered pivot (`/3`, inv. 2): Godot `flip_h`, Unity `SpriteRenderer.flipX`, Phaser `setFlipX`, Phaser AE negative instance scale, GDevelop `flipX`, JavaScript `layers()[].flipX` |
| Oversize layer     | same formulas with the layer's `w, h, x, y`; Unity PPU stays the base's                                                                                                                                                                      |

### 6.2 Godot 4 — `SpriteFrames` `.tres` + scene + sync script

Verified [M5]: Godot 4.7.1 imports with 0 errors (relative `ext_resource` paths), stays in sync over 540 ticks incl. a per-cell
z override, and renders 0 differing pixels against the flattened outfit sheets in that v1 fixture.

- One `SpriteFrames` per (item, layer). Animation name `<anim>_<dir>`, `loop` from the rig, `speed = 1000 / msBase` where
  `msBase` = smallest `ms` in the playlist; each playlist entry → frame `{texture: AtlasTexture(region = cell rect), duration:
ms / msBase}`. AtlasTexture `filter_clip = true`, region = the layer's own cell rect. No `.import` files shipped.
- `Paperdoll.tscn`: `Node2D` root with `paperdoll.gd`; one `AnimatedSprite2D` per (slot, role) named `<slot>_<role>`,
  `centered = false`, `offset = -layer.pivot` (of the equipped layer; `equip` re-sets it, so a 96 sword and a 64 item can share a
  slot), `z_index = layer z`, `texture_filter = NEAREST`. The base foreground (`base_fg`) is the master clock. Verified with a 96 sword [B8].
- `paperdoll.gd`: master `frame_changed`/`animation_changed` → every other layer `set_frame_and_progress`;
  `equip(slot, item_id)` swaps the slot's fg/bg resources and applies `hides`; `play_anim(anim, dir, restart = false)` selects a supported
  move/view and applies `zOverrides`; `set_direction(dir)` turns the active move, keeping its frame, progress and completion.
  `set_preset(id)` and `set_variant(material_id, name)` perform exact owner-local
  source-ramp swaps, including linked/default variants. Palette refresh preserves the clock's frame, progress and playback.
- Native `library.tres` stores manifest metadata and references every equipment resource, so alternate items survive
  selected-scene game packaging. Resource IDs encode names without collapsing hyphens and underscores.
- Project settings noted in the README: default texture filter Nearest, 2D pixel snap on, import Lossless.

2026-10-23 regression: Godot 4.7.1 headless import, palette/equipment/clock checks and selected-scene PCK runtime passed.
This new test inspects native resource/image data; it does not repeat the historical GPU pixel comparison above.

### 6.3 Unity (2022.3 LTS / Unity 6) — Editor importer, no hand-written `.meta`

The Unity 6000.4.0f1 importer and runtime have run in an activated Editor and a Windows Mono standalone
player. Native playback, equipment, palettes, asset references and rendered pixels have been verified;
see [Unity verification](testing/unity-playback-2026-10-28.md) for the original results and the
[cross-engine API audit](testing/cross-engine-api-contract-2026-11-12.md) for the current contract checks.
Only `com.unity.2d.sprite` is required; 2D Animation is not referenced.
Export adds `pixeldoll_unity.json` (flattened for `JsonUtility`) and two per-character asmdefs/namespaces.

- `PixelDollImporter.cs` (`AssetPostprocessor` + a menu command reading `pixeldoll_unity.json`): for each sheet sets Sprite Mode
  Multiple, Filter Point, Compression None, PPU = `export.pixelsPerUnit`; slices via `ISpriteEditorDataProvider.SetSpriteRects`
  with names `<anim>_<dir>_<cell>`, each layer by its own cell + custom pivot (§6.1, `pixeldoll_unity.json` layer
  `cellW/cellH/pivotX/pivotY`), retaining existing Sprite IDs on reimport. Builds body `AnimationClip`s `<anim>_<dir>`
  with `ObjectReferenceKeyframe`s on `SpriteRenderer.sprite` from the playlist (cumulative ms), an Animator Controller, and a
  prefab: root with **Sorting Group** + `Paperdoll.cs`, a hidden animation clock and one visible `SpriteRenderer` per
  (slot, role). Sorting ranks preserve resolved z and slot/role ties. Clip/controller assets are updated in place.
- `Paperdoll.cs`: `Play(anim, dir)`, `SetDirection(dir)`, `Equip(slot, itemId)`, `ApplyPreset(id)`, `SetVariant(materialId, name)`.
  `SetDirection` replays the other direction's state at the same normalized time, so loop count and completion carry over.
  `LateUpdate` synchronizes visible source sprites to the hidden clock. Runtime palette swaps use original sheets,
  owner-local RGB maps and cached textures/sprites. Default material selections and linked selections are supported.
  Keep source textures readable and unpacked (no Sprite Atlas); see the generated README for project setup.
- Different characters receive distinct deterministic namespaces/assembly identities. Re-export the same character into
  its existing folder; importing duplicate copies of that character would duplicate its assemblies.

### 6.4 Phaser 3 / 4 native atlases from sheet grids

Historical verification [M5] covered Phaser 3.80, 3.90 and 4.2.1. The current
[native verifier evidence](testing/cross-engine-api-contract-2026-11-12.md) covers pinned
3.80.1, 3.90.0 and 4.1.0; layer frame names match the body every step.

- The adapter builds native atlas metadata in memory from the manifest. Each frame
  `<anim>_<dir>_<cell>` has an untrimmed cell rectangle and normalized layer pivot (§6.1).
  Texture `customData.pixeldoll` describes the item, layer, slot, role, depth and clip.
  The adapter also works with earlier manifest grids.
- `PaperdollContainer.js` loads the manifest and PNGs with folder-scoped keys and error reporting. It creates supported body
  animations from playlists. Each frame uses its absolute authored `duration = ms`; animation duration is
  the sum of those durations. Layers follow `animationupdate`; the canonical draw-list order controls drawing.
  `play(anim, dir)`, `equip(slot, itemId)`, `applyPreset(preset)` and `setVariants(selections)` preserve the frozen base,
  hides, tucked variants and owner-local source-ramp palettes. Repeated `play` preserves active progress;
  changed moves/directions and completed once-only clips start at the beginning. A third `true` argument explicitly restarts.
  `setDirection(dir)` turns the active move in place (same playlist entry, clock, repeat count and completion) without
  animation start or complete events.
  Palette lookup uses straight RGBA decoded from recolorable PNG sheets to match translucent source colors exactly.
  Phaser uploads the resulting palette textures through its normal Canvas or WebGL path.
  `destroy()` removes the container; palette textures remain
  cached until game teardown. Use `pixelArt: true`, `roundPixels: true`.

2026-10-23 smoke: Phaser 3.90.0 and 4.1.0, Canvas and WebGL, passed exact 80/180/100 ms timing, palette switching,
layer synchronization and oversized pivots with zero page errors. Phaser 3.80 compatibility was source-reviewed only.

### 6.4.1 Phaser AE — layer grids and one aggregate per doll

Phaser AE is a separate engine (the Phaser Game Agent's kernel), not a Phaser 3/4 version, and has its own API: no loader
atlases, scenes or animation manager. Its export reuses the layer sheets and adds `phaser-ae/`:

- `paperdoll.js`: the canonical runtime modules plus the AE adapter. `loadPaperdoll(game, folder, { manifest,
prepare })` takes the folder's `manifest.json` (a static JSON import, so a headless replay that fetches nothing builds
  the same frames) or fetches it, loads every sheet as bytes through `game.assets.load` (retries, the loading screen,
  the game's base URL), checks each sheet's size and registers it as a `cols × rows` grid (`game.assets.addGrid`, cell =
  the layer's cell, rows = stored directions) in a fixed order. Sheets of items with materials are also decoded exactly
  (`png.js`, straight RGBA): palette lookups never read a canvas, which premultiplies alpha and changes the RGB of
  translucent pixels. The whole preparation is tracked; it throws naming the file, and calling it again refetches the
  files that failed with a cache-busting query. The first outfit's palette grids (and any in `prepare`) are built under
  the loading screen; others on first use.
  `Paperdoll` owns one clock per doll, a step named after its actor; a clip started by `play` counts from the next
  step, so the step that started it never advances it, whatever the step order. Sampling adds a 1 µs tolerance so
  frame boundaries land on the step that reaches them at any fixed step rate, and looping clocks wrap.
  The doll is one roster object, `doll.actor` (typed as the game's own `Sprite`), which owns its position, scale,
  rotation, alpha, tint and visibility; `doll.x/y` are the pivot, derived from and written to the actor, so collision
  pushes, tweens and wrapping act on the doll. Its box (`options.box`, default the rig cell and pivot) is what picking
  and collision see, and it carries the doll's tags. `game.roster.aggregate` makes it emit every `drawList` (or
  `exportedActionDraws`) layer itself, in order, around its interpolated transform, so the layers neither drift between
  steps nor interleave with other objects. Side-on worlds sort the actor by `z`, then spawn order; in a top-down world
  `z` (refreshed every frame from the live scale) puts its sort point at the pivot. Draw records are rebuilt only when
  the pose, equipment or colors change. `paperdoll.d.ts` types the doll API and `types.d.ts` the manifest data.
- `assets.json`: the manifest and every sheet path under `pixeldoll/<export id>/`, a fragment for the game manifest's
  `assets` list (not `game/assets.json`). The local build copies those files next to the bundle. Phaser's hosted route
  for a person's files, the Pro `upload` command, is not used.

2026-11-26 native run: AE engine v3-82bf126 (kernel 3.0.0-2), side-on and top-down worlds, WebGL2, every outfit, move,
direction and playlist entry of three synthetic archives and the demo export pixel-equal to the v1 flattened outfit sheets; overlap (including
dolls level at their feet and a prop at the feet), collision, clock order, lifecycle, retry, translucent recolor,
turning, rejection and recolor checks with negative controls.
See [Phaser AE export](testing/phaser-ae-export-2026-11-26.md).

### 6.5 Aseprite — layered `.aseprite` as the zero-code alternative (B11)

Verified [B11]: Aseprite 1.3.18 CLI (batch) reads the file. Per-layer frames match the layer grids and flattened frames
match the first outfit's sheets with 0 differing pixels in the v1 S1, S2 and S5 fixtures. Writer: `lib/export/aseprite.ts`.

- **One file per character** (`aseprite/<name>.aseprite`, RGBA): one Aseprite layer per exported (item, layer), named
  `<slot>.<item>` (`<slot>.<item>.fg` / `.bg` for split items), stacked in draw order by static z (inv. 7 tie-breaks; bottom =
  lowest, so bg layers sit below the base). Every item is in the file; **visible** = equipped in `presets[0]` and not hidden
  (inv. 9). Stowed variants (inv. 13) are layers too, hidden by default: show them instead of the hand art for a stowed pose. Cels are the editable source art (frames filled by joint follow included), so gear still missing frames keeps the frames it has here; the runtimes and
  flattened sheets hide it for that clip and facing (`export.omissions`). Pixels apply the first outfit's colors from source sheets, including default and linked material selections.
- **Timeline**: frames = every playlist entry of every move × each direction the move has (`rig.animations[].directions`), in
  rig order, each with its `ms`; one tag `<anim>_<dir>` per move-direction (forward; repeat 1 when `loop` is false). A cell that
  repeats inside a playlist is a linked cel; a transparent cell has no cel.
- **Canvas / pivot convention**: canvas = `export.bakedCell`; a layer's cel sits at `bakedPivot − layer.pivot`, so oversize
  (96) layers and 64 layers line up by pivot exactly as in `outfits/`. One slice `pivot` = the whole canvas with pivot
  `bakedPivot` (frame 0, valid for all frames).
- **zOverrides** become cel z-indexes (Aseprite ≥ 1.3 draws by layer index + z-index): each cel's z-index is its position in
  that frame's resolved draw order minus its layer index, so the flattened frame equals `composeCell` on the baked frame.
  Per-layer importers (Godot Aseprite Wizard) ignore z-index; Unity's importer applies it (Order in Layer).
- Unity: Aseprite Importer → Individual Layers, Generate Model Prefab, Pivot Space Canvas (not verified; Unity is
  license-blocked). Godot: Aseprite Wizard 9.8.0 on Godot 4.7.1 verified 2026-11-09 with 0 differing px, merged or split by
  layer, when "Only visible layers" is on and "Round fps" off; it ignores the pivot slice (set Offset to `-bakedPivot`, Centered
  off) and cannot recolor ([report](testing/engine-shared-copy-2026-11-09.md)).
- Native WORD/SHORT limits are checked before writing; unsupported durations/counts/coordinates and an empty timeline
  fail clearly. 2026-10-23: Aseprite 1.3.18.6 CLI matched the compositor across nine adversarial frames, including palettes.

### 6.6 Generic

- `manifest.json` and the shared grids are the portable deliverables. Optional
  `strips/<item>/<character>_<item>_<anim>_<dir>[_behind][_<n>]_<code>_strip<N>.png` support GameMaker's `_stripN` convention.
  Any engine: one sprite per layer. Advance the playlist (`frames[].cell`, held for `frames[].ms`), respecting `loop`;
  a sheet column is a source cell, not necessarily the next playback frame. Draw in resolved-z order, using
  `(worldPivot.x - layer.pivot.x, worldPivot.y - layer.pivot.y)` as each layer's top-left. Default colors are baked into
  canonical sheets; palette-aware integrations start from `sourceSheets` when provided.
- `outfits/<preset>/<anim>.png`: the compositor's output on the same grid with `export.bakedCell` / `bakedPivot` (§2.1), for
  engines without layering (RPG Maker style). Apply the ID-segment escaping rule in §5, not raw IDs.

### 6.7 GDevelop — editable native project and Sprite controller

- `gdevelop/game.json` is a native GDevelop project. Every equipment layer is a registered Sprite object, with individual
  untrimmed PNG resources for every source cell and direction. Native `originPoint` uses the layer pivot. All resources,
  including unequipped items, are registered so the editor's exporter retains them.
- A native JavaScript event embeds manifest data and drives a single millisecond clock per doll. It resolves playlist
  holds, non-looping endings, hides, tucked variants and per-cell z overrides, with stable slot/role ties. Equipment and
  presets are independent across doll instances. Palette textures use exact owner-local source RGB ramps and are released
  on destruction or scene unload. `Paperdoll.js` is a readable copy of the event, not an additional script to execute.
- Open the project to Preview. To integrate, copy its Sprite objects and controller event into a destination scene and
  preserve resource paths; see the generated README for the character-specific library key and API.
- Verified with GDevelop 5.6.285's released editor-core WASM importer, official HTML exporter and shipped GDJS/PIXI runtime
  in Chromium. The portable desktop executable could not launch here because of a crashpad error; desktop UI was not
  exercised. `app/scripts/verify-gdevelop-engine.mjs` reproduces the engine-core/export/runtime checks using a local release.

### 6.8 RPG Maker: baked walking sheets

- One composite per preset, whatever "Include dressed character sheets" says: `<character>` for the first preset (the current
  look) and `<character>_<outfit>` otherwise; an outfit that draws the same sheet as an earlier one (a saved outfit worn as
  the current look) adds no file. Names are ASCII (XP reads file names in the Windows code page): accents are dropped (é → e),
  other characters become `_`, a character name with nothing left becomes `character_<first 6 hex digits of baseHash>`, an
  empty outfit name falls back to its id, collisions get `_2`…, and Windows device names (CON, NUL…) get a trailing `_`. Research and sources:
  `docs/research/rpg-maker-export-2026-11-07.md`.
- One split **RPG Maker** card, so a zip only holds what its engine reads. The card body (its radio) only selects; the
  version button beside it (a full-width 44 px strip under it on cards narrower than 220 px) selects and opens the version
  menu, the app's popover menu with the current version checked. Selecting never opens the menu, so arrow keys across the
  cards stay plain radio behavior; clicking outside closes the menu and keeps the choice. **Standard** (engine id `rpg-maker`,
  the default; MZ, MV, VX Ace and VX share one file) writes `$<name>.png`, 3 × 4 cells; **XP** (`rpg-maker-xp`, also Pokémon
  Essentials) writes `<name>.png`, 4 × 4 cells. The button keeps the longest value's width so it never shifts, and the stored
  engine id remembers the version while RPG Maker stays selected (choosing another format and coming back selects Standard). RPG Maker exports cannot be combined with other engines in one call. Rows: south, west, east, north (west is the
  rig's mirrored or generated view; diagonals are dropped). The engines derive the cell from the image size, so the cell is
  native, never scaled: the art's bounds around the pivot, padded to an even width with the pivot at its center, from the
  highest opaque row (MV and MZ place balloons from the sprite height) down to the feet line (`bakedPivot.y`), or lower when art hangs below the feet (kept; more than 2 px adds a warning, since the character then
  stands that much higher). Only the frames a layout shows size its cell. Every cell is grounded first, since RPG Maker
  stands each one on the tile and generated walks drift (up to 8 px between frames and 5 px between views on bench N): it
  moves down or up so the bare body's lowest row (base layer only, so items never move it) meets the front standing
  frame's, exactly for standing frames and within 1 px for walk frames (pixel-art feet vary that much). Other exports keep
  frames as generated.
- Columns: MZ/MV/VX play 1, 2, 1, 0, so they are [stride A, standing, stride B]; XP plays 0, 1, 2, 3, so [standing, stride A,
  passing, stride B]. Standing uses the built-in State's frame; without one (or where it lacks the view), the walk's other feet-together frame (three
  quarters of a cycle after stride A); for a view the walk lacks, frame 0 of a move that has the view. Stride A, best evidence
  first: (1) the view's own keypoints (`measured`, else requested): the playlist entry whose left-ankle lead along the facing
  (east +x, west −x, south +y, north −y) most exceeds the lead half a cycle later; views sharing a `managed-` motion with the
  side view take its lead, about four times clearer; (2) the side view's keypoint lead, when the walk's views share one gait
  phase (a `template` source or one `managed-` motion); (3) without keypoints, the bare body's feet (base layer only), the
  phase of their twice-per-cycle rhythm (mean removed) fitted over all frames by time on screen: the side view's foot span on a phase-shared
  walk, otherwise each view's own signal (span for side views, the left/right foot height difference for front and back);
  (4) the first playlist entry, with a warning. Passing and stride B are the frames on screen a quarter and half a cycle
  later; on a walk too short for a frame between the steps, passing is the standing frame. An unsigned ankle gap picked a square stance in front and back views (7 of 12 bench views); the signed lead picked
  all 12, and the foot-span fit picked frames 2 and 6 on the demo, all 4 bench walks and a long-cape walk where the widest
  single frame was one early (2026-11-08). West uses east's choice when it mirrors east. A view the walk lacks, or a character
  with no move named walk, repeats the standing frame (with a warning). Characters without south, east, west and north views
  are refused.
- Not supported: RPG Maker 2000/2003 (fixed 24 × 32 cells, indexed color), Unite (per-direction strips registered one by
  one; off Steam and superseded by U2U), WITH and other console or handheld editions (no custom images), and U2U (unreleased;
  no announced character import). The research is in `docs/research/rpg-maker-export-2026-11-07.md`.

### 6.9 Optional moving-action fragments

The Export checkbox **Moving attack layers** is off by default and independent of the Live switch. Enabled JavaScript, PixiJS, Phaser, Phaser AE, GDevelop, Godot and Unity exports use the character's Live Walk, Attack and Waist settings. Optional `actionSheets.lower` and `actionSheets.upper` map moves to the `.lower.png` and `.upper.png` body fragments or to existing source-color equipment sheets. Rows, columns and pivots match the original layer. `actionLayers.planes` stores integer hip registration coordinates by direction and cell.

Each `actionLayers.pairs` entry is a set that passed the geometry and seam gate for all reachable cells of the Walk, Attack and shared direction. Its `blocked` IDs are items without drawable art on their required clip. The `cells` array is row-major by Walk cell then Attack cell. Unused combinations are null; the rest contain the integer correction to add to the hip difference. This optional data is rebuilt with the same archive, not separately versioned or updated in place. Re-export when the source art, timing, or Waist setting changes. See the [controller contract](architecture/javascript-runtime.md#one-shot-actions-over-a-loop).

During a layered action, use the last Walk cell sampled in the Attack's direction to index the pair. Hold that cell while the gait faces away and resume sampling it when the gait returns to the Attack's direction. Both clocks keep advancing. An unsupported outfit can switch the action to full for the rest of that action.

### 6.10 JavaScript

`javascript/paperdoll.mjs` is a standalone ES module. It reads the shared manifest and sheet
paths and uses browser-standard Fetch and `DecompressionStream` to load exact RGBA. No package
installation or build is required. Serve the package over HTTP and open `javascript/example.html`.
The adjacent README describes the runtime API. A linked project folder shares the module
and declarations in `pixeldoll-javascript/`, next to the character folder.

Each doll accepts elapsed milliseconds from the caller. `layers()` returns the ordered draws,
with source rectangles, positions relative to the doll pivot and exact RGB replacements.
With decoded sheets, `frame()` returns the composited RGBA and the pivot within that image.
Host renderers can consume the ordered draws directly from a manifest, sharing their own textures.

### 6.11 PixiJS

`pixi/pixi-paperdoll.mjs` wraps the same JavaScript player for PixiJS v8. Load the shared manifest and PNGs with
`loadPaperdoll()`, then create one actor with `createPixiPaperdoll(PIXI, asset)` for each character. The adapter uploads
the composed frame to an owned Sprite texture with nearest filtering. Its pivot follows the composed frame, including
offsets from layered actions. The host moves and scales the Sprite and supplies elapsed milliseconds.

Serve the export over HTTP and open `pixi/example.html`. Linked project folders share the adapter, player, and
declarations in `pixeldoll-pixi/` beside the character folders.

## 7. Editable import copy

ZIPs with **Include PixelDoll project** contain `.pixeldoll/project.json` and
`.pixeldoll/cells/<rgba-sha256>.png`. Scoped quick downloads include those files. Engine
readers use `manifest.json` and the files it references. Linked project folders omit editable source files.

`project.json` has `format: "pixeldoll-project/1"`, the original in-memory `manifest` (including `layer.cells`, rest views and clip sources), and optional `character`, `skeletons` and `rigQa` from the local project record. Its presets include the exported current look. Cell filenames are the SHA-256 of decoded RGBA bytes, without the `sha256:` prefix; the importer verifies each referenced image hash before saving. Dressed item keyframes and rest images are included alongside animation and equipment cells. Local IDs, API keys and queue records are excluded.

Import assigns a fresh local ID, writes blobs and project in one IndexedDB transaction, and preserves independent directions, sparse clips and layer pivots. ZIPs without `project.json` (or PixelLab `metadata.json`) are rejected. ZIP parsing rejects unsafe paths, unsupported compression/encryption, corrupt CRCs and oversized archives. Deletion removes local project/draft records atomically while retaining shared cell blobs for ordinary garbage collection.

Explicit rig setup measures every unique frozen body image with `estimate-skeleton`, registers all supplied rest views with `create-character-v3`, and atomically attaches the same rest/keypoint/anchor/character contract as creation. Existing artwork is not regenerated. Source camera `rig.view` and humanoid `rig.template` are retained. Imported sources use `route: "import"`, `motion: "estimated:frozen-import"` (or `"imported-rest"` for a matching one-cell rest), and actual measured keypoints. Their QA adherence is `null`; palette, feet and border checks still run. New moves use the normal skeleton-v3 render and independent adherence checks. Short item clips are padded to the API's three-frame minimum and trimmed; long clips are batched to at most fifteen poses with original cell indices preserved.

## Outfit colors in exports

Exports ship each outfit's colors as data, not as extra layers: `materials[].ramp` and `variants` plus `presets[].variants`,
and every runtime (Godot, Phaser, Unity, GDevelop) swaps exact source-ramp colors while the doll plays, so a game can change
them; Aseprite applies the first outfit's palettes; `outfits/` shows each outfit finished. (An earlier plan baked a recolored
item copy per outfit and a `body_color` slot; it was never wired into exports and was removed in round 3.)

`project.json` and `cells/` preserve the original
editable items, material ramps, outfit variant selections, rig and provenance. Body dimensions of 48/56 px inside a 64 px
cell, legacy 32 px rig cells and 96 px held layers retain their geometry. Imported layer dimensions are bounded to
1–256 px and pivots use the pixel-edge convention inside their own layer cell. Import budgets include repeated logical
frame references, not just unique compressed files.

Accepted keyframe appearance exceptions use the optional `items[].designWarnings: string[]` field. These are the actual
reviewed design messages, independent of replaceable per-frame/clip `qa` summaries. They remain on the item when a move
is added or replaced, even when all old frame QA is invalidated, and survive editable ZIP export/import. Passing frame
checks remain `pass`; Studio separately labels the accepted appearance warnings. Imports allow at most 100 nonempty strings of at most 2,000 characters each.

### Explicit item palette repair history

An item may contain `paletteRepairs`: local, explicit color edits under the fixed `neutral-owned-v1` policy. Each entry
records `materialId`, `anim`, authored `dir`, and changed frames (`cell`, `changedPixels`, layer `id` plus `before`/`after`
SHA-256 image references). Current cells point to corrected images. Adjust frame reads every historical image, so a
saved character keeps only history whose images it stores: an editable ZIP carries shown artwork only, and its import drops
repair and Fix frames history naming images the ZIP lacks, as library and Trash restores do. Original paid provenance and
historical QA remain intact. The operation preserves alpha and pixel coordinates, changes no material definition or
variant, and matches only unclaimed neutral/cool colors to the one eligible item-owned neutral ramp within 24/255 per
channel. Ambiguous or unsupported colors stay unchanged. No PixelLab request or synthetic clean QA claim is implied.
Imports validate bounded history arrays, known policy version, safe
IDs, direction/frame/layer shapes, unique frame/layer entries, positive pixel counts and distinct valid hashes.
