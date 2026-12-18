# Creation screens: visual and interaction audit (current state)

Date: 2026-12-09. Scope: New character, New item, New move and New state as they ship today, compared against the Characters and Customize screens. This audit documents the current screens only. It is not a redesign.

Method:
- Real app on the keyless dev server (localhost:5283) with Developer mode on, driven through the T3 Code preview tools.
- No key was entered and no paid action was pressed. Where a Connect PixelLab step appeared, I captured it and went back.
- Test subject: the demo character "Adventurer". New item, New move and New state used "Adventurer copy", made with the free "Copy the demo body" option.
- Control counts: visible, enabled, hit-testable interactive elements (button, input, select, textarea, summary, link, role=button/tab/switch) inside the viewport at first paint, with focus blurred. Content inside a closed Advanced disclosure is excluded.
- Scroll ratio: the creation surface's own scroll container, `scrollHeight / clientHeight`.
- Subject share: the visible area of the actual subject (character or item art, or its stand-in) divided by the viewport area. These are rough estimates from bounding boxes.

All screenshots are in [current/](current/).

## Benchmarks

| Screen | Shot |
| --- | --- |
| Characters | ![](current/benchmark-characters-1440x900-dark.png) |
| Customize, Wardrobe | ![](current/benchmark-customize-1440x900-dark.png) |
| Customize, Moves tab | ![](current/benchmark-customize-moves-tab-1440x900-dark.png) |
| Customize, States tab | ![](current/benchmark-customize-states-tab-1440x900-dark.png) |

Characters is a full-bleed world. The character stands large at center left with a compact card on the right and one gold primary ("Customize Adventurer"). Customize keeps that world: two facings of the dressed character stand on the floor, a floating scene toolbar (move, S/E/N/W, frames, mount, stow) sits under them, and the right panel holds tabs (Wardrobe, Colors, Outfits, Moves, States). The Wardrobe is a tile grid with a slot rail. Empty categories show a "New" tile, and category headers carry a "+". This is the visual language the creation flows should continue: the subject is the largest thing on screen, choices are pictures, and chrome is light.

---

## 1. Per flow

### 1.1 New character

Entry: Characters top bar → "Add character…" → menu (Create…, From file…, From PixelLab…, From Cloud Sync…) → "Create…".

Screenshots:
- [current/new-character-0-add-menu-1440x900-dark.png](current/new-character-0-add-menu-1440x900-dark.png): entry menu
- [current/new-character-1440x900-dark.png](current/new-character-1440x900-dark.png): first paint, desktop dark
- [current/new-character-1440x900-light.png](current/new-character-1440x900-light.png): desktop light
- [current/new-character-prompt-tab-1440x900-dark.png](current/new-character-prompt-tab-1440x900-dark.png): the "Prompt" tab
- [current/new-character-advanced-help-1440x900-dark.png](current/new-character-advanced-help-1440x900-dark.png): a field help popover open
- [current/new-character-advanced-scrolled-1440x900-dark.png](current/new-character-advanced-scrolled-1440x900-dark.png): Advanced expanded, scrolled
- [current/new-character-model-picker-1440x900-dark.png](current/new-character-model-picker-1440x900-dark.png): AI model picker
- [current/new-character-filled-advanced-1440x900-dark.png](current/new-character-filled-advanced-1440x900-dark.png): description typed, Advanced open
- [current/connect-from-new-character-1440x900-dark.png](current/connect-from-new-character-1440x900-dark.png): Connect PixelLab after pressing Create without a key
- [current/new-character-390x844-dark.png](current/new-character-390x844-dark.png), [scroll 2](current/new-character-390x844-dark-scroll2.png), [bottom](current/new-character-390x844-dark-scroll3-bottom.png): phone portrait
- [current/new-character-844x390-dark.png](current/new-character-844x390-dark.png): phone landscape
- [current/new-character-768x1024-dark.png](current/new-character-768x1024-dark.png): tablet portrait

| Measure | 1440x900 | 390x844 | 844x390 | 768x1024 |
| --- | --- | --- | --- | --- |
| Interactive controls at first paint | about 64 | 28 in view | 28 in view | 51 |
| Surface scroll (scrollHeight / clientHeight) | fits with Advanced closed | 1790 / 728, about 2.5 viewports (more with Advanced) | 1039 / 330, about 3.1 | 1250 / 952, about 1.3 |
| Subject share of viewport | grey "Size guide" block figure, 273x337 px, about 7% | 0% at first paint (the guide starts at y=652 and is cut by the footer) | 0% (the guide is removed) | about 2% (128x128 guide) |

The 64 desktop controls break down as:
- 6 chrome controls.
- 10 "?" help buttons beside field labels.
- 14 direction and mirror buttons.
- The rest are fields, chips and presets.

**What the subject looks like.** There is no character preview at any point before generation. The only figure is a neutral grey block mannequin labeled "Size guide" that shows the frame and body size. It never reflects the description, kind, build, skin or clothing choices.

**What is behind the surface.** A full-screen sheet over the dimmed Characters world. The world is not visible in any useful way. On phone the sheet covers everything.

**Contents at first paint (desktop).** The layout is a four-column grid of equal-weight fields:
- Name input in the header.
- Appearance / Prompt tabs.
- Description textarea with 6 look-idea chips.
- Base clothing segmented control.
- Four native-style selects (Kind, Build, Proportions, Skin), all "Not set".
- Reference image dropzone.
- Body size presets plus a number input.
- Frame "Auto" plus a number input.
- Camera select.
- Directions: 5 presets plus a 3x3 grid with mirror toggles.
- Advanced (closed): AI model picker, Outline, Detail, Seed.

**Steps to a valid submit with defaults.** 3 clicks plus typing: Add character… → Create… → type a description → "Create character · ~2 gens". Until text is entered the primary is disabled with "Describe your character first". Name is optional.

### 1.2 New item

Entry: Customize → Wardrobe → "+" on a category header or a "New" tile. On the demo character this first shows a gate dialog.

Screenshots:
- [current/new-item-demo-gate-1440x900-dark.png](current/new-item-demo-gate-1440x900-dark.png): demo gate ("Items are drawn for your own character…")
- [current/new-item-1440x900-dark.png](current/new-item-1440x900-dark.png): first paint, desktop dark
- [current/new-item-filled-1440x900-light.png](current/new-item-filled-1440x900-light.png): desktop light, filled
- [current/new-item-slot-picker-1440x900-dark.png](current/new-item-slot-picker-1440x900-dark.png): "Where does it go?" list open
- [current/new-item-advanced-1440x900-dark.png](current/new-item-advanced-1440x900-dark.png): Advanced expanded
- [current/new-item-model-picker-1440x900-dark.png](current/new-item-model-picker-1440x900-dark.png): AI model picker
- [current/new-item-390x844-dark.png](current/new-item-390x844-dark.png): phone portrait
- [current/new-item-844x390-dark.png](current/new-item-844x390-dark.png): phone landscape
- [current/new-item-768x1024-dark.png](current/new-item-768x1024-dark.png): tablet portrait

| Measure | 1440x900 | 390x844 | 844x390 | 768x1024 |
| --- | --- | --- | --- | --- |
| Interactive controls at first paint | 27 | 26 | 6 in view | 27 |
| Surface scroll | none | 700 / 657, about 1.07 | 700 / 264, about 2.65 | none |
| Subject share of viewport | no item preview; scene character dimmed at left, about 8 to 10% | 0% (sheet from y=32 covers the scene) | character visible beside a 480 px side sheet, about 10% | 0% (the modal covers the character) |

**What the subject looks like.** There is no item preview, no empty slot on the body and no silhouette of what will be drawn. The only subject is the dressed scene character, dimmed behind the modal on desktop. The back-facing figure is hidden behind the modal.

**What is behind the surface.** A centered 560 px modal over Customize. On desktop it covers most of the Wardrobe that the user just clicked in.

**Contents.**
- An explanatory paragraph ("Make the standing design first…").
- "Where does it go?" dropdown, preset to the slot the user clicked. It opens an 18-entry list that includes "Not shown" extras.
- "What is it?" textarea with 3 chips, and a "Ctrl+Enter or Cmd+Enter" hint that also shows on phone and tablet.
- Reference dropzone.
- Color hint row of 13 swatches.
- A paragraph about consistency checks.
- Advanced: Fit method select (Direct edit / Skeleton fit), AI model picker, Name input, and a line "1 PixelLab calls · 3 frames · Direct edit…".
- Footer: "About 7 min. You can keep working." and "Make · ~10 gens".

**Steps to a valid submit.** For an own character: 2 clicks plus typing ("+" → type → Make). For the demo: add 1 click ("Copy the demo body").

### 1.3 New move

Entry: Customize → Moves tab → "New move…".

Screenshots:
- [current/new-move-1440x900-dark.png](current/new-move-1440x900-dark.png): first paint, template path (Idle)
- [current/new-move-template-scrolled-1440x900-dark.png](current/new-move-template-scrolled-1440x900-dark.png): scrolled to the warning and Details
- [current/new-move-details-1440x900-dark.png](current/new-move-details-1440x900-dark.png): Details expanded
- [current/new-move-advanced-1440x900-dark.png](current/new-move-advanced-1440x900-dark.png), [top](current/new-move-advanced-top-1440x900-dark.png): Advanced expanded (the modal grows a second column)
- [current/new-move-start-from-picker-1440x900-dark.png](current/new-move-start-from-picker-1440x900-dark.png): "Start from" picker open
- [current/new-move-custom-1440x900-dark.png](current/new-move-custom-1440x900-dark.png): custom / describe path
- [current/new-move-custom-advanced-1440x900-light.png](current/new-move-custom-advanced-1440x900-light.png): desktop light, custom path with Advanced
- [current/new-move-390x844-dark.png](current/new-move-390x844-dark.png), [bottom](current/new-move-390x844-dark-bottom.png): phone portrait
- [current/new-move-390x844-dark-resize-dialog.png](current/new-move-390x844-dark-resize-dialog.png): unprompted "Discard changes?" after a resize (see bugs)
- [current/new-move-844x390-dark.png](current/new-move-844x390-dark.png): phone landscape
- [current/new-move-768x1024-dark.png](current/new-move-768x1024-dark.png): tablet portrait

| Measure | 1440x900 | 390x844 | 844x390 | 768x1024 |
| --- | --- | --- | --- | --- |
| Interactive controls at first paint | 19 | 16 | 6 in view | 21 |
| Surface scroll | fits with Advanced closed; the warning sits below the fold | 1028 / 638, about 1.6 | 846 / 220, about 3.8 | 965 / 822, about 1.2 |
| Subject share of viewport | preview box 504x280, about 11% (the sprite itself is far smaller); scene character dimmed at left | about 10% preview; scene 0% | preview cut off; scene visible | about 8% preview; scene 0% |

**What the subject looks like.** A live, looping preview of the bald, undressed base body. It is not the dressed character the user is looking at in the scene. It auto-rotates through directions on its own clock (with a West/East/North label and a pause button), independent of the scene's S/E/N/W toolbar.

**What is behind the surface.** A centered modal (560 px, about 800 px with Advanced) over Customize. The dressed scene character remains visible but dimmed on desktop. It is covered on phone and tablet.

**Contents.**
- "Start from" dropdown (Moves: Walk, Cross punch; States: Standing).
- Preview.
- "Describe the motion" textarea, prefilled "breathing idle".
- Seven chips (Idle selected): Idle, Run, Jump, Slash, Hurt, Death, Cast.
- A "Describe body motion only…" line.
- Loop toggle.
- Frames slider with "Default (8 frames)".
- Advanced (closed). When opened it adds:
  - AI model "Pose-guided motion, Skeleton V3".
  - "More templates" select (Getting up, Scary walk, Running jump).
  - Start and end frames with South/East/North tabs. End frame says "Not available for this model".
- Warning: "This move may step past the 64 px frame, with 0 px below the starting pose." with a "Make room" button.
- Details: "keypoints authored from the rest pose → raw skeleton-v3 · 8 frames × 3 directions (West mirrored) · ~11.7 gens".
- Footer: "About 4 min · No items included / Includes up to 0.3 gens for starting joints." and "Generate Idle anyway · ~12 gens".

**Custom path.** Typing a motion ("waving hello…") turns the button into "Generate move anyway · ~18 gens". The cost rises from 12 to 18 with no explanation next to the change.

**Steps to a valid submit.** 2 clicks plus 1: Moves tab → New move… → Generate. The template default is valid immediately.

**Drafts.** Closing with X and reopening keeps the text and the Advanced state.

### 1.4 New state

Entry: Customize → States tab → "New state…".

Screenshots:
- [current/new-state-1440x900-dark.png](current/new-state-1440x900-dark.png): first paint, free path
- [current/new-state-edit-pose-1440x900-dark.png](current/new-state-edit-pose-1440x900-dark.png): "Edit this pose" on (the modal grows a second column)
- [current/new-state-edit-pose-advanced-1440x900-dark.png](current/new-state-edit-pose-advanced-1440x900-dark.png): Edit pose with Advanced expanded
- [current/new-state-edit-pose-1440x900-light.png](current/new-state-edit-pose-1440x900-light.png): desktop light
- [current/new-state-390x844-dark.png](current/new-state-390x844-dark.png): phone portrait, free path
- [current/new-state-edit-pose-390x844-dark.png](current/new-state-edit-pose-390x844-dark.png): phone portrait, Edit pose on
- [current/new-state-edit-pose-844x390-dark.png](current/new-state-edit-pose-844x390-dark.png): phone landscape, Edit pose on
- [current/new-state-edit-pose-768x1024-dark.png](current/new-state-edit-pose-768x1024-dark.png): tablet portrait, Edit pose on

| Measure | 1440x900 | 390x844 | 844x390 | 768x1024 |
| --- | --- | --- | --- | --- |
| Interactive controls at first paint (free path) | 7 | 7 | 5 in view (Edit pose on) | 7 |
| Interactive controls with Edit pose on | 20 (21 with Advanced) | 8 in view | 5 in view | 19 |
| Surface scroll, free path | none (595 / 595) | none (578 / 578, bottom sheet) | not measured | none |
| Surface scroll, Edit pose on | none (638 / 638) | 1163 / 682, about 1.7 | 1057 / 254, about 4.2 | 1112 / 862, about 1.3 |
| Subject share of viewport | preview box 320x280, about 7%; dressed scene character visible at left | preview about 25% of the bottom sheet; scene top bar only | preview cut off; dressed scene visible | about 12% preview; scene covered |

**What the subject looks like.** The same bald base-body preview as New move, auto-rotating. The landscape shot makes the mismatch obvious: three dressed adventurers stand in the scene while the form previews an undressed body.

**What is behind the surface.**
- Desktop: a small centered modal (360 px), which becomes about 720 px with two columns when Edit pose is on.
- Phone portrait: a bottom sheet.
- Landscape: a right-hand side sheet.

**Contents.**
- Free path: Source dropdown ("Standing"), preview, "State name" (prefilled "Standing pose" and focused) and the "Edit this pose" switch.
  - Footer: "Free. Nothing is sent to PixelLab. Equipment isn't copied." and "Create state".
- With Edit pose on, a right column adds:
  - Instructions textarea with Copy and Enhance icons.
  - 7 chips (Arms crossed, Hands on hips, Crouch, Sit, Kneel, Wave, Riding).
  - Reference dropzone.
  - Advanced (AI model "Consistent pose changes, Pro").
- Without a key, the footer becomes "You'll see the cost before generating." and the primary becomes "Connect PixelLab" with no cost shown.

**Steps to a valid submit.** 3 clicks (States tab → New state… → Create state). The free path is valid immediately.

### 1.5 Neighboring surfaces

- [current/neighbor-item-menu-1440x900-dark.png](current/neighbor-item-menu-1440x900-dark.png): the item ⋮ menu has 11 entries: View and edit…, Open in image editor…, Recolor, Make copy with new look…, Create a variant…, Add to favorites, Move to slot…, Select…, Rename…, Download ZIP, Move to Trash….
- [current/neighbor-create-variant-1440x900-dark.png](current/neighbor-create-variant-1440x900-dark.png): "Create a variant…" opens the same New item modal, titled "New item", with the slot and the original prompt prefilled. It does not show the source item, and nothing on screen says this is a variant of "Steel helmet".
- [current/connect-from-new-character-1440x900-dark.png](current/connect-from-new-character-1440x900-dark.png): the Connect PixelLab sheet. It replaces the form entirely and says "Connecting starts generation for Character." when no name was given. It shows "Start free trial", "Get Secret API key" and "Connect · ~2 gens". Back returns to the form with its state intact.

---

## 2. Heuristic critique

### 2.1 Subject-first hierarchy and progressive disclosure

- **New character** has no subject. The largest element is the field grid. The only figure is a grey size mannequin at about 7% of the viewport, and it vanishes on phone and landscape. Every option is shown at once: four "Not set" selects, frame and body size numbers, camera, a 3x3 direction grid and ten help buttons. Only one field (the description) is required. Disclosure is inverted: technical sizing is up front, and the one thing that matters (what the character looks like) has no visual feedback. ([new-character-1440x900-dark.png](current/new-character-1440x900-dark.png), [new-character-390x844-dark.png](current/new-character-390x844-dark.png))
- **New item** opens over the character but then dims it and hides the back view. There is nothing that shows where the item will appear. Explanatory paragraphs, the slot re-confirmation and 13 color swatches come before the user has even described the item. ([new-item-1440x900-dark.png](current/new-item-1440x900-dark.png))
- **New move** and **New state** do have a live preview, which is the right instinct. But it shows the undressed base body in a checkerboard box instead of the dressed character in the scene, so the subject is duplicated and diminished. ([new-move-1440x900-dark.png](current/new-move-1440x900-dark.png), [new-state-edit-pose-844x390-dark.png](current/new-state-edit-pose-844x390-dark.png))
- **New state** is the best example of progressive disclosure today: 7 controls, free by default, and the paid path behind one switch. Turning the switch on, however, doubles the modal width and adds 13 controls at once. ([new-state-1440x900-dark.png](current/new-state-1440x900-dark.png) vs [new-state-edit-pose-1440x900-dark.png](current/new-state-edit-pose-1440x900-dark.png))

### 2.2 Game-likeness versus form-likeness

Web-form tells seen across the four flows:
- **Label-over-input stacks.** Every field in all four flows: "Where does it go?" / "What is it?", "Source" / "State name", "Kind", "Build", "Skin" and so on.
- **Native-style selects.**
  - New character: Kind, Build, Proportions, Skin, Camera, Outline, Detail.
  - New item: Fit method.
  - New move: Start from, More templates.
  - New state: Source.
  None of these show pictures, even where the choice is visual (slot, skin, build, source pose).
- **Bordered boxes.** A dashed dropzone in three flows, outlined textareas and outlined number inputs.
- **Modal chrome.** Title bar with Import at left, a "</>" icon, an X, a hairline divider and a footer bar. Three different modal widths (360, 560, 800+).
- **Grids of equal-weight fields.** The New character four-column layout gives "Proportions: Not set" the same weight as the description.
- **Inline help text paragraphs** ("Consistency checks run automatically…", "Make the standing design first…", "Describe body motion only…").
- **Keyboard hint copy** ("Ctrl+Enter or Cmd+Enter") on touch layouts.
- **Pipeline jargon:** "raw skeleton-v3", "keypoints authored from the rest pose", "Fit method: Direct edit / Skeleton fit", "1 PixelLab calls · 3 frames".

Compared with Customize, which uses picture tiles, a slot rail and an on-floor character, the creation flows read like a settings page.

### 2.3 Clarity of the primary action and the cost

Good:
- The cost sits on the primary in all paid flows ("Create character · ~2 gens", "Make · ~10 gens").
- Time estimates come with "You can keep working".

Problems:
- "Generate Idle anyway · ~12 gens" is the default primary of New move. "Anyway" refers to a frame-overflow warning that is below the fold at first paint, so the first thing a user reads implies they are overriding something they never saw. ([new-move-1440x900-dark.png](current/new-move-1440x900-dark.png))
- The cost changes without explanation: 12 to 18 gens when switching from template to custom motion ([new-move-custom-1440x900-dark.png](current/new-move-custom-1440x900-dark.png)). "Includes up to 0.3 gens for starting joints" and "~11.7 gens" in Details sit beside "~12" on the button.
- Grammar and pricing gaps:
  - "~1 gens" in the character model picker.
  - "1 PixelLab calls".
  - "Not priced yet" on a disabled model option.
- New state with Edit pose on and no key shows "Connect PixelLab" with no cost and "You'll see the cost before generating". New character without a key does show its cost on the button. The two flows treat the no-key state differently.
- Connect PixelLab loses the context: the form disappears and the copy says "for Character". ([connect-from-new-character-1440x900-dark.png](current/connect-from-new-character-1440x900-dark.png))

### 2.4 Touch ergonomics and readability

- **Phone portrait.**
  - New character scrolls about 2.5 viewports, with a 116 px pinned header that holds the Name input.
  - The size guide is cut by the footer.
  - Side gutters are 8 px instead of the 16 px standard.
  - ([new-character-390x844-dark.png](current/new-character-390x844-dark.png))
- **Phone landscape** is the worst case.
  - Character scrolls about 3.1 viewports, move about 3.8 and state with Edit pose about 4.2.
  - Only 5 or 6 controls are in view.
  - The preview is cut in half by the footer.
  - ([new-move-844x390-dark.png](current/new-move-844x390-dark.png), [new-state-edit-pose-844x390-dark.png](current/new-state-edit-pose-844x390-dark.png))
- Help "?" buttons beside labels are small targets packed tightly in the character grid.
- Microcopy under fields is 12 to 13 px grey on dark, and long paragraphs in New item are hard to scan.
- The direction 3x3 grid with mirror toggles is dense on touch.

### 2.5 Consistency between the four flows

| | New character | New item | New move | New state |
| --- | --- | --- | --- | --- |
| Container | full-screen page sheet | 560 px modal | 560 px modal, about 800 with Advanced | 360 px modal, about 720 with Edit pose |
| Close | Back arrow | X | X | X |
| Name | in the header | inside Advanced | none | prefilled field in the body |
| Subject | grey size mannequin | none | bald base body, auto-rotating | bald base body, auto-rotating |
| Prompt chips | 6 look ideas, hidden after typing | 3 | 7 motions, plus "More templates" select in Advanced | 7 poses, after the switch |
| Primary verb | Create character | Make | Generate … anyway | Create state / Connect PixelLab |
| Phone container | full-screen | full-screen from y=32 | full-screen | bottom sheet |

The four flows do the same job (describe, preview, spend) with four different shells, four verbs and four ways of handling the name.

### 2.6 Continuity with Characters and Customize

- Characters and Customize put the character on a floor in a world. Three of the four creation flows either leave the world (New character) or dim and cover it (item, move, state on phone and tablet).
- Customize picks slots from a picture rail. New item re-asks the slot with a text dropdown of 18 entries.
- Customize has its own S/E/N/W control in the scene. The move and state previews rotate directions on their own and ignore it.
- The Customize scene shows the dressed character. Previews in the creation flows show the undressed body, so the "after" cannot be compared with the "before".
- Customize's dense but pictorial panel is the benchmark; New character's four-column field grid has no counterpart anywhere else in the app.

---

## 3. Top 10 problems (ranked)

| # | Problem | Severity | Proof |
| --- | --- | --- | --- |
| 1 | New character is a 64-control, four-column web form with no character preview. The only figure is a grey size mannequin at about 7% of the viewport, and it disappears on phone and landscape. | Critical | [new-character-1440x900-dark.png](current/new-character-1440x900-dark.png), [new-character-844x390-dark.png](current/new-character-844x390-dark.png) |
| 2 | The subject disappears on phone and tablet: item, move and state surfaces cover the scene (0% character visible), and New item covers the Wardrobe it was opened from. | Critical | [new-item-390x844-dark.png](current/new-item-390x844-dark.png), [new-item-768x1024-dark.png](current/new-item-768x1024-dark.png), [new-move-768x1024-dark.png](current/new-move-768x1024-dark.png) |
| 3 | New move and New state preview the bald base body, not the dressed character, and auto-rotate on their own clock, separate from the scene's direction control. | High | [new-move-1440x900-dark.png](current/new-move-1440x900-dark.png), [new-state-edit-pose-844x390-dark.png](current/new-state-edit-pose-844x390-dark.png) |
| 4 | New item has no item preview or slot highlight. It re-asks the slot in an 18-entry dropdown and leads with paragraphs and a 13-swatch row. "Create a variant…" reuses it without showing the source item. | High | [new-item-1440x900-dark.png](current/new-item-1440x900-dark.png), [new-item-slot-picker-1440x900-dark.png](current/new-item-slot-picker-1440x900-dark.png), [neighbor-create-variant-1440x900-dark.png](current/neighbor-create-variant-1440x900-dark.png) |
| 5 | Primary action and cost are confusing: "Generate Idle anyway" with the warning below the fold; the cost jumps 12 to 18 with no reason shown; "~1 gens", "1 PixelLab calls", "Not priced yet"; New state hides its cost behind Connect. | High | [new-move-1440x900-dark.png](current/new-move-1440x900-dark.png), [new-move-custom-1440x900-dark.png](current/new-move-custom-1440x900-dark.png), [new-character-model-picker-1440x900-dark.png](current/new-character-model-picker-1440x900-dark.png), [new-state-edit-pose-1440x900-dark.png](current/new-state-edit-pose-1440x900-dark.png) |
| 6 | Web-form tells everywhere: label-over-input stacks and text selects for visual choices (Kind, Build, Proportions, Skin, Camera, Outline, Detail, Fit method, Start from, Source, More templates). | High | [new-character-1440x900-dark.png](current/new-character-1440x900-dark.png), [new-item-advanced-1440x900-dark.png](current/new-item-advanced-1440x900-dark.png) |
| 7 | Phone scroll burden: New character about 2.5 viewports (portrait) and 3.1 (landscape); New move 3.8 and New state 4.2 in landscape, with only 5 or 6 controls in view; 8 px gutters. | High | [new-character-390x844-dark-scroll2.png](current/new-character-390x844-dark-scroll2.png), [new-move-844x390-dark.png](current/new-move-844x390-dark.png), [new-state-edit-pose-844x390-dark.png](current/new-state-edit-pose-844x390-dark.png) |
| 8 | Jargon and duplicate controls on the surface: the Prompt tab exposes the internal prompt, Details shows "raw skeleton-v3 / keypoints authored", "More templates" duplicates the chips, and Seed and Fit method sit one click away. | Medium | [new-character-prompt-tab-1440x900-dark.png](current/new-character-prompt-tab-1440x900-dark.png), [new-move-details-1440x900-dark.png](current/new-move-details-1440x900-dark.png), [new-move-advanced-1440x900-dark.png](current/new-move-advanced-1440x900-dark.png) |
| 9 | Four different shells for one job: full-screen page, 560 modal, widening modal and 360 modal; Back vs X; four primary verbs; the name in the header, in Advanced, absent, or prefilled. | Medium | [new-character-1440x900-dark.png](current/new-character-1440x900-dark.png), [new-item-1440x900-dark.png](current/new-item-1440x900-dark.png), [new-move-advanced-1440x900-dark.png](current/new-move-advanced-1440x900-dark.png), [new-state-edit-pose-1440x900-dark.png](current/new-state-edit-pose-1440x900-dark.png) |
| 10 | Connect PixelLab replaces the form and loses its context ("starts generation for Character"). Layout faults add noise: a misplaced size hint, help popovers over neighboring fields, the footer covering content, and tips covering the Customize tabs. | Medium | [connect-from-new-character-1440x900-dark.png](current/connect-from-new-character-1440x900-dark.png), [new-character-advanced-help-1440x900-dark.png](current/new-character-advanced-help-1440x900-dark.png), [benchmark-customize-moves-tab-1440x900-dark.png](current/benchmark-customize-moves-tab-1440x900-dark.png) |

One-line opportunities (not a redesign):
- Put the subject (dressed character, or the empty slot on the body) at the center of every creation surface and keep the world behind it.
- Replace visual text selects with picture choices.
- Hide sizing, camera and directions behind sensible defaults.

---

## 4. What works today and must be preserved

- **Cost on the primary button** in every paid flow, plus time estimates and "You can keep working". Users never press a paid button without seeing gens.
- **Free path first in New state:** 7 controls, "Free. Nothing is sent to PixelLab.", and paid editing behind one clearly labeled switch ("PixelLab charges for this").
- **Template default makes New move valid at once:** a sensible preselected chip, so a first-timer can generate without typing.
- **Prompt suggestion chips** in all four flows. They teach what to type.
- **Live animated preview** in New move and New state (keep the motion, change the subject).
- **Drafts persist:** closing New move and reopening keeps text and Advanced state. Back from Connect keeps the New character form.
- **New item opens over Customize** on desktop, with the character still on screen. The 844x390 side sheet layout for item, move and state keeps the scene visible.
- **Model pickers explain tradeoffs** with pros, cons and per-option cost, and mark Recommended and Lowest cost.
- **Connect carries the target and the cost** ("Connect · ~2 gens") and returns to the form.
- **The demo gate offers a free local copy** instead of blocking ("Copy the demo body").
- **Keyboard submit** (Ctrl/Cmd+Enter) for desktop users.
- **Light theme** renders all four flows cleanly ([new-character-1440x900-light.png](current/new-character-1440x900-light.png), [new-item-filled-1440x900-light.png](current/new-item-filled-1440x900-light.png), [new-move-custom-advanced-1440x900-light.png](current/new-move-custom-advanced-1440x900-light.png), [new-state-edit-pose-1440x900-light.png](current/new-state-edit-pose-1440x900-light.png)).

---

## 5. Functional bugs and layout breakages

1. **Unprompted "Discard changes?" dialog after a resize** (intermittent). Seen once, not reproduced on a second try. ([new-move-390x844-dark-resize-dialog.png](current/new-move-390x844-dark-resize-dialog.png))
   - Steps:
     1. Open New move at 1440x900.
     2. Edit the motion text.
     3. Resize the viewport to 390x844.
   - Result: "Discard changes? Keep editing / Discard" appears without the user closing anything.
2. **Prompt tab text does not count as a description.**
   - Steps:
     1. Open New character.
     2. Switch to the Prompt tab. It shows the internal base prompt ("plain bald paperdoll base body, wearing a plain white underwear set…").
   - Result: Create stays disabled with "Describe your character first". The tab both exposes internals and is inert. ([new-character-prompt-tab-1440x900-dark.png](current/new-character-prompt-tab-1440x900-dark.png))
3. **Misplaced body size hint.** In New character with Advanced open, "Body size 32–256 px." appears under the Detail field in Advanced, far from the Body size control. ([new-character-advanced-scrolled-1440x900-dark.png](current/new-character-advanced-scrolled-1440x900-dark.png))
4. **Help popover overlaps neighboring fields.** In New character, opening the "?" next to Kind draws the tooltip over the Frame and Reference column. ([new-character-advanced-help-1440x900-dark.png](current/new-character-advanced-help-1440x900-dark.png))
5. **Footer covers content.** New character with Advanced open, scrolled to the bottom: the Seed field sits under the translucent footer. On phone the Size guide is cut by the footer. ([new-character-advanced-scrolled-1440x900-dark.png](current/new-character-advanced-scrolled-1440x900-dark.png), [new-character-390x844-dark.png](current/new-character-390x844-dark.png))
6. **Phone gutters are 8 px, not 16 px** in New character at 390x844. ([new-character-390x844-dark.png](current/new-character-390x844-dark.png))
7. **Look-idea chips vanish after typing** in New character, so the user cannot add a second idea. Repro: type any character into the description.
8. **Pluralization:**
   - "~1 gens" in the New character AI model picker. ([new-character-model-picker-1440x900-dark.png](current/new-character-model-picker-1440x900-dark.png))
   - "1 PixelLab calls" in New item Advanced. ([new-item-advanced-1440x900-dark.png](current/new-item-advanced-1440x900-dark.png))
9. **Focus ring overlaps its label.** The New move Advanced "AI model" help button's focus ring overlaps the label text. ([new-move-advanced-top-1440x900-dark.png](current/new-move-advanced-top-1440x900-dark.png))
10. **Off-theme slider.** The Frames slider fill in New move is blue, not the bronze accent. ([new-move-1440x900-dark.png](current/new-move-1440x900-dark.png))
11. **Overlapping tips cover the Customize tabs.** On the Moves tab, the Cloud Sync banner and the "Take it into your game" Export tip appear together, and the tip covers the Colors, Outfits and Moves tabs and the Walk card. ([benchmark-customize-moves-tab-1440x900-dark.png](current/benchmark-customize-moves-tab-1440x900-dark.png))
12. **Keyboard hint on touch layouts.** "Ctrl+Enter or Cmd+Enter to make the item." shows at 390x844 and 768x1024. ([new-item-390x844-dark.png](current/new-item-390x844-dark.png))
13. **Release check fails on the dev server** (dev-only, low impact). Every load logs "PixelDoll could not check for a new release: SyntaxError: Unexpected token '<'…" because `releases/latest.json` returns HTML.
14. **Possibly non-inert background** (low confidence). While full-screen creation sheets are open, the page underneath stays in the accessibility tree. Worth checking with a screen reader.

Not verified:
- Draft persistence for New item and New state after closing.
- The phone-size Connect sheet.
- "Make copy with new look…" (the Edit appearance entry).
- "Try again…" (it only appears on generated items with a history, and the copy had none).
