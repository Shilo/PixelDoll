# Critique, round 2: architecture, accessibility, localization and responsive risk

2026-12-10. Independent review of `mockups/ROUND-2-SPEC.md`, the round 2 mockup (`round-2.*`) and the README's "Components and build order", against the real shell in `app/src/studio/`. Facts carry `path:line` (app paths relative to `app/src/`); opinion is marked **Opinion**. Browser evidence was captured with `capture.mjs` (Chromium, reduced motion unless noted) into `mockups/shots/critique/`.

## Summary

The geometry port is faithful, and reusing the Studio's panel box is the right call. The plan understates three things. First, the creation variant lives outside `layout()`, so every other reader of `experienceLayout()` (toasts, the offline banner) gets the wrong numbers. Second, New character cannot be "hosted by the existing panel": on Characters there is no `aside#customization-rail` and no WorldStage. Third, the stacked panel loses most of its content area on phones: 96 to 146 px between a 44 px index row and a 139 to 173 px receipt. The worst defects as built are a keyboard trap in the index row, a layout that breaks at 400 percent zoom, a hero hidden behind the sheet with the phone keyboard open, and a paid action that fires on Ctrl+Enter from any field.

## 1. Port fidelity

I read `round-2-geometry.js` beside `experience/geometry.ts` line by line.

- `layout()` (`round-2-geometry.js:26-102` against `geometry.ts:99-205`): identical arithmetic, branch order and returned fields. Only types and comment wording differ.
- `heroRoom()`, `heroScale()`, `liveRoom()`, `liveFeetY()` and `placeWorld()` are identical (`geometry.ts:209-215, 259-278, 310-316, 344-375`). The `WORLD` constants match `config.ts:40-55, 108`.
- Not ported: `slideStage` (`geometry.ts:218-236`), `liveFrame`, `ringRadius`/`ringRise` (`geometry.ts:65-80`), `liveNoteRoom`/`liveNotesBeside` and `PLAYBACK_BUTTON` (`geometry.ts:88`). None is needed by the mockup, but two inputs are pinned that the app does not pin.

Departures, and what each needs in the real code:

| Departure | Where | What `geometry.ts` needs | Unit tests (`test/unit/experience-layout.test.ts`) |
| --- | --- | --- | --- |
| `measuredPlaybackHeight` is always 0 and `playbackExtra` always 0 | `creationLayout()` calls `layout(w, h, 'studio', 0, true, side, true)` (`round-2-geometry.js:193`) | The app passes the measured bar height (`state.svelte.ts:94` in `experience/`) and Stow's width (`Experience.svelte:287-289`). A wrapped playback bar raises Preview's feet; if the source bar measures differently, the hero moves on entry. Creation must pass the same measured height as the screen it came from, or both bars must have a fixed height. | Preview and creation give the same `feet` and `stage` for equal measured heights. |
| `panelOpen` forced true | same line | Entering New item from a Studio with the panel closed moves the hero from the window center to the stage center. The spec's "entering creation does not move the hero" holds only when the panel was open. Either accept and say so, or open the panel with the slide before swapping content. | Closed then creation: the change in `feet.x` equals the slide's. |
| `creationLayout('characters')` passes `showPlayback = false`; `charactersLayout()` does not | `round-2-geometry.js:173, 201` | Inconsistent with itself. Characters never reads `sheetHeight` today, so this changes nothing visible now, but it is a trap: pick one. | Characters and New character return the same `feet` at every size class. |
| `mirrorCharacters()` | `round-2-geometry.js:164-169` | Real: change `left = studio && panelSide === 'left'` (`geometry.ts:153`) to apply to Characters too, plus the `panel-left` class (`Experience.svelte:1010`), `.cast-library` placement (`layout.css:477-490`) and the selection camera. | Left side on Characters mirrors `stage` and `feet.x`. |
| 300 px creation sheet at `h <= 600` | `round-2-geometry.js:178, 194-205` | Ignores `layout()`'s own fallbacks (sheet to rail, `MIN_SHEET`, `panelOnly`). At 320x256 the sheet is 300 px in a 256 px window and its top is at -44 (verified, section 6). The rule must be `min(300, h - headerBottom - room for the hero)` and must fall back to `panelOnly`. It also leaves the 40 px view-tab row reserved as empty sky, so the stage top stays where Preview had it, but the feet still move (279 to 250 at 320x568) and the bar disappears. | Creation sheet never exceeds `h - headerBottom`; `panelOnly` at 320x256; feet at or above `sheetTop - 18`. |

**The structural problem.** The README says "`layout()` as is" plus "one small variant" (`README.md:80`). The mockup implements the variant as a wrapper. In the app, `experienceLayout()` is called independently by `Toast.svelte:144` (toast bottom: `studio && g.sheet ? g.sheetTop - 12`) and Experience uses `g` for the banner (`Experience.svelte:489-495`). A wrapper would place toasts against a 211 px sheet while a 300 px creation sheet is on screen. The variant must be a `screen` value or a parameter inside `layout()` itself, read through `experienceLayout()`, so every consumer agrees.

## 2. Hosting creation in `Experience.svelte`

What the plan touches, with risk:

- **`Screen` type.** `'characters' | 'studio'` in `geometry.ts:6` and `experience/state.svelte.ts:13`. Experience branches on it about 30 times: background (`Experience.svelte:511-519`), the hero height (`319-323`), the world lift (`331`), the focus effect on screen change (`944-958`, which would focus `.world-stage` instead of the description), Back and Escape (`960-990`, Studio only), More's dot (`220-227`), wheel zoom (`630-636`) and `sharedZoom` per screen (`experience/state.svelte.ts:51`). **Opinion:** a third value `'creation'` is cleaner than a slot that pretends to be `'studio'`, because each branch then fails to compile until someone decides it. Medium risk, mostly mechanical.
- **Toolbar.** The center view tabs render only for Studio (`Toolbar.svelte:346`), the panel toggle only for Studio (`Toolbar.svelte:301-309, 425`), and the `h1` is screen-reader only (`Toolbar.svelte:310, 329`). Creation needs a visible `h1` with a caption, no toggle and no views. More is suppressed while `ui.sheet === 'create'` (`Toolbar.svelte:430`); that condition moves to the new screen. Easy.
- **The panel.** `aside#customization-rail` exists only in the Studio branch (`Experience.svelte:1235-1518`). Its tab row is a `tablist` with `panelSwipe` attached (`1482-1487`), and the sheet handle carries the same swipe (`1477-1481`), so a drag on either closes the panel. In creation the panel must not close, so both drags must be off and the handle should go: a grabber that does nothing is a false affordance (the mockup still draws it, `round-2.html:36`). `PhonePanel` renders `role="tabpanel"` labeled by the current tab (`PhonePanel.svelte:102`); creation content must not sit in it. Easy, with care.
- **Playback bar and "source bar".** The playback bar (`Experience.svelte:1257-1468`) exists only when `experience.mode === 'preview' && m`, binds its height into the layout (`1258`) and holds Play, PlaybackPicker, facings, Inspect, Mount, Stow and problem buttons. The source bar shares the floating container and the facing group, nothing else: a name, a frame stepper, facings. **Opinion:** call it a sibling toolbar that reuses the facing group, not a variant. Variant-izing a 200-line block with comparison and mount modes for this is the riskier path. The real hazard is state: facings and frames write `ui.dir`, `ui.anim`, `ui.frame` and `ui.playing` through `showFrame()` (`studio/state.svelte.ts:1225`), which are Customize's playback state. Leaving New move would leave Customize on a frozen frame. Use the presentation override the round 1 critique recommended (section 5.4), and make the bar report the same height as the playback bar.
- **WorldStage.** It draws a lineup from `planLineup` (`WorldStage.svelte:469`) at a width-dependent count, lifts the feet for the lineup ring (`WorldStage.svelte:1429-1440`, `Experience.svelte:331`) and can be zoomed (`sceneZoom`). Freezing the lineup on a source frame is plausible through `ui.playing` and `ui.frame`, but the `fitting` prop's frozen pose draws a single actor in the selected facing's slot (`WorldStage.svelte:1375-1377`), not a lineup. Slot brackets from rig keypoints do not exist in WorldStage today; keypoints are read only for mounts (`mountLegs.ts:212-220`). Facing marks and the unborn silhouette are new drawing. Entering creation while Preview is zoomed needs a rule (keep or reset). Medium risk.
- **New character on Characters.** This is what the plan understates most. The Characters branch (`Experience.svelte:1038-1234`) mounts `.selection-world` with the cast carousel and an `aside.cast-library`; it has no WorldStage and no `#customization-rail`. WorldStage needs an open project (`view.project`, `WorldStage.svelte:155-160`); New character has none. The world's horizon on Characters comes from `castScale` and `castPose` (`Experience.svelte:308-323`), while the mockup places it from `heroScale(g, 64, 64)` (`round-2-shell.js:756`), so the horizon may shift on entry. Today New character also has its own background key, `'creation'` (`Experience.svelte:513`), although both keys point to one image today (`config.ts:14-20`). So New character needs a `SubjectCanvas` layer on the selection world (hide the neighbors, keep the feet) plus a creation panel that takes the cast library's box. It is a fourth arrangement, not the Studio panel reused.
- **History and Back.** `syncViewHistory` knows two levels, `studio` and `sheet` (`Studio.svelte:321-366`), and unwinds with `history.go(-Number(leavingStudio) - Number(viewEntry.sheet))`. Creation adds a level between them; Connect over creation is a sheet over it. The saved view (`Studio.svelte:274-297`) must learn what a reload restores to. High risk: this is where focus and Back regress.
- **`ui.sheet` and the creator return machinery.** `creatorReturn`, `canReturnToCreator`, `returnToCreator`, `leavingCreatorForSheet` and the sheet setter's branches (`studio/state.svelte.ts:386-452`) exist only because New character is a sheet. Seven entry points set `ui.sheet = 'create'` (`automation/referenceTools.ts:79`, `CreateSheet.svelte:158`, `NewItemSheet.svelte:566`, `StageNote.svelte:210`, `state.svelte.ts:399, 7538, 7566`), and `problemCapture.svelte.ts:59` and `trail.svelte.ts:65-81` read the area from `ui.sheet`. All must move together when New character moves. Delete the machinery only in that step.
- **Drafts.** `formDrafts` covers three flows; New state keeps a module-level `connectionDraft` (`StateCaptureSheet.svelte:14, 86-87`). With creation mounted under Connect, parking is needed only on real exit.
- **A second breakpoint system.** `ui.size` (`studio/state.svelte.ts:377-384`) classifies windows differently from `layout()` (for example 900x520 is `medium` there and `short` in geometry). `MoveSheet.svelte:326` and `CreateSheet.svelte:240` read it, and `Sheet.svelte:145` places sheets by it. Content lifted from the hosts must take its size class from the layout or from container queries.
- **Focus.** On entry, focus the description on fine pointers, else the `h1`; on exit, return to the opener. Experience's screen effect (`944-958`) fights this unless creation is a screen value.

## 3. Stacked sections and the index row

**Semantics. Opinion:** links in a `<nav>` are right, and a tablist would be wrong: nothing is hidden, so there are no tab panels. But the mockup's hybrid is the worst of both:

- Roving tabindex and arrow keys on links (`round-2-shell.js:518-523, 1029-1041`) are not a known pattern; screen reader users in browse mode get links, keyboard users get a widget.
- **Verified keyboard failure.** Pressing a link (Enter or arrows) scrolls to the section but leaves focus on the link, because the click handler calls `preventDefault()` and `scrollTo` (`round-2-shell.js:945-950, 671`). The next Tab goes to the Describe field and scrolls the page back to the top (content `scrollTop` 869, then 0). Keyboard users cannot use the index to reach Body. WCAG 2.4.3 (A). A plain fragment link would have moved the sequential focus starting point; the script removed that.
- `aria-current="true"` should be `"location"`.
- The changed dot adds ", changed" to the link's name (`round-2-shell.js:514`), so names change with state ("Game view, changed"). Tests that use `exact: true` break, and the name stops being stable. Put the state in `aria-describedby`.

What I would do: ordinary links, each in the tab order, `aria-current="location"`. Activation scrolls and moves focus to the section's `h2` (with `tabindex="-1"`), so the next Tab lands in that section. The Studio tablist and this nav share a Bronze look, but not a role or keyboard model.

**Scroll-spy in a scroller inside a rail or sheet.** The spy compares `offsetTop` with `scrollTop + 8` (`round-2-shell.js:645-657`); it works in both hosts because the scroller is the content element, not the window. Two problems. At 390x844 the content area is 146 px and at 320x568 96 px (verified), so one sticky header (36 px) plus a tile row fills it and the current tab flips on small scrolls. And the spy depends on the tail padding (`round-2-shell.js:618-624`), which must be recomputed when Advanced opens, on resize and when the keyboard changes the height.

**Sticky headers and focus.** Moving backward with Shift+Tab puts the focused control at the top edge, under the stuck header: a 44 px input with 36 px covered, the 40 px Match Adventurer row with 36 px covered (verified, `focus-shift-tab-390.png`). That narrowly passes 2.4.11 (not entirely hidden) but hides the focus ring's top. Add `scroll-padding-top` equal to the header height on the scroller. A recap value press focuses the group's tile 657 to 737 px down, inside a content area that ends at 693, so only 36 of 80 px are visible (verified).

**The closed Advanced row.** A real button with `aria-expanded` and its summary in its name (`round-2-shell.js:531`): good. When open, the close control is an icon button "Close Advanced" in the header. The section has no heading while closed, so heading navigation skips Describe (no header by design, `round-2-shell.js:528-529`) and Advanced. **Opinion:** give Describe a visually hidden `h2`.

**The receipt with the phone keyboard open.** The mockup sets `interactive-widget=resizes-content` (`round-2.html:5`); the app does not (`app/index.html:18`). Without it, Android and iOS keep the layout viewport and the keyboard covers the sheet's bottom, receipt included. With it, `innerHeight` shrinks, and `layout()` recomputes on every keyboard open in the whole app (Wardrobe search, rename), shrinking the Studio sheet from 380 to 200 px at about 390x500. Adding it is cross-cutting (full e2e). In the mockup at 390x500 with the description focused, the creation sheet is 300 px, the content area 96 px, and the 4-line description does not fit (`resp-character-390x500-typing.png`). New character's feet are at y 214, under the sheet's top at 200, so the hero is hidden (section 6). `panelOnly` (`geometry.ts:148`) applies only to the Studio and is the precedent to extend: while the description has focus on a short window, collapse the panel to the description and the receipt.

## 4. Accessibility in the mockup as built

Measured at 1440x900 and 390x844 (touch), dark and light.

- **Tab order** (1440, New character start): description (autofocused), Add reference image, the ideas toolbar (one stop, arrows work), Name, Match Adventurer, Directions, Camera, Size, the Body groups, Advanced, the three recap values, the action, then Back, Sound, Full screen, More, then the index's roving stop. It matches the spec's order once it wraps. Focus is visible on everything (2 px bronze outline; the description shows it on its field wrapper).
- **Roving radio groups:** one stop per group; arrows select and move (correct for radios). Each tile carries both `role="radio"` and `aria-pressed` (`round-2-shell.js:157, 167`); `aria-pressed` is not allowed on a radio (4.1.2).
- **Recap values:** buttons named "8 directions", 28 px tall on fine pointers, 44 px tall but 34 to 39 px wide on touch (verified). That passes 2.5.8 (24 px) and misses the spec's own 44 px bar. Their names do not say they jump to a section. The lead "Hard to change later:" is an `aria-label` on a `<p>` (`round-2-shell.js:545`); ARIA 1.2 prohibits naming a paragraph, so it is not exposed. On sheets, short layouts and rails under 340 px the visible words are `display: none` (`round-2.css:1247-1249`), so screen reader users there never hear the warning (1.3.1). Use visually hidden text instead of `display: none`.
- **Disabled action and blocker:** `aria-disabled` with `aria-describedby="r2-note"` (good). Pressing it jumps to the blocking section and focuses the description (good). The note is `aria-live`, but `updateMeta()` replaces the whole footer on every keystroke (`round-2-shell.js:610`), so the live region is a new node each time (verified: not the same element after typing). New live regions are not reliably announced, so "ready" is never announced (4.1.3). `#live` exists and is never written.
- **Ctrl+Enter pays from any field.** The handler is on `document` (`round-2-shell.js:1014-1023`). In the ready state, Ctrl+Enter in the Name field started the run (verified: "Drawing Freckled elf ranger"). The spec says "in the description". Consent risk; scope it to the description.
- **Caret jump** (mockup bug, but a warning for the build): typing the first character rebuilds the panel and moves the caret to the start ("freckled elf ranger with a green hoodA", verified at 390x500).
- **Landmarks and headings:** `main` is the stage alone; the whole task sits in an `aside` named like the `h1`. The task is the main content; a complementary landmark misdescribes it (1.3.1, low).
- **Reduced motion:** section jumps use `behavior: 'instant'` and the screen fade is skipped (`round-2-shell.js:57, 671, 804`). The flag is read once at load, so it does not follow a live change (low).
- **Contrast** (pixel-sampled under each text box with the text hidden; 10th percentile, which ignores glyph gaps and floor lines):

| Text | Dark 1440 | Light 1440 | Dark 390 | Light 390 |
| --- | --- | --- | --- | --- |
| Nameplate (30 px, on the floor) | 6.3 | 11.6 | n/a | n/a |
| Section value (14 px) | 7.2 to 7.9 | 4.6 to 5.2 | 7.6 | 5.8 |
| Group value "5 drawn, 3 mirrored" (13 px) | 7.7 | 5.3 | 7.6 | 5.8 |
| Recap lead (14 px) | 7.4 | 4.6 | hidden | hidden |
| Note line (14 px) | 7.5 | 4.7 | 7.6 | 5.8 |
| Tile sub-label (12 px) | 7.7 | 4.9 | n/a | n/a |

Nothing fails 1.4.3 at the 10th percentile, but light theme on the desktop rail sits at 4.6 to 4.9:1, a hair above 4.5, because the rail has no surface. Minimums reach 1.0 to 2.8 where the floor's perspective lines cross the note line and the nameplate (visible in `r2-character-mid-1440x900-light.png`). The canvas captions ("Adventurer, 64 px", "64 px character · 80 px frame") are about 11 px and measured 4.9 to 5.4:1 peak-to-peak in light (inferred; antialiased canvas text). "Adventurer, 64 px" is clipped at the stage's left edge at 390x844 and 1024x768.

## 5. Localization

Every visible word lengthened by 40 percent (a text-node walk, `data-text` updated) at four sizes (`l10n-*.png`):

- **Index row.** Four labels at 475 px: fine (119 px each, 15 px type). At 320 px the Studio's container query (`layout.css:572-577`, mirrored in the mockup) drops type to 12.2 px; at 300 px to 11.4 px, and "Game view" wraps to two lines (tab height 47 px) at 844x390. It survives, but 11.4 px is below Bronze's body sizes and the labels become unequal widths.
- **Recap line.** Wraps on rails of 340 px and more. On sheets, short layouts and narrow rails it is `nowrap; overflow: hidden` (`round-2.css:1250-1254`). At 1024x768 and 844x390 the last value, "64 px", is clipped: the permanent Size choice the recap exists to show (verified). The clipped button stays focusable off-screen.
- **Section header values** ellipsize at 320 px and 300 px ("4 directions · Low top-down · 6...").
- **Tiles** wrap to two lines and do not overflow. **The action button** fits on one line in every case tried.
- **Titles** ("New item for Adventurer") fit.
- **Per-locale summaries needed:** header values and Advanced summaries are lists of values joined with " · " ("8 directions · Low top-down · 64 px", "V3 · auto frame · random seed", "Loops · 8 frames"). Build them with `Intl.ListFormat` through the i18n library and pluralized messages, not string concatenation. The recap lead and "5 drawn, 3 mirrored" need plural rules. "Walk, frame 4" and "Make head item" embed names, which need gender and case in some locales. Prefer "Make item" with the slot shown separately.

## 6. Responsive risk

Measured panel box and content area (content means between the index row and the receipt):

| Window | Creation panel | Content | Receipt | Verdict |
| --- | --- | --- | --- | --- |
| 2560x1080 | rail 480 | 811 | 153 | Fine; nameplate dropped (no room under the large facing ring, `round-2-character.js:155-156`) |
| 1920x1080 | rail 480 | 811 | 153 | Same nameplate drop |
| 1280x800 | rail 422 | 539 | 145 | Fine |
| 1024x768 | rail 320 | 492 to 511 | 141 to 160 | Tight: lead words hidden, l10n clips the recap |
| 768x1024 | sheet 461 | 241 | 155 | Tight; the south facing mark is cut by the sheet's top edge |
| 844x390 | rail 300 | 114 to 137 | 153 to 172 | Breaks: one row of content visible |
| 390x844 | sheet 380 | 146 | 151 to 169 | Tight: the receipt is larger than the content |
| 320x568 | sheet 300 | 78 to 96 | 139 to 157 | Breaks: 3-line description only, nothing else visible |
| 568x320 | rail 300 | 71 | 149 | Breaks: the description is cut |
| 390x500 (keyboard) | sheet 300 | 96 | 139 | Breaks: New character's hero under the sheet |
| 320x256 (400% zoom) | sheet 300, top -44 | 96 | 139 | Fails 1.4.10: the index row is off the top and the top bar overlaps the field (`zoom-character-320x256.png`) |

The receipt, at 139 to 173 px, is the problem below 600 px of height: recap, note and button each take a row. **Opinion:** on sheets and short rails, show the note line only when it is a blocker and otherwise put it in the button's description; show the recap as the sticky value of Game view rather than a footer row; and keep the footer to one button (52 px). That returns 60 to 90 px of content.

## 7. The build order

Step 1 (README:94) ships the creation slot with New state plus "Characters honors the panel side". **Opinion:** New state first is still right for the Studio-side flows (item, move, state), since it exercises the slot, history, the source bar and frozen frames with a free default. Characters honoring the side does not belong in it: it touches Characters' geometry, camera and CSS and the `characters` and `experience-parity` specs, for an owner decision not yet made. And New character is not "step 3 on the same slot": it is a different host (section 2) and should be planned as such.

What must land in `@shilo/bronze-ui` first (0.3.16 has `bu-tile`, `bu-section-head` with stickyFade, `bu-segmented`, tab and rail variants, `bu-notice`): the recap value button (quiet text button with a dotted underline), the changed dot on a tab (today local in `layout.css:578-593`; move it to Bronze), the disclosure row with a summary (Advanced), the priced tile's second line, the stepper, the frame strip, the description field with an inner footer, and the nameplate type.

Every step edits `Experience.svelte`, `layout.css` or `geometry.ts`, so AGENTS.md requires `npm run e2e -- --all` for each step; the specs below are the ones that need rewriting.

Updated order:

0. **Logic out, no visible change**: `itemQuote.ts`, move pricing, the exit guard, `PaidAction` inside today's sheets, New state's draft into `formDrafts`, and a presentation override for frozen frames. Specs: `studio -g "New item|New move|New state|dialog dismissal"`, `character-creator`.
1. **Bronze release** with the recipes above; update the dependency. Specs: `experience-parity`, `studio -g "thumbnail"`.
2. **Geometry**: the creation variant inside `layout()` (a `screen` value or parameter), with unit tests for the table in section 1, the `panelOnly` fallback and the 320x256 case. No UI yet. Unit only.
3. **Creation screen and New state**: the `Screen` value, Toolbar identity, history level, guarded exit, focus rules, `CreationPanel`, `SectionIndex` (fixed per section 3), `PaidAction` and the source bar. Specs: `studio -g "state|State"`, `characters -g "State"`, `concurrency`, then `--all`.
4. **New item** with keypoint brackets and the async price. Specs: `studio -g "New item|Where does it go|What is it|New looks"`, `shared-equipment`, `api-peek`.
5. **New move** form; progress and reviews stay in a sheet. Specs: `studio -g "New move|Describe the motion|Move templates"`, `concurrency`, `characters -g "rig setup"`.
6. **New character** on the Characters host: `SubjectCanvas` on the selection world, the creation panel in the cast library's box, the MCP reference hook, deletion of the creator return machinery. Specs: `character-creator`, `creator-request-matrix`, `concurrency`, `api-peek`, `experience-parity`, unit `automation-reference`.
7. **Characters honors the panel side**, if the owner says yes. Specs: `characters`, `experience-parity`.

If the owner wants New character first, steps 0 to 2 still come first, and step 6 then carries the full screen machinery plus the largest test rewrite.

## Hard constraints for the final design

1. One geometry source: the creation variant is inside `layout()` and reached through `experienceLayout()`, so toasts, banner and stage agree.
2. The creation sheet never exceeds `h - headerBottom`; below that it uses the `panelOnly` path. 320x256 must keep the top bar, index row and action visible.
3. The hero stays visible, at least partly above the sheet, at every size including with the keyboard open; when it cannot, say so and collapse the panel to the field and the action.
4. Entering creation does not move the hero only when the panel was open and the bar heights match; the spec says so, or the panel opens with its slide first.
5. Creation's playback and source state never write Customize's `ui.anim`, `ui.dir`, `ui.frame` or `ui.playing`; use a presentation override.
6. The creation panel cannot close: no toggle, no swipe on the index row, no sheet handle.
7. Index links are ordinary links in the tab order with `aria-current="location"`; activation moves focus to the section heading. Link names never include state.
8. The scroller sets `scroll-padding-top` to the sticky header height; a recap jump scrolls the focused group fully into view.
9. The receipt's live region is a stable node; only its text changes.
10. Ctrl or Cmd+Enter pays only from the description field; plain Enter never pays.
11. The "Hard to change later" words are in the accessibility tree on every layout (visually hidden, never `display: none`, never `aria-label` on a paragraph).
12. Tiles are radios without `aria-pressed`; one roving stop per group.
13. Summaries and values use `Intl.ListFormat` and plural rules; no value in the recap is ever clipped (wrap instead).
14. Size classes come from `layout()` or container queries, never `ui.size`.
15. Muted text on the open world meets 4.5:1 at the 10th percentile in light theme, with a measured margin; floor lines do not cross panel text (strengthen the light reading gradient).
16. New Bronze recipes ship before the app uses them; PixelDoll keeps layout only.
17. History: Back, Escape and browser Back share one guarded exit; a reload restores a defined screen.

## Failures found in the mockup

| Where | What | Severity | Fix |
| --- | --- | --- | --- |
| Index row, all flows | After a jump, Tab returns to the Describe field and scrolls to the top (2.4.3) | High | Move focus to the section `h2` |
| 320x256 (400% zoom) | Sheet 300 px in a 256 px window, index off-screen, bar over the field (1.4.10) | High | Cap at available height, use `panelOnly` |
| 390x500, New character | Feet at 214 under the sheet top at 200; hero hidden while typing | High | Feet above `sheetTop`, or collapse the panel while typing |
| Ctrl+Enter, any field | Starts the paid run from Name | High | Scope to the description |
| Receipt live region | Recreated on every keystroke; "ready" not announced (4.1.3) | Medium | Stable node, update text |
| Recap on narrow layouts | Lead words `display: none`; `aria-label` on `<p>` not exposed (1.3.1) | Medium | Visually hidden text |
| Recap at 1024 and 844 with long labels | "64 px" clipped by `nowrap; overflow: hidden` | Medium | Wrap |
| Sticky headers | Shift+Tab focus 36 of 44 px under the header | Medium | `scroll-padding-top` |
| Recap jump at 390x844 | Focused tile 36 of 80 px visible | Medium | Scroll the group into view |
| 844x390, 568x320, 320x568 | 71 to 137 px of content | Medium | Slimmer receipt on short panels |
| Tiles | `role="radio"` with `aria-pressed` (4.1.2) | Low | Drop `aria-pressed` |
| Index link names | ", changed" in the name | Low | `aria-describedby` |
| Description | Caret jumps to the start after the first character | Low | Do not rebuild the field |
| Sheet handle on creation | Draggable look, no action | Low | Remove |
| Landmarks | Task in an `aside`; Describe and closed Advanced have no heading | Low | `main` or labeled region; hidden `h2` |
| 1920 and 2560 | Nameplate dropped | Low | Place it from the ring, not under it |
| 768x1024 | South facing mark cut by the sheet | Low | Clamp the ring above `sheetTop` |
| Light theme | Floor lines cross the note line and nameplate | Low | Stronger reading gradient |
| Stage captions | "Adventurer, 64 px" clipped at 390 and 1024 | Low | Clamp to the stage |

## Verified versus inferred

- **Verified in code:** the geometry port and every departure; the Screen type and Experience's branches; the rail, tablist, swipe and PhonePanel markup; the Characters branch without WorldStage; WorldStage's props and lineup and lift code; `syncViewHistory`'s two levels; the creator return machinery and the seven `ui.sheet = 'create'` writers; `ui.size`; `Toast.svelte` reading `experienceLayout()`; the missing `interactive-widget` in `app/index.html`; Bronze 0.3.16's recipes; the mockup's handlers cited above.
- **Verified in the browser (mockup):** tab order, roving groups, the index focus failure, Ctrl+Enter from Name, the live region replacement, the caret jump, target sizes at 390x844, contrast by pixel sampling, the 40 percent text runs, every panel and content measurement in section 6, the 320x256, 390x500 and 568x320 captures, focus under sticky headers.
- **Inferred:** screen reader output (no screen reader was run; conclusions follow ARIA 1.2 and the DOM), iOS and Android keyboard behavior, canvas caption contrast, CJK breaking, the exact hero shift in the app when the measured bar heights differ, and the effort and risk ratings.
