# Wardrobe item drafts

The prototypes compared a Wardrobe tray, a dedicated sheet, a focused Studio view, and a Shop tab. The travel case keeps a paid batch in its equipment category and opens a popover beside the character. The folder, swatch stack, and chest versions are available in the development mockup at `/?variation-mockups=1`. The case won on a recognizable container shape and a consistent meaning across equipment categories. The category, item name, and draft count carry the practical meaning.

The production popover holds the source move, facing, and frame while the user compares drafts or switches to **Current outfit**. Finishing has its own priced confirmation. **Add to Wardrobe · Free** publishes the chosen item and leaves its siblings available. A real standing view takes priority over motion, with front-facing views preferred within the same source quality. Mirrored views inherit their authored source.

## Live PixelLab verification

The agent ledger reported **170 generations across 15 requests** on isolated 64, 80, and 160 px test characters. The cap was 500. All jobs settled. The routes below used the published [Inpaint v3](https://www.pixellab.ai/docs/tools/inpaint-v3) and [Edit Animation Pro](https://www.pixellab.ai/docs/tools/edit-animation-pro) APIs.

| Test | Billed gens | Result |
| --- | ---: | --- |
| Three repeated frames in Edit Animation | 10 | Three near-identical pants. Masked grids became the multi-preview route. |
| Masked pants grid and anchored continuation probe | 20 | Three distinct pants on one 128 × 128 sheet. The chosen cargo design was recognizable across five target poses. |
| East standing preview and mirrored West | 10 | Added the chosen design for free. The case closed and the mirror required no request. |
| Three East pants previews through Wardrobe | 10 | Three distinct choices. One carried a visual review flag. |
| Three drawn views and eight Walk frames per view | 30 | Ten gens for the preview and twenty for 26 missing frames. All 27 physical cells were saved. East Walk was flagged for size variation. The body and selected South layer retained their hashes. |
| Six East hat previews through Wardrobe | 10 | A 192 × 128 sheet delivered six usable designs with distinct silhouettes. |
| Three South previews and selected design completion | 20 | Ten gens for three distinct pants. Ten gens finished East and North. The published South layer matched the approved source hash and two siblings remained available. The South preview had a cell-border warning. |
| Eight-direction 80 px character | 20 | Three distinct jackets for 10 gens, then four missing authored views for 10. The chosen design passed QA, retained its source pixels, and saved five authored views. The other three views are mirrors. |
| 160 px character | 40 | Six distinct hats in a 480 × 320 Tier 2 sheet for 25 gens. Finishing East and North cost 15. Source pixels were preserved and five siblings remained. North carried a palette-distance warning. |

The measured three-view case cost 20 gens for three previews and one finished standing design. At the same request size, three separate 10-gen standing designs would cost 30. A single trial can cost more when finishing needs a second request. Characters with many moves may also need multiple finish batches.

The live fixtures covered pants, hats, and jackets. The current route uses a saved joint mask for three- and six-preview batches and offers a single preview when the pose lacks usable joints. Held equipment stays in the regular generator. A partially populated body row with visible frames blocks the draft quote until coverage can be established. The offline tests check original grid indexes, incomplete output, exact source preservation, mirroring, and repeatable admission. The live tests measure the cases above. Other canvas sizes and slot combinations remain outside the live sample.

Reconnecting the same isolated agent credential during each preparation path rejected both purchases before admission.
The local ledger recorded zero additional jobs. Changing a copied character’s pivot invalidated the cached try-on and
marked its case stopped. Restoring the pivot recovered the five available drafts.
The eight-direction jacket appeared once in a generic export, with both unpublished siblings omitted. Composing West
produced a pixel-exact mirror of East.

## Optional references in Try on

On December 1, the browser workflow used a 64 px Adventurer copy and had five confirmed PixelLab receipts totaling
55 generations. Single-look edits placed the reference before the mannequin and kept only the dressed output.
Inpaint batches reserved one unmasked cell for the reference. The quote accounted for that cell.

| Request | Canvas | Billed gens | Selectable looks |
| --- | --- | ---: | ---: |
| Head reference, single look | 2 frames at 64 × 64 | 10 | 1 |
| Body reference, masked grid | 128 × 128 | 10 | 3 |
| Head reference, masked grid | 256 × 256 | 10 | 15 |
| Head reference, masked grid | 320 × 320 | 15 | 24 |
| Finish one look from the 15-look group | 3 frames at 64 × 64 | 10 | 1 item saved to Wardrobe |

The hat batches retained the supplied palette while varying the silhouettes. Reload preserved the saved standing item
and left the other 42 looks available. The browser also exercised shuffle across categories, Take off, and Escape
from the header. These live probes covered headwear and body equipment on one rig.

## Studio captures

- [Desktop, dark, 1440 × 900](desktop-try-on.png)
- [Phone, dark, 390 × 844](phone-try-on.png)
- [Small phone, light, 320 × 568](small-phone-try-on.png)
- [Landscape, light, 844 × 390](landscape-try-on.png)

The 320 px layout scrolls the candidate strip horizontally and the review vertically to reach its action. The first visual pass exposed the strip collapsing to its padding. The capture shows the corrected layout.

## Automated verification

The full browser run completed 507 tests. The initial 489 passed, and 17 of the 18 failures passed in a serial rerun
after the fixes to draft loading and the shared-item grid expectation. The remaining item-menu test had counted the
new creation tile as a focus destination. Its corrected equipment-row assertion passed. The final Wardrobe test
also passed with the six-candidate sheet, exact-duplicate filtering, canceled Connect, Escape, search, free saving,
sibling persistence after reload, and cleanup after adding the last usable draft.
