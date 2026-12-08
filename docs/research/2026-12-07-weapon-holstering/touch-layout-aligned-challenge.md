# Touch cluster: aligned-edge proposal, challenged

Design sub-agent review of the owner's tweak to the touch action cluster (config.ts `MOTION.actions`, actionArc.ts,
GameControls.svelte). Read-only; geometry checked with a script that reuses `actionArc`/`actionBox` math. Units are CSS
px at scale 1, y down, relative to the Attack stick's center (radius 56).

## Verdict

**Adopt, keeping the 14 px radial gap.** Final angles for exactly equal neighbor rim gaps:

| Button | Size | Angle today | Angle new | Center (x, y) | Rim gap to next |
| --- | --- | --- | --- | --- | --- |
| Jump | 56 | 74 | **73.4** | 28.0, -93.9 | 18.8 |
| Sprint | 48 | 112 | **116.6** | -42.1, -84.1 | 18.9 |
| Mount | 48 | 148.5 | **158.3** | -87.3, -34.8 | 18.8 |
| Stow | 48 | 185 | **199.9** | -88.4, 32.0 | |

`gap: 14` stays. Exact solution is 73.40 / 116.63 / 158.26 / 199.90 (all three gaps 18.82); the one-decimal values above
keep the gaps within 18.76 to 18.91 and both alignments exact to 0.01 px. Avoid rounding to whole or half degrees
(73.5 / 116.5 / 158.5 / 200): gaps spread to 18.5 to 19.4 and Stow pokes 0.15 px below the stick's bottom, outside the
box `actionBox` measures.

## Coordinator's math: confirmed, one correction

- Jump right-aligned: acos(28/98) = 73.40. Confirmed.
- Stow bottom-aligned: 180 + asin(32/94) = 199.90. Confirmed.
- Equal angular steps (42.17 each) give gaps 17.2 / 19.6 / 19.6, not "about 17 to 19" evenly: the Jump pair is short
  because Jump is larger. Equalizing moves Sprint +1.06 and Mount +0.53 degrees, as stated.
- Box: 173.6 x 178.2 today, 168.4 x 177.9 new (5.3 px narrower, 0.3 px shorter). Confirmed, it does not grow.

## Challenge

**Mistaps.** Neighbor gaps go from 10.6 / 10.9 / 10.9 to 18.8, a 73 percent increase, with no growth in the box.
Sprint, Mount and Stow are toggles, so a mistap flips state silently; this is the main win and it is free.

**Right-thumb arc and the low-left Stow.** Distance from a thumb pivot near the lower right corner (assumed at
+70, +90) to each center: Jump 189 to 189, Sprint 206 to 207, Mount 205 to 201, Stow 183 to 169. Stow gets *closer*
to the pivot, not farther: it moves 6 px inward and 24 px down, into the flexed part of the sweep. Flexed reach is less
precise than mid-sweep, but Stow is the least used button and its slot is the arc's end by design (most used first from
the top). The earlier DeepSeek objection to 201 ("points at the palm, nearest the home indicator") came with a 9 / 11.7
gap layout and a Stow 1.7 px from the stage edge; here Stow's bottom equals Attack's, so neither concern is new.

**Edge and home indicator.** Stow's bottom lands on the cluster's bottom line, which `.game-touch` already keeps
`max(12px, safe-area-inset-bottom)` above the stage bottom. Attack has lived on that line since launch, so Stow adds no
new exposure to the home gesture. Worth one look in landscape with the safe area (568x320 equivalent on a notched
phone), but no geometry risk.

**Movement joystick at lower left.** The movement stick is floating and the cluster's empty corners pass presses
through. Stow now fills the box's lower-left corner, which was pass-through, but the box's left edge moves 5 px right,
so the cluster takes less stage overall. At 390 wide Stow's left edge sits about 200 px from the screen's left, well
right of a left thumb. Notes beside the cluster (`liveNoteRoom`) gain the 5 px.

**Short stages.** `actionScale` divides by box height, which Jump sets, and Jump barely moves (top -122.2 to -121.9).
At 320x240 the scale goes from 0.750 to 0.751: Sprint, Mount and Stow stay 36 px, Jump 42. The taller-looking arc does
not change the fit, because Stow's new low point is still inside the stick's own bottom.

**Should the radial gap change?** No. Read literally ("same rim gap from Attack and between neighbors"), equal radial and
neighbor gaps need gap 24 (angles 74.97 / 116.93 / 157.42 / 197.92, all gaps 24.0). That grows the box to 179 x 188,
pushes every button 10 px farther from the thumb, and drops the 320x240 scale to 0.710 (Sprint, Mount, Stow 34 px).
Gap 16 or 18 buys 1 to 2 px between neighbors for the same costs in smaller measure. The radial gap separates a drag
control from taps; an Attack drag that starts on the stick stays the stick's (not verified in code here), so the
radial gap mostly guards a press that lands just off the stick, and 14 has shown no problem there. If the
owner meant "equal among themselves" for each set (four radial gaps equal, three neighbor gaps equal), the table
above does exactly that.

**Keep today's layout?** Today's only rationale for 185 was "where the box's width allows"; the new layout is narrower,
so that constraint no longer binds. Today wins only on muscle memory (Mount moves 14 px lower, Sprint 7 px left), which
matters little in preview. The aligned edges also give the cluster a clean right edge and baseline in the screenshots
(r3/01 shows Stow floating mid-height today).

## Follow-ups if adopted

- Update the `MOTION.actions` comment in config.ts: Jump aligned to the stick's right edge, Stow to its bottom edge,
  neighbor gaps 18.8 px (it currently cites 10.6 to 10.9 and "Stow where the box's width allows").
- Any test pinning the four angles or the box width changes with them.
- Retake r3/01 (390x844) and r3/14 (320x240), plus one landscape shot with a bottom safe area.
