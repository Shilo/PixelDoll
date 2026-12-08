# Upright stowed look: live Studio check

Date: 2026-12-08. `npm run dev:agent` on the branch, pointed at the local PixelLab API. Items made and stowed through
the real Studio UI (New item, item details, Add sheathed look), then Preview with Stow on. Screenshots are crops of
Preview; the large figure is the selected facing, the small ones are the lineup.

## 4 directions: Scout B (64 px frame, walk move)

| Shot                                   | What it shows                                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `scoutB-walk-E-S-1.png`                | Sword and shield stowed while walking east, plus the south lineup figure.                                                                              |
| `scoutB-walk-N-W-E.png`                | The same walk facing north, west and east.                                                                                                             |
| `scoutB-bow-shield-standing-N-E-W.png` | Bow and shield, Standing: the shield hangs outside the bow from behind (outer depth), the long bow leans and is centered, both are edge-on in profile. |
| `scoutB-bow-shield-walk-N-E-W.png`     | Bow and shield on walk frames.                                                                                                                         |

No body-shaped gaps in any walk frame: the stored layer is the whole item, and the Standing cell follows the back joint.
The old route's holes (the item keyed out where the body was) do not appear.

## 8 directions: Mount preview views (isolated copy) (64 px frame, Standing only)

`mount8-sword-shield-standing-8facings.png`: a new steel short sword and a new round shield, both stowed, in all eight
facings (S, SE, E, NE, N, NW, W, SW; read from the Preview canvas and downscaled 4×, because the preview window had
stopped producing screenshots). From the front the sword hilt shows over the shoulder and the shield is hidden; from
behind the shield hangs outside the sword (outer depth) with the blade beside it; in profile both are edge-on behind the
long cape. No check flagged either look.

Walk on 8 directions was not tested live: this character has no moves, and adding one was blocked by another
character's pending review (not this branch's work). The 8-direction walk is covered offline by
[../phase2/1-sword-B-8dir.png](../phase2/1-sword-B-8dir.png), [../phase2/3-sword-shield-B.png](../phase2/3-sword-shield-B.png)
and [../phase2/1-shield-B-cloak.png](../phase2/1-shield-B-cloak.png), which bake the same code onto stored walk frames. A
bow was tested live only on 4 directions.

## Spend (local API only)

| What                                                                   | Gens      |
| ---------------------------------------------------------------------- | --------- |
| Scout B sword stowed look                                              | about 6   |
| Scout B shield stowed look                                             | about 5   |
| Scout B bow (new item)                                                 | 10        |
| Scout B bow stowed look                                                | 6         |
| A lost joint-finding request (a dev-server reload during a generation) | about 0.6 |
| Mount preview shield and sword (new items, quoted ~20 each)            | about 40  |
| Mount preview shield and sword stowed looks (quoted ~5 each)           | about 10  |

## Seen, not fixed

- Scout B's steel sword is about 0.78 of the body's height, just under the 0.8 lean threshold, so it hangs straight and
  reaches the ankles.
