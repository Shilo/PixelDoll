# Critique, round 2: the experience

2026-12-10. Independent hands-on review of `mockups/round-2.html` against the owner's brief in `HANDOFF-round-2.md`. I drove the mockup with `capture.mjs` at 1440x900, 1024x768, 768x1024, 390x844, 844x390 and 320x568, dark and light, right and left, with mouse and keyboard, and read the 87 `r2-*` captures, round 1's `final-*` captures and today's app in `current/`. My captures are in `mockups/shots/critique/`. Facts are what I saw or measured; opinions are marked **Opinion**.

Before reading the rationale, my own answer to the brief was: keep a short first view that shows the one required input and the three permanent choices together, restate the permanent choices beside the paid button, keep everything else one press away with its current value visible, and share the Studio's panel box on wide windows while letting phones give creation more room. Round 2 gets most of the first two and all of the box. It pays for it on phones.

## Verdict

- **Problem 1, discovery: 3 of 5.** The recap line above the paid button is the right idea and works well on desktop, but the page behind it is 3.5 screens long at 1440x900 and the index row looks exactly like tabs that switch.
- **Problem 2, one shared panel: 4 of 5.** The panel box is measured identical across Studio and every creation screen on wide windows, but the shared phone sheet leaves creation a 96 to 164 px working window.
- **Problem 3, research and review: 3 of 5.** The research is broad and honest about weak evidence, yet the spec departs from both research documents' top recommendations without saying so.
- **Overall (Opinion):** a real step up from round 1 on desktop; not ready on phones; fix the phone sheet before anything else.

## Problem 1: discovery

### What works

- **The recap line.** At 1440x900 the footer reads "Hard to change later: 8 directions · Low top-down · 64 px" directly above "Create character · ~2 gens". It is noticeable because it sits where the eye already is, and each value is a real control: pressing "64 px" scrolled the page to Game view and moved focus to the 64 px tile (`kb-recap-size-1440.png`). This is the single best idea in round 2 and it answers the owner's "don't obviously miss it, don't force it".
- **Order of consequence.** Game view now follows Describe, so the first paint at 1440x900 shows Directions and Camera under the description (`r2-character-start-1440x900-dark.png`). A first-time user who types and presses Create has at least looked past those two groups.
- **The neutral notice in Game view** ("Directions and camera cannot be changed after creation. A different size needs a paid copy.") is plain and specific.
- **Coupling.** Picking Side-scroller 2 switched Camera to Side on its own (`s2-gameview-1440.png`). That prevents an incoherent pair.
- **Changed dots.** Dots appeared on Game view and Body only after I changed a value there. They state a fact, not a nag.
- **Move and State.** New move is enabled at first paint ("Generate Idle · ~4 gens") and New state is free by default ("Create state", "Free. Nothing is sent to PixelLab."). The section structure does not slow the one-press paths.

### What does not

- **Size is not in view at first paint on desktop.** The Size group starts at about y 760 at 1440x900, under the receipt. Only the recap names it. **Opinion:** the description field is 4 lines and the idea chips plus Name take another 110 px; with a 3-line field, Size would fit on first paint and all three permanent choices would be seen, not just recapped.
- **The page is long.** The character content is 2,236 px tall in a 639 px window at 1440x900 (measured), 2,443 px once Advanced opens. Body alone is five groups of large tiles (Kind as six 150x48 buttons, Build as five 150x88 tiles). After Advanced, the last screen is about 600 px of empty space so Advanced's header can reach the top (`s2-bottom-1440.png`). It looks broken.
- **Tabs that scroll.** The index row has the Studio tabs' exact position, size, underline and color. In the Studio, pressing Moves replaces the panel (`s3-moves-tab-1440.png`); in New character, pressing Body scrolls, and scrolling up moves the underline by itself. **Opinion:** most people will not notice the difference on desktop, because the result of a press looks the same. The confusion shows up later: a user who pressed Game view, then Body, may believe Body "replaced" Game view and never scroll back to the Size row they skipped. Same look should mean same behavior; this row behaves differently and should look different.
- **Keyboard path through the index is broken.** Arrow keys on the index move the current link and scroll at once (automatic activation). Then Tab jumps focus to the description at the top and scrolls the page back to 0 (measured scrollTop 869 to 0). A keyboard user cannot get from the index into the section they chose.
- **Advanced hides two consequential things.** Facings (which directions are drawn or mirrored) is as hard to change as Directions, and AI model changes the price threefold (V3 ~2 gens, Pro ~6 gens, `s2-advanced-tab-1440.png`). Neither appears in the recap. The button shows the price, which is honest, but the permanent part of Facings is not flagged.
- **The recap loses its words on phones.** At 390x844 it reads "lock 8 directions · Low top-down · 64 px" with no "Hard to change later". A lock icon alone does not say "permanent" to most people.

### Per flow and size class

- **New character, desktop:** good. **Tablet portrait (768x1024):** the sheet shows the index, one row of direction tiles and the receipt; workable. **Phones:** see Problem 2; the working window is too small to browse sections at all, so discovery falls entirely on the recap.
- **New item:** the recap "Head · 1 look" restates choices the user just made by pressing Head plus. **Opinion:** fine, quiet, harmless. The Looks tiles are cut by the receipt with no fade (`r2-item-mid-1440x900-dark.png`).
- **New move:** "From Standing · 8 frames · Loops" is useful. The first index entry is named "Move" on a screen titled "New move", which reads oddly.
- **New state:** two sections, no problem to solve.

### Stacked sections versus real tabs

**Opinion:** stacked sections are better than round 1's tabs for New character, because Game view is critical and NN/g's rule puts critical content outside non-default tabs. But fully expanded sections are not what either research document recommended. The apps research's first candidate was Describe open and the other sections as collapsed rows that show their values (Baymard's accordion checkout); the game research recommended keeping tabs and adding the recap. Round 2 took the recap from one and the stacking from the other, then expanded everything, which is where the length comes from. I would keep Describe and Game view open and collapse Body into a value row like Advanced.

## Problem 2: the shared shell

### Is it the same panel everywhere?

On wide windows, yes. Measured at 1440x900: the panel box is 941, 72, 475 x 828 on Preview, New item and New move, and the two hero sprites stay at 16, 367 and 464, 367 (448 px boxes) across Preview, New item and New move. Going from Head plus to New item, typing, pressing Make and landing back on the Wardrobe with a generating tile and a toast felt like one place (`s3-item-made-1440.png`). Left side mirrors everything, Characters included (`r2-character-start-1440x900-dark-left.png`). At 844x390 the panel is 300 px on every screen, the same rule as the Studio.

### Where it moves or breaks

- **The stage bar moves.** Preview's playback bar spans x 226 to 702; New item's spans 300 to 628; New move's source bar 322 to 608. The hero holds still but the bar under the feet changes width and slides. Small, but it is the one thing in the stage that jumps.
- **The top bar changes completely.** Studio shows Adventurer, view tabs, Share and Export; creation shows "New item, for Adventurer" with none of those. **Opinion:** correct, but say it in the spec as part of the shell rule, since the owner asked for "the same layout".
- **Phones in portrait.** The sheet is 380 px at 390x844, the Studio's height, and the pinned receipt takes about 150 px of it plus the 65 px index row. The content window is 164 px (measured). At 844x390 it is 137 px; at 320x568, with the exception 300 px sheet, it is 96 px. In that window the description field does not fit whole (`xs-character-320.png`), one row of slot tiles fits (`r2-item-mid-390x844-dark.png`), and Body's first group needs scrolling inside itself. The sheet handle is a decorative span: it cannot be dragged or pressed to grow. This is the main failure of round 2. The apps research itself said "Phones are where consistency should yield first" and suggested creation open the sheet higher; the spec chose identical height instead.
- **320x568.** The sheet covers the silhouette's feet and the facing marks crowd onto the ring. In the Studio at the same size, the name truncates to "A (d" and the playback bar wraps to two rows over the hero's legs (`xs-preview-320.png`).
- **Characters.** On phones the list floats on the world with no sheet, as today; on desktop it is a panel holding one row and a lot of empty space. **Opinion:** acceptable and honest; the spec says so plainly.
- **After the paid action.** Item and free State return to the Studio with a toast; Character and Move stay on a progress panel with "Back to Characters" or "Back to Moves" (`s3-move-generated-1440.png`). Two behaviors for the same moment. **Opinion:** return to where the result will live, every time.

### Is 475 px right for creation?

**Opinion:** yes at 1440x900. Five direction tiles fit in one row and the description field is comfortable. The cost is Body: three tiles per row at 150 px makes simple text choices into large boxes and doubles the section's height. Use a denser tile or segmented style for Kind and Proportions rather than a narrower panel.

### What the stage lost compared with round 1

- Round 1's editable name on the stage and the summary line under it ("64 px · 8 directions · Low top-down", `final-character-start-1440x900-dark.png`). The name is now a panel field.
- In Game view, the Adventurer reference stands over the frame box and hides the W and NW facing marks at 1440x900 (`kb-index-focus-1440.png`); at 1024x768 the frame's dashed edge runs through the sprite (`r2-character-mid-1024x768-dark.png`).
- **Gained:** a hero that fills the stage, a frame ruler, and size compared against a real character. That is better than round 1's small silhouette.

## Bugs and broken layouts

| Size | Screen | State | What is wrong | Severity | Capture |
| --- | --- | --- | --- | --- | --- |
| all | New character | start | Typing in the description moves the first character to the end: "xyz" became "yzx"; "A goblin thief" became "goblin thiefA", and the nameplate showed "Goblin thiefA". The item field types correctly. | major | `s1-typed-1440.png` |
| all | New character | any | After choosing a section in the index by keyboard, Tab sends focus to the description and scrolls the page back to the top. | major | |
| 390x844 | New character | start | Pressing "64 px" in the recap focuses the 64 px tile, but the tile stays below the 164 px window; Directions is what shows. | major | `p-recap-size-390.png` |
| 390x844, 844x390, 320x568 | all creation | any | Content window is 164, 137 and 96 px. The sheet handle cannot expand the sheet. | major | `p-body-390.png`, `l-body-844.png`, `xs-character-320.png` |
| 320x568 | New character | start | The sheet covers the silhouette's feet; facing marks overlap the ring; the description field is cut. | major | `xs-character-320.png` |
| 320x568 | Preview | start | Name truncates to "A (d"; playback bar wraps to two rows and covers the hero. | major | `xs-preview-320.png` |
| 1440x900 | New character | scrolled to end | About 600 px of empty space after the closed Advanced row. | minor | `s2-bottom-1440.png` |
| 1440, 1024 | New character | Game view | Adventurer reference covers W and NW marks; frame edge cuts through the sprite. | minor | `kb-index-focus-1440.png` |
| 1440x900 | New item, New character | mid | Content runs under the receipt with a hard cut: tile labels ("1 look") and the Kind row are sliced by the divider. | minor | `r2-item-mid-1440x900-dark.png` |
| 1440x900 light | New character | mid | Floor lines cross the receipt note and the nameplate; text sits directly on the lines. | minor | `r2-character-mid-1440x900-light.png` |
| 1440x900 dark | New character | start | A floor diagonal crosses the disabled Create button. | minor | `r2-character-start-1440x900-dark.png` |
| 1440x900 | Preview to New item, New move | transition | The stage bar changes width and position. | minor | `s3-newitem-1440.png` |
| all | Character, Move | progress | Steps ("Draw", "Save") are drawn as radio buttons and look selectable. | minor | `s1-create-pressed-1440.png` |
| all | Character, Move, Item, State | after commit | Item and free State return to the Studio; Character and Move stay on a progress panel. | minor | `s3-move-generated-1440.png` |
| phones | New character | any | Recap drops "Hard to change later"; only a lock icon remains. | minor | `r2-character-start-390x844-dark.png` |

No blockers: every flow can be completed by mouse at every size I tried.

## What round 2 lost that should come back

- **From round 1:** the summary under the nameplate on the stage. It cost nothing on desktop and kept the permanent choices on the subject, not only in the panel. Bring it back on desktop as a quiet caption; the recap stays the main signal.
- **From round 1:** a taller creation sheet on phones (round 1 used about half the height and showed a visible scrollbar, `final-character-start-390x844-dark.png`). Round 2's sheet shows no scrollbar and less room.
- **From round 1:** "Or drop or paste one anywhere" under Add reference image.
- **From today's app:** the reference image constraints ("Use a front-facing sprite. Max 80 × 80 px, 8 MB.", `current/new-character-1440x900-dark.png`). I did not find them in round 2.
- **From today's app:** the per-direction drawn or mirrored grid next to Directions. Round 2 moved it to Advanced as "Facings, Press to cycle", although it is as permanent as Directions.
- **From today's app:** the Size guide's plain numbers (Body 64 px, Frame 80 × 80 px). Round 2 shows them only on the stage frame label while Game view is current.

## The five changes I would make first

1. **Give creation a taller, draggable phone sheet.** In sheet layouts, open creation screens at the height that leaves the hero's head and feet visible above it (about 62 percent of the window at 390x844, so roughly 520 px), with the Studio's 380 px as the lower snap point and the handle draggable and pressable. Below 600 px window height and in short landscape, shrink the receipt to the primary button only, with the recap values as the button's second line ("8 directions · Low top-down · 64 px"), and hide the note line behind the button's description. Target: at least 300 px of content at 390x844 and 180 px at 844x390.
2. **Collapse Body into a value row and remove the tail spacer.** Describe and Game view stay open; Body becomes a row like Advanced ("Body  Not set  chevron") that opens in place. Use segmented controls for Kind and Proportions instead of 150 px tiles. Replace the end padding with scrolling the opened section to the top only when the page is long enough. This roughly halves the page at 1440x900.
3. **Make the index look and act like an index.** Keep it in the tab row's slot, but drop the underline style that matches the Studio's switching tabs: use smaller labels with a leading dot or number and a filled pill for the current section. Arrow keys move focus only; Enter or Space jumps and moves focus to the section heading (give headings `tabindex="-1"`). Rename New move's first entry to "Template".
4. **Show all three permanent choices on first paint and say "permanent" on every size.** Shorten the description field to 3 lines and move Name under Advanced or below the chips on one line with them, so Size is visible at 1440x900. Keep "Hard to change later:" on phones (or "Permanent:" if it must be short). Add Facings to the recap when it differs from the preset, and show the model name in the note line when it is not the default ("Pro model · ~6 gens").
5. **One rule after every paid action: return to where the result will live.** Character returns to Characters with a drawing tile and a toast; Move returns to the Moves tab with a generating row; paid State returns to States. Each toast offers "Show progress", which reopens the progress panel. This matches Item, removes the "Back to" buttons and makes "keeps running if you leave" visible instead of promised.

## Open questions for the owner

1. On phones, may creation open its sheet taller than the Studio's, as long as the side, width rule and receipt are the same? Round 2 chose identical height and it costs most of the working area.
2. Should Body be collapsed by default with its value shown, or stay open so people see the body options without a press?
3. After paying, should every flow return to where the result will live (Characters, Wardrobe, Moves, States), or should every flow stay on a progress panel?
4. Should the section index look like the Studio's tabs because they share a place, or look different because it scrolls instead of switching?
5. When a user picks a more expensive model in Advanced, should the recap above the button name it, in addition to the price on the button?
