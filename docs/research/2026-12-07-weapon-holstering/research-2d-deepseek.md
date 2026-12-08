# Weapon holstering in 2D sprite games and 2D rigs

Independent research, 2026-12-07. Scope: how games and 2D tools show a held item stowed on the back or hip without the item changing its equip slot, and what that implies for PixelDoll's frame-based layers.

Confidence labels used throughout:

- **Verified**: primary documentation, official store page or engine reference states it.
- **Observed**: community report, mod page, forum thread or bug report describes it (real behavior, but not a spec).
- **Inferred**: my reasoning from architecture or from adjacent verified facts; not directly stated by a source.

## Executive summary

1. Holstering is common in 3D, top-down simulation and CRPGs, and rare in pure sprite action games. Sprite action games (Hyper Light Drifter, Moonlighter, Children of Morta, Octopath Traveler, Sea of Stars, Eastward) keep the weapon in hand or hide it, because a stowed form multiplies art per facing and per move.
2. The games that do it well model "stowed" as a **location state**, not an equip slot. Project Zomboid is the clearest: an item has an `AttachmentType` (Back, belt left/right, holster, ankle, shoulder) and an attachment is a separate hotbar slot from the hands, with attach and detach sounds and a per-slot positional parameter.
3. RimWorld compresses the whole thing to one **per-pawn state**: the weapon is drawn only while drafted. Vanilla hides it otherwise. The Holsters mod adds back/belt rendering with per-item offsets, and its bug reports show the classic failure: a second, holstered copy of the weapon stays visible during a duel.
4. Valheim is the cheapest correct 3D answer: when sheathed, the same item is shown at a back or waist socket and combat stats are unaffected. A mod keeps the previous weapon on the back instead of unequipping it, which is exactly the "swap while stowed" case.
5. 2D rigs solve the problem by **moving an attachment, not the item**. Spine swaps the attachment in a slot (or swaps skins), DragonBones swaps a slot's display index, Unity swaps Sprite Library labels through Sprite Resolver, Godot parents a sprite to a bone or drives it with `RemoteTransform2D`.
6. Pixel-art practice: 90 and 180 degree rotations preserve pixels (Aseprite has them as menu operations); arbitrary angles need RotSprite and still change the art. A back view drawn for "facing away" cannot be rotated into a "facing camera" view, so per-facing redraw is the norm for anything that is not a rigid, symmetric shape.
7. Depth is a **per-facing rule**: a back-mounted weapon draws behind the torso when the camera sees the front, over the torso when the camera sees the back, and is partly hidden in profile. A single global "behind body" layer cannot express this.
8. For PixelDoll the natural model is: keep the item in its slot, add a per-character render state (drawn/stowed), author one stowed pose per facing per item for non-combat moves only, and store a per-slot draw order. Fall back to keeping the item in hand when no stowed art exists, because silently hiding it removes the equipment read the app exists to provide.

## Q1. How games show stowed weapons

### Project Zomboid (the most explicit model found)

PZ gives items an `AttachmentType`, which decides both the hotbar slot the item can occupy and the "attached location" on the body, defined in `AttachedLocations.lua` and `ISHotbarAttachDefinition.lua` ([PZwiki: AttachmentType](https://pzwiki.net/wiki/AttachmentType)). Example values in item scripts are `AttachmentType = Rifle`, `AttachmentType = Holster`, `AttachmentType = BigBlade`. Types map to hotbar slots: rifles, big blades, big weapons, pans, rackets, guitars, shovels and swords all use the `Back` slot; knives and hammers use `SmallBeltLeft`/`SmallBeltRight`; pistols use `HolsterLeft`/`HolsterRight`/`HolsterShoulder`/`HolsterAnkle` ([PZwiki: AttachmentsProvided](https://pzwiki.net/wiki/AttachmentsProvided)).

Several details are directly reusable for a paper-doll runtime:

- The attachment slot has its own **animset name** (`back`, `belt left`, `holster right`, `holster left`), which implies slot-specific animation poses, not just an offset ([PZwiki: AttachmentsProvided](https://pzwiki.net/wiki/AttachmentsProvided)).
- Build 42.23 added `AttachSound` and `DetachSound`, described as sounds played "when attaching or detaching items from the hotbar", plus a `WeaponAttachmentPoint_SlotTypeToParameterValue` table with "0.0 for back ... 1.0 for small belt and 2.0 for holsters", defaulting to `SmallBeltLeft` ([PZwiki: AttachmentType](https://pzwiki.net/wiki/AttachmentType)). So the attachment position is parameterized per slot class, not hard-coded per item.
- The same item is one inventory object that can be in hands or attached; attaching is an action with a sound, and it is reversible.
- Back capacity is scarce. The wiki notes the double barrel shotgun is "heavy" and "takes up the back attachment slot which can inconvenience" other carry choices ([PZwiki: Double Barrel Shotgun](https://pzwiki.net/wiki/Double_Barrel_Shotgun)).

State behavior observed in play: a shotgun can sit on the back while a bat is in the hands, and the bat is re-attached with a right click when the emergency ends ([Steam discussion: Two weapons on back](https://steamcommunity.com/app/108600/discussions/0/3008927444651094283/)). That is a hand-level, not character-level, state: two hand slots plus one back slot can each hold something.

### RimWorld (per-pawn drafted state, no stowed art in vanilla)

Vanilla RimWorld draws the equipped weapon only while the pawn is drafted. The Holsters mod page states the problem directly: equipment "pops up when the pawn is drafted but vanishes as soon as the danger passes", and the mod's fix is to display "each colonist's weapon on their backs/belts" at all times ([Steam Workshop: Holsters](https://steamcommunity.com/sharedfiles/filedetails/?id=2610120706)). The same page exposes per-item position settings and warns that texture mods can cause items to appear behind the pawn, which is the depth-ordering problem in a top-down 2D game.

RimWorld's state machine has a built-in auto-sheathe: if a drafted pawn is left alone for 10,000 ticks (2.78 minutes) without threats or orders, drafting ends automatically ([RimWorld Wiki: Drafting](https://rimworldwiki.com/wiki/Drafting)). Downing and mental breaks also end the draft state. Drafting also forces the pawn to drop carried items "to make use of their weapon", which is a deliberate inventory side effect of the combat state.

Failure mode worth noting: a user reports that when two pawns duel with a melee animation mod, "the holstered weapon are duplicated and sit there awkwardly while the pawns fight with the weapon" ([Holsters comments](https://steamcommunity.com/sharedfiles/filedetails/?id=2610120706)). The stowed visual was not suppressed when the drawn visual appeared. Any holster implementation needs one authority that decides which of the two is visible.

### Valheim (same item, second socket, stats unchanged)

Valheim sheathes to the back on the R key: "you can hold a weapon and shield then press R and it goes on your back, no longer affecting movement speed" ([Dawn of Defiance feature request quoting Valheim](https://dawnofdefiance.featureupvote.com/suggestions/573225/toggle-show-hide-weapon-shield)). The sheathed state is cosmetic: "It on your back is just a visual thing", and a sheathed weapon "does NOT count towards equipped gear" ([Steam discussion](https://steamcommunity.com/app/892970/discussions/0/570427964577029882/)). This is the clean separation PixelDoll wants: the slot and the stats do not change, only the render location does.

The WeaponHolsterOverhaul mod documents the two behaviors a holster system must handle: when you equip another weapon the previous one "will just stay on your back or waist", and R switches between the stowed and the equipped weapon ([Thunderstore: WeaponHolsterOverhaul](https://thunderstore.io/c/valheim/p/blacks7ar/WeaponHolsterOverhaul/)). Another mod states that its stow spots "are Valheim's, so items sit where Valheim puts them when you stow them" ([Nexus: Wire's Weapon Master](https://www.nexusmods.com/valheim/mods/3981)), confirming fixed per-item-type sockets rather than free placement.

### Kenshi (two back slots, and a known desync bug)

Kenshi characters carry up to two weapons on the back. When outdoors, the weapon in the top back slot is used; indoors, characters switch to the secondary weapon ([Steam discussion: Switching weapons](https://steamcommunity.com/app/233860/discussions/0/599665349675241365/)). A modding bug report is titled "Character still has weapon equipped on his back while fighting" ([Kenshi Modding](https://steamcommunity.com/app/233860/discussions/3/3275816470976652900/)), again the same class of bug as RimWorld's duplicate: the stowed visual outlives the draw.

### Ultima Online (fixed layer order, no stow state)

UO has 18 equipment slots, with left and right hand slots and a separate back slot used for quivers, cloaks and gargish wing armor ([UOGuide: Equipment slot](https://www.uoguide.com/Equipment_slot)). Weapons occupy the hand slots; the client draws wearables in a fixed layer order (cloak, helm, earrings, outer torso, bracelet, middle torso, ring, neck, inner torso, gloves, arms, shoes, shirt, pants) and the order matters enough that players are told to dress in that order ([UOForever Wiki: Layering](https://uoforever.com/wiki/index.php/Layering)). I found no stow state: a weapon is either in a hand slot or in the pack. The transferable idea is the fixed priority list, not the holster.

### MapleStory (appearance override, no back slot)

MapleStory's "weapon cover" cash items change how the equipped weapon looks, including covers usable with any weapon and job-specific restrictions ([Nexon cash shop update](https://www.nexon.com/maplestory/news/sale/46602)). Players also ask for secondary weapon covers ([Nexon forums](https://forums.maplestory.nexon.net/discussion/5523/secondary-weapon-cover)). This is the "same slot, different art" pattern, but it is a cosmetic override in the hand, not a stow location. I found no documented back or hip slot for weapons.

### Graal Online (weapon baked into the animation)

Graal's GANI animations are built from sprite definitions cut out of a spritesheet, and the documented examples include "head, sword, body" as sprites placed per frame ([Graal Bible: Gani](https://graalonline.net/Creation/Dev/Gani)). Shield display is likewise handled in the GANI, and forum users note that in some servers "it's just in the gani, too" ([Graal forums: Shields](https://forums.graalonline.com/forums/printthread.php?t=43006)). This is the opposite architecture from PZ: the item is baked into each frame of each direction, so "holstering" means authoring a second animation set, not moving a layer.

### Games with no stow mechanic found

- **Terraria**: equipment has vanity/social slots that change appearance only, but weapons are held, and I found no back stow visual in the wiki's slot model ([Terraria Wiki: Vanity Accessories](https://terraria.wiki.gg/wiki/Vanity_Accessories/tip)).
- **Albion Online**: 3D, not a sprite reference. A 2015 request asked for weapons to be "holstered on my back or at my sides ... when I'm not in combat" ([Reddit](https://www.reddit.com/r/albiononline/comments/3vakge/suggestion_holster_your_weapon/)), which suggests it was absent then. I could not verify current behavior.
- **Ragnarok Online, Tibia, Dofus, Mabinogi, Tree of Savior, Eastward, Children of Morta, Moonlighter, Octopath Traveler, Sea of Stars, Hyper Light Drifter**: I found no primary documentation of a stowed-weapon layer or state within this session's budget. Do not treat these as evidence either way. For the sprite titles, the visual convention is that the weapon stays in hand; for the 3D MMOs, a back attachment is plausible but unverified here.

## Q2. How sprite and 2D rig tooling represents "same item, different place"

### Spine

Attachments are not attached to bones directly. They are grouped under a slot, and the slot is attached to a bone; a slot shows at most one attachment at a time, and the visible attachment is a keyable slot property ([Spine User Guide: Attachments](http://en.esotericsoftware.com/spine-attachments)). This is exactly the two-state primitive a holster needs: one slot for `hand`, one for `back`, each with the same item art in a different pose, or one slot whose attachment changes.

Skins go further: a skin is a set of attachments per slot placeholder, and a skeleton can combine several item skins at runtime by creating a new skin and adding skins to it ([Spine User Guide: Skins](https://en.esotericsoftware.com/spine-skins), [Spine Runtimes: Runtime Skins](http://en.esotericsoftware.com/spine-runtime-skins)). The runtime guide shows the canonical sequence after a skin change: `setSkin`, `setSlotsToSetupPose`, then `animationState.apply`. It also describes the template-image convention: author every item image at the same size as a template so it lands in the same place on the bone ([Spine Runtimes: Runtime Skins](http://en.esotericsoftware.com/spine-runtime-skins)). That is directly relevant to generating item layers at a fixed frame size.

For eight directions, the Spine forum advice is to key the skeleton in all eight directions and adjust the attachment images for each ([Spine forum: 8-way/direction sprites](https://en.esotericsoftware.com/forum/d/18478-8-waydirection-sprites), search snippet only; the thread did not render on fetch). So even a bone-based rig usually ends up with per-facing art, not a rotated single sprite.

### DragonBones

DragonBones slots hold several displays, and the runtime swaps which display is shown by index. The maintainers' issue tracker has a "Proper way to change DisplayIndex via API" question about hairstyles and hats ([DragonBonesCSharp issue 31](https://github.com/DragonBones/DragonBonesCSharp/issues/31)), and the Cocos integration doc describes changing "the display object of the slot" to replace a knife with another knife ([Cocos Creator: DragonBones](https://docs.cocos.com/creator/2.0/manual/en/components/dragonbones.html)). Same item in a different place is therefore a display swap, with the placement coming from the slot's bone and the display's own transform.

### Godot

Godot 4's 2D path is `Skeleton2D` plus `Bone2D` nodes; bones are a node hierarchy and deform `Polygon2D` meshes through weights ([Godot docs: 2D skeletons](https://docs.godotengine.org/en/stable/tutorials/animation/2d_skeletons.html)). There is no dedicated "attachment slot" class in that tutorial. Two practical ways to mount a weapon:

- parent a `Sprite2D` under the hand or back `Bone2D`, so it inherits the bone transform;
- use `RemoteTransform2D`, which "pushes its own Transform2D to another Node2D derived node", with switches for position, rotation and scale ([Godot docs: RemoteTransform2D](https://docs.godotengine.org/en/stable/classes/class_remotetransform2d.html)). This lets the weapon live in a stable draw-order branch while following a bone elsewhere in the tree, which is useful when the stowed weapon must render behind the body.

Note: I could not confirm a current `BoneAttachment2D` class page on the Godot docs (repeated 404s), so I am not claiming it exists in 4.x.

### Unity 2D Animation

Unity's sprite swap uses a Sprite Library Asset that groups sprites into Categories with Labels ([Unity: Sprite Library Asset](https://docs.unity3d.com/Packages/com.unity.2d.animation@10.0/manual/SL-Asset.html)), and a Sprite Resolver on each part selects a Category/Label pair to drive that part's Sprite Renderer ([Unity: Sprite Resolver](https://docs.unity3d.com/Packages/com.unity.2d.animation@18.0/manual/SL-Resolver.html)). For a weapon, that means a `weapon` category with labels such as `sword/hand`, `sword/back`, and the resolver swaps between them. Rotation is free because the part is a GameObject; per-facing art is still the artist's choice.

### Universal LPC Spritesheet Character Generator

LPC is a layered sheet generator: body, hair, clothes, weapons and shields are separate sheet layers composited into one character sheet, and the README documents that weapons use oversize animation frames (128 px and 192 px) for slash, thrust, backslash and tool animations ([LPC generator README](https://github.com/liberatedpixelcup/Universal-LPC-Spritesheet-Character-Generator)). The weapons in that set are authored as in-hand attack animations per direction. I found no sheathed or back-weapon layer in the README or in the generator's documented categories, so the answer to "does LPC have sheathed/back weapon assets" is no, not as a documented asset class. The oversize-frame trick matters for PixelDoll: a weapon that extends past the body frame is handled by enlarging the frame, not by clipping.

### RPG Maker MZ visual equipment

There is no native visual-equipment system. The common MZ pattern is an overlay plugin: Vermilion Visual Equipment draws item images as sprites over and under the character, with a `z` value for draw order, a `Hide` tag to suppress conflicting parts (hair under a helmet), and per-item images ([Vermilion Visual Equipment](https://vermiliongames.itch.io/visual-equipment-rpg-maker-mz-plugin)). The core is "a separate sprite with a z index", not a bone.

Two community threads show the per-facing cost. One user wants the equipped weapon icon "in front of or behind the character sprite (depending on the up/down direction)" and admits "I don't know how it could be done for the lateral directions" ([RPG Maker forums](https://forums.rpgmakerweb.com/threads/show-weapon-equipment-on-sprites-back-when-facing-up-down.152032/)). Another asks only for the facing-up case, and the accepted workaround is to "make a copy of your sprite with the weapon drawn on it" and switch sprites on equip ([RPG Maker forums](https://forums.rpgmakerweb.com/threads/weapon-icon-appearing-on-the-back-of-the-character-only-when-he-is-facing-up.148615/)). That is the budget option: bake the stowed weapon into a variant body sheet instead of compositing a layer.

## Q3. Pixel-art craft for weapons on the back

### Per-facing art is the default

In sheet-based pixel art, each direction has its own frames, and the weapon is drawn into those frames. LPC weapons are per-animation, per-direction sheets with oversize frames ([LPC README](https://github.com/liberatedpixelcup/Universal-LPC-Spritesheet-Character-Generator)); Graal bakes the sword into the GANI per frame ([Graal Bible: Gani](https://graalonline.net/Creation/Dev/Gani)). Even in rigs, the practical advice for eight directions is to key all eight directions with adjusted attachment images ([Spine forum](https://en.esotericsoftware.com/forum/d/18478-8-waydirection-sprites)).

The reason is geometric, not stylistic. A sword hilt over the right shoulder when we see the character's back is not the same silhouette as the hilt peeking past the left hip when we see the front. Rotation cannot invent the occluded parts, and mirroring only works for symmetric items in symmetric poses. For rigid, roughly symmetric props (a staff, a closed umbrella, a straight sword with a centered hilt), one drawing rotated on a bone can pass, which is why Spine and Unity rigs can get away with a single attachment.

### Depth rule

The correct draw order changes with facing:

- facing the camera (we see the face): the back-mounted item is behind the torso, so draw it under the body;
- facing away (we see the back): the item is between the camera and the torso, so draw it over the body;
- profile: the item is mostly hidden by the torso, with only the hilt or tip showing, and it may switch sides depending on which profile.

The RPG Maker request states the first two cases almost verbatim: place the icon "in front of or behind the character sprite (depending on the up/down direction)" ([RPG Maker forums](https://forums.rpgmakerweb.com/threads/show-weapon-equipment-on-sprites-back-when-facing-up-down.152032/)). The second thread asks only for the facing-up (back view) case because that is where the weapon is most readable ([RPG Maker forums](https://forums.rpgmakerweb.com/threads/weapon-icon-appearing-on-the-back-of-the-character-only-when-he-is-facing-up.148615/)). The conclusion is **inferred but strongly supported**: a holster layer needs a per-facing z rule, not one z for all frames.

### Rotation limits

Aseprite exposes 90 and 180 degree rotation as menu operations and offers two algorithms, Fast Rotation and RotSprite, for arbitrary angles ([Aseprite docs: Rotate](https://www.aseprite.org/docs/rotate/)). RotSprite is the standard method for rotating pixel art without destroying the grid, but it still resamples and can introduce new colors or softened edges; the accepted community answer is that automatic rotation at angles other than 90 degrees "usually goes wrong" ([GameDev StackExchange](https://gamedev.stackexchange.com/questions/135091/how-can-i-rotate-pixel-art-sprites-without-the-aesthetics-getting-ruined), snippet only, the page returned 403 on fetch). For PixelDoll, that argues for authoring the stowed pose or using only 90 degree multiples, never arbitrary rotation of a generated item.

### Cost of the art

Stowed art is cheaper than a full new item if it is scoped to non-combat moves. A stowed weapon only needs to read in idle, walk and run. It does not need attack frames, because the weapon is drawn during attacks by definition. It also does not need per-frame variation if the item is rigid: one pose per facing, offset by the body's bob, is usually enough at pixel scale. That is the same trick Valheim uses with a static socket, and the same trick the RPG Maker bake workaround uses with a single composite sprite.

## Q4. Game-logic patterns

### State owner: character or hand

- **Per character**: RimWorld (drafted/undrafted), Valheim (R toggles stow for the whole loadout), Kenshi (combat stance decides which of two back weapons is used). One state drives every held item, and drawing any weapon implies drawing all of them.
- **Per hand or per slot**: Project Zomboid. A shotgun can be on the back while a bat is in the hands, and each is attached to its own slot ([Steam discussion](https://steamcommunity.com/app/108600/discussions/0/3008927444651094283/)). This is the more flexible model and the one that matches a paper-doll with `main_hand` and `off_hand`.

A hybrid is common: a character-level "in combat" state that gates the default, with a per-item override (a shield stays on the arm, a torch stays lit). Valheim does this in effect: the shield goes to the back with the weapon, but a mod can auto-equip the best shield when a one-handed weapon is drawn ([WeaponHolsterOverhaul](https://thunderstore.io/c/valheim/p/blacks7ar/WeaponHolsterOverhaul/)).

### Auto-draw on attack

RimWorld drafts, which is an explicit player command, not an attack trigger. Valheim draws on attack input or on R; PZ draws when the player selects the attached item's hotbar slot ([PZwiki: AttachmentType](https://pzwiki.net/wiki/AttachmentType)). The common rule is: an attack or use input on a stowed item first transitions it to drawn, and the attack resolves after the draw. None of the documented systems animate a full draw and attack in one frame; they use a short draw state or an instant swap. For PixelDoll, an instant swap with a 1 to 2 frame "draw" pose is the low-risk option because it does not require new attack timing.

### Auto-sheathe timers

RimWorld is the only system here with a documented timer: 10,000 ticks (2.78 minutes) without threats or orders ends the draft ([RimWorld Wiki: Drafting](https://rimworldwiki.com/wiki/Drafting)). Valheim requires an explicit R press. PZ requires an explicit attach action. The lesson is that auto-sheathe is a convenience, not a requirement, and it needs a threat detector to be safe. A timer alone will sheathe a weapon while a ranged enemy is still visible.

### Weapon swap while stowed

Valheim's mod describes the expected behavior precisely: equipping another weapon leaves the previous one "on your back or waist" rather than unequipping it ([WeaponHolsterOverhaul](https://thunderstore.io/c/valheim/p/blacks7ar/WeaponHolsterOverhaul/)). PZ instead has slot scarcity: the back slot holds one item, so attaching a rifle can displace what was there, which the wiki flags as an inconvenience ([PZwiki: Double Barrel Shotgun](https://pzwiki.net/wiki/Double_Barrel_Shotgun)). The design choice is whether stow capacity is one slot per item class (PZ, Kenshi's two back slots) or unlimited cosmetic sockets (Valheim mod). Unlimited sockets are friendlier and cheaper to implement, but they can look absurd with five greatswords.

### Fallback when an item has no stowed art

Three observed strategies:

1. **Hide it** (RimWorld vanilla): cheapest, but the equipment disappears, which is the complaint the Holsters mod exists to fix ([Steam Workshop: Holsters](https://steamcommunity.com/sharedfiles/filedetails/?id=2610120706)).
2. **Keep it in hand** (most sprite action games, and the default in games without a stow layer): honest, but the character walks around holding a sword, which is the look the owner wants to avoid.
3. **Bake a stowed variant** (RPG Maker workaround): copy the body sheet with the weapon drawn on the back and swap sprites on equip ([RPG Maker forums](https://forums.rpgmakerweb.com/threads/weapon-icon-appearing-on-the-back-of-the-character-only-when-he-is-facing-up.148615/)). Highest fidelity, highest cost, and it breaks per-item composition.

A fourth option, **placeholder stow art**, is what PZ effectively requires: an item without an `AttachmentType` cannot be attached, so the game does not pretend. For PixelDoll, a visible "no stowed pose" state (keep in hand, or a neutral scabbard silhouette) is better than a silent hide, because the user can see that the item exists and can decide to generate the missing art.

### Failure modes to design against

Two independent bug reports describe the same desync: the stowed copy remains visible after the item is drawn (RimWorld duel bug, Kenshi "still has weapon on his back while fighting"). The fix is a single source of truth for render state and an explicit "only one of {hand, stow} visible" invariant, not two independent visibility flags. This is the most important engineering takeaway from the survey.

## Comparison table

| System                   | Stow model                                                                  | Same item in two places                         | Per-facing art                                    | State trigger                                  | Fallback                                    |
| ------------------------ | --------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------- | ---------------------------------------------- | ------------------------------------------- |
| Project Zomboid          | Attachment slot (Back, belt, holster, ankle, shoulder), separate from hands | Yes, one item object, attach/detach with sounds | 3D models, slot-specific animsets; not sprite art | Explicit attach/detach action                  | Item without `AttachmentType` cannot attach |
| RimWorld (vanilla)       | None; weapon drawn only when drafted                                        | No                                              | 2D top-down, single direction per body            | Draft/undraft, auto-undraft after 10,000 ticks | Hide                                        |
| RimWorld (Holsters mod)  | Rendered on back/belt at all times, manual offsets                          | Yes, rendered from inventory                    | 2D top-down, mod-provided                         | Always on while equipped                       | Duplicate-visual bug reported               |
| Valheim                  | Back or waist socket, cosmetic                                              | Yes, same item mesh reparented                  | 3D                                                | R toggle or attack                             | Every weapon has a socket                   |
| Kenshi                   | Two back slots, top slot used outdoors                                      | Yes                                             | 3D                                                | Combat context (indoor/outdoor, limb state)    | Secondary weapon                            |
| Ultima Online            | Hand slots only; fixed wearable layer order                                 | No                                              | 2D paperdoll with layer list                      | Equip/unequip                                  | None                                        |
| MapleStory               | Hand slot with cosmetic weapon cover                                        | Appearance override, same slot                  | 2D, per-direction sheets                          | Equip cover                                    | None                                        |
| Graal Online             | Baked into GANI frames                                                      | No, a second animation set                      | Per-direction, per-frame                          | Animation/state script                         | Author another GANI                         |
| Spine                    | Slot + attachment; skins combine at runtime                                 | Yes, attachment swap or skin swap               | Usually authored per facing; rotation possible    | `setAttachment` / `setSkin`                    | Hide slot or keep attachment                |
| DragonBones              | Slot with multiple displays, display index                                  | Yes, display swap                               | Authored per facing                               | `displayIndex` change                          | Hide slot                                   |
| Unity 2D Animation       | Sprite Resolver label per part                                              | Yes, label swap                                 | Authored per facing; transform free               | `SetCategoryAndLabel`                          | Hide renderer                               |
| Godot 2D                 | Bone child or `RemoteTransform2D`                                           | Yes, move the node                              | Authored per facing; transform free               | Reparent or toggle                             | Hide node                                   |
| LPC generator            | In-hand weapon sheet layers                                                 | No stowed asset class documented                | Per direction, oversize frames                    | Sheet composition                              | None                                        |
| RPG Maker MZ (Vermilion) | Overlay sprite with z index and hide tags                                   | Yes, per-item image                             | Per-direction sheets                              | Equip notetag                                  | Hide tag                                    |

## Verified versus inferred

| Claim                                                                                     | Status                                                      | Basis                                             |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------- |
| PZ models attachments as body slots separate from hands, with per-slot types and animsets | Verified                                                    | PZwiki AttachmentType and AttachmentsProvided     |
| PZ attachment position is parameterized per slot class (back 0.0, belt 1.0, holster 2.0)  | Verified                                                    | PZwiki modding news for 42.23                     |
| RimWorld vanilla draws the weapon only when drafted                                       | Verified                                                    | Holsters mod description; RimWorld drafting wiki  |
| RimWorld auto-ends drafting after 10,000 ticks                                            | Verified                                                    | RimWorld Wiki: Drafting                           |
| Valheim sheathes to the back and the sheathed state is cosmetic                           | Verified                                                    | Steam discussion; feature request quoting Valheim |
| Valheim mods keep the replaced weapon on the back                                         | Verified                                                    | WeaponHolsterOverhaul page                        |
| Kenshi has two back weapon slots and uses the top one outdoors                            | Observed                                                    | Steam discussion                                  |
| RimWorld and Kenshi both have reported stow/draw desync bugs                              | Observed                                                    | Steam/Holsters reports                            |
| UO has hand and back slots but no stow state                                              | Verified (slots), Inferred (no stow)                        | UOGuide Equipment slot; UOForever layering        |
| Spine can swap attachments and combine skins at runtime                                   | Verified                                                    | Spine user guide and runtime guide                |
| DragonBones swaps slot display index                                                      | Verified                                                    | DragonBones issue and Cocos doc                   |
| Unity Sprite Resolver drives per-part sprite swap by category/label                       | Verified                                                    | Unity manual                                      |
| Godot `RemoteTransform2D` can push a bone's transform to another node                     | Verified                                                    | Godot class reference                             |
| LPC has no sheathed/back weapon asset class                                               | Inferred from README and generator categories               | LPC README                                        |
| Back weapons need per-facing redraw, not rotation                                         | Inferred, supported by RPG Maker threads and sheet practice | RPG Maker threads; Aseprite rotation docs         |
| Depth order must flip between front and back views                                        | Inferred, supported by the RPG Maker request                | RPG Maker thread                                  |
| Sprite action games generally do not holster                                              | Inferred from genre convention and absence of sources       | No primary source found                           |
| Ragnarok, Tibia, Dofus, Mabinogi, Tree of Savior, Albion current behavior                 | Unverified                                                  | No source found in this session                   |

## Implications for PixelDoll

1. **Do not add a slot.** Add a render state on the character (`drawn` / `stowed`) plus a per-item capability and a stow anchor. The item stays in `main_hand` or `off_hand`, which preserves equip semantics, exports and existing manifests.
2. **Store a stow anchor per slot class.** PZ's parameterization (back, belt, holster with different numeric positions) is the right shape: one anchor per stow location, not one per item. A sword and a staff can share the `back` anchor with different rotations.
3. **Author one stowed pose per facing, for non-combat moves only.** Idle, walk and run are enough. This keeps the cost at a fraction of a full item and avoids new attack frames.
4. **Make draw order a function of facing.** The stowed layer needs a z rule: under the torso when facing the camera, over it when facing away, partly hidden in profile. A single z value will look wrong in half the directions.
5. **Prefer authored poses over rotation.** 90 degree multiples are safe, arbitrary rotation is not, and a back-view drawing cannot become a front-view drawing by rotation. For rigid symmetric props, a single rotated sprite is an acceptable shortcut; for swords and shields, author it.
6. **Enforce one visible copy.** RimWorld and Kenshi both shipped the duplicate-stowed-weapon bug. A single render-state authority that hides the stow layer whenever the hand layer is active prevents it.
7. **Define the no-art fallback now.** Keeping the item in hand is the safest default, a neutral scabbard placeholder is the prettiest, and hiding is the cheapest but contradicts the app's promise that equipment is visible. Pick one and state it in the Studio.
8. **Treat auto-sheathe as optional.** RimWorld's timer works because it has a threat model. PixelDoll has no threat model, so an explicit "stow" toggle plus an optional "stow out of combat" flag is enough; do not invent a timer that can hide a weapon during a fight.
9. **Watch swap semantics.** Decide whether stowing is unlimited cosmetic sockets (Valheim mod) or one item per location (PZ, Kenshi). Unlimited is easier and friendlier; one-per-location is more believable but needs a displacement rule.
10. **Cost check before building.** The cheapest credible version is a single stowed pose per facing per item for idle and walk, composited under or over the body by direction. That is roughly one extra small generation per item, not a new move set. Validate that estimate before committing to per-frame stowed art.

## Sources

Fetched in this session unless marked "(snippet)".

1. PZwiki, AttachmentType: https://pzwiki.net/wiki/AttachmentType
2. PZwiki, AttachmentsProvided: https://pzwiki.net/wiki/AttachmentsProvided
3. PZwiki, Double Barrel Shotgun: https://pzwiki.net/wiki/Double_Barrel_Shotgun
4. PZwiki, AttachmentType modding news (Build 42.23): same page as 1
5. Steam Workshop, RimWorld Holsters: https://steamcommunity.com/sharedfiles/filedetails/?id=2610120706
6. RimWorld Wiki, Drafting: https://rimworldwiki.com/wiki/Drafting
7. Steam discussion, Valheim sheathed gear: https://steamcommunity.com/app/892970/discussions/0/570427964577029882/
8. Dawn of Defiance feature request quoting Valheim R: https://dawnofdefiance.featureupvote.com/suggestions/573225/toggle-show-hide-weapon-shield
9. Thunderstore, WeaponHolsterOverhaul: https://thunderstore.io/c/valheim/p/blacks7ar/WeaponHolsterOverhaul/
10. Nexus, Wire's Weapon Master: https://www.nexusmods.com/valheim/mods/3981
11. Steam discussion, Kenshi weapon switching: https://steamcommunity.com/app/233860/discussions/0/599665349675241365/
12. Steam discussion, Kenshi stowed weapon while fighting: https://steamcommunity.com/app/233860/discussions/3/3275816470976652900/
13. UOGuide, Equipment slot: https://www.uoguide.com/Equipment_slot
14. UOForever Wiki, Layering: https://uoforever.com/wiki/index.php/Layering
15. Nexon, MapleStory cash shop weapon covers: https://www.nexon.com/maplestory/news/sale/46602
16. Nexon forums, secondary weapon cover: https://forums.maplestory.nexon.net/discussion/5523/secondary-weapon-cover
17. Graal Bible, Gani: https://graalonline.net/Creation/Dev/Gani
18. Graal forums, Shields: https://forums.graalonline.com/forums/printthread.php?t=43006
19. RPG Maker forums, weapon on back per direction: https://forums.rpgmakerweb.com/threads/show-weapon-equipment-on-sprites-back-when-facing-up-down.152032/
20. RPG Maker forums, weapon icon on back when facing up: https://forums.rpgmakerweb.com/threads/weapon-icon-appearing-on-the-back-of-the-character-only-when-he-is-facing-up.148615/
21. Vermilion Visual Equipment (RPG Maker MZ): https://vermiliongames.itch.io/visual-equipment-rpg-maker-mz-plugin
22. Spine User Guide, Attachments: http://en.esotericsoftware.com/spine-attachments
23. Spine User Guide, Skins: https://en.esotericsoftware.com/spine-skins
24. Spine Runtimes, Runtime Skins: http://en.esotericsoftware.com/spine-runtime-skins
25. Spine forum, 8-way sprites: https://en.esotericsoftware.com/forum/d/18478-8-waydirection-sprites (snippet)
26. DragonBonesCSharp issue 31, display index: https://github.com/DragonBones/DragonBonesCSharp/issues/31
27. Cocos Creator manual, DragonBones: https://docs.cocos.com/creator/2.0/manual/en/components/dragonbones.html
28. Godot docs, RemoteTransform2D: https://docs.godotengine.org/en/stable/classes/class_remotetransform2d.html
29. Godot docs, 2D skeletons: https://docs.godotengine.org/en/stable/tutorials/animation/2d_skeletons.html
30. Unity manual, Sprite Library Asset: https://docs.unity3d.com/Packages/com.unity.2d.animation@10.0/manual/SL-Asset.html
31. Unity manual, Sprite Resolver: https://docs.unity3d.com/Packages/com.unity.2d.animation@18.0/manual/SL-Resolver.html
32. LPC generator README: https://github.com/liberatedpixelcup/Universal-LPC-Spritesheet-Character-Generator
33. Aseprite docs, Rotate: https://www.aseprite.org/docs/rotate/
34. GameDev StackExchange, rotating pixel art: https://gamedev.stackexchange.com/questions/135091/how-can-i-rotate-pixel-art-sprites-without-the-aesthetics-getting-ruined (snippet)
35. Terraria Wiki, Vanity Accessories: https://terraria.wiki.gg/wiki/Vanity_Accessories/tip
36. Steam discussion, PZ two weapons on back: https://steamcommunity.com/app/108600/discussions/0/3008927444651094283/
37. Reddit, Albion holster suggestion: https://www.reddit.com/r/albiononline/comments/3vakge/suggestion_holster_your_weapon/
38. TaleWorlds forums, custom weapon sheath position: https://forums.taleworlds.com/index.php?threads/custom-weapon-position-sheath.438228/ (snippet, 403 on fetch)
