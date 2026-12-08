# Round 3 touch layout walkthrough

Captured on `npm run dev` with the T3 Code preview (incognito profile, Developer mode, bundled demo wearing the Steel
longsword), Top-down unless noted. Touch controls were switched on by a touch `pointerdown` on the window, as the stage
does for a real touch. Each button was "tapped" with synthetic touch pointer events dispatched to
`document.elementFromPoint` at the button's center, so a tap only counts when nothing covers that point. No PixelLab
calls. Screenshots are at device pixel ratio 2.

Geometry (config.ts `MOTION.actions`): Attack 112, Jump 56 at 74°, Sprint 48 at 111°, Mount 48 at 148°, Stow 48 at
185°, all 14 px from the Attack rim. Measured at every size: cluster box 173.6 × 178.2 (was 236 × 182 with Stow, 174 ×
182 without), rim gaps Jump–Sprint 9.0, Sprint–Mount 11.7, Mount–Stow 11.6, Attack–each 14.0, cluster 16 px (20 on
tablet and landscape with the panel) from the stage's right edge and 12 px above its bottom.

Boxes are `[left, top, width, height]` in CSS px.

| File                                                | Shows                                                                                                              | Measured                                                                                                                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 00-before-390x844-dark-stow.png                     | Before: Stow off the arc, left of Mount                                                                            | Cluster [138, 270, 236, 182]; Stow [138, 372, 48]; Mount [200, 372, 48]; Attack [262, 340, 112]                                                                                                                |
| 01-after-390x844-dark-stow.png                      | After: four buttons on one arc                                                                                     | Cluster [200.4, 273.8, 173.6, 178.2]; Jump [317, 273.8, 56]; Sprint [260.3, 284.3, 48]; Mount [214.3, 322.2, 48]; Stow [200.4, 380.2, 48]; note column [16, 412, 154, 36], clear                               |
| 02-390x844-dark-stow-sprint-mount-pressed.png       | Sprint, Mount and Stow on (pressed fill), riding, "Hidden while put away" note with Take out and Add sheathed look | Same boxes; notes [16, 277, 154, 171] end 30 px left of the cluster                                                                                                                                            |
| 03-390x844-light-stow.png                           | Light theme, all off                                                                                               | Same boxes                                                                                                                                                                                                     |
| 04-390x844-light-no-held-item.png                   | Sword unequipped: Stow's slot empty, nothing moved                                                                 | Cluster and Jump/Sprint/Mount/Attack boxes identical to 03                                                                                                                                                     |
| 05-568x320-light-stow-panel-open.png                | Phone landscape with the side panel open (stage 240 wide)                                                          | Cluster [50.4, 129.8, 173.6, 178.2]; the one-line "No Idle move" note [16, 138, 200, 18] crosses Jump and Sprint (pre-existing: the old Jump box [140, 126, 56] crossed it too)                                |
| 06-568x320-light-stow-joystick-held.png             | Panel closed, Move joystick held at the lower left                                                                 | Cluster [378.4, 129.8, 173.6, 178.2]; joystick [76, 166, 128, 128]; 174 px apart, no overlap                                                                                                                   |
| 07-820x1180-light-stow.png                          | Tablet portrait                                                                                                    | Cluster [626.4, 458.8, 173.6, 178.2], 20 px from the stage's right edge; all five taps fire                                                                                                                    |
| 08-360x780-dark-stow-pressed-notes-beside.png       | Small phone, Stow on: the notes stay beside the cluster (before, Stow pushed them above it)                        | Cluster [170.4, 238.8, 173.6, 178.2]; notes [16, 198, 124, 215] end 46 px left of Stow                                                                                                                         |
| 09-844x390-dark-stow-panel-open.png                 | Phone landscape, panel open                                                                                        | Cluster [318.4, 199.8, 173.6, 178.2]; note [20, 356, 200, 18] clear; bottom 12 px above the stage bottom                                                                                                       |
| 10-320x240-dark-74deg-PROBLEM-sprint-under-tabs.png | Superseded by 14 (short-stage scaling). Tiny screen, Stow on: **problem**, see below                               | Cluster [130.4, 49.8, 173.6, 178.2] in a stage [0, 92, 320, 148]; Sprint [190.3, 60.3, 48] under the view tabs [94, 52, 132, 44]; Add sheathed look [16, 184, 122, 40] runs 8 px under Stow [130.4, 156.2, 48] |
| 11-320x240-dark-stow-off.png                        | Tiny screen, Stow off                                                                                              | Note [16, 169, 84, 55] clear of the cluster; Sprint still under the tabs                                                                                                                                       |
| 12-320x240-dark-topdown-more-menu-no-stow.png       | Live view More menu: no Stow row any more                                                                          | Rows: connect, undo, redo, share, fullscreen, settings, activity, help                                                                                                                                         |
| 13-320x240-dark-preview-compact-more-keeps-stow.png | Preview's compact playback bar still moves Stow into More                                                          | Rows include inspect, mountSettings, stow                                                                                                                                                                      |

## Taps

At 390×844, 360×780, 844×390 (Jump and Attack), 820×1180 and 320×240, every button's center hit the button itself
and its action fired: Jump raised `data-jump` to 0.35, Attack set `data-attack` to an attack, Sprint, Mount and Stow
flipped `aria-pressed`. The one miss: Sprint at 320×240, whose center lies under the Side-scroller view tab.

## 320×240 problem (superseded)

Superseded by `actionScale` (see "Short-stage scaling" below): shots 10 and 11 show the unscaled cluster.

The cluster is 178 px tall but the stage is 148 px, so the cluster reaches 42 px above the stage top into the header,
where the view tabs sit over it. At 111° Sprint's center (214, 84) is under the Side-scroller tab (bottom edge 96), so
a tap there switches views instead of sprinting; only its lowest 12 px and a 12 px sliver right of the tabs answer.
Before, Sprint at 135° had its center at (182, 106), clear of the tabs, with its top 14 px under them. The alternatives
compared on the same stage:

| Angles                                | Sprint box at 320×240 | Under the tabs                  |
| ------------------------------------- | --------------------- | ------------------------------- |
| 90 / 135 / 180, Stow in More (before) | [158, 82, 48]         | top 14 px, center clear         |
| 74 / 111 / 148 / 185 (shipped)        | [190, 60, 48]         | top 36 px, center covered       |
| 80 / 120 / 159 / 198 (Opus A)         | [177, 67, 48]         | top 29 px, center covered       |
| 90 / 127 / 164 / 201 (DeepSeek B)     | [167, 73, 48]         | top 23 px, center clear by 1 px |

No single-arc angle set keeps Sprint clear at this height, so I kept the chosen angles and left it for a decision.
Also at 320×240 with Stow on, the stowed note's Add sheathed look button (122 px) is wider than the 84 px note column
and runs 8 px under Stow, and the note stack already starts above the viewport top (pre-existing). Wrapping that button
would need a taller button and would push the notes further up, so I did not change it.

## Short-stage scaling (actionScale)

Captured on `npm run dev` (incognito profile, Developer mode, bundled demo with the Steel longsword, Top-down, panel
closed, touch controls switched on by a touch `pointerdown` on the window). Shots 14 to 17 are at device pixel ratio 1.
Boxes `[left, top, width, height]`, buttons `[left, top, diameter]`, gaps rim to rim, in CSS px.

| File                                    | Shows                                                        | Measured                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 14-320x240-dark-stow-scaled.png         | Tiny screen, Stow on, cluster scaled 0.74                    | Stage [0, 92, 320, 148]; view tabs [94, 52, 132, 44] (bottom 96); cluster [175.4, 96, 128.6, 132], bottom 12 px above the screen; Attack [221, 145, 83]; Jump [261.8, 96, 41.5]; Sprint [218.7, 104.2, 35.5], 8 px below the Side-scroller tab; Mount [185.4, 132.4, 35.5]; Stow [175.4, 174.8, 35.5]. Gaps Jump–Sprint 7.9, Sprint–Mount 8.1, Mount–Stow 8.1, Attack–each 10.4. Notes [16, 53.3, 129, 170.8], Add sheathed look [16, 184, 121.8, 40] ends 37.6 px left of Stow (was 8 px under it) |
| 15-320x240-dark-no-held-item-scaled.png | Sword unequipped: Stow's slot empty                          | Cluster [175.4, 96, 128.6, 132] and every other button identical to 14; note [16, 187.6, 129, 36.4], 30 px left of the cluster                                                                                                                                                                                                                                                                                                                                                                      |
| 16-390x844-dark-unchanged.png           | Phone portrait, all off: scale 1, identical to 01            | Cluster [200.4, 273.8, 173.6, 178.2]; Attack [262, 340, 112]; Jump [317, 273.8, 56]; Sprint [258.8, 284.9, 48]; Mount [213.9, 322.9, 48]; Stow [200.4, 380.2, 48]. Gaps 10.6 / 10.9 / 10.9, Attack–each 14.0. Notes [16, 411.6, 154, 36.4]                                                                                                                                                                                                                                                          |
| 17-568x320-light-full-size.png          | Phone landscape, light, panel closed: the smallest full size | Stage [0, 92, 568, 228]; cluster [378.4, 129.8, 173.6, 178.2] (scale 1), 34 px below the tabs; Attack [440, 196, 112]; Jump [495, 129.8, 56]; Sprint [436.8, 140.9, 48]; Mount [391.9, 178.9, 48]; Stow [378.4, 236.2, 48]. Gaps 10.6 / 10.9 / 10.9, Attack–each 14.0. Note [16, 285.8, 200.3, 18.2], 162 px left of Stow                                                                                                                                                                           |

Taps (synthetic touch `pointerdown`/`pointerup` at each button's center on `document.elementFromPoint`): at 320×240
and 390×844, Attack started `cross-punch`, Jump raised `data-jump` to 0.35, Sprint, Mount and Stow flipped
`aria-pressed`, every center hit its own button, and the pressed view tab stayed Top-down. At 320×240 every sampled
point inside every button (3 px grid) hit that button, so no part of the cluster sits under the tabs or header. Test
harness note: a synthetic pointer has no active pointer id, so `setPointerCapture` in `gameAction` throws for the held
buttons (Jump, Attack); the 320×240 run shimmed it to ignore `NotFoundError`. Real touch is unaffected.

Joystick at 320×240: the Move stick centers on the finger and is not clamped. Held at (40, 232) it is
[-24, 168, 128, 128], 71 px left of Stow; held at (150, 232) it is [86, 168, 128, 128] and is drawn across Stow and
Mount, as anywhere a thumb lands near the cluster (same at every size; the cluster still takes its own presses).

Left over, not changed (pre-existing note layout, not the cluster): at 320×240 with Stow on, the note stack
[16, 53.3, 129, 170.8] starts above the stage, so "No Idle move. Showing a still pose." is drawn over the Preview view
tab's icon (the tab still takes the tap: `elementFromPoint` at its center returns the tab).
