# Stow walkthrough

Tested on 2026-12-07 in the real app (`npm run dev:agent`, localhost:5199) with the existing characters Scout B, Mount preview views (8 directions) and Adventurer copy. No paid generations were used: every step reused looks that already existed.

## How to use Stow

1. Open a character and pick a held item (a sword, wand or shield), then open its details with **View and edit**. The **Stowed look** section says what happens when you stow it. Until it has a look, the item is **Hidden while stowed**, and **Add stowed look** shows its price (about 6 generations).
   ![Sword details before a stowed look exists](01-sword-details-no-stowed-look.png)
   _Before a look exists: "Hidden while stowed" and the priced Add button._
2. Once drawn, the section shows one tile per facing. A facing that failed a free check is marked (for example "Loose parts"), and the section shows **Needs a look**. Flagged views still show. **Redraw** tries again for a price, **Draw missing views** appears only if a facing is missing, and **Remove** deletes the look (Undo brings it back).
   ![Stowed look tiles with flags](02-stowed-look-tiles.png)
   _Tiles for South, East and North; South is flagged "Loose parts"._
3. To touch up a facing by hand, click its tile. The image editor opens on the item's **Stowed look** layer. Save, and the checks run again for free. Undo reverts the edit.
   ![Image editor on the stowed look](03-edit-image-stowed-north.png)
   _The editor opens on "Steel sword · Stowed look", facing North._
   ![Edit saved](04-edit-image-saved.png)
   _Three test pixels painted and saved._
   ![Checks run again after saving](05-after-edit-recheck-flag.png)
   _After saving, North is now flagged "Loose parts" by the free recheck._
   ![Edit undone](06-edit-undone.png)
   _After Undo the test pixels are gone._
4. In Preview, press the **Stow** button (backpack icon) in the bottom bar, or press **R** while the stage has focus. The button shows as pressed, and held items move to the back in every facing.
   ![Stow pressed, facing north-east](07-preview-stow-on-north-east.png)
   _8-direction character facing north-east with Stow pressed._
   ![All eight facings, Stow off and on](08-8dir-stow-off-vs-on.png)
   _Top row Stow off, bottom row Stow on, all eight facings._
5. The stowed weapon sits over a cape when the character faces away (north) and under it from the side and front.
   ![Cape depth](09-cape-depth.png)
   _North: over the cape. East and South: under it._
6. Both hands stow together: a sword and a shield both go on the back.
   ![Both hands stowed](10-both-hands-stowed-scout-b.png)
   _Scout B with sword and shield stowed, South and North._
7. A held item without a stowed look disappears while stowed. A small note names it, and **Draw** takes it back out (Stow turns off).
   ![Hidden while stowed note](11-hidden-while-stowed-note.png)
   _Violet wand has no stowed look: "Hidden while stowed" with Draw._
8. In Play mode (Top-down or Side-scroller), Stow sits with the game actions. The character walks with the weapon on the back, and **Attack** (button or E) draws it again.
   ![Top-down walking stowed](12-topdown-walk-stowed.png)
   _Top-down: walking with the sword on the back._
   ![Side-scroller walking stowed](13-sidescroller-walk-stowed.png)
   _Side-scroller: walking with the sword on the back._
   ![Attack unstows](14-attack-unstows.png)
   _After Attack the sword is back in hand and Stow is off._
9. On a phone, Stow is a round button in the touch cluster. On very small screens it moves into the **More** menu.
   ![Phone portrait](15-phone-portrait-touch-stow.png)
   _390x844: Stow pressed in the touch cluster._
   ![Phone landscape](16-phone-landscape-touch-stow.png)
   _844x390: Stow pressed in the touch cluster._
   ![More menu at 320x240](17-small-screen-more-menu-stow.png)
   _320x240: Stow as a row in the More menu, shown as on._
10. Everything works in the light theme too.
    ![Light theme details](18-light-theme-details-after-reload.png)
    _Light theme: the Stowed look section, right after a reload._
    ![Light theme toggle](19-light-theme-stow-on.png)
    _Light theme: Stow pressed in Preview._
11. Stow is a viewing switch, not a setting. Reloading the page or switching characters turns it off. The drawn looks are saved.
12. On a character whose rig has no joints in some moves (Adventurer copy), the details say where the look is placed approximately, next to the Redraw price. The look still follows the body as it walks.
    ![Approximate note](20-adventurer-copy-approximate-note.png)
    _"While stowed, it shows only in Standing, Walk" and "Approximate in Walk"._
    ![Walk with the look](21-adventurer-copy-walk-stowed-s-e-n.png)
    _Walk with Stow on, facing South, East and North._
13. Export as usual. Every item with a stowed look gets its own `<item>@stowed` layer sheets in the ZIP, marked `stowed: true` in the manifest.
    ![Export picker](22-export-picker.png)
    _The export picker (PNG + JSON)._
    ![Exported stowed walk sheet](23-export-stowed-walk-sheet.png)
    _`layers/steel_longsword@stowed/walk.png` from the downloaded ZIP (3x, on a dark background)._

## Test results

| #   | Behavior                                                                                                        | Result                                    |
| --- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 1   | Details before a look: "Hidden while stowed", "Add stowed look ~6 gens"                                         | Pass                                      |
| 2   | Per-facing tiles, check flags, "Needs a look"                                                                   | Pass                                      |
| 2   | Remove, then Undo restores the look                                                                             | Pass                                      |
| 2   | Redraw is priced (~6 gens)                                                                                      | Pass (not clicked, to avoid spending)     |
| 2   | Draw missing views                                                                                              | Not tested (no facing was missing)        |
| 3   | Edit image opens on the stowed layer; save works                                                                | Pass                                      |
| 3   | Save reruns the free checks and updates flags                                                                   | Pass                                      |
| 3   | Undo reverts the edit and flags                                                                                 | Pass                                      |
| 4   | Stow button in Preview, `aria-pressed`, title "Stow (R)"                                                        | Pass                                      |
| 4   | R toggles both ways (when the stage has focus)                                                                  | Pass                                      |
| 4   | Stowed look in all 8 facings                                                                                    | Pass (NE and NW art is weak, see notes)   |
| 5   | Over the cape facing north, under it from the side and front                                                    | Pass                                      |
| 6   | Both hands stowed                                                                                               | Pass                                      |
| 7   | "Hidden while stowed" note; Draw turns Stow off and clears the note                                             | Pass                                      |
| 8   | Top-down and Side-scroller walking while stowed                                                                 | Pass                                      |
| 8   | Attack (E and button) unstows                                                                                   | Pass                                      |
| 9   | 390x844 and 844x390: touch cluster Stow toggles on pointer down                                                 | Pass (synthetic touch events)             |
| 9   | 320x240: Stow row in More shows the state, toggles and closes the menu                                          | Pass                                      |
| 10  | Light theme: details section and toggle                                                                         | Pass (pressed state is subtle, see notes) |
| 11  | Reload keeps the look and resets Stow to off                                                                    | Pass                                      |
| 11  | Switching characters resets Stow to off                                                                         | Pass                                      |
| 11  | Stow button hides when no held item is equipped                                                                 | Pass                                      |
| 12  | Approximate note by the price and in details                                                                    | Pass                                      |
| 12  | Look follows the body in Walk                                                                                   | Pass                                      |
| 13  | Export picker; ZIP has `layers/<item>@stowed/*.png`, manifest item `steel_longsword@stowed` with `stowed: true` | Pass                                      |
| 13  | Moves listed as hidden while stowed show nothing                                                                | **Fail** (bug 1)                          |

## Bugs found

### 1. A hilt fragment shows in a move where the stowed look is listed as hidden

- Steps: open Adventurer copy with Steel longsword equipped. In Preview pick **Cross punch**, face South, pause, and press Stow.
- Expected: the details say "While stowed, it shows only in Standing, Walk", and the export README says "Steel longsword: Hidden while stowed in cross-punch". So Cross punch should show no stowed sword.
- Actual: the sword leaves the hand, but a small hilt fragment stays visible behind the head in the South facing (E, N and W show nothing). The exported `layers/steel_longsword@stowed/cross-punch.png` has the same fragment in its South row (pixel bounds x 18 to 353, y 23 to 36, across all 6 frames).
- Screenshot: ![Cross punch hilt fragment](24-bug-cross-punch-hilt-fragment.png)

## Notes (not stow bugs, or minor)

- Light theme: the pressed Stow button only tints the icon, while the pressed facing button also gets a background fill, so "on" is easy to miss (screenshot 19).
- R only works while the stage has focus (`WorldStage.svelte` checks `e.target === host`). After clicking a toolbar button, R does nothing until you click the stage. This matches the other stage shortcuts.
- The 8-direction character's north-east and north-west stowed art is weak (the blade is split low on the back). Those facings are flagged, so Redraw is offered.
- Tile thumbnails in the Stowed look section are small; the stowed sword is hard to see at that size.
- The "Hidden while stowed" note is small, low-contrast text over the ground.
- The image editor lists depth variants of the same layer twice (for example "Steel sword · Stowed look"), which may confuse users.
- Unrelated to stow: the 8-direction "Steel sword" copy includes a gray mannequin, and that character's cape covers the body in E and W.
