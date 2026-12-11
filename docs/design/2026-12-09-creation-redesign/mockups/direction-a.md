# Direction A: Command bar

## Idea

The hero stands alone on the stage, and everything you can set lives in one docked bar: a description line, a row of value chips and the paid action with its estimate. Each chip opens one small picker of tiles, swatches or steppers, and the stage answers every choice live.

## First-paint controls (besides the top bar)

| Flow | Count | Controls |
| --- | --- | --- |
| Character | 8 | Name, Ideas, description, Top-down 8, 64 px, Traits, Advanced, Create · ~2 gens |
| Item | 7 | Ideas, description, Head, 1 look, Any color, Advanced, Make · ~8 gens |
| Move | 6 | Idle token, description, From Standing, Loops · 8 frames, Advanced, Generate · ~12 gens |
| State | 6 | Name, Edit this pose, From Walk, previous and next frame, Create state (free) |

## Where things live

- Description: the bar's first line. On New move it starts with a template token, like a slash command; editing the text turns it into Custom.
- Reference image: in Ideas ("Start from an image"), or paste or drop anywhere. It then shows as a pill on the line and replaces the silhouette.
- Facets: chips showing their values. Advanced is always last and shows its model.
- State: free by default. "Edit this pose (Paid)" adds Instructions, pose ideas and an Advanced chip, and the action becomes "Generate state · ~4 gens".
- A blocked action says why beside it.

## How the stage reacts

- Game view: facing dots on the floor ring, solid for drawn and dashed for mirrored, labeled while the picker is open.
- Size: the silhouette scales, with the 64 px Adventurer copy beside it for comparison.
- Item slot: a dashed bracket marks the slot on the body, also on hover.
- Start from and Source: the hero plays that exact pose or frame.
- An open picker moves the hero to the largest free area at an integer scale.
- After sending, arrivals fill in around the hero; the result plays the base body in its facings.

## Phones

The bar becomes the bottom of the screen. Chips scroll sideways with an edge fade, and the action spans the width below them. Pickers rise as a full-width panel above the bar, capped so the hero stays visible. Short landscape keeps one compact row; tablet portrait gives the action its own row.

## Borrowed from games

- The Sims 4, Create a Sim: the character stays center stage and every pick changes it at once.
- Mario Kart 8, kart customization: one strip of part slots, each opening a row of visual tiles, with the result shown live.

## Kit

Unchanged. Chips, stepper, token, reference pill, picker placement and silhouette are local to the direction-a files.

## Weak points

1. New character has 8 first-paint controls, one over the target. Cutting one means hiding Traits or the editable name.
2. The reference image hides inside Ideas; people who arrive with an image may miss it unless they paste or drop.
3. Opening a picker shifts the hero sideways on desktop and shrinks it on phones, and long localized chip labels will push chips into the scroll.
