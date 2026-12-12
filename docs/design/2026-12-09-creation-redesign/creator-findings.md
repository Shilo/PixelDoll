# How players discover creation choices

**Keep one scrolling page per creator, with section links and a pinned action.** Let a returning user finish quickly. Make the price, scope and expensive-to-change defaults understandable even if someone never scrolls.

[Interactive study](mockups/object-first.html) · [Implementation and validation](object-first.md) · [Earlier game research](research-round-2-game-creators.md)

## Live creator review

December 12, 2026. Compare the [original study](mockups/object-first.html) with the [local before and after captures](../screenshots/creator-parity/index.html). The gallery uses browser captures of the running app. The before version is `fcf2a9fcf`. The older comparisons below describe earlier revisions.

**Correction to the earlier item comparison.** The prototype had hand-placed brackets. The earlier refinement screenshots used temporary joints on a demo copy. That showed what a rigged character could do, but it failed to establish that the effect worked when someone copied the demo. The bundled Standing artwork lacks those joints. Both sides of the new comparison use an ordinary editable demo copy without added pose data.

| Screen | What made it into the live app | Why |
| --- | --- | --- |
| Character | One original translucent silhouette, drawn on the chosen body grid. Compare South, Southeast and East. The direction diagrams use filled and hollow dots. | The shaded demo figure looked like a promise of the resulting art. Tiny people competed with the direction marks. A fixed foot line makes changes in pixel density easier to compare. The silhouette shows orientation and scale. It predicts neither body shape nor style. |
| Item | A slot name above the active figure and corner marks on known regions in each view. The desktop strip keeps facing controls. A small stage has a single cycling button. | Changing the target should be visible even when the slot is empty. A second slot picker below the character would duplicate the sidebar. |
| Move | The real start stays still. A larger, labeled example plays separately for supported motions. Typing over the initial suggestion preserves custom inputs. The summary includes source, timing and relevant extra costs. | A sample helps explain a verb. Playing it on the user's character could imply a result that hasn't been generated. |
| State | Source frames show the current position. Keep or edit comes before naming. The free capture and paid change have distinct summaries. | Selecting an existing pose and requesting new artwork have different consequences. Frame controls share one selection handler. |
| Try on → New looks | The same panel, slot controls, stage targeting and pinned action as New item. Looks replaces Color in the index. Quantity, model restrictions, references and saved drafts stay specific to Try on. | A set of previews and a finished standing item are different purchases. Finishing a favorite still has its own price and confirmation. Staying in Wardrobe preserves the way back to the suitcase. |

The stage uses saved joints where available. For the bundled Standing cells it can also use measured artwork landmarks matched to the actual image. Those coordinates are display-only. Replacing the demo art will require new measurements unless it includes usable joints. An unknown body without landmarks gets the slot name when space allows. Guessing the hand would be misleading. The read-only demo still asks for an editable copy.

Each index jumps within one finite page. People can scroll through every section, jump directly, or accept defaults. A pinned summary and the connection step carry the scope of purchases that can start immediately. The mobile layout trades simultaneous views for a reachable facing control. On the shortest Try on panels the index scrolls with the fields. Discovery with first-time users, physical touch ergonomics and screen reader use still need human testing.

### What we verified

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

The four creators each have a **finite page with an index**. The [links](../../../app/src/studio/creation/SectionIndex.svelte) look like tabs. Selecting one scrolls to a section and moves keyboard focus. Scrolling updates the current link. A dot means a setting changed. It conveys nothing about whether someone visited a section. The page ends at the last section. It never fetches another batch of settings.

This is [in-page navigation](https://designsystem.digital.gov/components/in-page-navigation/) with [scroll tracking](https://getbootstrap.com/docs/5.3/components/scrollspy/). The [Google Docs outline](https://support.google.com/docs/answer/6367684?hl=en-GB) is a familiar jump-to-heading example. Studio uses [ordinary tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) for different tasks such as Wardrobe and Moves. Both use the same [sidebar scaffold](../../../app/src/studio/experience/StageSidebar.svelte).

[Progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/) happens inside that page. Scrolling exposes the **Advanced** summary. Selecting its link opens it. **Edit this pose** reveals paid controls. A short screen can temporarily hide the index while typing. See [CreationPanel](../../../app/src/studio/creation/CreationPanel.svelte) and [the pinned action](../../../app/src/studio/creation/PaidAction.svelte).

**The important limitation** is that scroll and jump links both allow skipping. Someone can type a description and press Create immediately. Keep consequential values visible and editable beside the action. Reserve blockers for missing requirements. On compact screens a warning or blocker can replace the recap, so test that the paid scope remains understandable.

## Mockup, current build and recommendations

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
