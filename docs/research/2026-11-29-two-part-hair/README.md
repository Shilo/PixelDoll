# Two-part long hair

> **Status, 2026-12-15.** `main` now makes hair follow the head by default and lets headwear show the full hair. Neither changes the splitter this study compares.

**Keep one Hair item with the existing foreground and background passes and keep the current splitter as the default.** Per-pixel routing can correct an overlap that changing the depth of a whole pass cannot. A review control is worth testing if generated long hair repeatedly exhibits that failure. [Comparison viewer](index.html)

## Evidence

- **S2 generated short hair.** The bodyA fixture identifies itself as the 48 px S2 body padded to 64 px. The extracted hair is concentrated around the crown and temples. Walk and Slash supply 48 drawn cells across south, east and north. The probe derives 16 west cells and checks both runtime hair passes against their east mirrors. Cape, outer armor and the padded 96 px sword come from the same S2 benchmark. The 41 visible-pixel labels, including west reflections, express review judgments. Unlabeled hair keeps its current pass. [Body provenance](../../../app/test/fixtures/bench/bodyA.json) · [Frozen cases](../../../app/test/fixtures/bench/cases.json) · [Benchmark baseline](../../testing/bench.md)
- **October T3 Ranger long hair.** This is a separate body and dataset. The historical layer sheet shows the long style across four moves, three drawn facings, and a mirrored west. The original review checked cape, armor and sword, reported plausible raised-forearm occlusion in Slash, and flagged several cells under the older continuity check. The study found that a default background depth correction kept hair above the cape background. The retained material inspected here supplies historical visual evidence and a written report. A fresh comparator would need the exact original body, hair and gear cells. [T3 hair layer sheet at 1f95029](https://github.com/Shilo/PixelDoll/blob/b35253a395f9a414f3c131ce43183ce25ff570fe/docs/testing/img/t3_hair_layer.png) · [T3 combinations and results](https://github.com/Shilo/PixelDoll/blob/b35253a395f9a414f3c131ce43183ce25ff570fe/docs/testing/T3_item_coverage_report.md)
- **Eight independent starter facings.** The archive supplies exact placed body cells for Standing, all 64 Walk cells and all 48 unique Slash cells. Slash uses six poses per facing with repeated playback slots. The body artwork comes from native provider outputs with the original study's integer placement and whole-frame selection. The Standing west, northwest and southwest cells differ from their reflected opposites by 107, 166 and 162 RGBA pixels respectively. This project is body-only and lacks measured neck joints for these clips. [Starter project and provenance](../2026-11-02-eight-direction-starter-pack.md#native-layout-preview-and-real-studio-artifact)

The starter probe authors a wide back mass, a tapered temple lock and an independently drawn shoulder plate. Each facing has a calibrated approximate neck and explicit depth. Moving cells translate the Standing head patch to the best exact-RGB match and add prescribed sway to the ends. The weakest fit had 19 matching head pixels. The moving frames exercise compositing on distinct body poses. They leave hair placement, physical strand motion and fit to arbitrary gear unqualified.

## Results

“Changed pass” counts hair pixels assigned a different depth. Equipment columns count RGBA differences between the current and explicit composites. The S2 labels are sparse judgments. The starter labels cover the full visible authored layer.

| Corpus           | Cells | Labeled pixels | Changed pass | Cells changed | Cape | Armor or shoulder | Sword | All available gear |
| ---------------- | ----: | -------------: | -----------: | ------------: | ---: | ----------------: | ----: | -----------------: |
| S2 Walk          |    32 |              6 |            6 |             3 |    0 |                 4 |     0 |                  4 |
| S2 Slash         |    32 |             35 |           12 |             6 |    0 |                10 |     0 |                 10 |
| Starter Standing |     8 |          1,486 |          166 |             8 |    — |               107 |     — |                107 |
| Starter Walk     |    64 |         11,851 |        1,406 |            64 |    — |               823 |     — |                823 |
| Starter Slash    |    48 |          8,269 |          729 |            46 |    — |               378 |     — |                378 |

All 184 cells recompose exactly over the bare body with both splits. Each split retains every input hair pixel and assigns it to one pass. The S2 results check the builder's actual outputs against the splitter for all 48 drawn cells. The fixture reports passes in all six short-hair clip-directions. That measures extraction and related sprite checks. The gear composites and visible-pixel judgments supply the separate depth checks. The comparisons apply shared depth resolution, sorting and alpha composition using the default slot ladder, with the padded sword centered on the body pivot. One in-memory northeast specimen also matches the full runtime compositor. The routing deltas isolate depth over an unchanged body. They leave equip-time cuts, helmet tuck and native export parity for new masks unverified. [Splitter](../../../app/src/lib/compose/split.ts) · [Builder and QA](../../../app/src/lib/items/items.ts) · [Runtime contract](../../architecture/javascript-runtime.md)

- **Armor.** S2 Walk south cell 0 verifies that (28, 29) changes from armor-owned to hair-owned. Slash east cell 3 and its mirrored west have visible temple and strand-edge changes.
- **Cape.** At S2 Slash north cell 2, (36, 26) is shared by cape background and hair background. The hair's background at z 5 wins over the cape background at z 4. Blanket promotion makes no cape difference on this control. The known S2 north Slash cape defect remains in the source art.
- **Sword.** At S2 Slash south cell 2, (28, 13) is sword-owned with the explicit label and hair-owned under blanket promotion. Moving off-body hair forward changes 71 sword-composite pixels across both S2 clips. In south and east the background passes tie at z 5 and the slot order puts the sword later.

**Long-hair depth witness.** Starter Standing south has a 20-row rear hair path and a 19-row near path. Before equipping the plate, 21 background and 24 foreground hair pixels are visible at least four rows below the approximate neck. Northeast demonstrates the depth conflict. The splitter puts 29 off-body pixels that overlap the shoulder into the same foreground pass. The authored reference needs three behind the plate and 26 ahead. A depth override can pick one depth per pass, so the conflict survives even if both existing passes can be reordered independently for that cell. Routing every off-body pixel back misses 26 visible pixels. Routing all of them ahead misses three. A second explicit mask yields identical bare-body RGBA and changes 26 pixels with the plate equipped. Across the starter cells, 2,204 rear path pixels are hidden by the body before flattening. Those pixels need an art source if another pose would reveal them.

The starter geometry illustrates near and far hair crossing the shoulder silhouette. Its motion comes from authored paths on stored body poses. Cape and sword coverage comes from generated S2 short hair and historical T3 long hair. Current eight-direction long hair depth with real cape and weapon art remains unmeasured.

## Fit with the current item model

One Hair selection equips or removes both passes and preserves one material owner. Existing helmet tuck and hide rules can act on the complete item. Adding or repairing a move rebuilds the item, so a future mask would need to reach those paths and stay bound to the exact cell art. One mask per facing would lose moving strand ends. For example, the exposed east Slash endpoints at (31, 28) and (30, 29) in cell 3 move to (29, 28) and (27, 30) in cell 5. [Manifest invariants](../../manifest-spec.md#3-invariants-validated-before-every-export-export-refuses-on-failure) · [Move publication](../../../app/src/lib/items/run.ts)

The runtime selection probe exercises two other representations. Two items in the Hair slot compete for one selection. A second slot can put both in an outfit and permits a rear-only selection when the front is removed. Separate generations must also agree on phase, silhouette, palette and seam. A later prototype can start with per-cell foreground/background assignment, adjacent-frame review and the existing single equip action.

## Generation costs and the next evidence gap

The app planner estimates one green-key standing design and two separate eight-cell skeleton-posed moves. The 3-view row uses S2's scope. The 8-view rows apply those hypothetical clips to eight drawn views at two canvas sizes. The body-only starter supplies the example 112 px canvas and would need pose registration first. These generation estimates exclude registration, retries, fallback, repair and labor. [Planner](../../../app/src/lib/items/items.ts) · [S2 route](../../spikes/S4_model_routing.md#dressing-a-single-keyframe-for-route-e) · [Raw skeleton costs](../2026-11-07-paperdoll-cycle/provider.md)

| Drawn views and canvas | Dress calls | One generated item | Mask same generated art | Add standalone dress | Two complete item plans |
| ---------------------- | ----------: | -----------------: | ----------------------: | -------------------: | ----------------------: |
| 3 × 64 px              |           1 |                 28 |                      28 |                   38 |                      56 |
| 8 × 64 px              |           1 |                 58 |                      58 |                   68 |                     116 |
| 8 × 112 px             |           3 |                 78 |                      78 |                  108 |                     156 |

A standalone dress buys extra Standing art. Two complete plans assume the same route and coverage. Reusing generated art for a manual split keeps the generation estimate and adds unmeasured review time. The offline experiment spent zero generations.

**Bounded live follow-up if product work is reconsidered.** Use the 80 px bodyB fixture with its original frozen pixels and matching keypoints. It has five drawn views, three runtime mirrors and one eight-cell Walk. The probe verified the plan on that rig. First spend an estimated **10 generations** on one Pro animation edit covering all five drawn Standing cells. Ask for one consistent long style with a broad far mass and a distinct near lock below the shoulder. Review exact body preservation, both locks and the shoulder overlap. Stop on redraw, a missing lock or absent overlap. A negative result answers the pilot without a reroll.

If the dress gives a clear test target, pose South and Northeast onto their full stored Walk clips for **3 generations each**, up to **16 estimated generations** total across three calls with Tier 1 access. Label off-body depth independently of the current splitter, then compare both routings using the same extracted hair, bodyB's stored tunic and stored cloak. Record the cloak's hood-related ear cut separately from pure depth changes and check the Walk loop seam. BodyB supplies no Slash or matching sword in the benchmark. The pilot can show whether those two drawn Walk facings warrant more testing. It leaves eight unique generated views, multiple moves and weapon crossings open. Either pilot outcome leaves the immediate default and one-item representation intact. [BodyB rig](../../../app/test/fixtures/bench/bodyB.json) · [Matching gear cases](../../../app/test/fixtures/bench/cases.json)

## Reproduce and inspect

From the repository root, run the following.

```sh
node --experimental-transform-types docs/research/2026-11-29-two-part-hair/compare.mts
```

The probe prints the checks and regenerates the static viewer metadata and sprite atlas. Add the --inspect flag for S2 overlap coordinates. The viewer uses local files and the existing Bronze tokens.

- **Starter Standing → South**. Choose None to see both locks. Switch to North-east and Authored shoulder, then inspect Depth masks. Scrub Starter Walk and Starter Slash to see the control on the stored poses.
- **S2 Slash → East, frame 4**. Choose Armor and Explicit masks. Compare West (mirrored). The viewer numbers frames from one.
- **S2 Slash → South, frame 3**. Choose Sword and All hair in front. Switch to Explicit masks to see the blade stay visible. Compare Cape alone on North, frame 3.

The offline research establishes the representation decision and a repeatable depth failure case. Generated depth across multiple moves and independent views, dual-generation seam quality, review time and native engine parity for new authored masks remain outside the measured results.
