# Pro Flash standing items at every frame size (2026-12-04)

Studio designed a standing item with `/edit-image-pro-flash` (5 gens to 96 px, 6 to 208 px, 9 above) only at 32, 64, 96 and 128 px square frames. Every other frame paid `/edit-animation-v2` (10, 15 or 25 gens). The New character default (body 64 in an 80 px frame) therefore never got Flash, and the Plan jumped as the body size changed. Pro Flash accepts custom edit sizes of 32-256 px in 4 px steps (beta). This benchmark asked whether Flash at those custom sizes is as good as Flash at the presets.

**Decision:** allow Flash at every square frame of 32-256 px in 4 px steps (`standingItemFlashEligibility` in app/src/lib/items/items.ts). The other conditions are unchanged: a worn or rigid slot, a text-only prompt, one authored facing and no reference. The default side-scroller now designs its standing items with Flash.

## Method

[bench.mjs](bench.mjs) builds every request with Studio's own builders (`itemRoute.flash` and `itemRoute.edit`, with `dressItem`, `itemPrompt` and `inputCell`). It draws a V3 body, places it with production `normalize` and scores each output with production `extractCell` and `itemQa` on the standing cell. It runs from app/ with `npx tsx ../docs/research/2026-12-04-pro-flash-sizes/bench.mjs <bases|dry|run|audit> [round]`. Paid actions log each submission before sending it and never resend one without a job ID.

| Round | Bodies                              | Frames (px)                                 | Items                                                            | Routes                                                       |
| ----- | ----------------------------------- | ------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------ |
| 1     | unisex                              | 48, 64\*, 80, 96\*, 112, 144, 176, 208, 256 | cap, hood, vest, boots, cape, goggles                            | Flash (2 seeds off-preset); current route on cap, vest, cape |
| 2     | slender elf, broad dwarf, chibi orc | 48, 80, 112, 176                            | trousers, gloves, belt, helmet, necklace, robe, pauldrons, shirt | Flash                                                        |
| 3     | the round 2 bodies                  | 64\*, 96\* / 48, 80                         | trousers, helmet, necklace, robe / robe, helmet                  | Flash at presets / current route                             |
| 4     | chibi orc                           | 208, 256                                    | trousers, helmet, necklace, robe                                 | Flash                                                        |
| 5     | elf / one 64 px orc body            | 128\*, 160, 192, 240 / 68, 84, 100, 160     | trousers, helmet, necklace, robe                                 | Flash                                                        |

\* preset control. Rounds 1-4 draw a body at the size Studio's automatic frame puts in each frame. Round 5 covers the remaining automatic frames and re-frames one orc body (the one round 2 used at 80 px) at sizes the automatic frame never makes, so frame size changes while the body does not. About 2,030 gens were spent, including the bodies. Every job billed in generations matched its quote; round 5 ran on USD credits after the subscription ran out.

## Results

| Route                     | QA passed | Content-policy refusals (not billed) |
| ------------------------- | --------- | ------------------------------------ |
| Flash, off-preset frames  | 204 / 212 | 4                                    |
| Flash, preset frames      | 38 / 39   | 1                                    |
| Current route (animation) | 39 / 39   | 0                                    |

Off-preset Flash by frame: 48 px 33/36, 68 px 4/4, 80 px 34/36, 84 px 4/4, 100 px 4/4, 112 px 36/36, 144 px 12/12, 160 px 8/8, 176 px 33/35, 192 px 2/2, 208 px 15/16, 240 px 3/3, 256 px 16/16. Failures did not cluster by size. The re-framed orc drew near-identical helmets, necklaces and robes at 68, 80, 84, 100 and 160 px.

- **Robes** failed 5 of 20 off-preset and 1 of 6 at the presets, mostly G2 (the arm crossing the robe kept key color). This is a weakness of Flash with full-body garments, not of custom sizes. Without robes, off-preset Flash passed 189 of 192 and the presets 33 of 33.
- **Other failures:** helmet twice (48 px G2; 176 px a 1 px misregistration) and trousers once (80 px G2), each on one seed. At 48 px a few stray pixels are a large share of a 32 px body, so G2 trips on errors that pass at larger frames.
- **Refusals:** all five were PixelLab content-policy refusals on the elf body in underwear (round 2 at 96 and 176 px, round 5 at 192 and 240 px), at presets and custom sizes alike. Studio already reports these.
- **Tight frames:** the 68 px helmet passed with a G7 warning (touching the cell border), which follows from a 64 px body in a 68 px frame on any route.
- **Look:** Flash draws slimmer vests and shorter capes than the current route, at presets and custom sizes alike. The orc's trousers came out short at every frame. Necklaces are very small (0.07-0.75% of the frame), and accessories at 48 px are 2-3 px marks, a limit of the resolution.

## Reviews

GPT Sol 6.2 (medium) and DeepSeek 4.1 Flash (low) inspected the contact sheets and the audit independently after round 4. Both found no size-dependent degradation and recommended widening.

- GPT Sol noted that QA misses a few detached pixels at any size (for example f256-cap-flash-1 and orc-f176-necklace-flash-1) and suggested a guard for robe-like garments. That guard would apply at the presets too, so it is a separate decision.
- DeepSeek asked for the untested automatic frames (128, 160, 192, 240), sizes off the 16 px grid and a fixed body at several frames; round 5 ran all three. It also asked for a test that rejects sizes Flash does not offer (app/test/unit/api-plans.test.ts). It noted that the preset controls fail robes as often as custom sizes, so the presets are not a higher bar.

## Remaining gaps

- Each body and frame ran one or two seeds per item, so a per-size failure rate of a few percent cannot be ruled out. The pass rates match the presets within that noise.
- Robes fail QA on Flash about a quarter of the time. QA flags the failure, and the user can redo the item or pick Pro.
- The audit runs the standing-cell gates only; it skips post-processing and the posed-clip gates (including the stray-pixel count), which Studio runs after posing.
- The current route was compared on robes and helmets only at 48 and 80 px, and on caps, vests and capes at every round 1 frame.

The contact sheets and raw outputs stayed outside the repository (the OS temp folder, `pixeldoll-pro-flash-sizes-2026-12-04*`).
