# Review, round 2: the Studio shell and round 1's creation stage

2026-12-10. Read-only review of the Studio shell code, round 1's final mockup (`mockups/FINAL-SPEC.md`, `final.css`, `final.js`, `shots/final-*.png`), today's captures (`current/`) and the round 1 audits and critiques. Nothing was run: no server, build, browser or test. Numbers below are computed by hand from the formulas in `app/src/studio/experience/geometry.ts`; where a window height was not given I name the one I assumed. Facts carry `path:line`; opinion is marked **Opinion**.

## 1. Studio shell facts

### 1.1 The rule, as code

All geometry comes from one function, `layout(w, h, screen, measuredPlaybackHeight, panelOpen, panelSide, showPlayback, playbackExtra)` (`geometry.ts:99-205`), wrapped by `experienceLayout()` (`state.svelte.ts:83-100`) and published to CSS as custom properties (`Experience.svelte:457-486`).

- **Size classes.** `short = h <= 540`, `phone = w <= 600` (`geometry.ts:115-116`).
- **Edge margin.** 16 on phones, 20 below 1100, 32 from 1920, else 24 (`geometry.ts:117`). Phone portrait at 430 px or less pulls the header to 8 px from the window edges (`layout.css:297-302`).
- **Top bar.** `top` 8 (short or phone) or 12; `row` 44 (short or phone) or 48; `headerBottom = top + row`, so 52 or 60 (`geometry.ts:118-120`). The bar is not a surface; controls sit on the scene (`layout.css:55-68`).
- **Side panel width.** `rail = w < 1100 ? (w < 900 ? 300 : 320) : min(480, max(340, 0.33 w))` (`geometry.ts:123`). The comment says desktop panels grow so Wardrobe fits 3 tiles per row at 1280 and 4 from 1440 (`geometry.ts:121-122`). The panel sits `edge` from its window side, `railTop = headerBottom + (short ? 4 : 12)` from the top, and runs to the window bottom (lists scroll to the edge, `layout.css:477-490`).
- **Rail versus sheet.** `sheet = singlePane || phone || (!short && (w <= 760 || (w < h && w <= 1024)))` (`geometry.ts:127`). `singlePane` is Studio only, when `h - headerBottom < 138` (`geometry.ts:93, 125`).
- **Sheet height.** `round(min(h - 250, max(240, 0.45 h), max(200, h - heroFloor)))`, where `heroFloor` is the header, the floating view tabs (40), 16, a 2x 64 px hero over 0.75 (170.7), 14, the playback bar (54) and 10 (`geometry.ts:130-135`). Below 200 px the panel moves beside the stage if a 200 px stage still fits there, else the sheet becomes 200 or 0 (`geometry.ts:136-143`). In Studio the sheet is also capped by what the stage needs above it (`geometry.ts:144-147`).
- **Panel only.** `panelOnly = studio && panelOpen && sheet && !sheetHeight`: the editor takes everything under the header and the stage goes inert (`geometry.ts:148`, `Experience.svelte:1236`, `layout.css:545-548`).
- **Stage.** The panel reserves `edge + rail + 12` on its side when it is a rail and (in Studio) open; `stage = {l, r, t: headerBottom + tabs, b: sheetTop}` (`geometry.ts:152-154`).
- **Playback bar and feet (Preview).** `playbackTop = max(stage.t + 30, (sheet ? sheetTop - 10 : h - edge) - playbackHeight)`; feet `y = playbackTop - 14`; feet `x` = stage center (`geometry.ts:162-171, 195`). A phone on its side (short, phone width, floating tabs) drops the bar to 8 px from the bottom and lets the hero fill 0.9 of the height (`geometry.ts:158-160, 196`).
- **Hero scale (Preview).** The room above the feet is `(feet.y - stage.t - 16) * 0.75`, the side room is `0.31 * stage width` per side (`geometry.ts:209-215`). WorldStage fits a lineup of facings into that room (`WorldStage.svelte:468-478, 1372-1374`) at `actorScale`, snapped to whole device pixels (`bounds.ts:277-298`). How many facings the lineup shows depends on stage width, so a wider stage can show more figures.
- **Hero (Characters).** Feet at `h - edge - 100` beside a rail, or `round(0.6 h) - 86` over a phone list (`geometry.ts:166-171`); scale is a whole number from `heroScale` with fill 0.6 (`geometry.ts:196, 310-316`, `Experience.svelte:308`).

### 1.2 The rule, as numbers

Studio, panel open on the right, Preview, a 54 px playback bar. Heights in parentheses are my assumption where the brief gave a width only.

| Window | Class | Edge | Header bottom | Panel | Stage (l to r, t to b) | Feet (x, y) | View tabs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1920 (x1080) | rail | 32 | 60 | 480 wide (0.33 w = 634, capped) | 0 to 1396, 60 to 1080 | 698, 980 | header center, labels |
| 1440x900 | rail | 24 | 60 | 475.2 | 0 to 928.8, 60 to 900 | 464, 808 | header center, labels |
| 1280x800 | rail | 24 | 60 | 422.4 | 0 to 821.6, 60 to 800 | 411, 708 | header center, labels |
| 1100 (x800) | rail | 24 | 60 | 363 | 0 to 701, 60 to 800 | 351, 708 | header center, labels |
| 1024x768 | rail | 20 | 60 | 320 | 0 to 672, 60 to 768 | 336, 680 | header center, 44 px icons |
| 900 (x700) | rail | 20 | 60 | 320 | 0 to 548, 60 to 700 | 274, 612 | header center, 44 px icons |
| 768x1024 | sheet (portrait) | 20 | 60 | sheet 461 tall | 0 to 768, 100 to 563 | 384, 485 | floating row under the bar, 40 px |
| 844x390 | rail (short, not phone) | 20 | 52 | 300 | 0 to 512, 52 to 390 | 256, 302 | header center, 44 px icons |
| 390x844 | sheet (phone) | 16 | 52 | sheet 380 tall | 0 to 390, 92 to 464 | 195, 386 | floating row under the bar, 40 px |
| 320x568 | sheet (phone) | 16 | 52 | sheet 211 tall | 0 to 320, 92 to 357 | 160, 279 | floating row under the bar, 40 px |

Notes on the table:

- The width rule has two steps: 363 to 320 px at 1100 (edge also drops 24 to 20) and 320 to 300 px at 900 (`geometry.ts:117, 123`).
- 844x390 (an iPhone in landscape) is not a "phone" by this code: it is wider than 600 and short, so it gets a 300 px side rail and the view tabs stay in the header as icons (`layout.css:213-228`). The "phone held sideways" branch (`tight`) only applies at 600 px wide or less, for example 568x320.
- At 390x844 and 320x568 the stage is narrower than 430 px, so the playback bar goes compact (Inspect, Mount and Stow move to More, `geometry.ts:84-85, 156`, `layout.css:448-471`).
- 1024x1366 (a large tablet in portrait) is a sheet, because portrait windows up to 1024 wide are (`geometry.ts:127`).

### 1.3 Closing and switching sides

- **Close.** The toggle sits before More, or at the start of the bar when the panel is on the left (`Toolbar.svelte:285-297, 309, 425`); the sheet's handle and the tab row also drag it shut (`Experience.svelte:889-902, 1477-1486`). Closing slides the rail into its edge for 1.5x Bronze's duration while `slideStage` interpolates the stage, feet, sheet and playback bar (`Experience.svelte:745-748, 799-834`, `geometry.ts:217-236`); the stage takes the space only after the slide ends (`state.svelte.ts:18-19, 86`). Closed, the stage spans the window, the feet move to the window center and, under a sheet, drop to above the bar at the bottom (390x844: feet from y 386 to about 760). Preview's lineup is re-planned for the new width (`WorldStage.svelte:479-486, 1368-1374`), so figures can be added or removed.
- **Open state is not saved.** `previewPanelOpen` is in-memory (`state.svelte.ts:15`). Live views get their own `livePanelOpen`; entering a live view on touch with a sheet or short layout closes the panel when "auto-hide" is on (`Experience.svelte:903-913`, `state.svelte.ts:71-81`).
- **Side.** `panelSettings.side` (`left` or `right`) and `autoHide` persist in `localStorage['pixeldoll.studioPanel']` (`panelSettings.svelte.ts:5-16`). Left reserves the left strip (`geometry.ts:153`), flips the slot rail to the outer edge (`layout.css:497-507`) and mirrors the reading gradient (`layout.css:44-50`). A side switch stops any slide and jumps (`Experience.svelte:863-870`). Sheets ignore the side (`Experience.svelte:721, 1010`).

### 1.4 What the panel holds in each view

- **Same panel in every view.** The tab row is Wardrobe, Colors, Outfits, Moves, States (`Experience.svelte:279-285`); `PhonePanel` picks the content by `ui.tab` only, with no reference to the view mode (`PhonePanel.svelte:143-168`).
- **Differences in the live views (Top-down, Side-scroller).** Moves and States stay in place but are `aria-disabled` with a toast explaining that movement picks the move (`Experience.svelte:1488-1511`); an open Moves or States tab falls back to Wardrobe (`Experience.svelte:914, 940-943`), and Preview's tab and scroll return on the way back (`Experience.svelte:915-922`). Activity dots on those tabs move to More (`Experience.svelte:220-227`). Visibility may differ (auto-hide above).
- **Floating on the stage, Preview.** The playback bar under the feet: Play, move picker, a button per facing (or one cycling button below 300 px), Inspect, Mount, Stow, problems (`Experience.svelte:1257-1468`). Zoom controls top right of the stage when zoomed (`Experience.svelte:1252-1256`, `layout.css:1221-1231`). Stage notes sit just above the bar (`WorldStage.svelte:2249-2253`).
- **Floating on the stage, live views.** No playback bar (`Experience.svelte:1257`). `GameControls` (touch cluster or mouse bar: attack, jump, sprint, mount, stow) at the lower right (`WorldStage.svelte:2273-2300`), a joystick view (`WorldStage.svelte:2264-2272`), notes at the lower left beside the controls or stacked above them when narrow (`geometry.ts:280-307`, `WorldStage.svelte:2304-2308`). The actor stands at the stage's vertical middle, lowered for tall gear or a jump, instead of on Preview's feet line (`geometry.ts:246-278`, `WorldStage.svelte:1389-1419`). The layout still reserves the playback height (Experience never passes `showPlayback = false`, `Experience.svelte:288-290`, `state.svelte.ts:87`), but the live views place the actor themselves.

## 2. Characters screen facts

Characters is `screen: 'characters'` in the same `layout()` call. It has no Studio panel, but it is not panel-less:

- **Beside a rail (not a sheet):** the cast library is an `aside` with the same box as the Studio rail: `--rail` wide, `edge` from the right, from `railTop` down to one edge margin above the bottom (`layout.css:477-490, 1463-1465`). It holds an optional search, the character rows, and a full-width primary **Customize {name}** button, 52 px tall, at its bottom (`Experience.svelte:1127-1234`, `layout.css:1443-1452`). At 1440x900 that is 475 px wide, exactly the Studio panel's width (visible in `current/benchmark-characters-1440x900-dark.png`). It never moves to the left: `panel-left` is applied on Studio only (`Experience.svelte:1010`), and the stage reservation ignores the side setting off Studio (`geometry.ts:152-153`). It cannot close.
- **Over a sheet layout (phones, portrait tablets):** no sheet surface. The list floats on the world from `max(0.6 h, below the name caption)` to the bottom edge, inset by `edge` (`Experience.svelte:390-395`, `layout.css:1466-1476`).
- **Hero:** the selected character in a cast carousel with neighbors, feet at `h - edge - 100` (1440x900: y 776, versus Preview's 808) or `0.6 h - 86` on a sheet layout (390x844: y 420), whole-number scale with fill 0.6, name caption under the feet in 30 px Georgia (24 px on phones) (`geometry.ts:166-171, 196`, `Experience.svelte:1085-1120`, `layout.css:1273-1292`).
- **Top bar:** PixelDoll identity, Audio, **Add character…**, Full screen, More; no view tabs (`Toolbar.svelte:328-345, 346, 372-374`). On phones Add character is icon-only (`layout.css:270-275`).
- **Entering New character:** Add character opens a menu: Create from scratch, From file, From PixelLab, From cloud sync (`NewCharacterButton.svelte:61-100`). Create from scratch sets `ui.sheet = 'create'`, a full-window `<dialog>` that covers the top bar and paints its own world and reading gradient (`layout.css:1674-1688`; audit section 2). Its bar copies the scene bar's top and row through `--scene-header-top` and `--scene-header-row` (`Experience.svelte:496-503`, `layout.css:1689-1701`). Pending creations show as rows with progress in the cast list (`Experience.svelte:1142-1189`).

## 3. Round 1 against the Studio shell

| Property | Studio (code) | Round 1 (final.css / final.js) | Adopting Studio's rule outright |
| --- | --- | --- | --- |
| Panel width | 480 / 475 / 422 / 363 / 320 / 320 / 300 at 1920 / 1440 / 1280 / 1100 / 1024 / 900 / 844 | `clamp(340px, 24vw, 420px)` (`final.css:6`): 420 / 346 / 340 / 340 / 340 / 340; 45vw = 380 at 844x390 (`final.css:1198`) | At 1440 the panel grows by 130 px and the stage shrinks from about 1062 to 929 px. Below 1100 it shrinks to 320 (20 px narrower than round 1's floor). |
| Panel side | left or right, saved (`panelSettings.svelte.ts`) | right only (`final.css:307`) | Creation would mirror for left-handed setups; the hero center moves to the right half. |
| Closable | yes, toggle, drag, auto-hide in live views | no | The paid action lives in the panel, so closing would hide it (section 5). |
| Panel top / bottom | top `railTop` 72 (56 short); bottom 0, lists run to the window edge | top 72 (`final.css:306`), 56 short (`final.css:1207`); bottom one margin (24) because of the pinned footer | Top already matches. The bottom must keep a margin for a pinned button, as the Characters list already does (`layout.css:1463-1465`). |
| Edge margin | 32 / 24 / 20 / 16 | 24 desktop, 16 phone and short (`final.css:5, 1123, 1195`) | Minor: 1920 gets 32, 900 to 1099 gets 20. |
| Sheet rule | phone, or not short and (w <= 760 or portrait up to 1024) | `max-width: 899.98px and min-height: 540.02px` (`final.css:1121`) | 880x700 changes from sheet to rail; 1024x1366 changes from rail to sheet. |
| Sheet height | 461 / 380 / 211 at 768x1024 / 390x844 / 320x568 | `min(max(300px, 50dvh), 100dvh - 220px)` (`final.css:1139`): 512 / 422 / 300 | Every sheet gets shorter. At 320x568, 211 px minus handle (20), tabs (44) and a pinned footer (about 90) leaves roughly 55 px for content: the Describe field does not fit. Round 1 at 300 px already showed only the field (`shots/final-character-start-320x568-dark.png`). |
| Short landscape | side rail 300 at 844x390, header icons for view tabs | panel 45vw = 380 (`final.css:1198`) | The panel loses 80 px; four tab labels at 300 px are tight but the Studio row already shrinks text under 370 px (`layout.css:572-577`). |
| Top bar | Back, name menu with facts, view tabs centered over the stage, Undo, Redo, Audio, Share, Export, Full screen, panel toggle, More | Back, title with "for Adventurer", Audio, Full screen, More (`final.css:38-83`) | Creation has no views, undo history or export; the center slot would be empty. |
| Hero feet | Preview: 14 px above the playback bar (1440x900: y 808). Characters: 100 px above the bottom margin (y 776) | `min(0.8 vh, bottom - plate - ring - 14)` (`final.js:922`): y 720 at 1440x900 | Feet move 88 px lower and the nameplate loses the room under them, unless the playback strip's 54 px is kept and used for it. |
| Hero scale | `actorScale` into `heroRoom` (fill 0.75, 31% of stage width each side), whole device pixels, lineup width-dependent | largest whole k with the 128 px body fitting and the cell at most 60% of stage height (`final.js:912-932`) | Studio's rule has no "largest body" reserve, so the character silhouette would rescale when Size changes unless creation keeps round 1's fixed 128 px reserve. |
| Hero center | stage center | `right / 2`, where `right` is the panel's left edge minus 8 (`final.js:907, 933`) | Same idea; Studio's stage is narrower. |
| Figures | Preview lineup; count depends on stage width | 1 figure (character), front and back on desktop, front only below 900 (`final.js:947-955`) | Fine if creation decides its own count rather than using `planLineup`. |
| Tab styling | equal-width tabs (`flex: 1 1 0`), 15 px, shrink to `clamp(11px, 3.8cqi, 15px)` under 370 px, activity dots (`layout.css:549-593`) | `flex: 1 1 auto`, 16 px, wrapping labels, a 6 px changed dot (`final.css:318-358`) | Equal-width tabs read as one control and survive translation better; the changed dot already exists as the activity dot. |
| Primary action | none in the Studio panel; Characters ends its list with a full-width primary button | pinned footer: note plus full-width primary (`final.css:1064-1101`) | Characters is the precedent; Studio Preview's panel has no footer. |
| Panel surface | desktop: flat on the scene with a reading gradient driven by `--panel-progress`; sheet: Bronze sheet surface (`layout.css:41-53, 508-523`) | own `.f-read` gradient (`final.css:27-35`); sheet surface on phones | Use the Studio's gradient and sheet as they are. |

**Opinion on width.** 475 px at 1440 helps a creation panel more than it hurts. Tiles at `minmax(88px, 1fr)` go from 3 to 5 per row, which is what Game view's five direction presets and the 8 move templates want; four tabs get about 119 px each, which survives German and Korean labels. The description field at 475 px is about 55 characters per line at 16 px, still readable. The real cost is the stage: 929 px instead of about 1062 for two figures plus floor marks, which the Customize capture shows is enough. I would adopt the Studio width and drop the 24vw column.

## 4. Round 1 against the discovery problem

### 4.1 What a first-time user sees at first paint

From the 1440x900 captures and the spec:

- **New character** (`final-character-start-1440x900-dark.png`). Describe is selected with an empty field, idea chips, Add reference image. Body, Game view and Advanced are plain tab labels with no value or marker. The nameplate shows "Name your character" and the summary "64 px · 8 directions · Low top-down". Eight facing marks stand on the floor (three hollow). The footer says "Describe your character first" over a disabled "Create character · ~2 gens". Signals that the other sections matter: only the summary line, which is not interactive and not labeled as a choice, and the floor marks, which are not labeled until Game view is open (spec, Tab 3). The "hard to change later" notice lives at the bottom of Game view (spec, Tab 3), so a user who never opens it never sees it. Typing one line enables the action: everything else is skipped silently.
- **New item** (`final-item-start-1440x900-dark.png`). Describe selected; the slot is already shown three ways (brackets and "Head" tags on both figures, "Head" in the summary, "Make head item" on the button). Looks and Advanced are plain labels. Missed by pressing at once: Looks (a single look, no color hint) and Advanced.
- **New move** (`final-move-start-1440x900-dark.png`). The Move tab is the choice itself: eight tiles with Idle preselected, the template described in words, "Has Walk and Cross punch". The summary shows "Loops · 8 frames · from Standing", which names Timing's and Start from's values. The action is enabled at first paint. Missed: start pose, frame count, model.
- **New state** (`final-state-start-1440x900-dark.png`). One tab, Pose, with the source tiles, frame strip and both choice tiles (Keep, free; Edit, paid) visible. Change and Advanced appear only after Edit is chosen. Nothing is hidden that matters for the default.

### 4.2 What is hard to change later, verified in code

- **Directions.** After creation, the Directions sheet only keeps, removes or mirrors views: its compass offers `availableDirectionViews(original)`, which is the original views and their mirror partners (`lib/rig/directions.ts:250-256`, `DirectionsSheet.svelte:211-221`, "Choose which directions to keep for {name}", `locales/en.json:508`). There is no path to draw a new direction on an existing character. A user who creates "Side-scroller 2" cannot later get north and south without a new character.
- **Camera.** I found no screen that changes it. It is saved and used by pose registration (`locales/en.json:2583-2584`).
- **Body size and appearance.** No resize screen exists; the only route is "Make copy with new look…", a paid edit that saves a new character with Standing views only (`locales/en.json:3339, 3353`).
- **Frame size.** Not hard to change: Adjust frame "is free and redraws nothing" (`locales/en.json:3818`). The audit's "re-registers" note (audit section 2) overstates this. Round 1 rightly kept Frame in Advanced.
- **Model, seed, outline, detail.** Apply at creation only (audit section 2).
- **Items.** The standing design is redrawn only as a new paid item; the category can move later through "Move item to…", but the fit was computed for the slot; color is free to change later in Colors (audit section 3).
- **Moves.** Frame count locks model choices for kept frames (`MoveSheet.svelte:2224-2233`, per the audit); the motion and start pose need a paid redraw; loop is free later (audit section 6).
- **States.** A free copy is cheap to redo; a paid edit is a new paid state (audit section 7).

### 4.3 Severity per flow

| Flow | Severity | Why |
| --- | --- | --- |
| New character | **High** | Three of four sections (Body, Game view, Advanced) are skippable, and Game view's choices are permanent: directions cannot be added, camera cannot be changed, body size needs a paid copy. The warning that says so sits inside the tab the user skipped. |
| New move | Medium | The main choice is visible and preselected. Start pose and frame count are permanent per move but are named in the summary; a mistake costs one paid redraw, not the character. |
| New item | Low to medium | The slot, the most consequential choice, is shown on the body, the nameplate and the button. Looks and color are either free later or a cheap redo. |
| New state | Low | One tab; the free default is honest and the paid branch is a visible tile. |

**Opinion.** The owner's complaint is really about New character. A shared answer should be proportional: make Game view impossible to miss on New character (its values as tappable chips on the summary line, and the hard-to-change line beside the paid action), and use the same mechanism more quietly elsewhere. Forcing equal discovery weight on New state would add friction where nothing is at risk.

## 5. Can creation reuse the Studio panel outright?

### 5.1 What would host it

- `Screen` is `'characters' | 'studio'` (`geometry.ts:6`, `state.svelte.ts:13`), and Experience branches on it (`Experience.svelte:1036-1518`). A third screen, or a `creation` slot that replaces the Studio's toolbar center, panel content and playback bar (the round 1 architecture critique's proposal, `critique-architecture.md` 5.4), fits this structure. The `aside#customization-rail` with its tab row, sheet handle, swipe and slide (`Experience.svelte:1469-1517`) can host any tab set; `PhonePanel` is the only content switch (`PhonePanel.svelte:143-168`).
- `layout()` already accepts `showPlayback` (`geometry.ts:106, 110-114, 132`), unused today, and a closed or left panel. So the geometry needs no new region for a panel-plus-stage creation screen.
- Characters' cast library proves the "panel that ends in one primary button" variant on the same box (`layout.css:1443-1465`).

### 5.2 What conflicts

1. **The paid action versus a closable panel.** In Studio closing the panel loses nothing essential. In creation the panel holds the task and the paid button. Either the toggle is hidden in creation (one inconsistency) or the action leaves the panel.
2. **The playback bar's slot.** Creation has no playback. If it passes `showPlayback = false`, the feet drop to `h - edge - 14` (1440x900: 862 instead of 808) and there is no room for a nameplate. If it keeps the reserved strip, the hero stands exactly where Preview put it.
3. **View tabs.** They are Studio's only header-center content (`Toolbar.svelte:346-370`) and on sheets they reserve a 40 px floating row in the stage (`geometry.ts:129`). Creation has no views; dropping the row changes `stage.t` and `heroFloor`, which moves the hero 40 px on phones relative to Customize.
4. **Panel side and close settings** are global and Studio-named (`pixeldoll.studioPanel`). Creation inherits the side for free; auto-hide in live views does not apply.
5. **Sheet height.** Studio's 45% cap and its hero floor are tuned for a 2x hero above a playback bar. At 320x568 the sheet is 211 px, too short for tabs, a description field and a pinned footer. At 390x844 it is 380 px (round 1 used 422).
6. **`panelOnly`.** On very short sheets the panel takes the whole screen and the stage goes inert (`geometry.ts:148`). For creation that is acceptable as a fallback, but then the hero is not visible at all.
7. **Characters has no side setting and no closable panel**, and on phones its list is not a sheet. New character starts from Characters, so "same place" there means Characters' rule (feet 100 px above the margin), not Preview's.
8. **The lineup.** Preview's figure count follows stage width (`WorldStage.svelte:1372-1374`); creation wants a fixed count (one silhouette, or front and back).

### 5.3 The hero-never-moves rule

Today the Studio hero moves when the panel opens or closes, when the side changes, and when the window crosses a width step; Preview can also add or drop lineup figures as the stage widens. So "never moves" can only be promised within a creation session and between screens at a fixed window size. **Opinion:** restate it as "nothing a user picks moves or rescales the hero; only the window and the panel do". To keep it across Customize to New item, creation should use Studio's stage box and feet line exactly, keeping the 54 px playback strip and putting the nameplate and summary in that strip. To keep it across Characters to New character, either creation uses Characters' feet rule for that flow, or Characters adopts Preview's feet line (a visible change to Characters).

### 5.4 Where full consistency is not achievable, and the nearest honest alternative

- **Phone portrait, smallest heights.** A creation sheet at Studio's 211 px at 320x568 does not work. Nearest: the same sheet rule but creation computes `heroFloor` without the view-tab row and without the playback bar, which gives 256 px at 320x568; and the pinned button moves out of the sheet into the strip above it (the playback bar's place), so the sheet holds only tabs and content. At 390x844 the 45% cap binds and the sheet stays 380 px whatever creation does.
- **Closable panel.** **Opinion:** keep the toggle in creation, but put the paid action and its estimate in the playback strip under the hero (where Preview has its bar) instead of in the panel. Closing the panel then leaves a working "Create character · ~2 gens" under the feet, and the panel is truly the same panel as Studio's. This also solves the 320x568 problem above. The cost: the action is no longer beside the inputs on desktop, a distance of about half the window at 1440.
- **Characters list.** It cannot become a tabbed panel without changing what Characters is. Nearest: honor the side setting on Characters too, so the box, side and width match everywhere; keep it a list with its Customize button.
- **844x390 and similar.** Studio gives a 300 px rail; round 1 gave 380. **Opinion:** accept 300; four tabs fit with the existing container query, and the stage keeps 512 px for the hero.
- **Width steps at 1100 and 900.** Not a creation problem, but a shared rule will make the jump visible in more screens. Smoothing it is a Studio change the owner has to accept.

## 6. Open questions for the lead designer

1. Does the paid action stay pinned in the panel (and creation hides the panel toggle), or move to the playback strip under the hero so the panel can close and the 320x568 sheet works?
2. Does creation keep Preview's feet line and 54 px playback strip (hero identical to Customize) and put the nameplate there, accepting that New character then differs from Characters by 32 px at 1440x900, or should Characters adopt Preview's feet line?
3. Should Characters honor the panel side setting, so "same side everywhere" includes it?
4. On sheet layouts, does creation keep the 40 px view-tab row (empty or reused for something, such as the section tabs or summary chips) so the hero does not jump 40 px between Customize and New item?
5. Should the shared rule smooth the 1100 and 900 px width steps (363 to 320, 320 to 300), which is a Studio-visible change?
6. Is a fixed figure count in creation (one, or front and back) acceptable even though Preview's lineup count varies with width?
7. Is discovery weight meant to be equal across flows, or proportional (strong on New character's Game view, light on New state), given the different risk in section 4.3?
8. Given that directions cannot be added after creation and camera cannot be changed at all, should New character state that in words at the paid action ("Directions and camera are final"), not only inside Game view?
