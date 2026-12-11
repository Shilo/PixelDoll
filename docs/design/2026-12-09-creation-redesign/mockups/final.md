# Final creation stage: notes

## First paint at 1440x900

Counts include Back and the stage name field, not the three screen tools.

| Flow | Visible controls | Tab stops |
| --- | --- | --- |
| Character | 13: Back, name, 4 tabs, description, 3 ideas, Surprise me, reference, Create | 7 |
| Item | 11: Back, 4 tabs, description, 3 ideas, reference, Make | 6 |
| Move | 14: Back, 4 tabs, 8 move tiles, Generate | 4 |
| State | 12: Back, name, Pose tab, 3 sources, frame strip, previous, next, keep or edit, Create | 9 |

Radio groups and toolbars are one stop each (roving tabindex).

## Decisions the spec left open

- The two figures are centered as a pair. Narrower layouts show only the front figure.
- The silhouette is the base body at true scale: a 64 px body is 45 px tall, like the Adventurer. The camera fits a 128 px body.
- The south facing arrives in the hero spot. The other facings stand on their floor marks.
- Size has a fifth tile, Custom, because four tiles of at least 88 px don't fit on one row.
- Moves are two-column row tiles.
- Enhance and Copy appear only after typing. Enhance shows "~0.05 gens".
- The item name comes from the description and shows on the nameplate. It can be edited in Advanced.
- Off desktop, the Game view scale tag is hidden because it collides with the W and SW marks. The Match card names the Adventurer instead.
- Short landscape drops the nameplate summary line.
- In four-up segments, the check moves to the corner so labels don't split mid-word.

## Not achieved

- The ring keeps a constant aspect. Camera changes the marks, not the ring.
- On small stages a 128 px body can reach into the empty middle of the top bar.

## Quality bar

- **Hero box equal across all tabs:** passes at 1440x900, 1280x800, 1024x768, 768x1024, 390x844, 844x390 and 320x568 in every flow. It is 448 px at 1440x900.
- **Footer reachable:** the action button is fully on screen on every tab, at all seven sizes, in all four flows.
- **+40% labels:** passes at 1440x900, 390x844, 844x390 and 320x568 in all four flows. Nothing clips or overflows. Tabs wrap at spaces only.
