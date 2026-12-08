# Touch cluster: grouping Mount and Stow, challenged

Research sub-agent review of the owner's idea to split the Play/Preview touch cluster into combat actions (Jump,
Sprint) around Attack and one "group" button for the state toggles (Mount, Stow). Read-only; geometry checked with a
script that reuses the `actionArc`/`actionBox` math (CSS px at scale 1, angles as in config.ts, 320x240 fit height
132 px as measured in walkthrough/r4). Game layouts are from public guides and screenshots, not measured.

## Verdict

**Do not merge Mount and Stow into one button.** The owner's taxonomy is right, but the arc already encodes it: it runs
Jump, Sprint, Mount, Stow, most used first from the top, so the state toggles already sit together at the arc's end.
What is missing is a visible grouping and Sprint's weight, not a new control. Recommended (E below): keep one arc and
one direct-tap button per action, make Sprint the same 56 px as Jump, and mark Mount and Stow as a pair visually.

Ranking: **E > A > C (diagonal slot only) > D > B.**

## Facts that decide it

- **Stow is rare and self-correcting.** Attack draws the stowed item by itself (r4 taps: Attack "drew the stowed sword"),
  so Stow is a set-and-forget toggle. Mount is less rare and needs the ground in Play (`toggleMount`).
- **Both are persistent states.** Each shows `aria-pressed` today, so ridden and stowed are readable at a glance. A
  single face can show one state well, not two.
- **Keyboard and mouse are 1:1.** F mounts, R stows, and the desktop bar has one button each with shortcut tooltips. A
  touch-only group breaks that parity and the shared vocabulary in help and tooltips.
- **Height is the binding constraint.** The cluster already scales to 0.742 at 320x240 (Jump's top meets the view tabs).
  Anything above Jump grows the box height and shrinks every control there.

## What games and guidelines do

- **Mobile action games** (Wild Rift, Diablo Immortal, Brawl Stars, Genshin): one big primary, 3 to 4 secondaries on a
  ring, rare utilities smaller at the ring's ends or moved away entirely (Wild Rift puts recall and shop outside the
  ring). Each persistent toggle that the player must read (auto-run, walk/run in Genshin) is its own visible button.
- **Overloaded buttons exist but are for one verb family**: Call of Duty Mobile's stance button taps to crouch and
  (in older builds) held to go prone, and later added an option to show a separate prone button because players asked
  for it. PUBG/New State expose peek as a choice between swipe and separate buttons, off by default. The pattern
  shows up as an expert option, not a casual default.
- **Apple HIG, game controls**: adapt which controls show to the player's context (Stow already appears only with a held
  item), put frequent actions by the thumbs and less used ones at the top, and merge mechanics that need multiple
  presses into one control. Merging two unrelated toggles is not what that last point means.
- **Hidden gestures**: long press and swipe on a button have low discoverability; many users never try holding an
  element without a hint (NN/g on 3D Touch confusion, GhostUI "hidden interactions", Aalborg gesture study). Material's
  speed dial (tap to expand 3 to 6 actions) is visible but adds a tap and is considered out of vogue.
- **Marking menus** (Kurtenbach): press-and-hold reveal for novices, flick for experts; flicks are about 3.5 times
  faster than the menu, but the payoff needs many items and repeated use. Two rare toggles get neither.
- **Accessibility**: WCAG 2.5.1 needs a single-pointer, non-path alternative for any swipe; 2.5.7 says that alternative
  cannot be a drag. Game Accessibility Guidelines and Xbox XAG 107: avoid required holds, prefer toggles. VoiceOver and
  TalkBack activate a button with a double tap and cannot perform a directional swipe on it; iOS Switch Control and
  Android Switch Access scan focusable buttons and cannot swipe. Every hidden branch needs its own focusable control.

## Options

Geometry: angles on the arc as in config.ts (gap 14 from Attack's rim), neighbor rim gaps, box, and the 320x240 scale
with the smallest button there. Today's 40 px floor already fails at 320x240 (36 px).

| Option | Layout | Gaps | Box | 320x240 |
| --- | --- | --- | --- | --- |
| A today | Jump 56@73.4, Sprint 48@116.6, Mount 48@158.3, Stow 48@199.9 | 18.8 / 18.8 / 18.8 | 168.4 x 177.9 | 0.742, 35.6 px |
| E (recommended) | Jump 56@73.4, Sprint **56**@117.1, Mount 48@159.3, Stow 48@199.9 | 16.9 / 17.2 / 17.2 | 168.4 x 177.9 | 0.742, 35.6 px |
| B/C above Jump | Jump 56@73.4, Sprint 56@196.6, group 48 above Jump | n/a | 177.9 x 239.9 | **0.550, 26.4 px** |
| B/C diagonal | Jump 56@73.4, group 48@135, Sprint 56@196.6 | 46.4 / 46.4 | 177.9 x 177.9 | 0.742, 35.6 px |
| D top row | Jump, Sprint as B; Mount and Stow 44 in a row above | n/a | 177.9 x 235.9 | **0.560, 24.6 px** |

### A. Today's arc

Direct tap, each state visible, 1:1 with F/R and the desktop bar, screen reader and switch friendly, Stow's slot stays
empty without a held item so nothing moves. Weakness: the combat/state split is only implied by order, and Sprint
(used far more than Mount or Stow) is the same size as them.

### B. Split with a hold-swipe group button

- **Discoverability**: worst. Casual users tap, get Mount, and never find Stow. Needs a tutorial hint.
- **Mistaps and speed**: a hold delay (about 300 to 500 ms) plus a flick is slower than one tap, and a swipe next to the
  Attack stick (itself a drag control) invites "I meant to attack" errors and cross-talk between the two.
- **Accessibility**: fails 2.5.1 for Stow unless a non-swipe path exists; screen readers and switch access cannot reach
  Stow. Adding that path means building C anyway.
- **State**: one face for two states; at 36 px two pips are barely readable.
- **Parity**: no keyboard or mouse analog; desktop keeps two buttons.
- **Stow absent**: collapses to plain Mount, which is fine, but then the button behaves differently per outfit.
- **Space**: above Jump it drops 320x240 to 0.55 scale (Attack 62 px, buttons 26 px). Not viable there.

### C. Split with a tap-to-expand mini flyout

Visible and accessible if built as a menu button (`aria-expanded`, two `menuitemcheckbox` children, focusable). Costs:
two taps for each rare action, a modal "open" state over a live game (does Attack close it? does a jump?), the flyout
must open left or up and covers stage or Jump, and the face still has to summarize two states. When Stow is absent it
must become a plain Mount toggle (a one-item menu is wrong), so the control changes kind with the outfit. Only viable in
the diagonal slot; above Jump it has B's space problem.

### D. Two small toggles in a top row

Honest and accessible, but the row above Jump costs height: 0.56 scale at 320x240 and about 58 px more on landscape
phones. It also puts the rarest actions at the arc's far top, which HIG reserves for menus, and leaves a hole at the
bottom left. Fine on tablets only, and a per-size layout breaks the one-geometry rule in actionArc.ts.

### E. One arc, Sprint promoted, state pair marked (recommended)

- Same slots and order as today; Sprint grows to 56 so the two combat buttons read as one weight class next to Attack.
  Mount moves 1 degree, Stow keeps 199.9 (bottom-aligned with Attack). Box and 320x240 scale unchanged.
- Gaps shrink from 18.8 to 16.9 to 17.2 px (12.5 to 12.8 px at 320x240). Still above the 10.6 px that round 3 left.
- Mark Mount and Stow as a pair without a new interaction: a quiet shared backplate (an arc-shaped tray behind both, or
  a thin divider between Sprint and Mount), and the tray shrinks to Mount alone when Stow is absent; Stow's slot stays
  empty as today so nothing jumps. Shape and color of the tray belong in bronze-ui, not local CSS.
- Everything else stays: one tap each, `aria-pressed` on both, F and R, the desktop bar.

## Prototype and test before deciding

1. **E with and without the tray**, Sprint 56 vs 52, at 390x844, 844x390, 568x320 with a bottom safe area, 320x240 and
   820x1180, dark and light. Check the tray reads as grouping, not as a disabled area, and that Stow's empty slot looks
   intentional.
2. **Mistap check** on a real phone: rapid Jump then Sprint, and Sprint then Mount, one-handed. Count wrong toggles at
   gaps 17 (E) vs 18.8 (A).
3. **First-use test** with 5 or so casual users who have not seen the app: "ride the mount", "put the sword away",
   "take it out again". If anyone fails with E, that is the evidence for a label or hint, not for a hidden gesture.
4. **Only if the owner still wants a group**: prototype C in the diagonal slot (group 48@135) against E, and time
   "stow, then attack, then ride" plus errors. Skip B entirely unless C wins and experts ask for a flick shortcut.
5. **Screen reader and switch pass**: VoiceOver, TalkBack and Switch Control reach and toggle both, and announce state.
6. Optional: whether Stow also belongs on the Main hand slot in the Wardrobe, since it is item state. Not needed for
   this decision.

## Sources

- [Apple HIG: Game controls](https://developer.apple.com/design/human-interface-guidelines/game-controls)
- [W3C: Understanding 2.5.1 Pointer Gestures](https://www.w3.org/WAI/WCAG22/Understanding/pointer-gestures)
- [W3C: Understanding 2.5.7 Dragging Movements](https://www.w3.org/WAI/WCAG22/Understanding/dragging.html)
- [Xbox Accessibility Guideline 107: Input](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/107)
- [Game Accessibility Guidelines](https://gameaccessibilityguidelines.com/intermediate/)
- [NN/g: 3D Touch](https://www.nngroup.com/articles/3d-touch/)
- [GhostUI: hidden interactions in mobile UI](https://arxiv.org/html/2601.19258)
- [Aalborg: A deeper look into gestures on touch interfaces](https://vbn.aau.dk/ws/portalfiles/portal/313255981/_But_Wait_Theres_More_A_Deeper_Look_into_Gestures_on_Touch_Interfaces_conference_3_.pdf)
- [Kurtenbach: User learning and performance with marking menus](https://research.autodesk.com/publications/user-learning-and-performance-with-marking-menus)
- [Longer delays in rehearsal-based interfaces increase expert use](https://uwspace.uwaterloo.ca/handle/10012/14854?show=full)
- [MUI: Speed dial](https://mui.com/material-ui/react-speed-dial.md)
- [Activision: Getting a grip on the Call of Duty Mobile controls](https://blog.activision.com/call-of-duty/2019-10/Getting-a-Grip-on-the-Call-of-Duty-Mobile-Controls)
- [Show the separate prone button in CoD Mobile](https://www.itechguides.com/show-the-separate-prone-button-in-cod-mobile/)
- [PUBG: New State settings guide (peek swipe or buttons)](https://gameplay.tips/guides/pubg-new-state-game-settings-guide.html)
- [Genshin Impact mobile controls](https://www.touchtapplay.com/genshin-impact-mobile-controls-and-settings/)
- Prior studies in this folder: touch-layout-opus.md, touch-layout-deepseek.md, touch-layout-aligned-challenge.md
