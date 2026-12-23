# Material names and color groups on live items (2026-12-23)

Board card: "Audit material naming and the ramps it labels".

Question: when a color section in Studio says Leather, Cloth or Metal, is the name right, and does the section hold the right pixels?

## Material

- 16 item descriptions, each with the materials it should give and the names a player would accept, written before any art existed ([expected.json](expected.json)).
- 15 of them drawn live on one 64 px character with production settings (Pro, four directions, 10 generations each, 150 in all). "long black hair" was refused twice by PixelLab's content policy and cost nothing. Two beanies and two backpacks drawn on the same character the day before complete the set of 19 items and 32 materials.
- Colors sorted into materials by eye from the pictures in [art/](art/), without seeing the groups the app made ([labels.json](labels.json)). The names the app had given were already known at that point, so 28 of the names are judged against expected.json. The four materials of the older items have their names in labels.json, written with the labels.
- The 24 items of the [2026-11-07 study](../2026-11-07-paperdoll-cycle/dye-ramps.md) for the color groups (`scripts/dye/compare.ts` there), and about 170 invented descriptions, most of them written by a reviewer, for the names.

Run it: `node --experimental-transform-types docs/research/2026-12-23-material-names/score.ts`

## Result

| | Before | After |
| --- | --- | --- |
| Right name | 27 of 32 | 31 of 32 |
| Exactly the right colors | 25 of 32 | 25 of 32 |

Wrong names were the common fault and all had one of these causes:

| Description | Was | Now | Cause |
| --- | --- | --- | --- |
| silver gray hair | Gray | Hair | A color was read as the thing that the color before it describes |
| black robe with **a red sash** | Detail | Sash | "a red" hid "red sash" |
| blonde braided hair with **a green ribbon** | Detail | Cloth | Same |
| silver **mask** with gold trim | Cloth | Mask | "mask" counted as a cloth word |
| **a brown leather backpack**, second brown | Cloth | Leather 2 | The slot's usual material was used although the description names another one |

The same causes explain "Flowing" for a red flowing cape, "Wood" for a golden bow and "Wood" for the light of an iron lantern. The fix is in `materialNames` ([dress.ts](../../../app/src/lib/dress/dress.ts)); names are worked out on display, so items that already exist get the better names too.

A first version that took the last word after a color gave worse names for some invented descriptions, and the final rules come from those: a black or white phrase needs a dark or light group ("sword with a black grip"), brown and gold differ by lightness ("fur mantle with a golden brooch"), words such as "tied loosely" are not the item, and "red-handled dagger" says nothing about the dagger. Each has a case in the self-test.

The remaining wrong name is the bronze axe: its bronze and its brown grip share one color group, so one of the two must be wrong.

## Tried and dropped

- **Merging groups that touch** (the guarded candidate of the 2026-11-07 study). It gains one item in each set: the two blues of the crystal here (26 of 32 instead of 25) and one there (32 of 38 instead of 31). That does not pay for a second grouping method.
- **Dyeing the near blacks of a black robe.** The app leaves near-black grays out as outlines, so 28% of the black robe keeps its color. Including them makes the count look better and the robe look worse: it loses its contour and its folds. The picture shows the original, then blue without and with them, then sand without and with them. The rule stays.

  ![A black robe dyed blue and sand, with and without its near blacks](robe-dye.png)
- **Hiding tiny groups.** Two of 19 items have a section for a single stray pixel. A limit that removes them could also remove a wanted detail such as a one-pixel gem, so nothing changes.
