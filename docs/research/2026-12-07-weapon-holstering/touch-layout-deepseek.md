# Touch action cluster: four secondaries around Attack

Design sub-agent study for the Play/Preview touch cluster. No code changed, no tests, builds or servers run.
Scope: the bottom-right thumb cluster only (`GameControls.svelte`, `actionArc.ts`, `MOTION.actions`). The mouse bar and
keyboard bindings are unchanged.

## What exists today

- Attack: 112 px stick (radius 56), thumb 44, at the stage's lower right, 12 px above the stage bottom.
- Rim gap 14 px to every secondary.
- Jump 56 px at 90 degrees, Sprint 48 at 135, Mount 48 at 180 (angles counterclockwise from +x).
- Stow 48 is not on the arc: it sits left of Mount on Mount's line, 14 px from Mount's rim.
- Measured on 390 x 844: Stow 138-186, Mount 200-248, Attack left edge 262. Cluster 236 px wide, 182 tall.
- `geometry.ts` reserves `TOUCH_STOW_WIDTH = 62` extra for notes; `touchStowFits` sends Stow to More on short stages.

The complaint is exact: Stow is 62 px farther from Attack than Mount is, on the horizontal, so it reads as a detached
outlier and it reaches 62 px further across the character's feet.

## What the research says

- Targets and spacing: Apple's HIG uses a 44 x 44 pt hit region; Material asks for 48 x 48 dp with about 8 dp between
  targets; WCAG 2.2 AA is a 24 px floor. All current buttons already clear the comfortable values, so the four-button
  problem is spacing, not size.
- Thumb reach: about half of observed phone use is one-handed (Hoober, 1,333 observations), and the comfortable region
  is the lower half, biased to the holding thumb. Accuracy is worse near a corner (about 12 mm) than at the center
  (about 7 mm), so a corner cluster must favor generous size and spacing rather than tight packing.
- Game practice: Wild Rift players' custom layouts keep the most-used abilities closest to the thumb's rest and push
  abilities and items used less often to the outside or above. Genshin keeps attack at the lower right with skill left
  of it and burst above, and its mobile guide's first rule is to keep attack, skill and dash close together.
- A radial fan around the rest position is the right shape: every button stays the same short pivot distance from the
  thumb, and the arc matches the thumb's sweep. Four equal buttons on one ring is the compact answer; a second ring or
  a left-thumb placement adds travel and mistaps.

Sources at the end.

## Hard geometry limits

Two numbers decide the whole layout, and they both come from the current sizes.

1. **Start angle.** Every button must stay inside the Attack stick's right edge, or the cluster grows into the right
   stage margin. For the 56 px Jump at center radius 98: `cos a <= (56 - 28) / 98`, so `a >= 73.4`, i.e. 74 degrees.
   For a 48 px button at radius 94: `a >= 70.1`. The 56 px Jump is the binding one, so the fan can start no lower than
   74 degrees without widening the footprint.
2. **Step angle.** With 8 px between rims, Jump(56) to Sprint(48) needs a center distance of 60 px, which at radii
   98 and 94 needs 36.4 degrees. Two 48s need 34.7. So 37 degrees is the smallest whole step that meets Material's
   8 dp guidance for the tight pair.

Four buttons at 37 degrees span 111 degrees. Start at 74, end at 185. There is no room for a 30-degree fan at these
sizes, and no reason to shrink to 44 px to buy arcs that would only move buttons into each other.

That gives one near-forced layout. The candidates below differ in what moves and in how compact they get.

## Order on the arc

From the top of the arc (most reachable) to the far end (least reachable):

| Slot | Action | Why |
|---|---|---|
| 1 | Jump, 56 | Most frequent secondary, held/repeated; largest secondary and nearest vertical |
| 2 | Sprint, 48 | Frequent, long holds; needs a comfortable rim but not the top slot |
| 3 | Mount, 48 | Rare toggle, always available; outside the frequent pair |
| 4 | Stow, 48 | Rare toggle, only while armed; conditional actions go last so equipping never moves a frequent button |

Two rules follow. Frequency decreases along the arc, and any conditional button is at the end. Putting Stow between Jump
and Sprint would put a sometimes-there button on prime real estate and would make a weapon change move the buttons the
thumb knows. Putting Mount after Stow would be worse: Mount is always there and used more.

Size hierarchy stays three tiers: Attack 112, Jump 56, the three toggles 48. Do not make Sprint 52 and Stow 44: a size
gradient along the arc reads as accidental scaling, and 48 is already the familiar Material target.

## Candidate A: wrapped fan, Jump nudged right (recommended)

Angles 74 / 111 / 148 / 185. Sizes unchanged (Jump 56, others 48). Rim gap 14.

```
  y up
   +100 |                (J)          J  Jump   56 @ 74
        |             (S)             S  Sprint 48 @ 111
    +50 |         (M)                 M  Mount  48 @ 148
        |     (T)                     T  Stow   48 @ 185
      0 | - - - - - - - - - - - - - (A)   A = Attack center, 112
        |                             centers are 94-98 from A
  -20   +----+----+----+----+----+--> x
      -100  -80  -60  -40  -20   0  +25
```

| Button | Angle | Size | Center (x, y up) | Rim gap to Attack |
|---|---|---|---|---|
| Jump | 74 | 56 | +27, +94 | 14 |
| Sprint | 111 | 48 | -34, +88 | 14 |
| Mount | 148 | 48 | -80, +50 | 14 |
| Stow | 185 | 48 | -94, -8 | 14 |

- Adjacent rim gaps along the arc: Jump to Sprint 9.0 px, Sprint to Mount 11.7, Mount to Stow 11.7.
- Cluster box: 174 x 179 (today 236 x 182 with Stow, 174 x 182 without). Stow adds no width at all.
- Attack center stays at x = stage right minus 72. On 390 wide, Stow occupies 200-248, exactly where Mount is today;
  Jump occupies 319-371, inside the Attack circle's 374 right edge.
- 185 degrees puts Stow 8 px below the Attack center line, which is visually "the end of the curve", not "below the
  cluster": its bottom edge stays 24 px above the cluster's bottom.

Pros: every secondary is within 98 px of the Attack center; the footprint is back to the current three-button width;
the conditional button is last; Jump is the only frequently used button that moves, by 16 degrees and 4 px.
Cons: Jump is no longer exactly vertical, and the fan leans slightly left.

## Candidate B: wrap downward, Jump stays vertical

Angles 90 / 127 / 164 / 201. Same sizes and gap.

```
   +100 |        (J)                   J  Jump   56 @ 90
        |     (S)                     S  Sprint 48 @ 127
    +50 |  (M)                        M  Mount  48 @ 164
        |  (T)                        T  Stow   48 @ 201
      0 | - - - - - - - - - - - - -(A)
    -10 |  (T) bottom edge sits just outside the stick
        +----+----+----+----+----+--> x
```

| Button | Angle | Size | Center (x, y up) |
|---|---|---|---|
| Jump | 90 | 56 | 0, +98 |
| Sprint | 127 | 48 | -57, +75 |
| Mount | 164 | 48 | -90, +26 |
| Stow | 201 | 48 | -88, -34 |

- Centre gaps: 9.0 / 11.7 / 11.7. Cluster 168 x 182.
- Jump does not move, but Sprint and Mount still do, so muscle memory is not actually preserved. Stow drops below the
  horizontal line and nearly doubles back under Mount, close to the stage's bottom edge: its bottom edge is 1.7 px
  outside the stick's box and 10 px above the stage bottom before safe-area.
- Pros: the top button never moves; the narrowest box.
- Cons: the fan points at the palm, Stow is the hardest reach on the arc, and it sits nearest the home indicator. Reject
  unless the owner specifically wants Jump unmoved.

## Candidate C: compact fan

Angles 80 / 116 / 152 / 188. Jump 52, toggles 44, gap 12. All targets still clear 44.

| Button | Angle | Size | Center (x, y up) |
|---|---|---|---|
| Jump | 80 | 52 | +16, +93 |
| Sprint | 116 | 44 | -40, +81 |
| Mount | 152 | 44 | -80, +42 |
| Stow | 188 | 44 | -89, -13 |

- Gaps: 9.0 / 11.7 / 11.7. Cluster 167 x 175, only 7 px narrower and 4 px shorter than A.
- Pros: the smallest footprint, for the shortest stages.
- Cons: shrinks the three toggles to the bare 44 minimum and gains almost nothing. Not worth a second geometry.

## Behavior details

**No held item (Stow absent).** Keep all four slots at the same coordinates and render nothing at 185. Do not reflow
Jump, Sprint and Mount to fill the gap: equipping a weapon would then move three buttons the thumb already knows, and
unequipping would move them back. With fixed slots the cluster box stays 174 x 179 whether or not Stow is shown, so
notes, character framing and the Stage never shift on a wardrobe change. The 48 px hole is at the outer end of the arc
and is not drawn, so it reads as empty stage.

**Tiny stages (320 x 240).** Today Stow goes to More because the extra 62 px leaves less than the 80 px note minimum.
In candidate A Stow is inside the existing 174 px footprint, so the note reservation stays at the current 204 px
touch value and the note room is 288 - 204 = 84 px at 320 wide, which clears the 80 px minimum. Stow can stay in the
cluster at every supported size; delete `touchStowFits`, `stowInMore` and `TOUCH_STOW_WIDTH`. The More menu then has
nothing left to hold for touch, which is a simplification, not a loss. The cluster already covers the lower-right
quadrant at that size with three buttons, and four in the same box is no worse.

**Portrait vs landscape.** Keep one geometry. The fan is radial, so only the stage height changes the proportions:
175 px is 21 percent of 844 in portrait and 45 percent of 390 in landscape, the same share the three-button cluster
takes today (182 px, 47 percent). In portrait the cluster narrows from 236 to 174 px, 45 percent of 390 instead of 60,
so it stops reaching under the character's feet. In landscape the top of the fan is 187 px above the stage bottom, in
the right thumb's arc for a two-handed grip and clear of the centered character. Do not add a compact variant for
short screens: candidate C saves 4 px of height and would add a second geometry for no real gain.

**Mouse.** The icon bar is unchanged; Stow stays a 40 px toolbar button and keeps R. The mouse should not inherit the
touch fan.

**Ordering and conditional buttons.** Stow is last in `MOTION.actions.buttons` and in the DOM, so its presence does not
change the reading order of Jump, Sprint and Mount for assistive technology or for anyone counting buttons.

## Recommendation

Ship candidate A. It is the only arrangement that keeps 48 px toggles with at least 8 px between rims, puts the
conditional button last, and restores the cluster to the three-button width. It removes the 62 px outlier without
shrinking any target.

Exact values:

```
actions: {
  stick: { base: 112, thumb: 44, stroke: 2 },
  gap: 14,
  buttons: {
    jump:   { size: 56, angle: 74 },
    sprint: { size: 48, angle: 111 },
    mount:  { size: 48, angle: 148 },
    stow:   { size: 48, angle: 185 }
  }
}
```

Implementation consequences, for the owner:

- `actionArc` then returns Stow with the rest; delete `stowPlace` and `stowWidth`, and the merge in `GameControls`.
- `GameControls` keeps rendering Stow only while `stowable`, and the box must still be computed from all four entries so
  it stays constant when Stow is absent.
- `geometry.ts`: touch Stow adds no width. Drop `TOUCH_STOW_WIDTH`, the `stow` term for touch in `liveNoteRoom`, and
  `touchStowFits` / `stowInMore`. The mouse bar still adds its 40 px.
- The e2e assertion that `TOUCH_STOW_WIDTH` equals `stowWidth` goes away with the constants.
- No new sizes, colors, icons or theme rules.

Checks worth running once the change exists (not run here): 320 x 240, 360 x 780, 390 x 844 and 844 x 390, dark and
light, armed and unarmed, in Preview, Top-down and Side-scroller. The specific things to look at are the 9 px Jump to
Sprint gap at 200 percent zoom, Stow's bottom edge against the safe area in landscape, and the note staying beside the
cluster at 320 wide.

## Sources

- Apple Human Interface Guidelines, buttons and hit region, 44 x 44 pt:
  https://developer.apple.com/design/human-interface-guidelines/buttons
- Material Design 3, touch targets 48 dp and 8 dp spacing:
  https://m3.material.io/foundations/designing/structure
- Tap target comparison, WCAG 2.2 AA 24 px floor:
  https://www.procurveux.com/blog/tap-target-size-guidelines
- Steven Hoober's one-handed observations, thumb zone and corner accuracy:
  https://ux.center/en/patterns/thumb-zone
- Thumb zone summary for modern phones, bottom third and right bias:
  https://zetavise.com/blog/designing-mobile-apps-for-one-handed-use-key-ux-guidelines
- Wild Rift pro layouts: frequent abilities near the thumb, rare actions outboard:
  https://sg.news.yahoo.com/how-to-wild-rift-controls-button-layout-settings-pro-134837982.html
- Wild Rift 2026 settings guide: abilities inside the thumb's natural arc, item buttons outboard:
  https://www.wildrift-boost.com/blog/best-wild-rift-settings-2026
- Genshin mobile guide: keep attack, skill and dash within easy thumb reach:
  https://www.genshinpulse.com/articles/how-to-set-up-custom-controls-in-genshin-impact-pc-mobile-playstation-guide.html
- Genshin mobile controls: attack lower right, skill left of it:
  https://gamewith.net/genshin-impact/article/show/40478
- Mobile game touch controls for thumbs:
  https://egmatic.com/blog/mobile-game-touch-controls-design-for-thumbs
