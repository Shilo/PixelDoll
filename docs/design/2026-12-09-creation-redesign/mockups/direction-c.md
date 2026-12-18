# Direction C: Atelier rail

## Idea

Creation reuses Customize's layout: the hero stands on the floor ring, and a flat icon rail with one open panel fills Customize's right column. Each rail entry is a category labeled with its current value, Describe comes first, and opening a category changes the stage, so a choice shows on the character instead of in a form.

## First-paint controls (1440x900, top bar excluded)

- **Character:** 13 visible, 8 tab stops. Name, description, 3 ideas, Surprise me, 6 rail tabs, Create.
- **Item:** 12 visible, 7 tab stops. Name, description, 3 ideas, 6 rail tabs, Make.
- **Move:** 13 visible, 10 tab stops. 8 templates, 4 rail tabs, Generate.
- **State:** 8 visible, 6 tab stops. Name, 2 moves, frame scrubber, 3 rail tabs, Create.

The rail is a single tab stop because it uses a roving tabindex.

## Facets and Advanced

- **Facets:** each facet is a rail entry that shows its value, such as Top-down 8, 64 px, Head or Loop · 8. A dot marks a value changed from its default.
- **Advanced:** the last entry, after a separator. Its value names the model in use. It holds the model, frame, per-facing compass, seed, exact prompt, "Copy a setup", fit method and imports.
- **Paid action:** pinned at the bottom of the panel with its estimate in gens. When it is blocked, the reason sits directly above it.

## Stage reactions

- **Game view:** facings appear on the floor around the hero. Filled marks are drawn, dashed marks are mirrored.
- **Size:** the silhouette grows to true scale next to the 45 px Adventurer, inside a box the size of the frame.
- **Slot:** brackets mark the slot on the front or back figure.
- **Timing:** a strip of frames appears under the hero.
- **Start from and Pose:** scrubbing a frame moves the hero to that frame.
- **After Make:** the item panel becomes the Wardrobe with a generating tile.

## Phones

- **Phones and portrait tablets:** Customize's bottom sheet. The rail becomes a row of tabs that keep their values, and the paid action stays pinned.
- **Game view on a phone:** the name hides because the facings need that room.
- **Short landscape:** keeps the side rail but drops the values.

## Borrowings

The rail and panel come from WoW, BDO and BG3; the tiles from Customize's Wardrobe; the nameplate from Characters.

## Deviations

- The item name is on the nameplate instead of in Advanced.
- Reference is its own entry, because it changes the whole result.
- There are 12 swatches, from `SWATCHES` in dress.ts, not 14.
- "Start from a character" becomes "Copy a setup".
- The demo gate is shown with `?demo=1`.
- Diagonal frames reuse cardinal art in this mock.

## Three weakest points

1. **Control count.** Only State is under about 7 controls; the rail alone adds 3 to 6.
2. **Traits and Advanced panels.** They still scroll as sectioned lists.
3. **Rail labels.** Labels with values at 11 px are tight already. Text that grows 30 to 40% in translation breaks the desktop rail, and the phone tabs have to scroll.
