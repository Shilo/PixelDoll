# Joint follow: fill missing item frames from the slot joint

Status: implemented (2026-12-03), owner approved. Board card: "Fill missing item frames by following the slot joint".

## Goal

Today an equipped item that lacks art for any frame of a move or State in a facing is hidden for that whole clip and
facing (`missingCells`/`itemComplete` in `app/src/lib/runtime/paperdoll.js`, `export.omissions`). Joint follow fills those
gaps for free: the item's Standing art for the same facing is moved, and optionally turned, with its slot's joint in each
missing frame. Drawn frames always win, cell by cell. A user can still pay for real frames later; they replace the followed
ones automatically because nothing is stored.

## Owner decisions (2026-12-03)

1. Any slot can follow, including custom slots; risky cases (legs, boots, one glove, capes) are allowed but off by default.
2. Defaults (humanoid bodies): Follow on for Main hand, Off hand, Head, Face accessory, Facial hair, Hair, Neck and Back (a backpack, quiver or
   cape staying on the back beats vanishing); off for every other slot. Turn on by default for Main hand and Off hand only.
3. Labels: "When a move has no frames for this item: Hide / Follow <joint>" and "Turn with <bone>".
4. Joints are the existing seven slot anchors (head, neck, hand_r, hand_l, hip, foot_r, foot_l), all derived from
   PixelLab's 18 skeleton points. No new joints (chest, forehead, nose were dropped to keep the blast radius small).
5. Built-in slots keep their joint. A custom category picks its joint in plain words ("Moves with"); the default comes from
   the slot it copies. Held custom categories keep their Hand control.
6. A frame whose check fails is still drawn and flagged "Needs a look". A frame with no joint to follow stays a gap, so the
   existing rule hides the item for that whole clip and facing (no blinking).
7. Computation: one shared resolver computes the pixels once. Play mode and every export use the same pixels; engines are
   unchanged and keep reading ordinary sheet cells.
8. New generated States measure their joints automatically (estimate-skeleton, 0.1 generation per facing), included in the
   State's shown price. Existing States keep the explicit priced joint fitting.
9. (2026-12-07, stowed looks, `docs/research/2026-12-07-weapon-holstering/plan-v2.md`) One derived joint is added: **back**
   = NECK + 0.35 x (hip midpoint - NECK). It is not an anchor: generation, sharing, tracking and `ANCHOR_LABELS` are
   unchanged. The back slot (built in, and custom categories that copy it) follows it instead of the neck; capes scored the
   same on both points in the live bench (IoU within 0.02, error within 0.25 px), and packs and quivers sit on the back.
   Held items' stowed looks move with it too (`app/src/lib/compose/stow.ts`). Its hip part averages the hips a frame
   has, so one hip suffices; with no hip (or no neck) the back joint is missing there.

## Body match (2026-12-23)

A joint is a point near the item; the body's own pixels show where the part under the item went. `matchBody`
(`app/src/lib/compose/bodyMatch.ts`) takes the Standing body pixels within 2 px of the item and finds the whole-pixel shift
that makes them look most like the target frame's body. It serves every worn item in `move` mode and every stowed look:

- **Joint in every frame:** the match starts at the joint's shift and may correct it by less than 1/32 of the frame height
  (up to 2 px at 96 px). A frame that needs more keeps the joint's placement for the whole clip and facing.
- **No joint in the whole clip and facing** (every four-legged body, native moves kept without joints): it starts at the
  whole body's own shift and searches 1/12 of the frame height around it. The frames are placed together (`glide`): where
  several places look alike, as on dark feathers, the item takes the one nearest its place in the frames before and after.
  A frame over 96 px is searched coarsely first, so it takes no longer than a small one.
- **All or nothing per clip and facing**, like the joint: one frame whose mean color difference is above 80 of 255, or
  whose best shift lies on the border of the search, drops the match for the clip and facing. Then the joint places the
  item, or the body outline for a back item of an upright body, or it stays hidden.
- **Never in a State** (one redrawn pose, so nothing confirms a match) and never for a held item (the hand moves it, not the
  body behind the blade).
- **Turn without joints moves:** there is no angle to turn by, so an item set to Turn is placed like one set to Move in a
  clip and facing without joints.
- **Dyes never move an item:** the match reads the authored pixels of a recolored body (`authoredPixels`).

On a four-legged body every worn slot follows by default: a blanket or armor lies on a trunk that hardly bends, and gear
whose part of the body changes (leg wraps) fails the match and stays hidden. Humanoid defaults stay as decided below.

Measured against drawn frames ([the study](../research/2026-12-23-body-match/README.md)): the mean error of hats goes from
0.19 to 0.14 px and of hair from 0.30 to 0.15 px, and the overlap of a backpack on six generated walks from 0.75 to 0.91.
It costs no generation and stores nothing. The first build of a view takes about 10 ms per item, move and facing, and is
remembered per artwork.

## Rejected alternatives

- Transforming in each engine at runtime: Godot (GDScript) and Unity (C#) are native ports, and engine sprite rotation runs
  through GPU sampling, so pixel-exact parity and exact palette recolor cannot be guaranteed. Baking costs no per-frame work.
- Hiding only the unfillable frames: items blink, which commit 9565b1031 removed on purpose.
- Rotation on by default for every slot: torso and head angles are a few degrees and noisy at 64 px; nearest-neighbor
  turns at small angles only make outlines jagged.
- Per-item joint override: a slot defines the joint; a single glove is its own custom category.

## Data model (minimal)

- `Item.follow?: 'off' | 'move' | 'turn'`. Absent means the slot default; the Studio stores a choice only when it differs.
  It is saved and undone with the item's hide rules (`DressState.rules`). `followMode` reports a variant's (`variantOf`)
  owner value, but the view never fills variants themselves. Exports drop it (the frames are baked).
- `Slot.joint?` (custom non-held categories, "Moves with"): the joint followed, else the default (`back` for the back
  profile, else `Slot.anchor`), and stored only where it differs from that default. It is separate from
  `anchor` because sharing, compatibility, QA and generation read `anchor` as the attachment. Exports drop it.
- Nothing derived is saved: no offsets, no cells, no hashes. Followed pixels are recomputed from Standing art and joints.

`followDefault(slot, rig)`: held slots turn; otherwise by `profile ?? id` from the table above, so a custom category follows
the built-in it copies and the plain accessory profile is off. On a four-legged body every other slot moves. `followMode` is off for the body, unfitted copies and items
drawn for an earlier body (`baseHash`).

## Resolver (`app/src/lib/compose/follow.ts`)

`followView(project): Project` returns a new project view (memoized by project identity) whose layers have their gaps filled.
It is pure and synchronous, never mutates its input, and is shared by Studio and export.

For every non-body, non-variant item whose effective mode is not `off`, every clip, and every facing:

1. Target cells: the clip's cells where `missingCells` says the item is missing (a layer cell missing, invalid, or not in
   `coverage`). Drawn cells and authored transparency (`null`) inside coverage are never touched; art outside coverage
   (unreviewed) is replaced, as it is hidden today. Within a missing cell, a layer with its own valid, covered art keeps
   it; only the layers missing there follow. A facing with any cell in `item.pending` (a running draft) keeps
   loading instead. A mirrored facing without own rows on every layer is skipped: it reads the filled source row.
2. Source: the item's own `standing` clip, else the character's (`standingMove`), when it is a one-cell clip other than
   the target and drawn there; cell 0, read per layer exactly as Play reads it (`cellImg`, mirror flip included). No
   Standing art in that facing means nothing to follow: the gap stays.
3. All or nothing per clip and facing: if any missing cell lacks a joint, the whole facing stays hidden (no blinking).
   One exception: in a Move that records no joint at all in that facing (no keypoints or measured
   joints in any cell, not even an incomplete set, and no tracked anchors), every cell moves by the body match above; where
   that fails on a humanoid, the back joint (capes, packs, quivers and stowed looks) moves by the body outline instead (`placePairs` in `app/src/lib/compose/follow.ts`: the
   top row and median column of the body's top 40%, compared between the Standing cell and the target cell). Those
   cells are flagged `approximate`. Never in a State (`kind: 'state'`), whose sitting or lying pose moves the outline far
   from the back, and never in a Move with joints in only some of its cells: both keep the hide rule. Joints of other
   clips do not matter (2026-12-16): making a held item measures Standing alone, and that used to hide every cape and
   stowed look in the Moves the outline had placed until then.
4. Joint position (body pixels), the same kind for source and target. A skeleton whose hand labels are swapped (its
   RIGHT ARM on the viewer's right facing south, refit's handedness rule) follows the other hand label for hand slots. `rig.anchors` when both cells have one, else
   observed keypoints (`keypointsAt`: measured, else requested; Standing uses `rig.rest`) averaged over the anchor's
   labels (`ANCHOR_LABELS` in `app/src/lib/rig/skeleton.ts`). The back joint blends the neck and hip places of one kind:
   tracked `neck` and `hip` anchors when both exist in both cells, else keypoints for both cells, never a mix. Mirrored
   facings reflect their source's points, so the blend mirrors too.
5. Turn angle (mode `turn` only), from observed keypoints, bone = parent to joint:
   hand_r RIGHT ELBOW to RIGHT ARM; hand_l LEFT ELBOW to LEFT ARM; foot_r RIGHT KNEE to RIGHT LEG; foot_l LEFT KNEE to
   LEFT LEG; head NECK to face centroid; neck, back and hip: hip midpoint to NECK.
   `delta = wrap(angle(target) - angle(source))`. Dead band: |delta| < 15 degrees turns 0. Otherwise snap to 22.5 degree steps.
   If either bone is missing or the target bone is shorter than half the source bone (pointing at the camera), turn 0 and
   flag the cell `angle`.
6. Transform per layer, in that layer's canvas (body point to layer: `x - rig.pivot.x + layer.pivot.x`):
   pivot = source joint pixel; destination pixel center maps back through the inverse rotation about the pivot center, then
   the integer translation `round(target joint) - round(source joint)`. Nearest neighbor only: every output pixel is an exact
   copy of a source pixel (exact palettes, exact recolor). Multiples of 90 degrees use exact integer sin/cos.
   Opaque pixels that would leave the layer canvas are dropped and the cell is flagged `clipped`. A moved (not turned)
   item that no longer sits on the body (under 70% of its on-body pixels within 2 px of the body) is flagged `body`.
   A held item whose front and back layers both follow, with a body layer drawn between them in that cell, moves its
   back pixels that now lie over those body layers in the target frame into the front layer where the front has no
   pixel, so a blade or shield swung over a leg or arm is not cut by it. Front pixels stay in front, and every pixel
   stays an exact copy of a source pixel. This also applies when the Standing front is empty (art all beside the
   body). The rest of a back piece that overlaps or touches a front pixel then comes forward with it (8 neighbors, compared
   in body space, so the two canvases may differ). A pixel that belongs in front but does not fit the front canvas stays
   behind and flags the cell `clipped`. Where a mirrored facing has its own row in only one half of that clip, both halves
   of its source facing follow as stored, with nothing brought forward: the mirrored facing reads the other half, which
   would lose or double the moved pixels, so there the body can still cut the item. A frame that keeps its own art (or
   reviewed empty cell) in one half follows the other half as stored too, for the same reason. Body contact
   (`body`) is scored before promotion, which moves pixels between layers but not across the frame. Accepted limits:
   a held item is always drawn over the body where it crosses it (an item in the far hand too); a frame whose front
   layer has its own art keeps its split as drawn (the view first reads stored held cells with whole pieces in front,
   `frontHeldPieces` in `app/src/lib/compose/split.ts`, except where the halves' canvases differ, a mirrored facing reads
   only one half, or a Fix frames edit set the back half; followed cells keep pieces whole after promotion); a mirrored facing reads its source's split even where custom
   depths order the body differently there (as its drawn frames do); and the view does not know the worn outfit, so
   promotion reads the uncut body and a pixel over a body pixel a cover cuts or tucks (such as an ear tip under a
   helmet) also comes in front of that cover.
7. The view adds the filled cells to `coverage` (when the item has one) and nulls existing `baseCut` entries for them; it
   never creates a cut record, so a followed item never becomes a body cover and export body variants do not grow.
8. `followInfo(view)` returns, per item id, the followed cells and (lazily) the flagged ones.

Images: the view's image map computes followed pixels on first read, keyed by a deterministic string
(`follow:<item>/<layer>/<standing>/<facing>:<pivot>:<dx>,<dy>:<angle>`). A held item's promoted back layer appends
`@<hashes of the target body cells drawn between its layers>#<their layer indexes>` (`@<clip>/<cell>#<indexes>` without
hashes) and its front adds `><front layer id>`, so frames with the same transform and body share one result. The indexes
matter because body layers sharing an image can have different canvases. Halves that follow as stored end in `:stored`. Owner-local recolor maps (`layerImages`) move to the new layer objects.
`materializeFollow(project): Promise<Project>` (export) re-keys them with the real `cellHash` so every exported file and
validator sees ordinary sha256 hashes; a followed image with no pixels is stored as `null` (authored transparency).

## Integration

- Studio Play and every presentation surface: `buildPresentation` applies `followView` (after body fitting), so
  WorldStage, thumbnails, share media, outfits, cast and mount previews and the hidden-items notice use the filled
  project. The classic `Stage` and `ClipWindow` compose from it; their editing intents keep the raw project. Wear's
  "shown in" choice (`notShownIn`, `wearClip`) reads the followed view. Editing surfaces (Frames, joint editors,
  generation inputs, Fix frames) keep the raw project: followed cells are never editable art and never sent to PixelLab.
  With body fitting, each fitted projection is followed and judged complete on its own followed cells. Wardrobe tiles,
  the item menu's missing-frames note and the RPG Maker gap notes count followed frames as present. A move export keeps
  the Standing clips gear follows from.
- Export: `exportFiles` runs `materializeFollow` after body fitting and scoping and before tuck variants, so sheets,
  baked outfits, omissions, action layers, RPG Maker and Aseprite all see the same filled cells. Source `project.json`
  (when included) is the raw project. Export notes add "<item> follows the body in <moves> (approximate frames)" and,
  when checks flag frames, "<item>: <n> followed frames need a look".
- Engines and the runtime file are unchanged, so no runtime revision bump. `export.omissions` simply lists fewer items.

## Studio UI (localized via `app/src/locales/`)

- Item details, Moves & States: "When a move has no frames for this item" with a segmented control
  Hide | Follow <joint> (head, neck, back, right hand, left hand, waist, right foot, left foot). When following, a switch
  "Turn with <bone>" (forearm, lower leg, head, body). "Use category default" appears once the item differs.
  Followed moves read "Approximate: follows the body" in the move list, and the current-move callout says the item
  shows approximate frames there instead of "won't show".
- Export notes list flagged ("need a look") frames per item. A move followed in only some facings names the facings it
  still hides.
- Category settings (custom, non-held): "Moves with" select over the seven joints and Back, reset to the behavior's
  joint when the behavior changes. Held categories keep their Hand control.

## States

New generated States drawn without a skeleton (every route but skeleton-v3, which already records its pose) include one
estimate-skeleton check per drawn facing (0.1 generation each) in the shown price (`PreparedState.measureJoints`, kept on
the attempt with the approving account's credential fingerprint). Once the State is saved with that account still
connected, `measureNewStateJoints` quotes, measures and saves the joints through the existing
State fit (stateJointFit.ts) without a separate review. A quote above the approved amount, a stopped check or a failure
is never resent, and another account (or none) is never charged: the State stays saved without those joints, a warning
says so, and "Fit joints" in Moves offers them. Nothing left to measure ends quietly.
Existing States keep the explicit priced "Fit joints".
A four-legged body (`humanoidBody`) is never measured: the check fits only a humanoid and its Standing holds no joints to
follow from. Its State costs only the drawing, and gear without frames for it stays hidden until it is drawn.

## Tests

- Unit (`follow.test.ts`): move-only exact copy; turn with dead band and snapping; 90/180 exactness; foreshortened bone flag;
  clipped flag; mirror facings (east drawn, west mirrored); anchors vs keypoints source; missing joint leaves the gap and the
  whole clip hidden; drawn cells and authored null untouched; pending cells skipped; coverage and baseCut in the view;
  determinism; held items brought in front where they swing over the body (empty Standing front, padded layers, front
  kept in front, halves on different canvases, unholdable pixels flagged, facings that draw one half, empty exported
  halves stored as `null`); defaults per slot; variants inherit the owner's mode; `off` changes nothing; split layers keep their own
  art; swapped hand labels; exports bake a followed view too. `dress-persistence.test.ts`: saved and merged follow rules.
- Offline quality check on stored frames: `node --experimental-transform-types scripts/follow-bench.ts` hides each bench
  case's real walk and slash frames, follows from Standing and scores them against the real frames (results below).
- Parity: exported sheet cell bytes equal Studio `composeCell` of the followed view for every followed cell; export
  omissions shrink accordingly; existing omission tests updated only where a default now fills a gap (each explained).
- E2E: item pane control with Undo and reload, and category joint picker (studio -g); measuring a saved State and
  its warnings (characters -g "State"). Export notes are unit-tested.
- Live (paid, approved): two or more new characters, items in every built-in slot plus a custom slot, Standing only plus
  added moves and a State, each mode (Hide, Follow, Turn), checked in Play mode and in exported baked sheets and a native
  engine export.

## Risks

- Short forearms make the angle noisy: dead band, snapping and the foreshortening guard.
- Depth: a followed item keeps its slot depth; a backswing can draw a blade over the body. Marked approximate.
- Boots and gloves on paired slots follow one side only.
- Export size grows by one cell per followed frame.
- Joint quality: requested keypoints (not measured) can be off by a few pixels; anchors are preferred.

## Offline results (bench corpus, 2026-12-03)

Mean mask overlap (IoU) and mean centroid error against the real generated frames, walk and slash, all facings:

| Slot                    | Cases                      | IoU          | Mean error                              | Worst  | Notes                                                    |
| ----------------------- | -------------------------- | ------------ | --------------------------------------- | ------ | -------------------------------------------------------- |
| Head, hair              | helmets, jester hats, hair | 0.88 to 1.00 | 0.0 to 0.6 px                           | 2.2 px | Near exact: the default is right.                        |
| Back                    | capes, cloaks              | 0.46 to 0.98 | 0.2 to 4.2 px                           | 9.6 px | Cloth sway is lost; the cape stays on the back.          |
| Body clothing           | chest, tunic               | 0.51 to 0.96 | 0.2 to 1.8 px                           | 4.1 px | Good, but off by default (sleeves and hems).             |
| Feet                    | boots                      | 0.42 to 0.98 | 0.6 to 4.8 px                           | 8.8 px | Walk frames flagged `body`: off by default is right.     |
| Main and off hand, walk | sword, axe, bow            | 0.19 to 0.77 | 0.7 to 4.6 px                           | 8.6 px | Move only is slightly closer in walk east.               |
| Main hand, slash        | sword, axe                 | 0.18 to 0.40 | move 8.5 to 15.7 px, turn 5.8 to 9.7 px | 29 px  | Turning roughly halves the error. Approximate by design. |
