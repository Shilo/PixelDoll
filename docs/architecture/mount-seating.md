# Mount seating and occlusion

PixelDoll Studio previews a character riding another PixelDoll character, the bundled Griffin by default. The same placement and draw order apply in Mount settings, Preview, the live views, and character selection.

The current masking is an interim Studio preview. It handles seat adjustments and keeps separate equipment intact, with known limits in how it assigns rider pixels to each layer. Use the limits below as the starting point for future work.

## Seat position

- The mount frame supplies a ground point and a saddle point in its own pixel grid. The mount follows travel facing and plays its own gait. The rider can face an attack while seated on a mount facing elsewhere.
- The rider supplies a contact point in its displayed frame. Studio prefers the reviewed contact when it matches the art and uses the hip anchor, measured joints, or a standing-height estimate when needed. For an animated move, the contact comes from the first displayed timeline cell so the rider retains the motion of the other cells.
- **Seat position** adds a signed offset per facing the rider travels in. A character mount with fewer facings can draw one view for several of them, and each keeps its own offset. X moves right and Y moves down. **Automatic** uses `(0, 0)`. The offset translates the rider and the marker together. The mount artwork and ground point stay fixed, and the same integer placement applies to the rider’s front and back pixels.
- The seat editor previews unsaved adjustments per facing. Save applies them, Cancel discards the draft, and the settings can be edited with the rider hidden. Saved mount offsets and reviewed rider contacts have separate [manifest fields](../manifest-spec.md#rider-seat-contact).

## Rider pixels

**Hide leg** controls which visible rider pixels may go behind the mount body. **None** leaves the rider whole. **Far leg** uses the displayed frame’s joints and rig mirroring to identify the far leg. Ambiguous overlaps stay in front. North and South have no unique far leg. **Both legs** starts with the full region below the hips so wide feet and bent legs are covered. The forearm guard and visible equipment exclusions preserve pixels in that region. A Riding State keeps its authored pose whole. Missing or invalid geometry leaves the rider whole and can produce a Studio notice.

The split uses the exact cell and available outfit that Studio composed. It respects hidden slots, depth, pivots, mirrored cells, tucking, and body cuts. Leg, footwear, and underwear slots can follow the legs, including custom slots with those behavior profiles. Visible contributions from held items, capes, belts, and other slots stay in the main rider pass. If translucent leg artwork mixes with visible protected equipment, the mixed pixel stays in front. This avoids cutting an equipment silhouette simply because it crosses the leg region.

## Mount layers

Use one pixel grid per facing and gait frame. All mount images in that frame share dimensions, origin, ground, and seat coordinates. Studio composites in this order:

1. Optional mount underlay, such as a far-side leg or a platform surface.
2. Eligible rider leg pixels at the adjusted rider position.
3. Mount body art that can cover those leg pixels.
4. Remaining rider pixels, including protected equipment.
5. Optional foreground detail, such as a pommel that passes in front of the rider.

The mount body’s alpha determines coverage at each pixel. A saddle can cover the far leg where its body overlaps. A cockpit can cover both legs with its wall in the body layer. A standing platform can put its surface in the underlay so rider legs remain visible. Transparent gaps stay open. Above and beside the mount, the leg passes remain visible, even when the seat offset is far from Automatic. The seat coordinates alone cannot establish a mount’s occlusion or the rider’s anatomical fit.

## Known limits and follow-up

- **Far leg** can leave fragments of wide or overlapping legs in front of the mount when the joints cannot distinguish the parts. **Both legs** can move artwork baked into the lower base image behind the mount because that base has no part labels.
- Non-leg equipment stays in the main rider layer. A far-side sword or cape can therefore appear in front of the mount body. A garment drawn as a single torso layer stays together even when its hem covers the legs. Reviewed rider-part masks and per-part depth are candidates for improving these cases.
- The seat offset translates the rider. Straight legs stay straight, so feet can protrude below the belly or show through gaps even at Automatic. A riding pose supplies the bend, and prepared mount layers supply the occlusion.
- Studio draws character mounts only, the bundled Griffin by default. The draw order was exercised with illustrative saddle, cockpit, and platform frames, and the rider checks used stored demo art with synthetic joint measurements. Arbitrary rider anatomy and production mount artwork still need qualification. Custom mount import, automatic fit, and mount masking in game exports are separate work. Game hosts can use the exported seat and contact metadata to place their own art.

## Character mounts

A character rides another PixelDoll character (PLAN.md D36, D37). **Mount** in Mount
settings (and `set_play_role mount` for AI apps) links one character; the link is `rig.mount` (`{ character }`) and is
per rider, like the seat offsets. Without one it rides the bundled Griffin demo (`DEFAULT_MOUNT` in
`lib/rig/mount-link.ts`), which every PixelDoll has and nobody can delete; choosing the Griffin saves no link, so a saved
character never holds the default. Games that implement their own mounts can ignore `mount.json`. A character may ride itself or a character that rides it: a mount is always drawn without its own mount,
so links never nest. **No mount** (`NO_MOUNT`, `set_play_role mount "none"`) links nothing to ride: the character stays on foot while mounts show, in Mount settings (which then hides the seat, Riding pose and leg rows), the live views (no Mount button), character selection and AI app renders, and its exports leave out `mount.json` without a note. The Griffin demo is bundled with it, so it never rides a Griffin; choosing the Griffin there saves a link, and choosing No mount again saves none. A copy of the Griffin demo keeps No mount, since a copy of a griffin should not ride one either. A four-legged character rides the Griffin like everyone else.

- **Loading.** `mountLink.svelte.ts` reads the linked character, or the default Griffin, as its own Studio shows it (current outfit and colors)
  and reloads it when its saved look changes. A deleted or unreadable link hides the mount: the notice for a deleted one
  asks for another mount, and for an unreadable one to reload, since the failure may pass. Only reading the character
  itself tells the two apart: one missing from the character list may just mean the list could not be read. Exports and AI
  app renders load the mount first and draw from that one answer. The rider's own art is never blocked: while its mount
  loads, or when it cannot show, the rider stands alone.
- **The link.** It saves only over the link this tab shows, so a choice another tab made meanwhile is shown instead of
  overwritten, and tabs showing the character follow it without touching their unsaved outfit. Restoring a Library
  backup points riders at the characters restored with them, and a character riding itself keeps riding itself under a
  new ID. Saved characters are never edited, so when a mount comes back as a copy, its unchanged rider comes back as a
  copy on it too, and so do that rider's own riders; restoring the same file again adds nothing. A mount the backup could
  not restore adds no rider copy, and is unlinked when its ID holds another character here. A character ZIP
  that travels carries no link to a saved character, which would name nobody, or the wrong one, in another library; a
  link to a bundled demo stays.
- **Stow.** One Stow choice covers the pair: the mount's held items are put away with the rider's, except any item set
  to **Keep in hand**, which stays in the hand on either. While mounted the control shows when either holds something.
  The notice names held items of either that have no stowed look to show; AI apps read the mount's as `mountStowHidden`,
  by its own item IDs. The seat is measured with them in hand, so Stow never moves the rider, and `mount.json` holds for
  both.
- **Missing art.** An item the mount wears is not drawn while the mount plays a clip the item has no frames for. The notice
  names it and the move, since the mount's outfit is not on the rider's screen; scripted Play lists it per step as
  `mountHiddenItems`, by the mount's own item IDs.
- **Clips.** In Studio Play and scripted Play, the mount uses its own Idle, Walk, Run and Jump choices. Run
  falls back to faster Walk. Jump samples its authored or gait-derived clip against the jump arc and holds the
  ground pose if no Jump plays in that facing. A rider attack leaves the mount's clip, facing and clock alone.
  **Attack with** in Mount settings (`set_play_role attackWith`) lets the mount attack instead: its own Attack toward
  the way it faces, with the seat measured on its standing back and Walk's speed kept. The swing
  keeps the clip and facing it started with (`mountAttack`), and the pair turns together once it ends. The choice belongs to the rider and
  shows only for a mount with a chosen or named Attack.
  The mounted rider keeps its riding pose outside attacks. See the [state table](../design/mounted-playback-plan.md).
  Clips whose ID or name says fly, flight, hover, soar, glide, flap, airborne or wing are its
  air clips, unless they also name an attack or jump (attack, slash, punch, strike, stab, swing, kick, shoot, cast,
  thrust, jab, uppercut, headbutt, throw, fireball, leg sweep, bite, swipe, pounce, rear up, jump, leap or hop); one
  naming hovering or idling covers facings the flight clip lacks, or flies when there is no other. Other wording is
  read as it stands:
  "Wing slam" counts as flight unless its **Fly animation** says otherwise. That choice, in the character's own Play mode
  settings and on its row in its rider's Mount settings, belongs to the character, so it flies the same on foot and under
  every rider. Automatic reads the words above. Explicit ground choices may also use flight-named clips. **Don't fly** keeps
  it on the ground, where flight-named clips can then walk. Standing can be chosen like any other clip. Flight uses one
  looping clip for both hovering and travel. It flaps at its own pace up to cruising speed, then faster up to the sprint
  multiplier. A mount without a flight clip or a chosen one does not fly. On foot any character does, in its flight clip,
  else Idle, else Standing (`mountClips` `fly`). Toward a facing the flight clips have no art for, both hover in Idle or
  Standing. The mount's view marks that as `standIn`, and exports leave those facings out.
  Fly is not a Play action, so `export.roles` never carries it: exports show it in `mount.json`'s `flyIdle` and `fly`
  modes, from flight art or a chosen clip alone. A mount with air clips offers **Fly in Preview** in Mount settings, and
  the live views offer a **Fly** toggle (V or its own touch button): one press takes off and the button stays pressed until
  the next press lands, like Mount. Play starts on the ground in each view and never changes the Preview choice.
- **Seat.** The seat is the middle of the top edge a worn saddle adds to each frame, so a dressed saddle moves the rider
  with it. What the Saddle category holds is the saddle, whatever its name; else the first worn item with saddle, seat,
  howdah or pillion in its name, prompt or category (saddlebags are none). Without one it is the
  top of the back at the mount's pivot column, measured once per facing above the mount's lowest drawn row: while
  standing for the ground clips, across the flight clip in the air. The front and rear views, where the head
  hides the back, sit at most a fifth higher than the side view. Jump cells can lower the contact below that ground
  estimate when the mount tucks its legs. The rider follows the body as it bobs or flaps. Seat offsets still apply.
- **Occlusion.** A flat character has no part labels, so facings toward the viewer draw the whole mount over the rider
  (its head and chest hide the lap behind them); other facings draw the whole mount behind the rider, and Hide leg cuts the
  rider's legs as usual.
- **Flight.** Flying lifts the pair a third of the mount's standing body height off its ground point: one height for
  every facing, never the empty room in its frame. The shadow ring stays on the ground. In the live views a character on
  foot flies a third of its own height, and mounting or stepping off in the air glides between the two (`playStep.ts`
  `altitude`).
- **Facings.** The mount turns to the nearest facing it has art for. A mount whose moves lack West should mirror it
  from East in Directions, as the bundled Griffin does.
- **Export.** A full character export includes `mount.json` for its mount, the default Griffin or its linked character (`lib/export/mount-pair.ts`), except for a character set to No mount, for RPG Maker, or when an export note says the mount was left out; a single-item or single-move ZIP has none. Per facing and mode
  (`idle`, `walk`, `flyIdle`, `fly`) the mount's clip and facing, its offset from the ground point, the rider's riding
  clip, whether the mount draws over the rider (`mountInFront`), and per mount frame the rider's pivot offset. A facing with no `flyIdle` or `fly` keeps the pair on the ground there while flying: use `idle` and `walk`. Seat
  offsets are already in those numbers. A `cell` beside either clip means Studio holds that cell there instead of playing
  the clip, as for a character without a riding or idle clip. `mount` gives the mount's name and the export ID its own
  manifest carries; a bundled demo has none.
  The mount exports separately as an ordinary character; engines play the pair themselves. Leg hiding is Studio-only.
  A single-move or single-item ZIP has no `mount.json`, because it lacks the riding clips the file names. A full export
  whose mount was deleted, cannot be read or has no art to ride still downloads, with a note. A project folder keeps the
  `mount.json` it already has then, as publishing never deletes a file.

Creating a four-legged character uses PixelLab's quadruped template; see the Character form's Body choice. It dresses
through the anchor item route and rides the Griffin like everyone else. Its Wardrobe starts with Saddle, Armor, Head,
Neck, Back, Legs and Tail (`animalSlots` in `items/slots.ts`); a person's categories wait under Not shown. Saddle, Armor
and Tail are custom categories with permanent keys, so each can be renamed, moved or removed like any other. Saddle and
Tail behave like Back, drawn over it in that order, and Armor like Outerwear. A PixelLab paper doll of an animal starts
with the same set, its barding under Armor and its saddle under Saddle. Characters made before keep their categories. An unfinished one is saved with its character ID
beside the spec (`createDraftSpec` in `state.svelte.ts`), so a tab from before this body cannot finish it as a humanoid.
Such a tab does not see it at all, and its Clear finished can remove the results already paid for. The create then waits
for the person instead of resuming. With its base drawing gone nothing can be recovered, so **Generate again** is a new
attempt at its full price. If its character was already published, the create finishes from that receipt and requests
nothing.
