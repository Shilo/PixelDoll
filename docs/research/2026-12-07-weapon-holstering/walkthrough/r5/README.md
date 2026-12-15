# Round 5 live walkthrough: real stowed look, R on selection, attacks keep Stow

Captured 2026-12-08 on this branch's agent dev server (`vite --mode agent`, port 5299 because another session held 5199)
in the T3 Code preview at 1280 × 800, dark theme. Character: an editable copy of the bundled demo ("Adventurer copy")
wearing the Steel longsword.

PixelLab: the local API path (`PIXELLAB_SECRET_DEV`, localhost:8000) was not usable. `vite.config.ts` adds the local
origin to the CSP by replacing the literal `connect-src 'self'`, but `index.html` now starts that directive with
`ipc: http://ipc.localhost 'self'`, so the replace misses and the page would block the local API. The run fell back to
the live API with the agent key. Spend: one `edit-image-pro-flash` job (the whole "Add sheathed look"), $0.0317 of USD
credits ($19.8491 to $19.8174); the subscription's 10,000 generations were already used up, so nothing came from them.
No request was resent.

| File                                    | Shows                                                                                                                                                                                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01-price-note-no-phantom-hidden.png     | Item details before paying: the Stowed look section names no hidden Cross punch east or north (the body has no art there; the stowReach fix). Only the approximate-placement note remains.                                                              |
| 02-generated-stowed-look.png            | The generated look (south, east, north), flagged "Colors differ" and, north, "Length differs"; flags never block use. Preview already draws it on the back.                                                                                             |
| 03-selection-stowed.png                 | Character selection after leaving the Studio with Stow on: the copy shows the real stowed look (hilt over the shoulder); the demo, without a look, hides its sword.                                                                                     |
| 04-selection-R-off.png                  | R on character selection: both characters hold their swords again.                                                                                                                                                                                      |
| 05-switch-character-stow-kept.png       | R again, then the left arrow to select the demo: Stow stays on across the switch (demo sword hidden, the copy in the background still stowed).                                                                                                          |
| 06-after-reload-stowed.png              | After a full reload, Stow is still on and the copy draws its stowed look.                                                                                                                                                                               |
| 07-preview-stowed.png                   | Customize, Preview: Stow pressed, the look on the back facing north, south and east.                                                                                                                                                                    |
| 08-topdown-attack-stays-stowed.png      | Top-down, E: Cross punch south plays (`data-attack` "cross-punch south") with the sword still on the back and the hands empty; the Stow action button stays pressed.                                                                                    |
| 09-sidescroller-attack-stays-stowed.png | Side-scroller, E: the demo has no east Cross punch, so the attack is the one drawn from the walk frames (`data-attack` "walk east"); the sword stays on the back and Stow stays on.                                                                     |
| 10-export-picker.png                    | The export picker (PNG + JSON). The downloaded ZIP lists `layers/steel_longsword@stowed/` sheets for standing, walk, cross-punch, walk-attack and walk-jump; the manifest has `steel_longsword@stowed` (variantOf `steel_longsword`, role `stow_back`). |

Notes

- The export README says "Check the stowed look facing south, east, north" and "30 stowed frames need a look", matching
  the flags in 02.
- The demo itself cannot draw a look (read only); the copy can. Nothing here changed code.
