# Play controls for characters and mounts

**Proposed, not approved.** Scope: Studio desktop and touch, Top-down and Side-scroller. [Directional flight](directional-flight-plan.md) is separate.

Mounts stay linked PixelDoll characters. The rider owns the link and seat. The mount owns its outfit and animation roles. Play already uses those roles for grounded Run and Jump, with fallbacks. The rider holds its Riding pose through the jump. Mounted attacks animate the rider at full travel speed. [Mounted playback](mounted-playback-plan.md) · [Mount seating](../architecture/mount-seating.md)

## Ship in independent slices

1. **Separate Jump and Fly on flying mounts.** Keep Space, Side-scroller W/Up, and the touch rail gesture for Jump. Jump arcs from the floor and hops above the flight baseline, as scripted Play already allows. Add V and one touch arc slot for **Fly**, with a stable label and pressed state. Keep the right-hand Attack stick, Sprint, Mount, and Stow. Fit the roughly 187×195 CSS px arc to both axes in [stage geometry](../../app/src/studio/experience/geometry.ts). Test safe areas, the open panel, and thumb reach at 320×568 and 844×390.
2. **Add flight on foot and without art.** The current carrier flies, using its own settings and art. Use one **Fly animation** row per character in Play mode and the same row as a shortcut in Mount settings. Automatic uses flight art, then Idle, then Standing. A chosen Move or State falls back the same way if deleted or unavailable for the facing. **Don’t fly** opts out. Recommended default: show Fly on foot and keep automatic mounted availability tied to detected or assigned flight art. A standing-only mount can explicitly select Standing to fly. Keep flight local to the current Play view, clear it on view or character change, and preserve the saved Preview preference. F still mounts or dismounts in flight. Preserve visible height during the change, then descend if the new carrier cannot fly.
3. **Add directional steering** as described in the [separate plan](directional-flight-plan.md). Fixed-height flight works in both views before this slice.
4. **Choose the attacker.** Keep Q/E, right-click, and the touch Attack stick. Recommend one **Attack with** setting in Mount settings, default Rider. Offer Mount when the linked character has an authored or automatically detected Attack. Use the selected actor’s own clip and outfit. Mount attacks follow mount facing. Keep mounted travel speed and seat alignment. If users need to alternate on the spot, use a separate Mount attack button and validate a new touch layout before committing to it.

Keep on-foot actions usable while a mount loads or is missing. Clear mount input on loss and both actors’ holds through `releaseKeyActions`. Check self-links, airborne mounting, blur, and view changes. Count on-foot flight as airborne. Share the Play step with MCP, preserving scripted inputs and adding a per-step `flying` override. Localize all ten locale files.

Keep Studio fallbacks out of exports. [mountExport](../../app/src/studio/experience/mountExport.ts) uses `mountCanFly` to add flight modes. [Role export](../../app/src/studio/experience/liveViews.ts) enumerates `LiveClips`. Keep the export capability based on authored coverage and explicitly keep any Studio-only role out of the export map. Verify existing mount and role exports, scripted sequences, and focused desktop and touch Play flows with stored frames.

## Decisions for approval

1. Should Mount attack have its own button or use an **Attack with** setting? Recommend the setting to fit the phone layout.
2. Should Fly show for every carrier or initially only for those with flight art or a chosen clip? Recommend every character on foot and detected or chosen art when mounted. Standing remains an explicit choice for any mount.
