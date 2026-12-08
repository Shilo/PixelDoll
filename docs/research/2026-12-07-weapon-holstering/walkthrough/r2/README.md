# Round 2 UI walkthrough

Captured on `npm run dev` with the T3 Code preview (incognito profile, Developer mode) on a copy of the bundled demo.
The stowed look was drawn through a page-level fetch mock using the same synthetic art as the `stowed look` e2e test,
so nothing reached PixelLab and no credits were spent. "Before" shots use the round 1 code, restored temporarily.

| File                                        | Shows                                                                                                     |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| before-stowed-look-390x844-dark.png         | Round 1: one 80 px tile per facing, each opening the editor on its facing                                 |
| after-stowed-look-390x844-dark.png          | One facing strip (same component as the item preview at the top); flags under each facing                 |
| after-stowed-look-390x844-light.png         | Same, light theme                                                                                         |
| after-stowed-look-844x390-dark.png          | Same, phone landscape                                                                                     |
| after-stowed-look-editor-east-390x844.png   | Pressing East opens the Image Editor on the stowed look, focused on East (Facing picker shows East)       |
| before-touch-390x844-light.png              | Round 1: Stow (44 px) on an outer ring between Sprint and Mount                                           |
| after-touch-390x844-light.png               | Stow (48 px, Mount's size) left of Mount on its bottom line, 14 px apart like Mount and Attack            |
| before-touch-844x390-dark.png               | Round 1, phone landscape                                                                                  |
| after-touch-844x390-dark.png                | New placement, phone landscape                                                                            |
| after-reworded-stowed-look-390x844-dark.png | Round 2 fixes: reworded section (sheathed look, per-facing hidden note, Add sheathed look), no look drawn |

Measured boxes (after): 390×844 Stow x 138–186, Mount 200–248, Attack 262 (both gaps 14 px, Stow and Mount
y 752–800); 844×390 Stow 588–636, Mount 650–698, Attack 712; 820×1180 and 568×320 the same pattern. 360×780 keeps
Stow (notes stack above the cluster). 320×240 still moves Stow into More. With no held item worn, no Stow button.
