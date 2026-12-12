# How players discover creation choices

**Keep one scrolling page per creator, with section links and a pinned action.** Let a returning user finish quickly. Make the price, scope and expensive-to-change defaults understandable even if someone never scrolls.

[Interactive study](mockups/object-first.html) · [Implementation and validation](object-first.md) · [Earlier game research](research-round-2-game-creators.md)

## Live creator review

### Design challenge after `5390a8c38`

Two independent reviews covered the branch, mockups and 28 captures, then exercised all five flows on small screens. The most useful test was whether a choice, name or cost could change while the control responsible was out of sight.

- **Shared layout.** Keep the section links and a pinned action while at least one 96 px choice fits. If warnings leave less room, use the existing full-height phone panel. If even the full panel or a short landscape rail cannot fit them, scroll the receipt with the form. The price stays on the button and the warnings stay beside it. At 320 × 452 with two character fit warnings, this recovered 180 px for the form from 4 px. The tradeoff is losing the stage on that short portrait screen. Rotation and returning section links should keep the focused control visible. Paging arrows now reserve 44 px each, so narrow strips can show fewer choices at once.
- **Character.** Constrain references to the available stage even when the body grid shrinks. At 390 × 780 an 80 px reference previously reached 14 px above the window after switching to a 32 px body. It now clears the toolbar by 4 px. Custom reveals the first compass row and keyboard navigation continues from Enhance to the optional name and reference.
- **Item.** Slot and color shortcuts can have the same translated or user-entered label. Both must keep their own action. A slot named “Any color” reproduced the crash and now opens alongside the independent color shortcut.
- **Try on.** The preview plan determines the purchased direction. Turning the stage is free inspection. Show the actual direction, count, chosen model and potential finishing charge when buying previews, including through Connect.
- **Move.** Preserve the distinction between an untouched opening suggestion and an explicitly selected template across Back and reopen. Show the resolved name on Generate. A second editable name would add another source of identity for templates and replacements, so the prompt remains the source for custom motions.
- **State.** Reserve queued move names before suggesting a pose name. Offer a failed quote retry only while the edit can be priced. Clearing instructions should lead back to the field. On narrow panels give the free and paid labels the tile width.

Local Chromium captures, stored with the other ignored design evidence, show the tradeoffs.

| Check | Earlier | Verified result |
| --- | --- | --- |
| Two fit warnings, 320 × 452 | [Clipped action](../screenshots/creator-review/character-before.png) | [Full action and editable frame size](../screenshots/creator-review/character-after.png) |
| German move, 568 × 320 | [51 px form in dark mode](../screenshots/creator-review/move-before.png) | [216 px source picker](../screenshots/creator-review/move-source.png) and [receipt at the end](../screenshots/creator-review/move-price.png) in light mode |
| German try on, rotated to 780 × 390 | [Slider visible but Describe active](../screenshots/creator-review/try-on-index-before.png) | [Slider visible and Looks active](../screenshots/creator-review/try-on-index-after.png) |

At 320 × 568, Tab reached [Character name](../screenshots/creator-review/character-name.png) from Enhance. The [selected item suggestion](../screenshots/creator-review/item-suggestion.png) cleared the receipt by 14 px. The [German State choices](../screenshots/creator-review/state-choice.png) fit each cost label on one line. These checks used emulated viewport sizes and desktop input. Physical touch, native software keyboards and live paid requests remain unverified.

### Creator controls after `ab346d2ba`

The [local comparison](../screenshots/creator-controls/index.html) pairs real 390 × 780 Chromium captures for all five screens. The section index and the pinned action now meet the scroll area directly. The last 8 px of scrolling content fade while more remains below. Focus clearance, phone safe areas and 44 px action targets remain. The form gained 26 px on each screen in this comparison.

| Editable height | Character | Item | Try on | Move | State |
| --- | ---: | ---: | ---: | ---: | ---: |
| Before | 314 | 342 | 357 | 294 | 357 |
| After | 340 | 368 | 383 | 320 | 383 |

With the entire form visible, section links still select and focus a destination. On New state, **Keep or edit** highlights the heading. **Pose** returns to the selected source. In New item and New try on, **Describe** focuses the prompt label so the keyboard stays closed until requested. There is no extra blank scrolling space. On narrow screens More can take Full screen and Audio settings to keep the creator title and Import available.

**Custom** now sits with the direction and size presets. The six direction choices wrap to two rows on a phone. This costs a little vertical room but exposes every choice without a horizontal scroll. The camera changes the guide's proportions while direction and angle choose its facing. The feet stay planted as the selected pixel grid changes. The frame needs 4 px clearance from the toolbar and any controls below. In the 390 × 780 check with a 64 px body, a manual 124 px frame fit with 5 px above it. A 125 px frame no longer fit.

#### Why these five body sizes

Use **32, 48, 64, 96 and 128 px** with **64 px** as the default. The numbers describe the requested body canvas. Tile dimensions, painted height and animation frame size are separate. [Barely Games](https://barely-games.itch.io/2d-pixel-quest-vol12-the-npcs) uses approximately 32 px characters on 16 px tiles. [Fantasy Village & Dungeon](https://tattuattor.itch.io/fantasy-village-dungeon) uses roughly 48 px characters in 68 px frames on a 32 px grid. [Benchmoth](https://benchmoth.itch.io/free-pixel-art-characters-cc0) publishes eight-direction characters at both 32 and 64 px. These examples show useful scales. They cannot establish a market ranking or a preference for ever-larger sprites.

PixelDoll's [32 px creation check](../../testing/character-creator-live-verification-2026-10-23.md) exercised one facing. The [standing-item tests](../../research/2026-12-04-pro-flash-sizes/README.md) found 33 of 36 checks passed at its 48 px automatic frame. Small accessories leave little margin for error. The 64 px default gives more detail while keeping the automatic frame at 80 px. Larger frames can cost more to dress. The two larger presets keep higher-detail work accessible within every model's size limit. Use **Custom** for 80, 112 and supported sizes above 128. See [model limits and automatic frame calculation](../../../app/src/studio/characterConfig.ts).

#### Names and imports

The empty name field previews the name used by the creation request. A typed override stays through prompt changes. Clearing it restores the live suggestion. The same field appears by the prompt for characters, items, preview batches and states. State suggestions avoid existing and pending names. Move creation already uses its template or description, with the result on the action. Fixed redraws retain their existing identity. Try on's **Import items** opens the item ZIP workflow for the selected slot. It does not create preview candidates.

Checked default flows in dark and light Chromium windows at 390 × 780, 320 × 568 and 1366 × 900 across the review. Compared canvas pixels through camera round trips and five presets plus Custom. Verified keyboard focus, import cancellation, and successful ZIP import followed by Back and Forward. The test suite uses offline fixtures. On-screen phone keyboards, real touch input, and new paid generations were outside this review.

### Compact creators after `6542c389b`

**New try on** is the entry point for making preview variations. Its tile reads **New** when the translated name would overflow. The full accessible name stays in place. **Looks** still names the results, so the count and **Create looks** describe what the price buys.

All five creators keep one scrolling page with section links. On phones, sheets and short panels, headings scroll away. On taller desktop panels they can stay pinned. New item and New try on use the prompt label in place of a second visible Describe heading. The link still targets a semantic heading. The first section starts 4 px below the index, down from 16 px.

The summary sits beside the action when both fit. Longer labels, price disclosures and warnings can move the button to its own row. This keeps the full price and a 44 px target. In [local before and after captures](../screenshots/creator-density/index.html) at 390 × 780, the New try on footer shrank from 109 to 58 px and the editable area grew from 306 to 357 px. At 320 × 568, the 76 px footer still needs two rows. Moving the preview explanation to the quantity section brings the prompt into view sooner.

Checked the five default flows in resized Chromium, plus light appearance, German labels, keyboard navigation, blocked-action focus and the ready Try on action. Physical touch, on-screen keyboards and all translated label combinations remain unverified.

### Design after `d52791b86`

**New looks** opens the same dedicated stage and sidebar as **New item**, replacing Studio so the form has room alongside the character. **Back to Try on** returns to the suitcases and keeps the character's unfinished draft in memory. **Looks** controls quantity. The existing model and reference restrictions still apply. **Create looks** prices the previews. **Add to Wardrobe** shows any extra cost to finish a favorite.

Keep a short summary of selections in the pinned footer so people can review their choices without scrolling back. Keep the estimate on the paid action. For both item creators, the slot picker identifies the target. Use subtle marks on the figure only where they leave the controls clear. In portrait, give Studio the taller creation panel height where the character and controls still fit.

The [local portrait comparison](../screenshots/creator-portrait/index.html) uses resized Chromium windows. We did not test on physical devices. At 320 × 568, the scrollable part of New looks grew from 107 to 171 px and Studio’s Wardrobe header fit on one row. At 390 × 780, Wardrobe gained 100 px at the expense of a smaller character preview. Zoom and New move show interim builds beside the final layout. The other pairs start at `d52791b86`.

### Historical review at `d52791b86`

December 12, 2026. Compare the [original study](mockups/object-first.html) with the [local before and after captures](../screenshots/creator-parity/index.html) from `fcf2a9fcf` and `d52791b86`. These captures and results cover the earlier inline form. They do not validate the dedicated creator, revised footer, slot marks or portrait layout.

**Correction to the earlier item comparison.** The prototype had hand-placed brackets. The earlier refinement screenshots used temporary joints on a demo copy. That showed what a rigged character could do, but it failed to establish that the effect worked when someone copied the demo. The bundled Standing artwork lacks those joints. Both sides of the new comparison use an ordinary editable demo copy without added pose data.

| Screen | What made it into the live app | Why |
| --- | --- | --- |
| Character | One original translucent silhouette, drawn on the chosen body grid. Compare South, Southeast and East. The direction diagrams use filled and hollow dots. | The shaded demo figure looked like a promise of the resulting art. Tiny people competed with the direction marks. A fixed foot line makes changes in pixel density easier to compare. The silhouette shows orientation and scale. It predicts neither body shape nor style. |
| Item | A slot name above the active figure and corner marks on known regions in each view. The desktop strip keeps facing controls. A small stage has a single cycling button. | Changing the target should be visible even when the slot is empty. A second slot picker below the character would duplicate the sidebar. |
| Move | The real start stays still. A larger, labeled example plays separately for supported motions. Typing over the initial suggestion preserves custom inputs. The summary includes source, timing and relevant extra costs. | A sample helps explain a verb. Playing it on the user's character could imply a result that hasn't been generated. |
| State | Source frames show the current position. Keep or edit comes before naming. The free capture and paid change have distinct summaries. | Selecting an existing pose and requesting new artwork have different consequences. Frame controls share one selection handler. |
| Try on → New looks | An inline form in Wardrobe reused New item's slot controls, stage targeting and pinned action. Looks replaced Color in the index. | The form kept the suitcase nearby for comparing previews. Finishing a favorite was a separate decision. |

The stage uses saved joints where available. For the bundled Standing cells it can also use measured artwork landmarks matched to the actual image. Those coordinates are display-only. Replacing the demo art will require new measurements unless it includes usable joints. An unknown body without landmarks gets the slot name when space allows. Guessing the hand would be misleading. The read-only demo still asks for an editable copy.

Each index jumps within one finite page. People can scroll through every section, jump directly, or accept defaults. A pinned summary and the connection step carry the scope of purchases that can start immediately. The mobile layout trades simultaneous views for a reachable facing control. On the shortest Try on panels the index scrolls with the fields. Discovery with first-time users, physical touch ergonomics and screen reader use still need human testing.

### What we verified at `d52791b86`

- On the running app at 1280 × 800 the guide canvas matched each 48, 64, 96 and 128 px Body choice. The bottom stayed at the same screen coordinate. Direction presets changed the displayed contour. Head, Body and Main hand targeted the demo copy without injected joints.
- At 390 × 780 we checked the light theme, the facing button, state frame selection, the free and paid paths and New looks. At 320 × 568 the New looks picker, slot, count and action fit together. A selected link keeps its highlight when short sections share the last scroll position. Manual scrolling resumes the automatic highlight. Escape returned focus to New looks.
- Static checks and unit tests passed. The full browser run passed 549 of 554 cases on the first run. The six-case follow-up passed with one worker after correcting the state price assertion, Connect spacing, the facing on a single-source redraw and the section highlight. Cloud sync and Fix frames passed on retry without changes. No paid generation was run.

## What the games do

| Example | What the player sees | Lesson for PixelDoll |
| --- | --- | --- |
| World of Warcraft · [Guide](https://worldofwarcraft.blizzard.com/en-us/news/23737992/shadowlands-an-inside-look-at-the-character-creation-ui-redesign) · [Screenshot](https://bnetcmsus-a.akamaihd.net/cms/content_entry_media/13U28H9I4G0E1634838175834.png) | Race and class surround the model. The next step brings [appearance controls](https://worldofwarcraft.blizzard.com/en-us/news/23564386) beside a [closer view](https://bnetcmsus-a.akamaihd.net/cms/gallery/LA1EEQRUPBZ61605595213271.png). Blizzard reports that some new players worried about finalizing. | Lead with a meaningful visual choice. Say what can change later and what requires another paid draw. |
| Final Fantasy XIV · [Guide](https://na.finalfantasyxiv.com/game_manual/start/) · [Screenshot](https://lds-img.finalfantasyxiv.com/game_manual/na/77/e10e7f8cc568e36b874da553fe32c6c555c7e0.jpg) | A sequence leads from identity to appearance, class and naming. Within appearance, the feature list, visual options and character are visible together. Players can change the pose, clothing and background. | Keep the subject visible while comparing choices. A repeated item or move needs fewer steps than creating a hero. |
| Guild Wars 2 · [Guide](https://wiki.guildwars2.com/wiki/Character_creation) · [Screenshot](https://wiki.guildwars2.com/images/7/7d/Sylvari_Character_Creation.jpg) | Race and profession precede appearance. Players can skip the later biography questions and let the game answer them. | Give the common path good defaults. Show consequential choices explicitly, even when skipping is possible. |
| Baldur’s Gate 3 · [Guide](https://bg3.wiki/wiki/Character_creation) · [Screenshot by Raelin](https://bg3.wiki/wiki/File:Character_creation_example_B.png) | The appearance editor places a color palette next to a close-up and keeps the other categories visible. | Use swatches and thumbnails where the user can judge real alternatives. Label generation hints as inputs. |

For equipment, the [Guild Wars 2 Wardrobe](https://www.guildwars2.com/en/news/introducing-the-wardrobe-system/) shows [preview, charge and Apply](https://d3b4yo2b5lbfy.cloudfront.net/wp-content/uploads/2014/03/444ceWardrobe-UI-Wardrobe-Panel-590x445.jpg) together. For motion, [Warframe](https://www.warframe.com/en/patch-notes/pc/24-4-0) used short ability demonstrations with optional detail. For poses, [FFXIV Group Pose](https://na.finalfantasyxiv.com/uiguide/photo/gpose/gpose_emote_s.html) includes a [pause control](https://lds-img.finalfantasyxiv.com/uiguide/na/16/7171c43c38cb68d4d30a2ea9663e470bc3b51f.jpg). These games have existing assets. PixelDoll can show the actual source, placement and frame before paying. Final appearance and animation quality need a generated result.

These are published examples from specific versions. The screenshots establish layout, the guides describe behavior, and the recommendations below are design judgments. None of these sources establishes how often PixelDoll users miss a setting.

## How the current sidebar works

Each creator has a **finite page with an index**. The [links](../../../app/src/studio/creation/SectionIndex.svelte) look like tabs. Selecting one scrolls to a section and moves keyboard focus. Scrolling updates the current link. A dot means a setting changed. It conveys nothing about whether someone visited a section. The page ends at the last section. It never fetches another batch of settings.

This is [in-page navigation](https://designsystem.digital.gov/components/in-page-navigation/) with [scroll tracking](https://getbootstrap.com/docs/5.3/components/scrollspy/). The [Google Docs outline](https://support.google.com/docs/answer/6367684?hl=en-GB) is a familiar jump-to-heading example. Studio uses [ordinary tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) for different tasks such as Wardrobe and Moves. Both use the same [sidebar scaffold](../../../app/src/studio/experience/StageSidebar.svelte).

[Progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/) happens inside that page. Scrolling exposes the **Advanced** summary. Selecting its link opens it. **Edit this pose** reveals paid controls. A short screen can temporarily hide the index while typing. See [CreationPanel](../../../app/src/studio/creation/CreationPanel.svelte) and [the pinned action](../../../app/src/studio/creation/PaidAction.svelte).

**The important limitation** is that scroll and jump links both allow skipping. Someone can type a description and press Create immediately. Reserve blockers for missing requirements. On compact screens, check that people can still tell what they are buying and for how much when a warning needs space in the footer.

## Mockup, build at `ce45a93a3` and recommendations

The [object-first mockup](mockups/object-first.html) demonstrates the first choices. Its section names are static labels and its prices are examples. The build at `ce45a93a3` wires the index, stage, validation and estimates to the same draft. It shows additional facings when space permits. Portrait puts the choices in a bottom sheet and omits the stage toolbar.

| Screen | What changed in the build | What I recommend |
| --- | --- | --- |
| Character | The silhouette gained a measured frame, facing marks, reference input and clickable settings near Create. | Keep directions first. Repeat directions, camera and size at payment. Keep exact prompt, seed and per-facing overrides in Advanced. |
| Item | Four example slots became the character’s actual slots. The selected slot clears on the figure. Placement brackets require joint data. | Pick the slot and hand before describing the design. Keep “standing first” beside the price, especially when later fitting costs extra. |
| Move | Two sample sources became real pose and frame thumbnails with timing, warnings and redraw scope. | Show the exact start, frame count and loop choice. Distinguish the initial motion cost from optional equipment fitting. |
| State | The current mockup and build both use frame thumbnails. The build adds facing and stepping controls, then places Name and Import before the free or paid choice. | **Test this first.** Put **Keep this pose** and **Edit this pose** directly under the frame strip, ahead of Name and Import. Default to free capture and reveal paid controls only after Edit. |

To test discovery, give a first-time user a side-scroller character to make and ask what Create will buy before they press it. Then ask them to save a Walk pose for free and find the paid editing option. Watch whether they can explain the defaults and cost without prompting them to visit particular sections.

The local comparison at `docs/design/screenshots/creator-comparison/index.html` includes game references and paired 1280 px captures for each creator. The mockup captures use its example data. The app captures use a keyless demo copy. Per repository policy, screenshot files stay in the review worktree. The source links above remain available in other checkouts.

## Follow-up comparison against 822c37368

The next pass keeps the same scrolling sidebar, section links and pinned action. Open `docs/design/screenshots/creator-refinements/index.html` in the review worktree. **Compare** pairs the relevant part of each 1280 × 800 capture. **Before** and **After** show the full screens. **Phone** shows the revised layout at 390 × 780 or 320 × 568.

| Screen | What to try | What to watch for |
| --- | --- | --- |
| Character | Compare Top-down 8 and Side-scroller 2, change the side angle, then add a reference. | A shaded demo body shows scale. East and north appear only when both are selected and fit. Smaller screens keep one figure. A reference replaces the guide. |
| Item | Switch from Head to Body and check the brackets and “Standing only” beside the price. | Both desktop captures use the same temporary joints on a demo copy. A real character needs stored joints. The label sits above the head when there is room. The brackets show the target area and cannot predict fit. |
| Move | Pick Cast, play the example, then edit the prompt. | The first figure plays the authored sequence on a neutral body. The others show sampled poses. Idle moves by only one pixel. The example disappears when the prompt drives the motion. Redraws, custom frames and external templates also omit it. |
| State | Choose Walk, frame 3, then switch between Keep and Edit. | The free and paid choices precede Name and Import. At 390 × 780, the frame strip can push them below the fold. Scroll or select Change. Check that Edit reveals paid controls and Keep restores free capture. |

The before and after screens show layout and behavior. Whether people notice the choices or better understand charges still needs a first-time user test. No paid images or animations were generated for this comparison.
