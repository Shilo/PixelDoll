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

## 8 directions with a walk (after review)

The fix commit on `feat/stow-upright-look`, `npm run dev:agent` against the local API (port 8000 forwarded to the local
server on 18090 for the run). The "Mount preview views (isolated copy)" character was copied through Download ZIP and
Add character, From file into a separate browser profile, because the shared agent library has a pending item review on
another character that holds every new move. There: New move, Walk (8 frames, all 8 facings, body only), then Redraw on
the stowed looks of the worn steel short sword and round wooden shield, then Preview with Stow on.

| Shot                              | What it shows                                                                                                                                                                                                                                                                                       |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mount8-walk-8facings-stowed.png` | Walk, Stow on, one frame per facing (S, SE, E, NE / N, NW, W, SW), cropped from Preview and halved. From behind the shield hangs outside the sword with the hilt showing at the shoulder; from the front both are hidden behind the body and cape; in profile the sword is edge-on behind the back. |

Both looks moved with the back joint through the walk in every facing, mirrored facings included; no body-shaped gaps.
The short sword is about half the body's height, so it hangs straight; the new lean of 0.75-body swords was checked
offline only ([../phase2/1-sword-A-cape.png](../phase2/1-sword-A-cape.png)). The red east and west body is how this
walk's east facing came back from PixelLab (its thumbnail shows it too), not the stowed layer.

Checks after the palette snap: no facing of either redrawn look flagged anything (`palette` and `length` included: 0
of 10 drawn facings), and the earlier live looks in this file flagged none either. A bow on 8 directions was not run:
this character has no bow, and a new one with the walk is about 35 gens before its stowed look.

| What (local API, by balance difference)  | Gens |
| ---------------------------------------- | ---- |
| Walk, 8 frames, 5 drawn facings          | 38   |
| Steel short sword stowed look (Redraw)   | 5    |
| Round wooden shield stowed look (Redraw) | 5    |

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

## Seen, fixed after review

- Scout B's steel sword is about 0.78 of the body's height, just under the 0.8 lean threshold, so it hung straight and
  reached the ankles. The lean rule now follows the fitted drop (phase2.md, "After review").
