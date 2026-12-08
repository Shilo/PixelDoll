# Round 4 aligned arc walkthrough

Captured on `npm run dev` with the T3 Code preview (fresh incognito origin with its storage cleared first, Developer
mode, no PixelLab key or calls), bundled demo wearing the Steel longsword, Top-down. Touch controls were switched on by a
synthetic touch `pointerdown` on the stage, as a real touch does. Taps were synthetic touch pointer events dispatched to
`document.elementFromPoint` at each button's center, so a tap counts only when nothing covers that point. Screenshots are
at device pixel ratio 1.

Geometry (config.ts `MOTION.actions`): gap 14, Jump 56 at 73.4°, Sprint 48 at 116.63°, Mount 48 at 158.26°, Stow 48 at
199.9°. Boxes are `[left, top, width]` in CSS px (buttons are round, so height equals width). "Right Δ" is Jump's right
edge minus Attack's; "bottom Δ" is Stow's bottom edge minus Attack's. Gaps are rim to rim, Jump–Sprint, Sprint–Mount,
Mount–Stow.

| File                             | Shows                                                | Measured boxes                                                                                                                                                                                                                            | Right Δ / bottom Δ | Gaps                  |
| -------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | --------------------- |
| 01-390x844-dark.png              | Phone portrait, panel open                           | Cluster [205.63, 274.09, 168.38 × 177.91]; Attack [262, 340, 112]; Jump [318, 274.09, 56]; Sprint [251.88, 287.98, 48]; Mount [206.69, 337.19, 48]; Stow [205.63, 404, 48]                                                                | 0 / 0              | 18.81 / 18.81 / 18.82 |
| 02-390x844-light.png             | Same, light theme                                    | Identical to 01                                                                                                                                                                                                                           | 0 / 0              | 18.81 / 18.81 / 18.82 |
| 03-844x390-dark.png              | Phone landscape, panel beside                        | Cluster [323.63, 200.09, 168.38 × 177.91]; Attack [380, 266, 112]; Jump [436, 200.09, 56]; Sprint [369.88, 213.98, 48]; Mount [324.69, 263.19, 48]; Stow [323.63, 330, 48]                                                                | 0 / 0              | 18.81 / 18.81 / 18.82 |
| 04-320x240-dark.png              | Smallest stage, panel closed, cluster scaled (0.742) | Cluster [179.08, 96, 124.92 × 132]; Attack [220.91, 144.91, 83.09]; Jump [262.45, 96.02, 41.55]; Sprint [213.39, 106.31, 35.61]; Mount [179.88, 142.83, 35.61]; Stow [179.08, 192.39, 35.61]. Jump's top meets the view tabs' bottom (96) | 0 / 0              | 13.96 / 13.96 / 13.96 |
| 05-820x1180-light.png            | Tablet portrait, light                               | Cluster [631.63, 459.09, 168.38 × 177.91]; Attack [688, 525, 112]; Jump [744, 459.09, 56]; Sprint [677.88, 472.98, 48]; Mount [632.69, 522.19, 48]; Stow [631.63, 589, 48]                                                                | 0 / 0              | 18.81 / 18.81 / 18.82 |
| 06-390x844-dark-no-held-item.png | Main hand emptied: no Stow, its slot stays empty     | Same cluster box as 01 (168.38 × 177.91); Attack, Jump, Sprint, Mount identical to 01                                                                                                                                                     | 0 / n/a            | 18.81 / 18.81         |

The box is 5.2 px narrower than Round 3 (173.6 × 178.2) and 0.3 px shorter; the notes' reserved width
(`TOUCH_CLUSTER_WIDTH`) is now 168.

## Taps

- 390×844: Attack played cross-punch cells 0 to 3 (and drew the stowed sword), Jump rose to 0.35, Sprint, Mount and
  Stow each toggled `aria-pressed`. The view stayed Top-down and the panel tab stayed Wardrobe after every tap.
- 320×240: Attack (cells 0 to 5), Jump (0.31), Sprint, Mount and Stow each fired; view and panel tab unchanged. In the
  scripted Attack, Jump, Sprint, Mount run, Mount was refused when it came within about 3 s of the Jump: `toggleMount`
  in WorldStage.svelte mounts only when `actions.grounded`, and the background preview tab steps the scene slowly. Tapped
  on its own, and right after Sprint, Mount fired every time. The hit test landed on Mount in every case, so this is the
  by-design floor rule, not the layout.
