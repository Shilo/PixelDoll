# Touch action cluster: fitting Stow on the arc

Design brainstorm for the Play and Preview touch cluster (app/src/studio/experience/GameControls.svelte, actionArc.ts,
config.ts `MOTION.actions`). Geometry only; no code was changed and nothing was run except a small arc calculator.

## Today

All numbers in CSS px, angles counterclockwise from the stick's right (90 is straight up, 180 straight left), distance
from the Attack stick's center to a button's center, gap from the stick's rim (`radius + gap + size / 2`).

| Button | Size | Angle | Distance | Note                          |
| ------ | ---- | ----- | -------- | ----------------------------- |
| Attack | 112  |       |          | stick, under the thumb's rest |
| Jump   | 56   | 90    | 98       |                               |
| Sprint | 48   | 135   | 94       |                               |
| Mount  | 48   | 180   | 94       |                               |
| Stow   | 48   | 180   | 156      | off the arc, 14 left of Mount |

Cluster box: 174 × 182 without Stow, **236** × 182 with it. Stow is the only button not on the ring, so it reads as an
outlier and costs a 62 px longer thumb reach (r2/after-touch-390x844-light.png). Round 1's outer ring (r2/before-touch)
had the same problem from a different direction.

Why it does not simply fit in the 90 to 180 quarter: four buttons at ~94 px with 14 px gaps need about 39 degrees each
(chord 62 px = 48 + 14), so the ring needs **about 118 degrees**, not 90. Squeezing them into 90 degrees leaves under
1 px between buttons. So either the arc runs past the quarter, or the ring moves outward (less compact).

## What the references say

- Apple HIG: at least 44 × 44 pt; its game-controls page says to place virtual buttons where they are easy to reach,
  inside the safe area. Material: 48 × 48 dp. PixelDoll's own bar (PRODUCT.md): about 44 px for primary controls.
- Hoober's touch studies: accuracy runs from about 7 mm at the screen center to about 12 mm in the corners, so corner
  controls want the larger size (48, not 44) and real gaps, not just the WCAG floor.
- Thumb zone (Hoober, Clark; Xbox touch adaptation guide): most used controls where the resting thumb already is,
  rare ones toward the edges of the sweep.
- Mobile action games (Wild Rift, Diablo Immortal, Genshin, Brawl Stars; from public layouts, not measured): one large
  primary in the corner, 3 to 4 secondary buttons on a single ring around it at one radius, spanning well past a
  quarter circle (commonly from straight up round to below horizontal on the left), with the rarest utility buttons
  smaller or at the ring's ends. Nobody leaves a rare toggle floating beyond the ring.
- The right thumb pivots from the lower right edge, so the comfortable band is the sweep from straight up (thumb
  extended) round to slightly below horizontal on the left (thumb flexed). Below-left of the primary is reachable in
  both orientations because the cluster already sits 12 px or the safe area above the screen edge.

## Candidates

### A. One ring, 118 degrees, fixed slots (recommended)

Extend the ring 10 degrees right of vertical and 18 degrees below horizontal. All four secondary buttons share one
distance and one 14 px gap; Stow takes the last slot.

```
                 ( J )
         ( S )
                 .--------.
  ( M )         /          \
               |  ATTACK    |
  ( W )         \          /
                 '--------'
```

| Button | Size | Angle | Distance | Center (x, y) | Gap to next |
| ------ | ---- | ----- | -------- | ------------- | ----------- |
| Jump   | 56   | 80    | 98       | 17, -97       | 13.8        |
| Sprint | 48   | 120   | 94       | -47, -81      | 14.8        |
| Mount  | 48   | 159   | 94       | -88, -34      | 14.8        |
| Stow   | 48   | 198   | 94       | -89, 29       |             |

- Cluster box: **169 × 181** with or without Stow (today 174 × 182 without, 236 × 182 with). Stow adds no width at all.
- Stow's bottom edge sits 3 px above the stick's bottom edge and Jump's right edge 11 px inside the stick's right
  edge, so nothing pokes outside the box the stick already defines.
- Every button keeps its role and rough place (Jump up, Sprint upper left, Mount left), each rotated 10 to 21 degrees.

### B. Two tiers: frequent ring, toggle ring (Wild Rift style)

Jump and Sprint stay where they are (90, 135); Mount and Stow shrink to 44 and move to an outer ring at about 154 px
(150 and 180 degrees, or 180 and 205).

```
     ( M )
              ( S )   ( J )
                 .--------.
  ( W )         /          \
               |  ATTACK    |
                \          /
                 '--------'
```

- Clean frequency hierarchy and no rotation for Jump and Sprint, but the box grows to about **232** wide, almost the
  same as today's outlier, and Mount (always present) moves out of reach too. This is round 1 with Mount added to the
  problem. Not recommended.

### C. One ring with a size hierarchy

Same ring as A, but the two rare toggles drop to 44 (Apple's minimum, PixelDoll's playback size) to express frequency:
Jump 56 at 85, Sprint 48 at 125, Mount 44 at 162, Stow 44 at 198 (distance 92 for the 44s). Gaps 13 to 14 px.

- Box 166 × 182, 3 px narrower than A; Jump only moves 5 degrees.
- Costs: 44 px targets in the least accurate region of the screen, and Mount looks demoted next to Sprint although it is
  as important a mode switch. The 3 px saved is not worth it. A fallback if a review finds 4 × 48 visually heavy.

## Order on the ring (A and C)

Jump, Sprint, Mount, Stow, clockwise from the top.

1. **Jump at the top.** Most frequent, held (its length matters), and the convention players expect above the primary.
   It stays nearly where it was, so no relearning.
2. **Sprint next.** Frequent, and the upper-left diagonal is the middle of the thumb's sweep, the easiest reach.
3. **Mount, then Stow at the end.** Both are rarely used toggles; the ends of the sweep are fine for them. Putting the
   two toggles next to each other means a slip between them only flips a visible, reversible state, and only one
   frequent button (Sprint) borders a toggle (Mount), as today.
4. **Stow last because it is conditional.** It is the only button that appears and disappears (only while a held item
   is equipped). At the ring's end, its absence leaves no hole between persistent buttons and never shifts them.

Rejected order: Mount top-right, Jump and Sprint in the middle. It centers the frequent pair in the sweep but moves Jump
off its expected spot and puts a mode toggle at the most extended (least accurate) reach above Attack.

## When Stow is absent

Keep the slots fixed: Jump 80, Sprint 120, Mount 159, and Stow's slot is just empty (box 168 × 181). Do not re-spread
the three over 90 to 180: buttons that move when gear changes break muscle memory, and the three-button ring is still a
balanced arc hugging the stick. The mouse bar is unaffected (it already appends Stow).

## Tiny stages (320 × 240 and similar)

Stow no longer adds width, so it fits whenever the cluster itself fits. The rule that moves Stow into More on short
stages (geometry.ts `touchStowFits`) and the extra width term (`TOUCH_STOW_WIDTH`, `actionArc.ts stowPlace/stowWidth`)
become dead and should go; `liveNoteRoom` takes no touch Stow term and gains the 5 px the ring saves. The implementer
should recheck the live notes at 320 × 240 and 360 × 780 against the new 169 px box and remeasure `liveNoteRoom`'s 204.

## Portrait and landscape

One geometry for both, as today (actionArc.ts promises the same spots on every screen). Portrait (390 × 844): the box
leaves about 220 px of stage width for the move thumb and notes, more than today's 154 with Stow. Landscape
(844 × 390): the ring's lowest button sits on the stick's baseline, so the height is unchanged and nothing approaches
the home indicator. Tablets: same size in CSS px is right; thumbs do not scale with screens.

## Recommendation

**Candidate A.** One ring, four 48 px buttons, 14 px gaps, angles 80, 120, 159 and 198 at the existing distances,
order Jump, Sprint, Mount, Stow, Stow's slot left empty when no held item is worn. It removes the outlier, makes the
cluster smaller than today even without Stow, deletes the tiny-stage special case, and keeps every existing button
within about 20 degrees of where players learned it. In config.ts this is just four `angle` values plus a `stow` entry
in `MOTION.actions.buttons` (shown only while `stowable`).

## Sources

- [Apple HIG: Game controls](https://developer.apple.com/design/human-interface-guidelines/game-controls)
- [Epic: Designing for mobile in Fortnite](https://dev.epicgames.com/documentation/fortnite/designing-for-mobile-in-fortnite)
- [Microsoft: Touch adaptation kit designer's guide](https://learn.microsoft.com/en-us/gaming/gdk/docs/features/common/game-streaming/building-touch-layouts/game-streaming-tak-designers-guide)
- [Hoober: Design for fingers and thumbs instead of touch (UXmatters)](https://uxmatters.com/mt/archives/2013/11/design-for-fingers-and-thumbs-instead-of-touch.php)
- [Hoober: Design for fingers, touch and people, part 3 (UXmatters)](https://www.uxmatters.com/mt/archives/2017/07/design-for-fingers-touch-and-people-part-3.php)
- [Smashing Magazine: The thumb zone](https://www.smashingmagazine.com/2016/09/the-thumb-zone-designing-for-mobile-users)
- [Designing mobile game input unreachability (AHFE)](https://openaccess.cms-conferences.org/publications/book/978-1-964867-13-7/article/978-1-964867-13-7_13)
