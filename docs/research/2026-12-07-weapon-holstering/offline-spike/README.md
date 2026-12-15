# Offline holstering spike (stored frames, no generations)

Question: can a held item's existing Standing art, moved and turned rigidly onto a back point derived from today's joints,
pass for a weapon stowed on the back, the way joint follow fills missing frames?

Script: [holster-spike.ts](holster-spike.ts). From `app/`:
`node --experimental-transform-types ../docs/research/2026-12-07-weapon-holstering/offline-spike/holster-spike.ts`
(`BACK_T=0.1` moves the back point up; the default is 0.35). Deterministic, offline, no API client.

## Material

- Bench body A (`app/test/fixtures/bench/bodyA.json`, `bodyA.png`): a 48 px body padded to 64, south, east and north
  drawn, with keypoints for Standing and every walk and slash frame. West is the mirror of east. There is no stored real
  art with keypoints for the four diagonal facings, so diagonals were not tested.
- Real generated held items from the joint-follow bench, extracted by `runCase` (`app/scripts/bench.ts`): `a-sword96`
  (main hand) and `a-bow96` (off hand), both on the 96 px held canvas (`padOf`, 16 px pad). Each bench item is one
  extracted layer; production held items carry an fg/bg split, which the spike ignores.
- No shield: the only stored shield (`app/test/fixtures/shield-occlusion.json`) is masks without colors or Standing, so
  the bow stands in for an off-hand item. The demo fixture (`app/public/fixtures/s2/`) has a sword but no keypoints and no
  Standing clip, so it cannot drive a joint-based stow.

## Method

1. Grip: the wrist keypoint (`RIGHT ARM` or `LEFT ARM`) nearest the item's Standing pixels. Axis: the principal axis of
   the opaque pixels, pointed from the grip toward the far end; pivot = midpoint of the item's extent along that axis.
2. Back point: 35% of the way from `NECK` to the hip midpoint. East (side view) moves it to the body's back edge on that
   row. Walk and slash recompute it from each frame's keypoints, so the item follows the torso; rotation stays fixed.
3. Stow direction (hilt to tip, image coordinates): south 55 degrees (hilt over the right shoulder, tip toward the far
   hip), north 125 degrees (mirror of that, seen from behind), east 100 degrees (nearly vertical along the back).
4. Three transform modes, nearest neighbor only (every pixel an exact source pixel, so recolor stays exact):
   `free` (exact target angle), `snap45` (turn in 45 degree steps), `lossless` (closest of the 8 quarter-turn and flip
   transforms, no resampling at all).
5. Depth: behind the body in south, over it in north, both tried in east. West mirrors east.

## Sheets

[sword-standing.png](sword-standing.png) and [bow-standing.png](bow-standing.png): columns south, east (behind body),
east (over body), north, west (mirrored). Rows: base body with empty hands; the item as drawn in hand; `free`; `snap45`;
`lossless`. [sword-standing-high.png](sword-standing-high.png) is the same sword sheet with the back point at 10%.

![Sword, Standing](sword-standing.png)
![Bow, Standing](bow-standing.png)

[sword-moves-lossless.png](sword-moves-lossless.png) and [sword-moves-free.png](sword-moves-free.png): rows walk south,
walk east, walk north, slash east, slash south (sword stowed). [bow-moves-lossless.png](bow-moves-lossless.png) and
[bow-moves-free.png](bow-moves-free.png): walk south, east, north.

![Sword, walk and slash, lossless](sword-moves-lossless.png)
![Bow, walk, lossless](bow-moves-lossless.png)

[empty-hands.png](empty-hands.png): base body hands at 5x. Row 1 Standing south, east, north; row 2 slash east 2, east 4,
south 3 without the sword; row 3 the same slash frames with the sword as drawn.

![Empty hands](empty-hands.png)

## Measurements (script output)

| Item  | Facing | Drawn angle | Length | free | snap45 | lossless |
| ----- | ------ | ----------- | ------ | ---- | ------ | -------- |
| Sword | south  | 135         | 30 px  | 55   | 45     | 45       |
| Sword | east   | 36          | 34 px  | 100  | 81     | 126      |
| Sword | north  | 44          | 30 px  | 125  | 134    | 134      |
| Bow   | south  | 143         | 47 px  | 55   | 53     | 53       |
| Bow   | east   | 168         | 47 px  | 100  | 78     | 102      |
| Bow   | north  | -141        | 47 px  | 125  | 129    | 129      |

Because the hand-drawn art is already diagonal, a lossless quarter turn or flip lands within 10 degrees of the stow
target in south and north for both items. The back point moved only 1 px on each axis over body A's walk in every facing
(a stiff 48 px walk), so the stowed item barely bobs; a livelier walk would move it more, and turning it would not help
(torso angles are noise at this size, as joint follow found).

## Verdict

- North (seen from behind): convincing for both. The sword reads as a blade slung diagonally across the back and the bow
  as a bow on the back, in Standing and in every walk frame. `lossless` is as good as `free` here and keeps the drawn
  pixels crisp; `free` resamples at 81 degrees and gives a slightly rougher blade edge at 3x (not measured).
- South (seen from the front, item behind the body): the sword nearly vanishes. Only a guard stub at one shoulder and a
  sliver of tip at the far hip show, which reads as stray pixels rather than a sheathed sword. Raising the back point
  (`sword-standing-high.png`) does not fix it: the 30 px sword is about as long as the 48 px body's torso diagonal. The
  larger bow does read as a bow on the back from the front, because its limbs clear the silhouette.
- East and west (side views): wrong. The drawn art is a three-quarter view of the item, so turning it to vertical shows
  the crossguard and blade face as if pressed flat against the camera, and a rigid copy cannot foreshorten. Drawn over
  the body, the sword covers the head and arm; drawn behind, only a gray sliver shows. `lossless` (126 degrees) sticks
  out diagonally like a banner pole. The bow's wide side-view arc, turned upright, looks like a second spine.
- Diagonal facings: untested (no stored art with joints), but they combine the side-view problem with a depth that
  changes partway (near shoulder over, far hip under), which a single per-facing depth cannot express.
- Empty hands: fine. PixelDoll's base body never holds the item (items are extracted from a chroma-keyed copy), so the
  base's hands are open or loosely closed in Standing and walk. Holstering changes nothing on the body. The slash body
  without the sword reads as an empty-handed chop (row 2), which is expected: a game draws before attacking.
- Extraction note: the extracted sword layer contains no hand or finger pixels in these frames, so a stowed copy carries
  no floating fingers. A dressed item whose redraw changed the hand could carry them; this was not seen here.

Overall: a rigid stow from Standing art is acceptable only for the back view (north), and for large items (bows,
greatswords, staves) from the front. It does not pass the quality bar for side and diagonal views, which are where a
top-down or side-scrolling character spends most of its time. See [../codebase-fit.md](../codebase-fit.md) for the
approaches this supports.
