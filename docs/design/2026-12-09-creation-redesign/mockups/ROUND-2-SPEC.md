# Round 2 spec: one shell, one panel

2026-12-10. The lead designer's answer to the owner's round 1 feedback ([handoff](../HANDOFF-round-2.md)), after the round 2 research ([game creators](../research-round-2-game-creators.md), [apps and shells](../research-round-2-apps-and-shell.md)) and the [review of round 1 and the Studio shell](../review-round-2.md). Build it as `round-2.html` on the kit. Round 1's [FINAL-SPEC.md](FINAL-SPEC.md) and [BRIEF.md](BRIEF.md) still apply wherever this spec is silent (content of each control, wording, honesty rules, accessibility bar).

## The idea

There is one shell: the Studio's. A top bar, the stage, and one panel whose box comes from `app/src/studio/experience/geometry.ts` `layout()` and nothing else. Characters, the three Studio views and the four creation screens are all the same shell with different panel content. Moving between them changes what the panel holds, not where it is, how wide it is or where the hero stands.

Inside a creation panel nothing is hidden behind a tab. Every section is on one scrolling page, in order of consequence, and the row of names at the top is an index that jumps to a section and follows the scroll. The paid action is pinned under the page with a recap line of the choices that are hard to change later; each value in the recap opens its section.

## What changes from round 1

| Round 1 | Round 2 | Why |
| --- | --- | --- |
| Own panel column, `clamp(340px, 24vw, 420px)`, right only | The Studio panel box from `layout()`: 480 / 475 / 422 / 363 / 320 / 300 px, on the user's saved side | Owner: same width, side and behavior everywhere. Lab evidence favors a stable layout. |
| Own sheet rule and height (about 50%) | The Studio's sheet rule; creation opens it taller (523 px against the Studio's 380 px at 390x844) | Same sheet, same place. The first build used the Studio's height and left creation 96 to 164 px of content, so the height is the one thing that yields on phones. |
| Hero at 80% of the window height | The hero stands where the screen you came from put it: Preview's feet line for item, move and state; Characters' feet line for New character | Entering creation should not move the hero. |
| Four real tabs; only the first is seen | One page of stacked sections; the tab row is an index | Content in a non-default tab is routinely missed; the three permanent choices were in one. |
| Summary on the nameplate under the hero | Recap line above the paid action, each value tappable | The eye is on the action when it matters. Games that protect permanent choices repeat them at the commit. |
| "Hard to change later" notice inside Game view | The same words on the recap line | It was inside the tab people skipped. |
| Order Describe, Body, Game view, Advanced | Describe, Game view, Body, Advanced | The permanent choices come right after the one required input, so a desktop first paint shows both. |
| Nameplate with a Georgia name on all four flows, editable on the stage | Only New character keeps the nameplate (it is a character name), display only; every name is typed in a panel field | Georgia is for screen titles and character names. A field on the stage has no room on phones, where the feet sit just above the sheet. |
| The unborn hero at true scale, with room reserved for 128 px | The unborn hero fills the stage by Characters' own rule; the reference character and frame ruler show size | The default 64 px hero was small on desktop and tiny on phones. |
| Progress as a new panel in every flow | After paying you land where the result will live: Wardrobe, Moves or States with a generating tile or row and a toast. A character's result lives on its own stage, so it keeps the on-stage progress. | One rule for the same moment; "keeps running if you leave" is shown, not promised. |

Rejected for round 2, with the reason:

- **A Next button that walks the tabs.** Two competing primary buttons, extra presses on the default path, and it turns New move and New state (one press today) into steps. With stacked sections there is nothing to walk.
- **A confirmation dialog or review step before paying.** People stop reading repeated confirmations. The recap line shows the same facts with no extra press.
- **"Not visited" dots.** No creator marks an optional section that already has a default, and there is no evidence people read such dots. A dot still marks a section the user changed (that one is a fact, not a nudge).
- **The paid action in the strip under the hero**, so the panel could close. It splits the action from its inputs by half a window. Characters already pins its primary button at the bottom of the same panel box, so the panel footer is the shared rule.
- **Value chips under the prompt that open popovers.** Fiddly on touch and in a sheet, and Body has too many options for a popover.

## The shell

### Geometry: a line-for-line port

`round-2-geometry.js` is a port of `layout()`, `heroRoom()` and `heroScale()` from `geometry.ts`, unchanged, so the mockup proves the reuse. The shell calls it on every resize and publishes the result as CSS custom properties on the root, the way `Experience.svelte` does. No size, position or breakpoint of the top bar, stage, panel or sheet may come from anywhere else.

| Window | Class | Panel | Notes |
| --- | --- | --- | --- |
| 1920x1080 | rail | 480 px | edge 32 |
| 1440x900 | rail | 475 px | edge 24 |
| 1280x800 | rail | 422 px | |
| 1024x768 | rail | 320 px | edge 20 |
| 768x1024 | sheet | 461 px tall | portrait up to 1024 wide is a sheet |
| 390x844 | sheet | 380 px tall | |
| 844x390 | rail (short) | 300 px | panel starts 4 px under the bar |
| 320x568 | sheet | 211 px tall in the Studio | |

On sheet layouts a creation screen opens the same sheet taller: `min(h - headerBottom, max(studioSheet, min(round(0.62h), h - headerBottom - 200)))`. That is 523 px at 390x844, 635 px at 768x1024 and 316 px at 320x568. In the build this is a branch inside `layout()` itself, so toasts and banners that read the layout agree with it.

### Parts, the same on every screen

1. **Top bar.** Not a surface; controls sit on the scene. Start: Back (or the PixelDoll mark on Characters), then the identity block: a Georgia title and one muted caption line. Center: the view tabs, Studio only. End: screen actions, then Audio, Full screen, the panel toggle (Studio only) and More.
2. **Stage.** `layout().stage`. The hero's feet at `layout().feet`.
3. **Stage bar.** The floating bar 14 px under the feet in the playback bar's slot. Present on the Studio's Preview and on New item, New move and New state.
4. **Panel.** A side rail `rail` wide, `edge` from its window side, from `railTop` down; or the bottom sheet. Flat on the scene over the reading gradient as a rail; the Bronze sheet surface as a sheet. Inside, top to bottom: the **tab row** (44 px, equal-width underline tabs, the Studio's styling), the **content** (scrolls), and on screens with a primary action the **footer** (pinned, never scrolls).
5. **Panel side.** `?side=left` mirrors the rail, the reading gradient and the stage on every screen, Characters included (today Characters ignores the setting; round 2 proposes it honors it). Sheets ignore the side.

### What each screen puts in the shell

| Screen | Top bar identity | Center | Stage and stage bar | Tab row | Content | Footer |
| --- | --- | --- | --- | --- | --- | --- |
| Characters | PixelDoll, version | none | The selected character on Characters' feet line with its name under the feet. No bar. | none | The character list | **Customize Adventurer** |
| Studio: Preview | Adventurer, facts | view tabs | The lineup, the playback bar | Wardrobe, Colors, Outfits, Moves, States | The open tab | none |
| Studio: Top-down, Side-scroller | same | view tabs | The playable scene, its notes and action buttons. No bar. | same, Moves and States disabled | same | none |
| New character | New character | none | The unborn character on Characters' feet line with its nameplate. No bar. | Describe, Game view, Body, Advanced | The four sections | recap + **Create character** |
| New item | New item, "for Adventurer" | none | Preview's lineup with slot brackets; the playback bar | Describe, Slot, Looks, Advanced | sections | recap + **Make head item** |
| New move | New move, "for Adventurer" | none | Preview's lineup frozen on the start frame; the source bar | Motion, Start from, Timing, Advanced | sections | recap + **Generate Idle** |
| New state | New state, "for Adventurer" | none | Preview's lineup frozen on the source frame; the source bar | Pose, Change | sections | recap + **Create state** |

The Studio itself does not change, apart from Characters honoring the panel side. Creation was the odd one out.

### Where full consistency stops, said plainly

- **The panel closes only in the Studio.** There the stage is the task. On Characters and the creation screens the panel holds the task and the action, so it has no toggle. Characters already works this way.
- **Phones in portrait use the sheet, not a side panel, and creation opens it taller.** Same sheet, same place and surface on every screen with a panel. The Studio's height (380 px at 390x844) is right for browsing a wardrobe under a large hero and wrong for a form with a pinned action: the first build of this mockup measured 164 px of content there. So a creation sheet is taller (523 px at 390x844) and the hero is fitted above it at the largest whole scale that leaves 12 px over the head and 44 px under the feet for the ring and facing marks. Measured, that is Preview's own scale at 390x844 (192 px), 768x1024 (256 px) and 320x568 (128 px): the hero keeps its size and stands higher. This is the one place where the panel box differs between the Studio and creation, and entering creation there moves the hero up. The creation sheet has no handle, because it cannot close. Characters on phones keeps its list on the world (no sheet surface) as today.
- **Very short windows.** When less than 300 px remains under the top bar (a phone keyboard on a small phone, or 400 percent zoom), the creation panel fills everything under the bar and the stage is hidden. The stage bar is hidden at window heights of 600 px or less.
- **Short panels use a compact receipt.** When the panel is shorter than 420 px or the window is 600 px tall or less (844x390, 320x568, keyboard open), the footer is one text row and the button: the blocker when blocked, otherwise the recap values. The time note is not drawn there.
- **Short landscape (844x390).** A 300 px rail beside the stage on every screen.
- **Hero rule.** Restated: nothing a user picks moves or rescales the hero. Only the window size and (in the Studio) the panel toggle and side do, exactly as today.

## The creation panel

### Sections

- One scrolling page. Each section after the first starts with a sticky header (the first sits directly under its own name in the tab row, so a header there would repeat it): the section's name (14 px, weight 600, the Wardrobe's section header style), and on the right its current value in muted words ("8 directions · Low top-down · 64 px", "Not set", "Head").
- The last section, **Advanced**, is closed by default: one row with its name, a one-line summary of its values ("V3 · auto frame · random seed") and a chevron. Pressing it opens it in place. It is the only collapsed section.
- 16 px between a header and its first group, 12 px between groups, 28 px before the next section header. No cards, no boxes around sections.
- No spacer after the last section. At the end of the scroll the last section is the current one; pressing Advanced in the index scrolls to the end and moves focus to its row.
- Where the content meets the receipt it fades out over a few pixels, so a cut row reads as "more below".

### The tab row is an index

- Same place, size and look as the Studio's panel tabs: equal-width underline tabs, 15 px, bronze and weight 600 for the current one.
- Pressing an entry scrolls its section header to the top of the content (instantly under reduced motion) and moves focus to that header, so the next Tab lands inside the section. Scrolling moves the current entry. Pressing Advanced also opens it.
- A 6 px bronze dot after a label marks a section whose values differ from their defaults.
- Markup: `<nav aria-label="Sections">` with ordinary links, each in the tab order, and `aria-current="location"`; not a tablist (nothing is hidden, so there are no tab panels) and no arrow-key roving. A link's name is the section name only; "changed" is a description, so names stay stable. Every section has a heading; Describe's is visually hidden.
- It shares the Studio tab row's look on purpose, although it scrolls where the Studio's tabs switch. The experience critique argued for a different look for that reason. The lead kept one look because the panel should read as one panel on every screen, the underline that follows the scroll teaches the difference at once, and nothing is lost if someone misreads it (every section is still on the page and the recap guards the permanent choices). Recorded as a dissent.
- New state has two sections; the row shows two entries. A flow never shows a row with one entry.

### The footer is a receipt

Pinned, top to bottom:

1. **Recap line.** The values the action will commit, as quiet buttons (text with a dotted underline, 44 px target height on touch) separated by middle dots. Pressing one scrolls to its section and moves focus to that group. On New character the line starts with a small lock icon and the words "Hard to change later:" because those three are permanent (directions cannot be added, camera cannot be changed, size needs a paid copy). The other flows show their values with no warning words.
2. **Note line.** The blocker ("Describe your character first"), or the time and what is not included, or "Free. Nothing is sent to PixelLab."
3. **The primary button**, full width, naming the result and its estimate. Disabled with the blocker until valid; pressing it then moves focus to the field that blocks. Ctrl or Cmd+Enter presses it only while focus is in the description field; plain Enter never does.

The recap wraps to a second line when it must; no value is ever clipped. The note is a live region whose node stays and whose text changes.

| Flow | Recap values (each opens its section) |
| --- | --- |
| New character | lock, "Hard to change later:" **8 directions** · **Low top-down** · **64 px** (all open Game view), plus **Facings edited** (Advanced) when the drawn or mirrored facings differ from the preset |
| New item | **Head** (Slot) · **1 look** (Looks) |
| New move | **From Standing** (Start from) · **8 frames** · **Loops** (Timing) |
| New state | **Walk, frame 4** (Pose) |

The words "Hard to change later:" show on every layout except the compact receipt of short panels, where they stay in the page as visually hidden text. When the AI model is not the default, the note line names it ("Pro model · About 3 min"), because it changes the price.

## Content per flow

Controls, wording, prices and honesty rules are round 1's unless stated. Reuse the round 1 code for them.

### New character

- **Stage.** `layout(w, h, 'characters')` feet line. The silhouette is drawn by Characters' own hero rule applied to the chosen frame, so it fills the stage like every character on Characters does. Its feet never move and its drawn height stays within one whole-scale step for 48, 64, 96 and 128 px; what changes with Size is pixel density. (Round 1 reserved room for a 128 px body, which left the default 64 px hero at two thirds of the size, and tiny on phones.) Facing marks on the floor, filled for drawn and hollow for mirrored. While pointer or focus is inside the Game view section (or it is the current tab), the marks gain letters, the frame box shows with ruler ticks every 8 frame pixels, and the Adventurer stands beside the ring at the same scale as "Adventurer, 64 px", so it shrinks as the new character's size grows.
- **Nameplate.** Where Characters shows the selected character's name: Georgia 30 px, display only, muted "New character" until a name is typed or derived. On rails that are not short, a quiet caption under it repeats the three values ("64 px · 8 directions · Low top-down"), so they also sit on the subject. On sheet layouts there is no nameplate (the feet sit just above the sheet); the top bar title stays "New character".
- **Describe.** The description field (3 lines on rails, autofocus on desktop), idea chips with "Surprise me", "Add reference image" (pressed or attached, it shows "Front-facing sprite, up to 80 x 80 px. Drop or paste one anywhere."), then a one-line Name field (placeholder "From your description"). No header value.
- **Game view.** Header value: "8 directions · Low top-down · 64 px". A quiet "Match Adventurer" button at the start (it reads "Matches Adventurer" with a check when all three equal that character's; new characters default to the newest existing character's values, which the mockup shows as Top-down 8 for contrast with the demo's 4). Then Directions (five tiles drawing their facings), Camera (three tiles), Size (four tiles and Custom). One neutral notice: "Directions and camera cannot be changed after creation. A different size needs a paid copy."
- **Body.** Header value: the chosen traits or "Not set". Kind and Proportions as wrapping chips, Build as one row of five tiles, Skin, Base clothing. Open, not collapsed: the owner named Body as a section people should not miss, so it is made short (under 360 px on desktop) instead of hidden behind a row.
- **Advanced.** Closed. Summary "V3 · auto frame · random seed". Content as round 1.
- **Action.** "Create character · ~2 gens". Blocker "Describe your character first".
- **Progress.** The tab row is replaced by the heading "Drawing Freckled elf ranger"; content is round 1's steps and one slot per chosen direction; footer note "About 2 min. Keeps running if you leave." and the outline button "Back to Characters".
- **Result.** The character stands animated; content "Ready" with one tile per direction and the quality line; footer "Open character" (primary) with a quiet "Discard".

### New item

- **Stage.** Exactly Preview's stage: same lineup, same feet, same playback bar (Play, move, facings; no Inspect). Corner brackets and a "Head" tag mark the slot on each figure.
- **Describe.** Field, idea chips by slot, "Add reference image".
- **Slot.** Header value "Head". The slot grid. The note on what is worn there now.
- **Looks.** Header value "1 look". Looks tiles, Color hint swatches.
- **Advanced.** Closed. Summary "Automatic · Direct edit". Fit method, model, Name, Import items.
- **Action.** "Make head item · ~3 gens", note "About 7 min. You can keep working."
- **Progress.** The screen returns to the Studio (Preview, Wardrobe tab): the Head section shows the generating tile (ring, percent, name), the brackets on the stage carry a progress ring, and a toast reads "Making Iron helm. About 7 min." with the action "Make another".
- **Demo gate (`demo=1`).** The panel shows the round 1 notice and two buttons, no tab row.

### New move

- **Stage.** Preview's lineup, paused on the start frame. The **source bar** replaces the playback bar in the same slot: the source name ("Standing" or "Walk"), a frame stepper (previous, "Frame 3 of 8", next; hidden for Standing) and the facing buttons. It and the Start from section stay in sync.
- **Motion.** Header value: the chosen move ("Idle"). The tile grid, the template in words, "Has Walk and Cross punch". "Describe" swaps in the description field.
- **Start from.** Header value "Standing". Source tiles and the frame strip.
- **Timing.** Header value "Loops · 8 frames". Loop switch, Frames stepper.
- **Advanced.** Closed. Summary "Skeleton V3". Model, More templates, Start and end frames, Import moves.
- **Action.** "Generate Idle · ~4 gens", note "About 4 min · No items included". Enabled at first paint.
- **Progress.** The screen returns to the Studio's Moves tab with a generating row (ring and percent) and a toast "Making Idle. About 4 min." with the action "Show progress", which opens the progress panel (heading "Generating Idle", steps and direction slots, "Back to Moves"; `?state=detail`).

### New state

- **Stage.** Preview's lineup frozen on the source frame; the source bar as in New move.
- **Pose.** Header value "Walk, frame 4". A Name field (prefilled "Walk pose"), source tiles, the frame strip.
- **Change.** Header value "Keep (free)" or "Edit (paid)". The two choice tiles. Choosing Edit reveals, in place: the instructions field, pose ideas, "Add reference image", and the model tiles.
- **Action.** "Create state", note "Free. Nothing is sent to PixelLab. Equipment isn't copied." When editing: "Generate state · ~2 gens" with the blocker "Describe the change first".
- **Progress.** A free copy returns to the Studio's States tab with the new state listed and a toast "Saved to States". A paid edit returns to States with a generating row and a toast with "Show progress", like a move.

## The Studio and Characters in the mockup

They are drawn to show the shell is shared, not to redesign them. Follow the captures in `../current/studio-*.png` and `../current/characters-*.png`.

- **Characters.** The Adventurer on Characters' feet line with the Georgia name under it; the panel is the list (one row: thumbnail, "Adventurer (demo)", facts) and the pinned "Customize Adventurer". The top bar has "Add character" (opens New character directly in the mockup).
- **Preview.** Lineup (front and back from 900 px of stage, front only below), the playback bar, and the Wardrobe tab: search, Equipped strip, Head, Hair and Face sections with real fixture thumbnails, the slot rail. Colors and Outfits may be short placeholders. Moves lists Walk and Cross punch and ends with "Add a move" (opens New move). States lists one state and ends with "New state" (opens New state). The Head header's plus opens New item.
- **Top-down, Side-scroller.** One figure at the stage middle on a floor grid (top-down) or facing east on a horizon (side), the two notes at the lower left, the action button bar at the lower right, Moves and States disabled.
- **Panel toggle and side.** The toggle closes and opens the panel in the Studio with the stage re-centering; `?panel=closed` starts closed.

Back from a creation screen returns to the screen and tab it came from, without a "Discard changes?" prompt: the input is kept as a draft for this session and restored when that creation screen opens again (owner decision, 2026-12-10). Every transition changes the panel content with a 140 ms fade; the stage, bar and panel box do not move.

## States and parameters

`?screen=characters|preview|top-down|side-scroller|character|item|move|state`, `?state=start|mid|ready|progress|detail|result`, `?theme=light`, `?side=left`, `?panel=closed` (Studio), `?tab=<name>` (Studio panel tab), `?demo=1` (item), `?chrome=0`.

- `start`: first paint. `mid`: a believable mid-edit: description typed, one or two sections changed (dots on their tabs, recap updated), the page scrolled to the second section. `ready`: description typed, action enabled, page at the top. `progress` and `result` as above (`result` for character only; `detail` is the progress panel of a move or a paid state).
- Everything is also reachable by interaction, starting from Characters.

## Quality bar

- At 1440x900, 1280x800, 1024x768, 768x1024, 390x844, 844x390 and 320x568, in dark and light: the panel box (left, top, width, height) is identical on every screen that has a panel, measured, except the documented taller creation sheet on sheet layouts.
- On rail layouts the hero's bounding box is identical between Preview and New item, New move and New state, and its feet identical between Characters and New character. On sheet layouts the hero stands above the taller sheet at the same box in all four flows and is always fully visible above it. Its feet never move with any tab, section or choice; the unborn hero's drawn height stays within one whole-scale step when Size changes.
- At 1440x900 the New character first paint shows the whole Describe section, the Directions and Camera groups of Game view and the start of Size without scrolling.
- Between the index row and the receipt, creation has at least 280 px of content at 390x844 and at least 170 px at 844x390 and 320x568.
- The footer is always fully visible. Content scrolls instead.
- With every visible label 40 percent longer, the tab row does not overlap or clip, tiles wrap to two lines and the action button wraps.
- Press targets at least 44 px; tiles at least 80 px wide. Tile groups are radio groups with one roving tab stop. Tab order: Back, the index links, content, recap, action. Focus is always visible and never lands under a sticky header (`scroll-padding-top`).
- Text on the world sits on the reading gradient or the sheet surface. No em dashes anywhere. American English.
