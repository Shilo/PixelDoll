# Wardrobe item drafts

The prototypes compared a Wardrobe tray, a dedicated sheet, a focused Studio view, and a Shop tab. The travel case keeps a paid batch in its equipment category and opens a popover beside the character. The folder, swatch stack, and chest versions are available in the development mockup at `/?variation-mockups=1`. The case won on a recognizable container shape and a consistent meaning across equipment categories. The category, item name, and draft count carry the practical meaning.

The production popover holds the source move, facing, and frame while the user compares drafts or switches to **Current outfit**. Finishing has its own priced confirmation. **Add to Wardrobe · Free** publishes the chosen item and leaves its siblings available. A real standing view takes priority over motion, with front-facing views preferred within the same source quality. Mirrored views inherit their authored source.

## Live PixelLab verification

The agent ledger reported **110 generations across 11 requests**, all on isolated 64 px test characters. The cap was 500. All jobs settled. The routes below used the published [Inpaint v3](https://www.pixellab.ai/docs/tools/inpaint-v3) and [Edit Animation Pro](https://www.pixellab.ai/docs/tools/edit-animation-pro) APIs.

| Test | Billed gens | Result |
| --- | ---: | --- |
| Three repeated frames in Edit Animation | 10 | Three near-identical pants. Masked grids became the multi-preview route. |
| Masked pants grid and anchored continuation probe | 20 | Three distinct pants on one 128 × 128 sheet. The chosen cargo design was recognizable across five target poses. |
| East standing preview and mirrored West | 10 | Added the chosen design for free. The case closed and the mirror required no request. |
| Three East pants previews through Wardrobe | 10 | Three distinct choices. One carried a visual review flag. |
| Three drawn views and eight Walk frames per view | 30 | Ten gens for the preview and twenty for 26 missing frames. All 27 physical cells were saved. East Walk was flagged for size variation. The body and selected South layer retained their hashes. |
| Six East hat previews through Wardrobe | 10 | A 192 × 128 sheet delivered six usable designs with distinct silhouettes. |
| Three South previews and selected design completion | 20 | Ten gens for three distinct pants. Ten gens finished East and North. The published South layer matched the approved source hash and two siblings remained available. The South preview had a cell-border warning. |

The measured three-view case cost 20 gens for three previews and one finished standing design. At the same request size, three separate 10-gen standing designs would cost 30. A single trial can cost more when finishing needs a second request. Characters with many moves may also need multiple finish batches.

The live fixtures covered pants and hats. The current route uses a saved joint mask for three- and six-preview batches and offers a single preview when the pose lacks usable joints. Held equipment stays in the regular generator. A partially populated body row with visible frames blocks the draft quote until coverage can be established. The offline tests check original grid indexes, incomplete output, exact source preservation, mirroring, and repeatable admission. The live tests measure the cases above. Larger native canvases and all slot combinations remain unqualified by these experiments.

## Studio captures

- [Desktop, dark, 1440 × 900](desktop-try-on.png)
- [Phone, dark, 390 × 844](phone-try-on.png)
- [Small phone, light, 320 × 568](small-phone-try-on.png)
- [Landscape, light, 844 × 390](landscape-try-on.png)

The 320 px layout scrolls the candidate strip horizontally and the review vertically to reach its action. The first visual pass exposed the strip collapsing to its padding. The capture shows the corrected layout.
