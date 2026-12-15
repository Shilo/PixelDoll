# Equipment generation for one or two directions

December 1, 2026. **51 production PixelLab v2 jobs completed and billed 496 of the authorized 500 generations.** Every standing control billed 10 generations. Sharing one call across distinct items cut the first-pass price to 5 generations per item for a pair and 2.5 for a group of four. PixelLab sometimes assigned the wrong item to a frame, even when the extracted layer passed the geometry checks.

## Where the current cost comes from

[Standing coverage](../../../app/src/lib/items/coverage.ts) excludes mirror aliases from the requested facings. [The planner](../../../app/src/lib/items/items.ts) costs the initial design per animation-edit request and reuses its output for a one-frame standing pose. East-only sends two copies of the east source because the endpoint requires at least two frames. East and independently drawn west fill those two slots with different sources. West as a mirror alias flips the eastern artwork locally. The design call has the same estimated price for these three cases.

| Standing and first motion                        | East only | East with mirrored west | Independently drawn east and west |
| ------------------------------------------------ | --------: | ----------------------: | --------------------------------: |
| One standing item, up to 128 px submitted canvas |        10 |                      10 |                                10 |
| Add an 8-frame move using Skeleton V3, per item  |        +3 |                      +3 |                                +6 |
| Total                                            |        13 |                      13 |                                16 |

The motion row is a planner calculation for the skeleton route. It excludes retakes and exceptional routing such as an imported pose with unreliable joints. The still estimate rises to 15 through 170 px, then 25 through 256 px. Measure the submitted canvas after padding held items. A held item on a 128 px rig can submit a 160 px canvas. East and a mirrored west share a single authored design, so asymmetric motifs and weapon hands can swap sides visually. Use two independent source views if those details must stay tied to the same anatomical side across facings.

## Public API and cost

| Route                                                | Published contract and observed quotes                                                                                         | Implication                                                                                                                                |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Pro Edit Animation `/edit-animation-v2`              | 2–16 frames. The schema limits effective capacity to 16 at 64 px, 9 at 80 px and 4 above 80 px.                                | One static design call is already the minimum. Sharing the request across distinct items could amortize it.                                |
| Pixen Edit `/edit-image-pixen`                       | 1 generation per image in OpenAPI. Source sides must be multiples of 4 and at most 256 px.                                     | A native east-only edit would have a 1-generation floor. Two independent edits would cost 2 and would need a design-consistency check.     |
| Pro Flash Edit `/edit-image-pro-flash`               | Live quotes of 5 for 64×64 and 80×80, 6 for 128×64 and 160×80, 9 for 256×256. Native canvas is retained.                       | A two-panel request could cost 6 if panel identity, registration and design fit survive. Two native 64 px requests cost 10 before retries. |
| Pro Edit Images, Pro Inpaint and Pro Transfer Outfit | PixelLab's public catalog starts all three at the same estimated $0.08 as Pro Edit Animation, for the relevant small canvases. | Useful for references, masks or fallback quality. No smaller published price floor.                                                        |

The provider's USD estimates and subscription generations are different units. The campaign uses per-job subscription usage. [PixelLab public pricing](https://www.pixellab.ai/pixellab-api) · [Public API documentation](https://api.pixellab.ai/v2/docs) · [Repository OpenAPI snapshot](../pixellab/pixellab-openapi-v2.json)

## Experiment design

- The 64 px adventurer comes from the [S2 fixture](../../../app/public/fixtures/s2/). The 80 px rider uses [existing independently drawn directions](../2026-11-25-owl-mount-pilot/rider-rotation/full-turn/). East-only and mirrored west share the same generation and extraction. Independent east/west uses the rider's distinct source images. Body and size differ between these two arms.
- Six design prompts cover a red wizard hat, orange vest, brown boots, blue cape, asymmetric purple sash and green hood. Controls use the app's request and extraction primitives with the production chroma policy. Same-color batching packs two or four different item prompts in one animation-edit call, using either one or two frames per item. A follow-up variant labels each item group with a different existing key color. It extracts each result with its own key.
- `itemQa` checks extracted geometry. It can pass a cleanly drawn wrong item. The evidence also records each result's closest same-body, same-facing control by silhouette overlap and palette distance, and the composites can be inspected at native resolution. A nearest-control match measures identity, with placement, coverage, layers and same-design fidelity requiring separate judgment.
- The pilot accidentally submitted one Pixen and one Pro Flash item edit before I applied the repository's model policy. Those routes are permitted for reviewed State generation. I stopped those submissions, preserved both receipts and disabled further POSTs on those routes in this harness. Their single test case is exploratory evidence.

## Reproduction and evidence

### Live results

| Arm                                                                   | Calls | Generations billed | Results                                                                                                                           |
| --------------------------------------------------------------------- | ----: | -----------------: | --------------------------------------------------------------------------------------------------------------------------------- |
| One design, east or east with local mirroring                         |     6 |                 60 | All 6 passed item QA. The second provider frame was surplus.                                                                      |
| One design, independently drawn east/west                             |     6 |                 60 | All 6 passed item QA. Each produced two same-design side views.                                                                   |
| One hat, four and eight independent views                             |     2 |                 20 | Both passed item QA and each billed 10 generations at 80 px.                                                                      |
| Shared prompt with separate frame instructions, east or mirrored pair |    15 |                150 | 36/40 output layers matched their expected item class. 13/15 requests matched throughout.                                         |
| Shared prompt with separate frame instructions, independent east/west |    15 |                150 | 80/80 output layers matched their expected item class. 15/15 requests matched throughout.                                         |
| Distinct chroma keys to identify item groups                          |     5 |                 50 | 13/14 output layers matched, from 4/5 completely matched requests. One output kept the wrong key color and extracted body pixels. |
| Exploratory Pixen and Pro Flash native edits                          |     2 |                  6 | Pixen recolored the green mannequin cyan, causing extraction to keep the body. Pro Flash produced a cleanly extracted hat.        |

The current size band is a stronger predictor of cost than the facing count while all source frames fit one call. The four- and eight-view controls used the same 80 px character and hat prompt as the two-view rider comparison. On larger canvases the frame limit can force several calls.

The two failed single-facing batches repeated the wizard hat in frames reserved for a vest, boots or cape. All four wrong layers passed the automated item QA. Reversing the order in a separate test yielded the right two items with a different seed, so the failure cannot be assigned to item order alone. Distinct key colors allowed a green hood and red hat to share one request, but did not prevent the reported body-pixel failure. The [hat and vest samples](shared-hat-vest.png) and [native edit comparison](native-hat-comparison.png) show the frozen base, returned composite, extracted layer, and recomposition in that order.

The per-job receipts total 496 subscription generations and no USD charges. The shared balance fell by 556 generations during the experiment. Only the 496 captured in these receipts are attributed to this run. Four generations remained in the authorized budget, below the price of another equipment design request.

### Release implications

**For one new static item**, keep the current route while Pro Flash is qualified for equipment use. A 5-generation single-facing edit would halve the first-pass price. The pilot supports investigating this route with explicit model approval. It gives one worn-item sample, so it cannot establish reliability over different prompts, body sizes, grip markers, concept references or poses. Two native Pro Flash edits at 64 or 80 px cost the same 10 as one current request. A quoted 6-generation packed edit could cut the price of independent east/west. It was not paid-tested, and it would need to preserve separate positions, facing and design as well as chroma.

**For several new static items on one rig**, the experiment supports a small, reviewed batch option for compatible worn items. The batch should display its total cost before submission and let the user accept each complete item independently. Retrying a failed item through the current route costs 10 more. A two-item batch saves 10 only when both designs can be kept. If one needs an individual retake, it breaks even with two individual requests. A four-item batch saves 30 if all four can be kept and 20 with one retake. Geometry checks alone should not accept batches. For independent east/west, both facings must represent the same requested design, including handed or asymmetric detail.

This was a direct-provider study, with six worn-item prompts, two bodies, native sizes of 64 and 80 px and a small number of seeds. The image match checks are against single-prompt controls on the same body and facing. They cannot confirm anatomical side, fine trim, occlusion or full animation quality. Held items, concept images, paid move fitting and Studio queue, save and recovery behavior remain outside the live comparison.

### Studio follow-up

Studio now selects `POST /edit-image-pro-flash` for text-only worn or rigid standing items with one authored facing, with or without a mirror alias. The standing estimate changes from 10 to 5 at 32, 64 and 96 px square, and from 10 to 6 at 128 px square. PixelLab confirmed these as native edit presets and returned price quotes for each. Independent facings, concept references, held items and other canvas sizes retain the animation edit route. The 48 and 80 px edit quotes depend on the provider's custom-size beta.

In the agent browser, a 64 px east-only wizard hat and a 64 px east-plus-mirrored-west travel cap and vest each showed a 5-generation estimate, completed one Pro Flash job, billed 5 and saved a QA-passing item. The mirrored project stored only east. The west preview drew the cap. Both mirrored items' west layers were pixel-for-pixel horizontal flips of the east layers.

### Model choice follow-up

Item settings save a browser default for New item and New looks. Advanced can override it for the current request. Choose for me uses Pro Flash for an eligible single design from text, Pro for other single designs, and Inpaint V3 for several looks together. The requested number of looks stays under the user's control. A saved model that cannot do the current job uses Choose for me and shows a notice. If an explicit Flash override becomes incompatible with the draft, the form explains why before purchase. The chosen model and price travel with the request, including through Connect.

Six browser generations at 64 px billed 45 generations. New item saved an east-only Pro V2 cap for 10 and a Pro Flash headband for 5. New looks billed 10 for Pro V2 with a reference, 5 for explicit Pro Flash, 5 for Automatic with one look, and 10 for Automatic with three looks through Inpaint V3. The Flash vest was added to a mirrored character's Wardrobe for free and rendered an exact pixel flip for west.

Four follow-up Studio requests billed 26 generations, matching all four estimates. Flash returned a 32 px east-only cap draft for 5, a 96 px vest draft for 5, and a 128 px cap for 6 on a character with east mirroring west. The 128 px cap passed QA. The 96 px vest carried a review notice and could be added to Wardrobe for free. Adding a reference to the 96 px New item form while Flash was the saved preference selected Pro and showed the fallback notice before purchase. That request billed 10, and QA flagged the output for covering most of the body. No paid retry ran. Those samples check routing, billing and review behavior. They do not establish quality parity across models.

### Paired standing design check

The browser used the Studio single-look request planner, queue, and item evaluator for six text-only pairs. Each pair shared a frozen base, equipment category, prompt, and numeric seed. The 32 px base was reduced from the 64 px fixture, and the 96 and 128 px bases used extra canvas around the same body. The 128 px fixture drew west and mirrored east. Each model drew all six requests once.

|  Frame | Design                                    | Seed | Pro review                                                               | Pro Flash review                                                           |
| -----: | ----------------------------------------- | ---: | ------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
|  32 px | Red knit cap with thin gold stripe        | 2301 | Passed QA. Gold detail visible.                                          | Passed QA. The gold stripe was missing.                                    |
|  64 px | Rust quilted waistcoat with brass buttons | 2302 | Passed QA. Bulkier cut.                                                  | Passed QA. Buttons and vest shape read clearly.                            |
|  64 px | Bronze goggles with blue lenses           | 2303 | Passed QA.                                                               | Passed QA. Blue lens read clearly.                                         |
|  96 px | Forest green cap with silver buckle       | 2304 | Passed QA. Larger cap.                                                   | Passed QA. Narrower cap.                                                   |
|  96 px | Navy vest with cream trim                 | 2305 | Passed QA.                                                               | Review flagged key color outside the body. The vest and trim were visible. |
| 128 px | Violet hood with gold edging              | 2306 | Review flagged key loss and bleed. The hood floated above the character. | Passed QA. Hood aligned with the head.                                     |

Each model passed QA without warnings on five of its six requests. Both returned structurally valid output on every request. Pro billed 60 generations and Pro Flash billed 31, for 91 total and no retries. Flash remains the lower-cost Automatic route for eligible standing designs. One shared body and one seed per prompt limit what this says about design fidelity across characters.

### Reproduction

From the repository root, use Node with TypeScript transformation enabled.

```powershell
node --experimental-transform-types docs/research/2026-12-01-low-direction-items/live.mjs dry
node --experimental-transform-types docs/research/2026-12-01-low-direction-items/live.mjs audit
```

The dry run checks request shapes and exercises the current planner on all three direction modes across the three price bands. The audit reads saved outputs and reruns production extraction and QA. [Results](results.json) preserve charges, structural checks and per-frame scoring. The paid `matrix` action requires the agent's PixelLab account and explicit budget authorization. It stores receipts and PNGs in the system temporary directory and records each attempt before submitting. A submission without a known job ID stops and is never sent again.
