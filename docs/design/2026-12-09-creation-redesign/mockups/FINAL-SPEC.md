# Final design spec: the creation stage

The lead designer's convergence of directions A, B and C after both critiques ([experience](../critique-experience.md), [architecture](../critique-architecture.md)). Build it as `final.html`, `final.css`, `final.js` on the kit, following every rule in [BRIEF.md](BRIEF.md) unless this spec says otherwise.

## The idea

Creation is a mode of the world the user is already standing in. The hero stays exactly where Characters and Customize put it, and never moves or rescales while choosing. The panel beside it, where Customize keeps Wardrobe, holds one thing at a time: first the one thing to do, then, behind at most four tabs, the choices that have good defaults. The subject's nameplate under its feet says what is being made and summarizes the choices that are hard to change. One pinned action names the result and its price.

It takes C's composition, B's content and wording, and A's restraint.

## Layout (all four flows)

### Desktop and tablet landscape (900 px wide or more)

- **World:** full window, as in the kit.
- **Top bar:** Back, then the title in Georgia ("New character", "New item", "New move", "New state"), with a muted second line naming the owner on item, move and state ("for Adventurer"). At the end: audio, full screen, More (icon buttons, 44 px). No close X; Back leaves.
- **Stage:** everything left of the panel. The hero stands on the floor ring, horizontally centered in the stage, feet on the floor at about 80 percent of the window height, drawn at the largest integer scale that fits about 60 percent of the stage height. New character shows one figure. New item, New move and New state show the front figure on the ring and the back figure beside it, the way Customize's Preview shows facings. **Nothing a user does while choosing moves or rescales the hero.** Reactions are drawn on the floor and around the figures.
- **Nameplate:** centered under the front figure: the name in Georgia (30 px), then one muted summary line. On New character and New state the name is editable in place (a quiet pencil; placeholder name in muted color until typed). The summary line lists the committed values, separated by middle dots, and updates live.
- **Panel:** the right column, `clamp(340px, 24vw, 420px)` wide, from 12 px under the top bar to one margin above the bottom, flat on the scene (no card, border or shadow), over the kit's reading gradient from the right so text stays readable. Top to bottom:
  1. **Tabs:** one row of Bronze underline tabs, like Customize's Wardrobe / Colors / Outfits / Moves row. At most four. The first is the primary and is selected at first paint. A tab whose facet differs from its default shows a small bronze dot. One roving tab stop, arrow keys move.
  2. **Tab content:** scrolls inside itself when it must. Only tiles, swatches, segments, steppers and switches, plus the one description field. No native selects, no label-over-input stacks. Each secondary tab starts with a one-line value header: the facet's current value in plain words on the right of its title.
  3. **Action footer, pinned, never scrolls:** a one-line note (the blocker, or the time and what is not included, or "Free. Nothing is sent to PixelLab."), then one full-width primary button that names the result and carries the estimate. It is disabled with the blocker note until valid. Enter in the description never pays; Ctrl or Cmd+Enter presses the action (expose it as the button's title, not as a line of text).

### Phones and portrait tablets (under 900 px wide, taller than 540 px)

- The panel becomes Customize's bottom sheet: about 50 percent of the height (at least 300 px, and never so tall that less than 220 px of stage remains), rounded top corners, a decorative handle. The same tab row is its first row, the content scrolls inside, the action footer is pinned at its bottom.
- The stage is everything above the sheet. Only the front figure shows. The hero keeps one integer scale (at least 2x) whatever tab is open. The nameplate sits under it; the summary line may wrap to two lines.
- Side margins 16 px. Description text 16 px.

### Short landscape (540 px tall or less)

- The panel stays on the right at about 45 percent of the width with the tab row on top (labels may drop to icons with accessible names if four labels do not fit), content scrolling, footer pinned. The hero takes the left side at 2x or more; the nameplate shows only the name.

## Content per flow

Tab names are final. Use these exact labels.

### New character

- **Hero:** the kit mannequin silhouette at the chosen body size (true relative scale: 48, 64, 96 and 128 visibly differ), on the floor ring, with a facing mark on the ring for every chosen direction: filled for drawn, hollow for mirrored. With a reference image attached, the image stands on the ring instead (mock it with the demo base body) and a small "Reference" tag sits beside it.
- **Nameplate:** placeholder "Name your character" (muted, editable; blank becomes "Character"; pressing the action with a blank name derives one from the description, for example "Freckled elf ranger"). Summary: "64 px · 8 directions · Low top-down", plus chosen traits ("· Elf · Slender").
- **Tab 1, Describe (primary):** the description field (4 lines, autofocus on desktop, placeholder "A freckled elf with a kind face", a quiet Enhance and Copy inside its lower edge), then one row of idea chips: Friendly, Freckled, Scarred, and "Surprise me" (dice icon; writes a whole description locally, free), then a quiet "Add reference image" row (drop or paste anywhere also works). Nothing else.
- **Tab 2, Body:** Kind, Build, Proportions, Skin and Base clothing as stacked rows of tiles and swatches in one scrolling panel. Each row has its name and a "Not set" default tile first. Skin is a row of six round swatches. Base clothing is a two-segment control. Each pick adds its word to the nameplate summary.
- **Tab 3, Game view:** first a row "Match a character" with a tile per existing character (mock: Adventurer) that copies its directions, camera and size. Then Directions as five tiles, each drawing its own facings (Top-down 8, Top-down 4, Diagonal 4, Side-scroller 2, Unique 8) with "5 drawn, 3 mirrored" style captions. Then Camera as three tiles with small diagrams. Then Size as four tiles (48, 64, 96, 128 px) with a "Custom" stepper. One neutral notice at the bottom: "Directions, camera and size are hard to change later. Changing them on a finished character costs gens." While this tab is open the facing marks on the floor gain their letter labels (N, NE, ...) and a thin frame box shows the frame around the silhouette, with the Adventurer drawn small beside the stage edge of the ring as "Adventurer, 64 px" for scale. Outside this tab the labels, box and scale figure are hidden; the marks stay.
- **Tab 4, Advanced:** AI model as priced tiles (V3 ~2 gens, Pro, Pro Flash, Standard), Frame (Auto segment and a stepper), the per-facing compass with mirror toggles, Facing angle (only for side views), Outline, Detail, Seed (a small number field with a "Random" default), and "Exact prompt" as a row that expands the full prompt text with Copy.
- **Action:** "Create character · ~2 gens". Blocker: "Describe your character first".
- **Progress (after the action):** the tab row is replaced by a heading "Drawing Freckled elf ranger" and the panel shows the steps Draw and Save with the current one marked, a slot for each chosen direction that fills as its standing frame arrives (mock with the base body; slots for directions not yet drawn stay empty outlines), and the note "About 2 min. Keeps running if you leave. Characters shows its progress." The footer button becomes the outline button "Back to Characters". On the stage the silhouette stays with a slow pulse (none under reduced motion) and arrived facings stand on their floor marks at the hero's scale.
- **Result:** the character stands on the ring, animated (walk), at the same scale; the nameplate shows its name. The panel shows "Ready", one tile per direction, quality notes as plain lines ("Every direction passed the alignment and consistency checks."), and the footer "Open character" (primary) with a quiet "Discard" above it.

### New item

Entered from a Wardrobe slot, so the slot is known.

- **Hero:** the dressed Adventurer, front and back, with corner brackets and a small tag marking the slot on both figures ("Head").
- **Nameplate:** "Head item" in Georgia until the description gives it a name ("Iron helm"), summary "for Adventurer · Head · 1 look".
- **Tab 1, Describe:** the description field (placeholder by slot, for example "A dented iron helm with cheek guards"), idea chips by slot (Iron helm, Wizard hat, Flower crown), "Add reference image".
- **Tab 2, Slot:** the slots as icon tiles in a grid (Head, Hair, Face, Body, Hands, Legs, Feet, Back, Main hand, Off hand, plus a custom "Belt"). Picking one moves the brackets on the figures. A one-line note says what is worn there now ("Adventurer wears Steel helmet here. The new item joins the slot; you choose what to wear.").
- **Tab 3, Looks:** "How many looks?" as tiles: "1 look" (make it now), "2 looks" (+1 gens, pick one), "3 looks", "4 looks". Then "Color hint" as "Any" plus 12 round swatches.
- **Tab 4, Advanced:** Fit method (two tiles: Direct edit, Skeleton fit), AI model as priced tiles (Automatic, Pro Flash, Pro), Name (field prefilled from the description), a plain plan summary line, and "Import items" as a row that opens the import page.
- **Action:** "Make head item · ~3 gens" (the slot name follows the Slot tab), note "About 7 min. You can keep working." Blocker: "Describe the item first".
- **Progress:** the user is free at once. The brackets on the figures gain a progress ring and "Making Iron helm"; the panel shows the Head slot the way Wardrobe does, with the new generating tile (progress ring, percentage, name) beside the existing Steel helmet and Wizard hat tiles, the note "It keeps going in the Wardrobe. Review it when it is done.", and the footer buttons "Make another" (outline) and "Back to Wardrobe" (primary).
- **Demo gate (`?demo=1`):** the panel shows one notice, "Items are drawn for your own character.", with "Create your character" (primary) and "Copy the demo body" (outline). No tabs.

### New move

- **Hero:** the dressed Adventurer, front and back, standing in the start pose (paused).
- **Nameplate:** the move's name ("Idle"), summary "for Adventurer · Loops · 8 frames · from Standing".
- **Tab 1, Move (primary):** "Which move?" as a grid of tiles with Lucide icons, only moves the character lacks: Idle, Run, Jump, Slash, Hurt, Death, Cast, and a last tile "Describe" (your own motion). One roving radio group. Under the grid, the chosen template in words ("Breathing gently in place, weight shifting slightly.") and the hint "Describe body motion only. Weapons and props come from items." Picking "Describe" swaps that text for the description field (900 characters). A muted line lists what the character already has ("Has Walk and Cross punch").
- **Tab 2, Start from:** tiles for Standing and each existing move with real thumbnails, then a frame strip for the chosen move; the hero freezes on the chosen frame.
- **Tab 3, Timing:** Loop as a switch with "Repeats by default in exports.", Frames as a stepper (default from the template) with a "Default (8 frames)" reset.
- **Tab 4, Advanced:** AI model as priced tiles (Skeleton V3, V3, Pixminimax), "More templates" as a row that opens a longer tile list, Start and end frames, and "Import moves".
- **Action:** "Generate Idle · ~4 gens" (name follows the pick), note "About 4 min · No items included". The default path is one press.
- **Progress:** heading "Generating Idle", steps, a slot per direction, "Keeps running if you leave. Moves shows its progress.", footer "Back to Moves" (outline).

### New state

- **Hero:** the dressed Adventurer frozen on the source frame, front and back.
- **Nameplate:** the state's name, editable, suggested ("Walk pose"), summary "for Adventurer · from Walk, frame 4".
- **Tab 1, Pose (primary):** "Which pose?" as tiles for Standing and each move with real thumbnails, then a frame strip with previous and next buttons; the hero follows. Then two large choice tiles: "Keep this pose" (Free. A copy of the frame you see.) selected by default, and "Edit this pose" (Paid. Describe what to change.).
- **Tab 2, Change:** shown only when "Edit this pose" is chosen: the description field ("Instructions"), pose ideas (Arms crossed, Hands on hips, Crouch, Sit, Kneel, Wave, Riding), "Add reference image".
- **Tab 3, Advanced:** shown only when editing: AI model as priced tiles (Pro, Pro Flash, Pixen).
- **Action:** "Create state" with the note "Free. Nothing is sent to PixelLab. Equipment isn't copied." When editing: "Generate state · ~2 gens" with the blocker "Describe the change first" until there are instructions.
- **Progress:** a free copy confirms at once on the nameplate ("Saved to States") with the footer "Back to States"; a paid edit shows the progress panel like a move.

## States and parameters

`?flow=character|item|move|state`, `?state=start|facet|ready|progress|result` (`result` for character only), `?tab=<n>` to open a tab directly, `?theme=light`, `?chrome=0`, `?demo=1` (item). `facet` opens the most important secondary tab: Game view, Slot, Start from, and for state the Edit choice with the Change tab. `ready` has a typed description and an enabled action. All states are also reachable by interaction.

## Quality bar

- The hero's position and scale are identical across every tab and state of a flow at a given window size. Verify by measuring its bounding box.
- The action footer is always fully visible and reachable at 1440x900, 1280x800, 1024x768, 768x1024, 390x844, 844x390 and 320x568. Tab content scrolls instead.
- With every visible label 40 percent longer (test by appending text in the console), tabs do not overlap or clip, tiles wrap their labels to two lines, and the action button wraps rather than truncates.
- Tiles are at least 88 px wide; every press target is at least 44 px (swatches 44 px on touch widths).
- Tile groups are radio groups with one roving tab stop. Tab order: Back, name, tabs, tab content, action. Focus is visible everywhere.
- Estimates in the mock are illustrative but must be consistent between states of a flow.
- Dark and light both read well; text on the world always sits on the reading gradient.
