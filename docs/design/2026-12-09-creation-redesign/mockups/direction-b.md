# Direction B: Guided path

## Idea

Each flow is two or three named steps along the top of a full-screen stage, like a game's character creator: every step shows its current answer, opens in any order and starts on a good default. The paid button and its estimate sit on every step, so a returning developer types one line and presses it without visiting the other steps.

## First paint (1440x900, besides back and top-bar tools)

| Flow | Visible | Tab stops | Controls |
|---|---|---|---|
| Character | 9 | 7 | 3 steps, rename, description, Ideas, Reference, More options, Create |
| Item | 8 | 6 | 3 steps, description, Ideas, Reference, More options, Make |
| Move | 13 | 11 | 3 steps, More options, 8 templates, Generate |
| State | 9 | 7 | 2 steps, rename, 3 poses, frame stepper (2), Create state |

## Where things live

- **Character:** Look (description; More options: outline, detail, seed, exact prompt, Enhance, copy), Body (kind, build, skin), Game view (5 real presets, camera, size; More options: model, frame size, 3x3 facing grid cycling drawn, mirrored, off).
- **Item:** Where (region tiles, or click the hero), What (description; More options: fit, model, name, plan, import), Looks (count, 12 real swatches).
- **Move:** Move (templates), Start (pose, frame), Timing. More options: model, more templates, end frame, pipeline, import.
- **State:** Pose, then an optional Change (More options: model). Without a change it is free, and the action says so.

## Stage

The hero stands large on the floor ring and answers the step: a muted silhouette at true relative size, the direction ring with drawn, mirrored and off markers, a slot frame with a live label, dashed frames for extra looks, the start pose, the frozen state frame. Progress keeps the hero with phases and arriving frames; the result lines up every drawn direction with honest check notices.

## Phones

The tray becomes a bottom sheet and the track collapses to "‹ Game view · Top-down 8 · 64 px ›" with dots; the label lists all steps with values. The hero stays visible above. In landscape the tray is a right panel.

## Borrowed from

FFXIV's named step track, Lost Ark's large live preview, Diablo IV's ready-made starting choices.

## Notes

- Estimates are illustrative, not real prices.
- No "Name and create" step: the name is on the nameplate, the action on every step.
- Beyond the kit: bottom reading gradient, body glyphs, compact step indicator.

## Three weakest points

1. **New move breaks the budget.** Eight template tiles make 13 visible targets, a row of equal-weight options.
2. **The track crowds the bar from 768 to 1100 px.** The title hides and values truncate, so long translations lose the answers the track exists to show.
3. **More options replaces the tray.** Advanced panels like the facing grid are cramped and hide the main choices, so tuning means switching back and forth.
