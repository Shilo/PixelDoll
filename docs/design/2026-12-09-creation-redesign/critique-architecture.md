# Critique: architecture, accessibility and buildability

Date: 2026-12-09. Read-only review of the three round 1 directions against the code at commit `e09585f10`. Paths are
relative to `app/src/studio/` unless they start with `app/` or `docs/`. Nothing in the app was changed.

Evidence labels used below:

- **Verified (code):** read in the source at the cited line.
- **Verified (mockup):** measured in the running mockup with the T3 Code preview (DOM, accessibility tree, bounding boxes)
  at the stated viewport. "+40%" means every visible text node was lengthened by 40 percent in place to simulate German
  or French.
- **Inferred:** a reasoned consequence that was not executed.

## Summary

- **Buildability ranking:** C (atelier rail) first, A (command bar) second, B (guided path) third. C lands on geometry
  the app already computes (the rail on desktop, the bottom sheet on phones) and on the panel tab pattern Customize already
  ships. A needs a new docked region in `geometry.ts` and an anchored picker but is otherwise light. B needs a new tray
  region, a step track that competes with the header row, and three nested levels of selection.
- **The biggest architectural decision is not the arrangement.** It is taking creation out of `ui.sheet`. Today every
  creation flow is a `<dialog>` in the single `ui.sheet` slot (`Studio.svelte:616-660`), so opening Connect, Settings or
  Activity unmounts the creator and a special return path rebuilds it (`state.svelte.ts:386-400, 435-446`,
  `Sheet.svelte:86-88`, `CreateSheet.svelte:74-77`). A full-screen, stage-hosted creator that unmounts whenever Connect
  opens would collapse and reflow the stage. Creation should be its own route-like slot in Experience, with sheets
  remaining modal dialogs above it.
- **What the stage can show honestly and for free is narrower than the mockups suggest.** The current character, a
  frozen source frame, a size silhouette, the reference image and facing markers are free and true. A slot bracket is
  true only when it is placed from the character's stored rig keypoints (all three mockups draw fixed boxes). A frame
  strip for a move that does not exist yet can only show empty cells.
- **MoveSheet must be split before any redesign of New move.** Its form, pricing, recovery state machine, progress and
  two review screens share one component and one footer (`MoveSheet.svelte:1-1980` script, `2450-3373` template).

## 1. Buildability of each direction

### 1.1 What all three share (and what the code already gives)

| Mockup element | Existing code that can render it honestly and for free | Data it needs | Status |
| --- | --- | --- | --- |
| World scene, floor, reading gradients | `experience/geometry.ts` `layout()` and `placeWorld()` (lines 112-240, 300-345), `config.ts` `WORLDS`, `layout.css` | viewport, feet, hero height | exists |
| Hero character on stage (item, move, state) | `experience/WorldStage.svelte` draws `view` (the open project) with live equipment and try-on (`WorldStage.svelte:117-154`) | the open project | exists; today hidden behind the sheet's modal backdrop |
| Hero frozen on a frame (state source, move start) | `showFrame(anim, dir, cell)` sets `ui.anim`, `ui.dir`, `ui.frame`, `ui.playing = false` (`state.svelte.ts:1225-1236`) | clip id, direction, cell | exists, but it mutates Customize's own playback selection, so creation must save and restore it |
| Silhouette at true relative size (character) | `SizePreview.svelte` draws a muted canvas silhouette from `body`, `frame`, `side` (`SizePreview.svelte:6-14`) | body px, frame px, side facing angle | the drawing exists at thumbnail scale; it needs a world-scale variant that uses `heroScale()` (`geometry.ts:290-297`) so 64 px reads as 64 px next to a real character |
| Size comparison beside the silhouette | Characters' stills (`experience/thumbnails.svelte.ts`, `CastCarousel.svelte`) | another character's standing frame: the user's last character or the bundled demo (`app/public/fixtures/s2/`) | inferred feasible; both must draw at the same integer scale, and the comparison must be labeled as another character |
| Floor ring | `experience/floorRing.ts`, `ringRadius()` and `ringRise()` (`geometry.ts:76-95`) | body width, scale | exists |
| Facing markers on the floor | none; `DirectionCompass.svelte` is the accessible control (`DirectionCompass.svelte:11-23`) | `facingOf(d)` and mirrors from `characterConfig.ts`; ring radius from `ringRadius()` | new drawing (decoration only, `aria-hidden`); the compass or the preset tiles stay the semantic control |
| Slot marker on the body (item) | none (audit section 11). Hooks: try-on layer (`WorldStage.svelte:144`), `clipKeypoints()` (`lib/items/items.ts:589`), standing keypoints `rig.rest[dir].keypoints` (`lib/rig/rig.ts:51`), `handOf(slot)` (`lib/items/slots.ts:303`) | 18 body keypoints of the standing frame in the facing shown (HEAD, NOSE, eyes, ears, NECK, shoulders, wrists, hips, ankles; see `lib/rig/motion.ts:68-75, 370`), mapped through the same cell-to-screen transform WorldStage uses for the actor | missing. Head, Hair, Face from head points; Hands and Main/Off hand from the matching wrist; Body from shoulders to hips; Legs from hips to ankles; Feet from ankles; Back reuses the torso box with a label. Custom slots, imported characters without trusted joints (`jointReview` in `lib/store/manifest.ts:267, 308`) and views without the facing: label only, no box |
| Reference image replacing the silhouette | `ReferenceField.svelte` already decodes the picked image (`PickedReference`) | the picked image | drawing it on the stage at an integer scale is new but trivial; it must not be smoothed |
| Start pose and source frame previews in every facing | `SourcePreview.svelte` with `startPreviews` (`MoveSheet.svelte:295-320`) and `previews` (`StateCaptureSheet.svelte:190-200`) | stored frames | exists |
| Move template played on the user's character | not possible before paying: `MOVE_TEMPLATES` are server templates with no local frames (`lib/pixellab/routes.ts:137`) | none locally | only the demo fixture (labeled "Example") or the character's own existing move of that name are honest |
| Frame strip under the hero (C, Timing) | `moveThumbnails.ts` for frames that exist | stored frames | for a move that does not exist yet only empty, numbered cells are honest; drawing poses there would fake the result |
| Progress and arrivals on stage | `CreateSheet.svelte:371-434` (steps, arriving standing frames), Characters' pending row (`experience/Experience.svelte:1143-1187`) | the running attempt in `creates` | exists as sheet content; moves onto the stage with the screen |

Two cross-cutting facts decide most of the effort:

1. **New character has no project.** WorldStage draws `view`, the open project. A new character's stage needs a small
   subject canvas (silhouette or reference) over the same world placement, not WorldStage. Verified (code): WorldStage's
   props have no "no project" subject (`WorldStage.svelte:117-154`).
2. **Creation must not be a `ui.sheet` id** (see 5.4). Every direction assumes the stage stays put while Connect or
   Settings opens and closes; the current single sheet slot cannot do that.

### 1.2 Direction A, command bar

- **Maps cleanly:** the description line is `PromptField` plus `PromptSuggestions`; chip pickers are existing pickers in
  a popover (`ModelPicker`, `SlotPicker`, `DirectionPresets`, `SegmentedControl`, the color radiogroup at
  `NewItemSheet.svelte:710-737`). The app's browser Back already closes an open popover before anything else
  (`Studio.svelte:398-405`), so a picker built on the popover API gets the exit contract for free (verified, code).
- **New:** a docked bottom region in `geometry.ts` (today the bottom is reserved only for the playback bar or a phone
  sheet), the chip component (A's notes say chips, stepper, token and reference pill are local styles; they must become
  Bronze recipes first), the slash-style template token in the description (new input pattern), and "the hero moves to
  the largest free area at an integer scale" when a picker opens.
- **Risky:** the moving hero conflicts with "keep previews and control footprints steady when switching views"
  (`docs/usability-principles.md`) and is extra motion to suppress under reduced motion. The chip row overflows: at 390
  wide the Advanced chip sits at x 315 to 448, off screen (verified, mockup); at 1440 with +40% text the chip row needs
  556 px in a 396 px box and Advanced is pushed out of view (verified, mockup). The template token in a textarea is a
  custom editing model that screen readers and IMEs handle poorly (inferred).
- **Relative effort:** 1.2 (C = 1.0). Shared shell and stage are the same for all; A adds the dock geometry and the
  anchored picker placement.

### 1.3 Direction B, guided path

- **Maps cleanly:** steps as a tablist with automatic activation (the app's Appearance/Prompt tablist,
  `CharacterForm.svelte:213-263`); tiles reuse the same pickers.
- **New:** a step track inside the header row (the header is a fixed 44 to 48 px row in `geometry.ts:117-119`, and
  `SurfaceHeader.svelte` has no middle slot except the title heading), a bottom tray region, sub-tabs inside each step
  (Kind, Build, Proportions, Skin, Base clothing as `aria-pressed` buttons above a tile group), and a phone variant that
  swaps the tablist for previous/next buttons.
- **Risky:** three nested selection levels (step tab, facet button, tile) on one screen. At 900 x 700 the title heading
  is hidden and step values truncate (`189 > 132` px with +40%; verified, mockup). On phones the tablist is replaced by
  a carousel but the `tabpanel` role stays, leaving an orphan tab panel (verified, mockup at 320 x 568). New move has 13
  first-paint controls (its own notes).
- **Relative effort:** 1.6. The tray, the header-integrated track and two different step widgets (desktop tabs, phone
  carousel) are all new, and every step needs its own focus and announcement rules.

### 1.4 Direction C, atelier rail

- **Maps cleanly:** the panel is Customize's right column (`rail` width, `railTop` in `geometry.ts:120-123, 158-160`)
  on desktop and its bottom sheet on phones (`sheet`, `sheetHeight`, `geometry.ts:124-150`); the rail is a vertical
  tablist like Customize's panel tabs (`Experience.svelte:1474-1510`); the stage keeps its feet and world placement.
  For New item, "the item panel becomes the Wardrobe with a generating tile" is exactly where the result already lands
  (audit 3, after submit). Short landscape already keeps the side rail (`geometry.ts:139-145`).
- **New:** rail tabs that show a value under the label, the per-facet panels, the pinned paid action at the bottom of the
  panel, and the creation variant of the layout (no playback bar).
- **Risky:** control count (13 visible for character, move and item at 1440; its own notes). Rail labels at 11 px break
  mid-word with +40% ("Describeun / gu", "Advancedu / ngu") and values ellipsize ("Top-down ...") (verified, mockup). At
  320 x 568 the open panel shows 69 px of content between the rail tabs and the pinned action (tab panel box 401 to 470;
  verified, mockup). The real geometry would give about the same: for 320 x 568 `layout()` yields a 211 px sheet
  (inferred from `geometry.ts:124-131` with the playback bar), leaving under 100 px once tabs and the action are pinned.
- **Relative effort:** 1.0 (the baseline). Most layout already exists.

### 1.5 Effort that is the same in every direction

The shell, route state, history entry and exit, extracted flow logic, PaidAction, stage subject canvas, facing markers,
slot marker and the test migration cost the same whichever direction wins. They are most of the work; the arrangement
choice moves the total by perhaps a fifth to a third (inferred).

## 2. Accessibility review

### 2.1 How the full-screen flow should be exposed

Recommendation: a **route-like screen, not a dialog.** Reasons:

- The brief forbids a modal host, and the screen must let Connect, Settings, Activity and More open over it as real modal
  dialogs. A dialog under a dialog works, but a route that owns the page is the honest structure: it replaces Customize
  or Characters, it is not on top of them.
- Structure: the creation top bar is the page's banner with an `h1` naming the flow ("New item for Adventurer" or just
  "New item"); the stage canvas is `aria-hidden` (as WorldStage's canvases already are, `WorldStage.svelte:2242-2244`);
  the controls sit in one labeled region (`<section aria-labelledby>` the `h1`). Everything else from Experience (panel
  tabs, playback bar, cast) is unmounted, not merely `inert`, so the accessibility tree contains only the screen.
- Focus on open: the description field on fine pointers, else the `h1` (the rule `Sheet.svelte:116-132` already uses);
  on close, focus returns to the opener (Wardrobe's +, Moves' "New move…", Characters' New character), reusing
  `openingTrigger` and `restoreTrigger` (`experience/focus.ts`, used at `Sheet.svelte:119-141`).
- One close request: Back in the bar, Escape (when no popover or dialog is open), and browser Back all call the same
  guarded exit. Register it with `claimSheetExit` (`sheetExit.ts:16-22`) so `sheetBrowserBack()` (`sheetExit.ts:27-33`)
  routes browser Back to it exactly as for sheets, and add a history level for the screen in `syncViewHistory`
  (`Studio.svelte:320-364`; today `viewEntry` has only `studio` and `sheet`). The discard confirm (`Sheet.svelte:196-213`)
  is extracted with `guarded()` (`Sheet.svelte:89-100`) into a shared helper so Sheet and the creation screen share one
  implementation.
- `locked` (atomic save) and `ui.sheetBusy` (`Sheet.svelte:101-107`) apply to the screen too.

Tests and MCP scope by `getByRole('dialog', { name: 'New character' })` today (audit 12.1). Switching to a region or
`main` named by the `h1` is a one-time, mechanical change through a shared helper (see 5.6).

### 2.2 Pattern by pattern

| Pattern | Role and semantics | Keyboard | Focus |
| --- | --- | --- | --- |
| Chip that opens a picker (A) | `button` with `aria-haspopup="dialog"`, `aria-expanded`, `aria-controls`; the accessible name is "Facet: value" (A does this, verified) | Enter/Space opens; Escape closes | Into the selected tile on open; back to the chip on close (A does both, verified) |
| Picker container | Non-modal `popover` with `role="dialog"` and a heading (A: `role=dialog` with `aria-labelledby`, no `popover`, verified) | Tab cycles inside; Escape closes; browser Back closes first if it is a popover (`Studio.svelte:398-405`) | Light dismiss on outside click must return focus to the chip |
| Tile group (single choice) | `radiogroup` with a label, tiles as `radio` with roving tabindex, like the color dots (`NewItemSheet.svelte:714-735`); value-plus-hint in the accessible name ("Top-down 8, 5 drawn, 3 mirrored") | Arrows move and select; Tab leaves the group | n/a |
| Step track (B) | `tablist` (not on a `nav`: B puts `role=tablist` on `<nav>`, which removes the landmark, verified), tabs named "Step: value", `tabpanel` labeled by the tab | Arrows with automatic activation (B works, verified) | Keep the same widget at every width; never leave a `tabpanel` without its `tablist` (B does on phones, verified) |
| Facet rail (C) | Vertical `tablist` with `aria-orientation="vertical"` and roving tabindex (C does this, verified) | Up/Down, Home/End | Panel content is reachable with one Tab |
| Editable nameplate | A real `textbox` named "Name" styled as the nameplate (C's choice, verified) rather than a button that turns into an input (A and B). One widget avoids a mode switch and keeps the existing test name `textbox 'Name'` | Plain text editing; Enter does nothing | Never autofocus the name over the description |
| Paid action | `button` with the estimate inside and a hidden sentence via `aria-describedby` (today's contract, `CreateSheet.svelte:530-541`). All three mockups use `aria-disabled` plus `aria-describedby` pointing at the blocker note (verified), which keeps the button focusable so its reason is discoverable | Enter/Space only on the button | The blocker note is `aria-live="polite"` (all three do, verified) |
| Stage reactions | Canvas stays `aria-hidden`. The control that changed already announces its new state. Add one polite caption only for consequences not visible in the control ("5 drawn, 3 mirrored", "Head slot on Adventurer"), and never on hover | n/a | n/a |
| Cost and tier blocks | Cost in the button name; tier and "managed in another tab" (`ui.waitingForTab`) as notices linked by `aria-describedby` | n/a | n/a |

### 2.3 Failures found in the mockups

Verified (mockup), at the stated viewport, English unless noted:

- **A:** facet chips are 40 px tall at 1440 and at 390 (`123x40`, `83x40`), below the brief's 44 px primary target on
  touch. The picker's Close is 36 x 36 at 390. The Traits chip's accessible name is "Traits: Traits". The tile grid in
  the picker has no group role or label. The Advanced chip is off screen at 390 x 844 and 320 x 568, reachable only by a
  horizontal scroll. Camera labels truncate at 390 ("Low top-"). A's own stylesheet has no reduced-motion rule (the
  kit has one); the moving hero and ghost pulse need it.
- **B:** `role="tablist"` on `<nav>` drops the navigation landmark. At 900 x 700 the `h1` is hidden, so the screen has
  no heading for screen readers. On phones the tab panel has no tab list. The "Go to Look" recovery link is 64 x 19 px
  (inline text, so it passes WCAG 2.5.8's inline exception, but not the brief's 44 px rule). Desktop uses `aria-pressed`
  tiles while the phone layout uses a `radiogroup` for Camera and Body size: two models for one choice.
- **C:** at 320 x 568 the title truncates to "New cha…" and the panel shows 69 px of content. Rail values are caption
  size. With +40% labels break inside words.
- **All:** none announces stage reactions except B's step change ("Body: Shape the body", verified). All three keep the
  description at 16 px (verified for B and C).

### 2.4 Contrast on the world scene

- Dark theme: text uses `--bu-text` `#f2eee6` and `--bu-muted` `#b8b5ad` over the dark floor; both have ample contrast
  where the reading gradient is present (inferred from tokens in `kit/bronze-tokens.css:6`).
- Light theme: the nameplate computes to `#25282d` and the facts line to `#5e625f` at 12 to 13 px in all three
  (verified, mockup). Against the flat light canvas `#eeeae2` the facts line is about 5.2:1 (computed), which passes, but
  in `shots/b-move-start-1440x900-light.png` it renders visibly fainter and a floor perspective line runs through it.
  Text on the floor needs a measured pixel contrast check in the real app, or a short reading gradient behind the
  nameplate like the existing top and side gradients (DESIGN.md, Layout).

### 2.5 Reduced motion, 200 percent zoom and reflow

- Reduced motion: Bronze sets `--bu-duration` to 0 and PixelDoll removes CSS transitions (DESIGN.md, Motion;
  `layout.css:1013`). New motion (A's hero shift, panel slides, arrivals, ghost pulse) must go through
  `prefers-reduced-motion: no-preference` like the rest of `layout.css`. Sprite playback stays user-controlled.
- 200 percent zoom on 1440 x 900 is a 720 x 450 CSS viewport (inferred). `geometry.ts` treats that as short landscape
  (`h <= 540`): side rail, compact header. C then drops its rail values (its own notes), which removes the "value before
  opening" promise; A goes to its one-row compact bar with scrolling chips; B switches to the phone carousel. The final
  design needs a 720 x 450 check and must keep facet values visible there, for example as a second line inside the panel
  rather than in the rail.

## 3. Localization

Measured with +40% text in the mockups (verified, mockup):

| Direction | Breaks | Evidence |
| --- | --- | --- |
| A | Chip row overflows and hides Advanced even at 1440 | chips container `556 > 396` px |
| A | Phone chips already scroll in English; translation pushes more facets out of view | Advanced at x 315 to 448 on a 390 px screen |
| B | Step values truncate between 768 and 1100 px, which defeats the track's purpose | `b-tab-value 189 > 132` at 900 |
| B | Paid action wraps to two lines ("Make head / itemungung") | 900 x 700 screenshot |
| C | Rail labels break mid-word, values ellipsize | `c-rail-value 83 > 65`; "Describeun / gu" |
| C | Phone rail tabs scroll horizontally (Advanced off screen at 320) | tab boxes up to x 392 |

Languages without spaces (Japanese, Chinese; both ship in `app/src/locales/`): narrow fixed-width labels like C's 65 px
rail cells and B's 132 px step values cannot break at word boundaries, so they either ellipsize or break anywhere
(inferred from the same measurements; the simulation only lengthened Latin text).

Safest patterns:

1. Facet rows in a panel: label on the left, value on the right or on a second line, full panel width (C's panel content,
   not C's rail). Values wrap; nothing ellipsizes.
2. Tiles with a label under art, at least 88 px wide like Wardrobe tiles (DESIGN.md, Equipment grid), wrapping to two
   lines, which the Wardrobe caption rules already handle.
3. Icon-only rails or tracks with the name and value in the accessible name and a visible value inside the panel.
4. Avoid horizontally scrolling chip rows as the only path to a facet; prefer wrapping to a second row or a "More" entry.

The existing creator already has a wide-fallback-font test (`character-creator.spec.ts:1525`); the new screen needs
the same in German and Japanese at 390 and 1440.

## 4. Responsive risk

| Case | A | B | C |
| --- | --- | --- | --- |
| Phone portrait 390 x 844 | Bar at the bottom, picker panel above it; hero about 64 px (80 px canvas) while a picker is open (verified) | Tray as a bottom sheet with a step carousel | Customize's bottom sheet with a tab row (verified in shots) |
| Phone landscape 844 x 390 | One compact row (own notes); the bar eats most of the 390 px height | Tray as a right panel (own notes) | Keeps the side rail, drops values (own notes). Matches `geometry.ts:139-145` |
| Tablet portrait 768 x 1024 | Action on its own row | Track crowds the bar, title hides (own notes) | Bottom sheet, as Customize |
| 320 x 568 | Picker 180 px tall with 491 px of content to scroll, Advanced and Camera options off screen (verified) | About 100 px of tiles visible between the carousel and the action (verified) | 69 px of panel content (verified) |
| Keyboard over the description | The description is in the bar, so the bar rises with the caret on Chromium but the action and chips are hidden behind the keyboard on iOS Safari (inferred) | Same, tray input | Same, panel input |
| Hero stays visible | Yes, it shrinks | Yes | Yes, but small at 320 |

Code facts that drive these: Experience sizes everything from `innerWidth` and `innerHeight`
(`Experience.svelte:1001`), and `app/index.html:18` has no `interactive-widget` setting, so on iOS the layout viewport
does not shrink when the keyboard opens and a bottom-docked bar or a sheet stays where the keyboard covers it (inferred).
Fixes the final design should take:

- Drop the playback bar in creation (`layout()` already accepts `showPlayback = false`, `geometry.ts:107-115`), which
  frees 64 px on phones and lowers `heroFloor` (`geometry.ts:131-133`) so the sheet gets taller.
- While the description has focus on a short screen, collapse the panel to the description, its ideas and the paid
  action; use `visualViewport` height for that state, not `innerHeight`. Add `interactive-widget=resizes-content` to the
  viewport meta for Chromium (a cross-cutting change; full e2e).
- Keep the hero at least `PHONE_HERO` (128 px of room, `geometry.ts:103-104`) except while typing on screens under about
  600 px tall, where a smaller hero is the honest trade.

## 5. Recommended component architecture

### 5.1 Principles

- One shell, a small set of presentational parts, and one typed flow definition per flow. Flow logic lives in
  `.svelte.ts` controllers and pure modules, not in components.
- Reuse first: `PromptField`, `PromptSuggestions`, `ReferenceField`, `ModelPicker`, `SlotPicker`, `PlaybackPicker`,
  `SourcePreview`, `DirectionCompass`, `DirectionPresets`, `SizePreview` (drawing logic), `TierNotice`, `PaidReview`,
  `ProblemNotice`, `ApiPeek`, `SurfaceHeader`, `GlobalActions`, `MoreMenu`.
- No generic schema-driven form renderer. Each facet's picker is a flow-specific snippet built from existing pickers.
  A renderer that maps JSON to controls would be over-engineering here: four flows, each with bespoke validation.

### 5.2 Components (Svelte 5, runes)

| Component | Responsibility | Props | Snippets and events |
| --- | --- | --- | --- |
| `CreationScreen.svelte` | The shell: top bar (reuses `SurfaceHeader` with `titleAtStart` and `GlobalActions` as `end`, as `Sheet.svelte:167-185` does for `screen`), the labeled region, exit registration, discard confirm, focus on open and return on close, toasts | `flow: CreationFlow`, `layout: Layout` | `primary`, `facets`, `action`, `children` (progress or result) |
| `CreationStage.svelte` | Chooses the subject and overlays; reads `geometry.ts` for feet and scale | `subject: StageSubject`, `overlays: StageOverlay[]`, `place: Layout` | none |
| `SubjectCanvas.svelte` | Draws a silhouette or a reference image at an integer scale on the world when there is no project (New character). Shares its drawing with `SizePreview.svelte` through one extracted function | `body`, `frame`, `side?`, `reference?`, `scale` | none |
| `FacingMarkers.svelte` | Decorative facing marks around the floor ring | `facings`, `mirrors`, `ring` (from `ringRadius`/`ringRise`) | none |
| `SlotMarker.svelte` | Slot bracket from stored keypoints; label only when anchors are missing | `slot`, `keypoints?`, `transform` | none |
| `Nameplate.svelte` | Name under the feet as a real text input (or plain text for item, move) with an optional facts line | `value` (bindable), `placeholder`, `required?`, `issue?`, `facts?` | none |
| `DescribeField.svelte` | `PromptField` plus `PromptSuggestions` plus the reference trigger, in one layout | the existing `PromptField` props, `ideas`, `reference` (bindable) | `onenhance` |
| `FacetList.svelte` | The facet entry points (chips, rail tabs or step tabs, decided by the winning direction): label, current value, changed dot | `facets: FacetDef[]`, `open` (bindable) | none |
| `FacetPanel.svelte` | The open facet's picker container: popover on desktop (A), panel in the rail or sheet region (C), tray (B); owns heading, "costly to change later" note and focus | `facet: FacetDef`, `place: Layout` | `children` (the facet's picker) |
| `ChoiceTiles.svelte` | Single-choice tiles as a `radiogroup` with roving tabindex, art, label and hint | `label`, `options`, `value` (bindable) | `art` per option |
| `PaidAction.svelte` | The primary with estimate, hidden cost sentence, blocker note, tier notice, waiting-for-tab note and pending price ("–") | `label`, `estimate: Message or null`, `blocked: string`, `tier`, `busy`, `free?` | `onclick` |
| `CreationProgress.svelte` | Steps, arrivals, "keeps running", leave freely; extracted from `CreateSheet.svelte:371-434` and later `MoveSheet.svelte:2648-2958` | `attempt` | `onleave` |
| `CreationResult.svelte` | Result on the stage, keep or retry; extracted from `CreateSheet.svelte:332-370, 452-519` | `attempt` | `onopen`, `onretry`, `ondiscard` |

Non-visual modules:

- `creation.svelte.ts`: route state `creation: { flow: 'character' | 'item' | 'move' | 'state'; context } | null`,
  `openCreation()`, `closeCreation()`, opener tracking, and the busy and area hooks that `problemCapture.svelte.ts:59`
  and `trail.svelte.ts:65-78` read today from `ui.sheet`.
- `exitGuard.ts` (or `.svelte.ts`): `guarded()`, `discarding` and the `claimSheetExit` registration extracted from
  `Sheet.svelte:79-115`, used by both Sheet and CreationScreen. This is a second caller, so extraction is justified.
- Flow controllers: `characterFlow.svelte.ts`, `itemFlow.svelte.ts`, `moveFlow.svelte.ts`, `stateFlow.svelte.ts`, each
  returning a `CreationFlow`.
- Pure modules: `itemQuote.ts` (route, joint quote and model prices from `NewItemSheet.svelte:172-294`, shared with
  `ItemDrafts.svelte:258-331` and the MCP planners), `movePlan` pricing and access (`MoveSheet.svelte:564-800, 936-1023`)
  beside `movePricing.ts`.

### 5.3 The flow definition

```ts
// creation/flow.ts (sketch)
import type { Snippet } from 'svelte';
import type { Message } from '../lib/message.ts';

export type StageSubject =
  | { kind: 'silhouette'; body: number; frame: number; side?: SideFacing }
  | { kind: 'reference'; image: PickedReference; body: number }
  | { kind: 'character'; clip?: string; direction?: DirectionName; cell?: number }; // frozen when cell is set

export type StageOverlay =
  | { kind: 'facings'; facings: DirectionName[]; mirrors: Partial<Record<DirectionName, DirectionName>> }
  | { kind: 'slot'; slot: string }
  | { kind: 'example'; label: string }; // demo fixture, always labeled

export interface FacetDef {
  id: string;
  label: () => string;            // localized
  value: () => string;            // localized current value, shown before opening
  changed: () => boolean;         // differs from the default
  costly?: boolean;               // "Costly to change later"
  advanced?: boolean;
  picker: Snippet;                // built from existing pickers
}

export interface CreationFlow {
  id: 'character' | 'item' | 'move' | 'state';
  title: () => string;            // the h1 and the region name; keeps today's test names
  subject: () => StageSubject;
  overlays: () => StageOverlay[];
  name?: { value: string; required: boolean; issue: () => string };
  primary: Snippet;               // DescribeField, or a template or source pick
  facets: () => FacetDef[];
  action: () => {
    label: string;                // "Create character", "Make", "Generate Walk", "Create state"
    estimate: Message | null;     // null while pricing; free actions say so
    blocked: string;              // first blocking reason, '' when ready
    minimumTier: number;
    run: () => void;              // always through withKey with generationPurchase
  };
  dirty: () => boolean;           // same rules as today, per flow (audit 13.2)
  park: () => void;               // write the draft to formDrafts
  progress?: Snippet;             // after confirming, on the same screen
}
```

Each controller builds this from its own state with `$derived`; the shell renders it. Validation stays where it is
(`draftErrors` in `characterConfig.ts:488-521`, `canMake` in `NewItemSheet.svelte:286-294`, the move and state quotes).

### 5.4 Where state lives and how it plugs into Experience

- **A separate creation slot, not `ui.sheet`.** Experience renders `CreationScreen` instead of its toolbar, panel and
  playback when `creation` is set. Sheets stay in `ui.sheet` and open over it as modal dialogs. That removes the
  creator return machinery: `creatorReturn`, `canReturnToCreator`, `returnToCreator`, `leavingCreatorForSheet`
  (`state.svelte.ts:386-400`), the creator branches of the `sheet` setter (`state.svelte.ts:428-446`), Sheet's
  `backTo` fallback (`Sheet.svelte:86-88`) and CreateSheet's parking effect (`CreateSheet.svelte:74-77`). Delete them
  once nothing reads them. Keep the `cancelWaitingForTab()` rule (`state.svelte.ts:428-434`) by calling it when the
  creation screen closes.
- **Geometry.** Keep `geometry.ts` the single source. Creation is `screen: 'studio'` (or `'characters'` for New
  character, whose stage has no open project) with `showPlayback = false` and `panelOpen = true`. For C nothing else is
  new: the panel slot is the rail or the sheet. For A add one `dock` height parameter that reserves the bottom like a
  sheet does. For B add the tray (a dock) and a track row under the header. Test the new variant in the geometry unit
  tests, not in e2e.
- **Drafts.** All four flows keep their draft in `formDrafts` (`formDrafts.ts:20-70`). Move New state's module-level
  `connectionDraft` (`StateCaptureSheet.svelte:1-15`) into `formDrafts.state`. With a mounted screen under Connect,
  parking is needed only when the screen actually closes.
- **Playback selection.** Freezing the hero on a source frame goes through `showFrame()`, which writes Customize's
  `ui.anim`, `ui.dir`, `ui.frame` and `ui.playing`. Save them when the screen opens and restore them when it closes, or
  add a presentation override in `experience/state.svelte.ts` that WorldStage reads first. The override is cleaner.

### 5.5 Separating logic from presentation in the four hosts

| Host | Logic to move out | Presentation that stays or moves |
| --- | --- | --- |
| `CreateSheet.svelte` (559) | spec building (`116-137`), estimate (`142-150`), paid-result review effects (`190-222`), `go()` | progress `371-434` to `CreationProgress`, result `332-370` to `CreationResult`, footer `520-545` to `PaidAction` |
| `CharacterForm.svelte` (853) | model fit computation `121-143` to `characterConfig.ts`; draft writes already use pure helpers (`writeDetails`, `writeTrait`, `writeNudeBase`, `setPreset`, `toggleDirection`) | trait, view, size, reference and Advanced sections become facet pickers |
| `NewItemSheet.svelte` (812) | route planning, joint quotes, prices `172-294` to `itemQuote.ts`; submit `367-384` to the controller | demo notice `556-579`, Finish a look `580-609` and Import `554` stay as screen states or keep a Sheet |
| `StateCaptureSheet.svelte` (884) | quoting `251-268, 400-500`, naming `131-145, 255-277`, free copy and `withStateHandoff` `504-525` | source pick and frame stepper become the primary; "Edit this pose" becomes a facet that switches the action |
| `MoveSheet.svelte` (3,652) | seam 1: form state (`action`, `text`, `source`, `frameChoice`, `loopChoice`, `frameReferences`, `modelChoice`) into a `moveDraft` controller; seam 2: model, templates, access and registration `564-800` and pricing `936-1023` into a pure module; seam 3: progress and recovery `1024-1460` plus template `2648-2958` and footer `2043-2127` into `MoveProgress`; seam 4: repair review `2582-2680` and skeleton review `2681-2706` into their own components; submit `1488-1675` into the controller | only seam 1 (form `2958-3373`, `advancedFields` `2214-2448`, `framePicker` `1990-2041`) becomes the creation screen. Progress, reviews and Import keep a Sheet (`ui.sheet = 'move'`) until each is redesigned |

Line ranges are from audit section 10.2 and were spot-checked (verified, code: `MoveSheet.svelte:188, 564, 936, 1024,
1488, 1990, 2214, 2450`).

### 5.6 Neighbors, MCP automation and tests

- **Sheets over a creation screen:** Connect (`withKey`, `state.svelte.ts:891-906`), Settings, Activity, More, Rename
  and the image editor open as ordinary modal sheets. Their X returns to the screen with its state intact because the
  screen never unmounted. Connect keeps the purchase name and estimate (`ConnectSheet.svelte:77-89`).
- **MCP:** the paid planners do not touch the UI (`automation/paid/plans.ts`, `statePlans.ts`, `variationPlans.ts`), so
  they keep working. The UI hooks that do change: `referenceTools.ts:61-80` (checks `ui.sheet`, writes
  `formDrafts.character`, sets `ui.sheet = 'create'`, then queries `[data-create-reference]` at `referenceTools.ts:39`).
  Port it to `openCreation('character', { draft })` and keep the `data-create-reference` attribute on the reference
  entry, opening its facet first if it is collapsed. `accountTools.ts:66-92` only uses Connect and is unaffected.
- **Area and trail:** `problemCapture.svelte.ts:59` (`areaOf(ui.sheet)`) and `trail.svelte.ts:65-78` must read the
  creation slot too, or problem reports lose the area.
- **E2E:** keep accessible names ("Create character", "Make", "What is it?", "Describe the motion", "Edit this pose",
  `textbox 'Name'`, `textbox 'Details'`) and keep a region named by the flow title. Replace
  `getByRole('dialog', { name: 'New character' })` with one helper (for example `creationScreen(page, 'New character')`
  in an existing helper file) so the selector change is one edit per spec, not per test. Structural classes
  (`.creator-grid`, `.creator-rail`, `.create-blocker`, `.steps-list`, `.review-grid`, `.sheet-foot`) disappear and
  their assertions must be rewritten to roles. `toBeDisabled()` assertions (`character-creator.spec.ts:659, 851`) accept
  `aria-disabled` on a button in Playwright (inferred from Playwright's documented behavior; verify once).
- **Over-engineering to avoid:** a plugin registry of flows, a JSON form renderer, a second stage renderer for item, move
  and state (WorldStage already draws them), a custom virtual keyboard handler, and per-facet live previews that call
  PixelLab.

### 5.7 Notes per direction

- **A:** `FacetList` renders chips; `FacetPanel` is a `popover` anchored to the chip on desktop and the geometry sheet
  region on phones. Wrap chips to a second row instead of a horizontal scroll. Drop the moving hero; fit the stage to the
  open picker through `geometry.ts` only if it does not jump.
- **B:** `FacetList` renders a `tablist` in its own row under the header, never inside `SurfaceHeader`. Keep the same
  widget at every width. Flatten the sub-tabs: one step shows one tile group plus facet rows, not tabs inside tabs.
- **C:** `FacetList` renders the vertical rail with icons and accessible "label: value" names; show values inside the
  panel rows, not only in the 65 px rail cell. Reuse Customize's panel tab styles from Bronze rather than local CSS.

## 6. Migration order

Each step ships on its own and leaves the app working.

| Step | Change | Why this order | Tests and risk |
| --- | --- | --- | --- |
| 0 | Extract logic without changing UI: `itemQuote.ts` (also used by `ItemDrafts`), move model and pricing module, `moveDraft` controller, `exitGuard` from Sheet, `PaidAction` used inside today's sheets | Makes later steps small and proves the seams under existing tests | Unit: `model-pickers`, `create-flow`, `cost-estimate`, `move-reference-end` stay green. E2E: `studio -g "New item|New move|New looks"`, `character-creator`, `studio -g "dialog dismissal"` (Sheet change). Low risk |
| 1 | Creation slot, `CreationScreen`, history level, exit registration, trail and area hooks, geometry creation variant; ship it with **New state** | Smallest flow (free default, no async price on the default path), existing frozen-frame preview, exercises name-on-nameplate with a required unique name | Cross-cutting (Experience.svelte, layout.css, geometry.ts, Studio.svelte history): `npm run e2e -- --all`. Rewrite `characters` and `studio` State tests to the new scope. Medium risk (history and focus) |
| 2 | **New item** on the screen with `SlotMarker`, Looks facet (folding New looks only if `itemQuote` covers multi-look pricing), color and reference facets; Import and Finish a look stay a Sheet | Most frequent flow; proves keypoint anchoring, async price on the action, "free immediately" send-off into Wardrobe | `studio -g "New item|Where does it go|What is it|New looks"`, `shared-equipment`, `api-peek`. Unit test for slot anchors from keypoints. Medium risk |
| 3 | **New character** on the screen with `SubjectCanvas`, facing markers, size comparison, progress and result | Highest owner visibility but the biggest suite (`character-creator.spec.ts`, 2,109 lines) and the MCP reference hook; the shell is proven by now | `character-creator`, `creator-request-matrix`, `concurrency`, `api-peek`, `experience-parity` (Characters stage), MCP `automation-reference` unit test. Delete the creator return machinery. High test churn, medium code risk |
| 4 | **New move** form on the screen; progress, repair and skeleton reviews stay in a Sheet | Needs step 0's split; recovery paths are tied to the old footer and must keep working | `studio -g "New move|Describe the motion|Move templates"`, `concurrency`, `characters -g "rig setup"` if setup paths change. High risk if seam 3 is incomplete |
| 5 | Later flows: Generate items, Edit appearance, Set up character, New looks folded in, move progress on the stage | Same shell, new flow definitions | Per AGENTS.md routing per area |

The owner may want New character first because it is the screen they named. That works if step 0 and the shell land
with it, at the cost of the largest single test rewrite in the first release.

## 7. Hard constraints for the final design

1. The paid action names the result and carries the estimate in real units inside the button, with a hidden sentence via
   `aria-describedby`; pending prices show "–" and keep the button disabled; New state's paid edit gets the estimate in
   the button (fixing `StateCaptureSheet.svelte:793-799`).
2. Every paid run goes through `withKey` with `generationPurchase` (`state.svelte.ts:500-525, 891-906`), re-validates the
   saved project and price before spending, and never resends automatically.
3. Creation is a route-like screen with one `h1`, not a modal; sheets over it are modal and return to it intact.
4. One close request: Back, Escape, browser Back (open popover first) and the discard confirm share one guarded exit;
   `locked` blocks exits during an atomic save; leaving a running job keeps it running and says so.
5. The stage shows only what is true and free: the open character, stored frames, the size silhouette, the reference,
   facing markers and keypoint-anchored slot marks. Examples are labeled. No predicted results, no lighting or tinting of
   sprite pixels, no props.
6. `geometry.ts` stays the only source for stage, panel, sheet, dock and feet; no positions hard-coded in CSS.
7. The hero stays visible at every size, at least 128 px of room except while typing on short screens.
8. Shared appearance (chip, rail tab with value, step tab, tile, stepper, nameplate input) is a Bronze recipe released in
   `@shilo/bronze-ui` first; PixelDoll keeps layout only.
9. Every facet shows its value before opening, wraps instead of ellipsizing, and survives +40% text and CJK at 390 and
   1440, and at 720 x 450 (200 percent zoom).
10. Touch targets 44 px, inputs 16 px on phones, visible focus, one keyboard model per choice (radiogroup tiles), reduced
    motion for every new animation.
11. All four flows keep drafts in `formDrafts`; Connect, Settings and Activity never lose them.
12. MCP parity: everything the screen can do stays reachable through `automation/` with the same planners, and
    `[data-create-reference]` (or its replacement) keeps working for `referenceTools.ts`.
13. Accessible names used by tests and by users stay stable unless a copy change is intended, then tests change with it.

### 7.1 Conflicts between the brief, the directions and the repo rules

- **"Enter in a text field never pays" vs New item today.** New item's description submits on Ctrl/Cmd+Enter
  (`NewItemSheet.svelte:666-684`, audit 3.1 row 2). Plain Enter does not pay, but the brief's rule reads as "no keyboard
  shortcut pays". Needs a decision: keep the explicit shortcut or remove it.
- **"Drafts persist; leaving and returning loses nothing" vs the discard confirm.** Today Back on an edited form asks
  "Discard changes?" (`Sheet.svelte:196-213`) and drafts are in memory only, never persisted (`formDrafts.ts:19`). If
  leaving keeps the draft, the confirm becomes unnecessary (usability principles: "avoid confirmations for routine
  reversible edits") but the dialog-dismissal tests and the "dirty" rules per flow change. Needs a decision, and
  "persist" needs a scope (session memory, or across reloads).
- **Local appearance in the mockups vs the Theme rule.** A's chips, stepper, token and pill, B's step indicator and body
  glyphs, and C's rail value tabs are local styles (each direction's notes). AGENTS.md requires shared appearance to be
  fixed in Bronze and released first; that is a release cycle per new recipe.
- **A's moving hero vs steady footprints.** "Keep previews and control footprints steady when switching views"
  (`docs/usability-principles.md`) argues against shifting the hero when a picker opens.
- **Control budget.** The brief allows about seven first-paint controls; A's character has 8, B's move 13, C's character,
  item and move 12 to 13 (each direction's notes).
- **C's frame strip and B's dashed extra looks.** Empty numbered cells and dashed placeholders are honest; anything
  pose-like for an ungenerated move is not (`lib/pixellab/routes.ts:137`).
- **Folding New looks into New item.** Multi-look forces the Automatic model and has its own price path
  (`ItemDrafts.svelte:258-331` vs `NewItemSheet.svelte:206-268`); the fold is safe only after `itemQuote.ts` serves both.
- **Item estimates in the mockups are illustrative.** The real New item price arrives asynchronously
  (`NewItemSheet.svelte:232-268`) and the action shows "–" until priced; chips and rails cannot show a final price at
  first paint.

## Verified vs inferred, in short

- Verified in code: the single `ui.sheet` slot and the creator return machinery; Sheet's exit, focus and discard logic;
  `sheetExit.ts`; history sync; `geometry.ts` regions and parameters; WorldStage's dependence on `view`; `showFrame`;
  keypoint storage; MCP's UI hooks; MoveSheet's seams at the spot-checked lines; viewport sizing from `innerHeight` and
  no `interactive-widget`.
- Verified in mockups: every measurement and role finding in sections 1.2 to 1.4, 2.3, 3 and 4 marked "verified".
- Inferred: effort ratios, iOS keyboard behavior, the 720 x 450 zoom mapping, CJK breaking, the real geometry's sheet
  height at 320 x 568, and Playwright's handling of `aria-disabled`.
