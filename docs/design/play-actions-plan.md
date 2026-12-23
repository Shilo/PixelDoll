# Play controls for characters and mounts

**Approved and built (December 2026):** Jump and Fly, flight on foot, and Attack with. **Not approved:** [directional flight](directional-flight-plan.md). Scope: Studio desktop and touch, Top-down and Side-scroller, and scripted Play.

Mounts stay linked PixelDoll characters. The rider owns the link and seat. The mount owns its outfit and animation roles. The current **carrier** flies, jumps and travels: the character on foot, or its mount once that has loaded. [Mounted playback](mounted-playback-plan.md) · [Mount seating](../architecture/mount-seating.md)

## Controls

| Control                                                                               | On foot                                               | Mounted                                                                                    |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **Jump:** Space, W or Up in Side-scroller, the touch button or the rail gesture       | Hops, from the ground or from the flight              | The mount hops the same way, and its rider keeps the riding pose                           |
| **Fly:** V or its touch button. Its name never changes; it stays pressed while flying | Always offered, unless Fly animation is **Don’t fly** | Offered when the mount has flight art or a chosen clip, Standing included                  |
| **Attack:** Q, E, right-click or the touch stick                                      | The character                                         | The rider toward the aim, or with **Attack with: Mount** the mount toward the way it faces |
| **Mount:** F                                                                          | Mounts in the air too                                 | Steps off in the air too                                                                   |

- **Flight** belongs to the current Play view. It ends on a view or character change and never touches the saved **Fly in Preview** choice. Mounting or stepping off glides to the new carrier’s height, or down when that one cannot fly, which a stage notice says. V on such a mount shows the same notice.
- **Fly animation** is one choice per character, in its Play mode settings, with a shortcut to the mount’s in Mount settings. Automatic uses flight art, then Idle, then Standing. A deleted choice, or a facing without art, falls back the same way.
- **Attack with** is one choice per rider in Mount settings, Rider by default. Mount is offered only when the mount has a chosen or named Attack. Toward a facing that Attack lacks, the mount swings with its Run or Walk, as a character on foot does. A swing keeps the clip and facing it started with, and the pair turns once it ends. The button then reads **Mount attack**.
- A mount that is loading, deleted or unreadable carries nobody, so every action stays the character’s own. Losing, changing or leaving a mount lets go of held attacks and jumps and ends the mount’s swing. Travel goes on: a held direction keeps the character walking.

## Layout

Five touch slots share the arc around the Attack stick that four had. Its width stays 168 px, so the camera leaves it the same room and frames the character as before. Jump is 46 px and the others 44 px, with 8.3 px between their rims ([config.ts](../../app/src/studio/experience/config.ts) `MOTION.actions`). A slot stays empty while its action is not offered, so nothing moves under the thumb.

## Shared step and exports

The stage and `render_play_sequence` run one step ([playStep.ts](../../app/src/studio/experience/playStep.ts)) and pick the carrier with `playCarrier`. A script can set `flying` per step. Without it, a mounted script follows the saved Preview choice, as before, and a character on foot stays down.

Exports carry only authored flight. `mount.json` writes `flyIdle` and `fly` for a mount with flight art or a chosen clip, and skips facings where the Studio hovers in Idle (`standIn`). `export.roles` never lists Fly, and Attack with is not exported.

## If the need grows

If people alternate between rider and mount attacks on the spot, try a separate Mount attack button, and test a new touch layout first: the arc has no room for a sixth slot.
