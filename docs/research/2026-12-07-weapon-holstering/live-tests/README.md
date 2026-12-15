# Holstering live tests: generated stowed Standing art (approach C)

Date: 2026-12-07. Owner-approved live PixelLab spend, hard cap 15 generations. Spent: **15 generations (3 calls x 5)**,
billed **0.0702 USD** (subscription generations were 0 of 10,000, so the calls were billed from USD credits).
Balance before: 13.7461 USD. After: 13.6759 USD. Nothing was resent; every call completed on the first send.

Question: can an allowed edit model draw a held item stowed on the back per facing, extracted as a normal item layer with
PixelDoll's chroma-key pipeline, and then carried through moves by following a NECK/hip back point (the offline spike showed
a rigid copy of the held art only works from behind)?

## Method

- Body: bench body A (`app/test/fixtures/bench/bodyA.json`, `bodyA.png`), 48 px body padded to 64, Standing (`rest`) south,
  east, north; west mirrors east. Held items: the real `a-sword96` and `a-bow96` Standing layers extracted by `runCase`
  (`app/scripts/bench.ts`).
- Input, as production dresses Pro Flash items (`itemRoute.flash` in `app/src/lib/items/items.ts`): each facing's rest cell
  mapped to the green key ramp with `toChroma`, then a 32 px wide window of each (south x 16, east x 13, north x 16) packed into
  one native **96x64** canvas, left to right south, east, north ([input-chroma-sheet.png](input-chroma-sheet.png)). 96x64 is a
  native Pro Flash edit size quoted 5 gens by `GET /pro-flash/cost` (64x64 and 96x96 are also 5, 128x64 and 192x64 are 6;
  [free-info.json](free-info.json)). One call therefore covered all three facings for the price of one.
- Prompt: production's Pro Flash wording (`Add only <item> ... The bright green mannequin color is a chroma key. Keep it out
of the item and preserve every other pixel, the pose, outline, position and transparent background.`) with a lead sentence
  naming the three views and the stow placement. Seed 7, `no_background: true`, same for every call.
- Extraction: production `extractCell` (green route, `back` slot band) on each 64 px cell after unpacking, so the gates are
  the real ones: G2 body kept (`keyKept`, `keyLost`), G3 key outside the item (`keyOutside`), specks and stray.
- Free follow-up checks: identity proxies against the held art ([identity.json](identity.json)), overlap with body pixels and
  hilt side ([overlap.ts](overlap.ts)), and the walk follow (Q6).

Scripts (run from `app/` with `node --experimental-transform-types`): [stow-live.ts](stow-live.ts) (`prepare`, `run <T>`,
`analyze`, `compare`, `follow <T>`), [api.ts](api.ts) (reads `PIXELLAB_API_KEY_AGENT_DEV` through the app's
`resolveAgentKey`, never prints it; `run` refuses to resend any test that has a ledger record), [bodytop.ts](bodytop.ts),
[overlap.ts](overlap.ts), [free-info.ts](free-info.ts). Call records: [ledger.json](ledger.json). Gate metrics:
[metrics.json](metrics.json). Inputs: [inputs.png](inputs.png) (body, chroma copy, held sword and held bow per facing).

## Calls

| Test | Endpoint                     | Params (no token)                                                                                                                                                                        | Quote  | Billed     | Result                                                 |
| ---- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------- | ------------------------------------------------------ |
| T1   | `POST /edit-image-pro-flash` | `method: text`, 96x64 chroma sheet, sword described in text (gray blade, small gold crossguard, short dark grip), bare blade strapped diagonally, hilt behind the right shoulder, seed 7 | 5 gens | 0.0233 USD | [T1-raw.png](T1-raw.png), [T1-sheet.png](T1-sheet.png) |
| T2   | `POST /edit-image-pro-flash` | `method: reference`, same sheet and placement text, `reference_image` = the held south sword cropped to 22x23 ([input-ref-sword.png](input-ref-sword.png)), seed 7                       | 5 gens | 0.0239 USD | [T2-raw.png](T2-raw.png), [T2-sheet.png](T2-sheet.png) |
| T3   | `POST /edit-image-pro-flash` | `method: text`, same sheet, simple curved brown wooden bow with a light string, slung diagonally, upper limb behind the right shoulder, seed 7                                           | 5 gens | 0.0231 USD | [T3-raw.png](T3-raw.png), [T3-sheet.png](T3-sheet.png) |

Not run, with reasons: `edit-images-v2` `edit_with_reference` (the spec accepts a `reference_image`) costs 10 gens at this
size (`editImagesGens`), so it could not fit beside a text baseline under the cap. `transfer-outfit-v2` is priced like
edit-animation-v2 (10 gens) and transfers a whole appearance, not one placed object. Separate per-facing 64x64 calls (5 gens
each, 15 for one item) were traded for one sheet per item so that a baseline, a reference run and a bow fit the budget.

Contact sheets (`T*-sheet.png`), columns south, east, north; rows: body, held item as drawn, chroma input, raw output,
extracted layer, then composites per facing as pairs (layer behind body | layer over body).

![T1 sword text](T1-sheet.png)
![T2 sword reference](T2-sheet.png)
![T3 bow text](T3-sheet.png)

[identity-closeup.png](identity-closeup.png): each layer cropped at 6x. Rows: held sword (S, E, N), T1, T2, held bow, T3.

![Identity close-up](identity-closeup.png)

## Gate metrics (production extraction)

| Test | Facing | Item px | G2 keyKept / lost | G3 keyOutside | Components | px on body | Hilt or top end                         |
| ---- | ------ | ------: | ----------------- | ------------: | ---------- | ---------: | --------------------------------------- |
| T1   | south  |      22 | 0.997 / 2         |             0 | 22         |          0 | char right (viewer left)                |
| T1   | east   |      57 | 0.990 / 4         |             0 | 46 + 11    |          1 | behind the neck                         |
| T1   | north  |     125 | 0.998 / 1         |             0 | 125        |        101 | char right (viewer right)               |
| T2   | south  |      22 | 0.998 / 1         |             0 | 19 + 3     |          0 | char right (viewer left)                |
| T2   | east   |      60 | 0.984 / 6         |             0 | 51 + 9     |          8 | behind the neck                         |
| T2   | north  |     142 | 1.000 / 0         |             0 | 142        |        110 | **char left (viewer left): wrong side** |
| T3   | south  |      19 | 0.995 / 3         |             0 | 15 + 4     |          0 | char right (viewer left)                |
| T3   | east   |      36 | 0.997 / 1         |             0 | 36         |          0 | behind the neck                         |
| T3   | north  |      99 | 0.998 / 1         |             0 | 99         |         75 | char right (viewer right)               |

Every cell passes G2 (0.97, more than 8 lost px fails) and G3 (0.02). No cell shifted.

Identity proxies ([identity.json](identity.json)): held sword 27 colors, 31 to 35 px long; held bow 23 colors, 48 px long.

| Layer    | Length north (px) | Colors north | Mean RGB distance to the held item's palette (S / E / N) |
| -------- | ----------------: | -----------: | -------------------------------------------------------- |
| T1 sword |              31.8 |           21 | 41.6 / 36.4 / 26.7                                       |
| T2 sword |              32.9 |           24 | 44.4 / 36.4 / 25.0                                       |
| T3 bow   |              32.1 |           19 | 19.7 / 15.4 / 20.4                                       |

## Verdicts

**Q1. Text only, per facing: yes for north and south, partly for east.** Pro Flash drew a plausible stowed sword on the
chroma body in all three views from text alone, without touching the body (G2 0.990 to 0.998, G3 0). North is a clean
diagonal sword over the back, hilt over the right shoulder, as good as the best offline rigid stow and with a proper
diagonal guard. South shows only the hilt and guard above the right shoulder, which reads as a sword on the back (the
offline rigid copy left a stub and a tip sliver that read as stray pixels). East is the weak view: a hilt behind the neck and
the blade as a broken dotted line down the back edge with a detached 11 px tip fragment, which reads as stray pixels at the
hip in the composite. It is better than the offline result (no flat-on guard, nothing over the head) but would not pass a
"stray pixels" review without cleanup.

**Q2. Reference image: no measurable gain, and it cost consistency.** With the held sword as `reference_image` (Pro Flash
`method: reference`, description accepted alongside), north got a slightly larger guard and a near-identical palette
distance (25.0 against 26.7 for text, both far from exact); south lost the guard (a pommel nub plus a detached 3 px speck at
the hip) and, worse, north put the hilt over the **left** shoulder while south and east put it on the right. Neither route
reproduces the held art's exact colors or shapes: both redraw a similar gray blade with a brighter yellow guard and an added
gold pommel. So stowed art is a new drawing that needs its own material ramps for recolor; it is not a copy of the held
pixels. Not tested: `edit-images-v2` with a reference (10 gens), which the cap ruled out.

**Q3. Cross-facing consistency: good in T1 and T3, broken in T2.** In T1 and T3 the hilt (or upper limb) sits over the
character's right shoulder in every view (viewer left from the front, behind the neck in profile, viewer right from behind),
same colors, same length within a few px. A single multi-facing call on a 96x64 sheet works: the model kept each view in its
32 px window and treated them as one character. It is one sample per route and seed, so "more consistent than separate
calls" is not proven (separate per-facing calls were not affordable); T2 shows the sheet alone does not guarantee
consistency, so the hilt side needs a check (the overlap script's "top end vs NECK" test is a cheap automatic gate).

**Q4. Extraction: clean, and the layer is depth-agnostic in front and side views.** Production `extractCell` gave layers
with zero key outside the item, no specks, and the body essentially unchanged. In south and east the model drew only the
parts visible outside the silhouette (0 to 8 item px on body pixels), so the layer is exactly what shows and composites the
same behind or over the body (the paired composite columns are identical). It can be drawn as-is at any depth; per-facing z
only matters in north, where the item lies over the back (75 to 142 px on body) and must draw over the body. Caveats: the
small detached fragments (T1 east 11 px, T2 south 3 px, T2 east 9 px, T3 south 4 px) survive production cleanup
(`chromaLayer` keeps components of 2 px or more) and read as strays; a stowed route would want a "largest component plus
pieces within N px" rule or a review step. No strap was drawn (the prompts asked for "strapped", but the model drew none), so
nothing body-like ended up in the layers.

**Q5. Bow: works from behind and in profile, weak from the front, and shrank.** North is a convincing bow across the back,
upper limb over the right shoulder; east is a believable arc along the back. South shows only an upper limb tip at the
shoulder and a 4 px detached nub at the hip. The bow came out about 32 px long against the held bow's 48 px; the 32 px wide
windows likely constrained it, so a large item needs a wider window (custom Pro Flash sizes up to 256 px wide are beta; 128x64
quotes 6 gens). Palette is close to the held bow (mean distance 15 to 20). No shield was tested (budget).

**Q6. Walk follow (offline, free): holds up.** Moving each stowed Standing layer by the back point (35% from NECK to the hip
midpoint) per walk frame, integer moves only, keeps it on the back in every frame and facing
([T1-walk-follow.png](T1-walk-follow.png), [T2-walk-follow.png](T2-walk-follow.png),
[T3-walk-follow.png](T3-walk-follow.png); rows south, east, north, west mirrored). The offsets (dx 0 to 1, dy 1 to 4) are
real: the walk body sits 1 to 3 px lower than Standing ([bodytop.ts](bodytop.ts): head top row 17 at rest, 18 to 20 in walk),
and the follow tracks it. Depth used: behind in south and east, over in north. The east swing arm passes in front of the
stowed item with no conflict because the item is behind. Defects carried through: T1's detached east tip fragment rides along
as a floating pixel. Body A's walk is stiff, so a livelier walk was not tested; slash was not composited (an attack would
draw the weapon in hand).

![T1 walk follow](T1-walk-follow.png)

## Recommendation

Approach C is **viable** and clearly better than the rigid stow in the front and side views, at about 5 gens per item for all
three drawn facings. Best route: **Pro Flash text-only on the chroma body, all drawn facings packed into one native canvas in
one call**, production's flash wording plus a placement sentence that names the views and the shoulder ("hilt up behind the
right shoulder, blade pointing down toward the left hip ... From the front most of it is hidden behind the body"). Do not use
the reference route: it did not improve identity and flipped the shoulder from behind.

Before it could ship as an item feature:

1. Policy: AGENTS.md allows `edit-image-pro-flash` for text-only items "on a single authored facing"; a packed multi-facing
   sheet (and any reference use) is outside that wording and needs an owner decision.
2. Gates for stowed art: a hilt-side consistency check across facings (top end vs NECK), a detached-fragment rule (keep the
   main component and parts near it), and a minimum visible area per facing so a near-empty south is flagged rather than
   shipped as specks.
3. Recolor: stowed art is redrawn with its own colors (mean distance 25 to 44 from the held palette), so it needs its own
   material ramps, or a palette snap to the held item's ramps before extraction.
4. Size: the 32 px windows shrank the bow by a third; wider windows (beta custom sizes, 6 gens) or one facing per call for long
   items. Diagonal facings and bodies with eight directions are untested (a 4- or 8-facing sheet would need a larger canvas).
5. Evidence is thin: one seed per route, one body, n = 1 per facing. A small repeat (two more seeds on a second body) would
   confirm the hilt-side consistency rate before committing.
