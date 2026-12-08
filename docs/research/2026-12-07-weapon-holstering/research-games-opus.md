# Weapon holstering in games and engines (online research)

Date: 2026-12-07. Scope: how games and animation tools stow held items (sword, shield, bow, staff) on the back or hip without the item changing slot, and what PixelDoll can borrow. No code, tests or PixelLab credits used.

Evidence labels: **[V]** verified on a page read during this research (quoted or closely paraphrased); **[S]** seen only in a search-result snippet, so the page was not opened; **[I]** my inference. Several sites (Nexus Mods, TV Tropes, OpenGameArt forum, Icy Veins, GW2 wiki, Obsidian forums) returned HTTP 403 to fetching, so claims from them stay [S].

## Executive summary

1. **The common model is two attachment points per item and one state bit, not two slots.** Unreal and Unity projects store `HandSocketName` and `SheathSocketName` on the weapon and reparent the same actor between them [V Gokul; S Unreal forums, Emerald AI wiki]. Godot does the same with `BoneAttachment3D` bone switching or `reparent()` [S]. Spine keys a placeholder slot, and the equipped skin supplies the art [V Spine]. The item never moves to a different inventory slot.
2. **Placement is mainly decided by item category, and players get only a few choices.** WoW's newest system, Midnight patch 12.0.5, exposes a per-slot, per-weapon-type choice of `Default | Back | Side | Hide` (`Enum.TransmogOutfitSlotOptionSheatheCategory`) [V warcraft.wiki.gg]. Two-handers can choose only Back or Hide [S Icy Veins; V Blizzard Watch: "won't extend to two-handed weapons"]. Dual wielders pick per hand [V Blizzard Watch].
3. **"Hide when stowed" is a first-class option, not a failure case.** WoW has `Hide` [V], `DressUpModel:SetSheathed(sheathed, hideWeapons)` [V], and GW2 added per-weapon "hide when stowed" checkboxes in its Wardrobe in December 2019 [S]. Vanilla Skyrim simply hides non-active weapons [S].
4. **The state is per character, with the toggle and automation on top.** WoW uses Z / `ToggleSheath()` [S, V API page title], BG3 uses U [V bg3.wiki] and is locked in combat [S], and FFXIV uses Draw/Sheathe plus `/autosheathe` "when not in battle" [S Lodestone]. GW2 draws on entering combat and stows "after a short time when out of combat" [S]. Auto-draw on attack is universal. Auto-stow after a timer is either built in (GW2, FFXIV option) or a popular add-on (WoW Smart Sheathe: 1 to 60 second delay, cancels on combat or hostile target) [V CurseForge].
5. **Draw and sheathe transitions are short clips with a swap frame.** The reparent happens on the frame where the hand grips or releases the item, triggered by an anim notify or event [V Gokul; S Unreal forums]. A common shortcut is two meshes, a hilt-in-scabbard and a full sword, whose visibility flips on that frame [S Godot forums].
6. **2D sprite games rarely stow at all, and when they do the stowed art is a separate per-facing layer, not a rotated rigid sprite.** Mana Seed (a leading commercial pixel paper-doll base) ships no sheathed-walk sheets. The author says "Such animations are not officially supported" and tells users to arrange weapon sprites themselves [V itch.io]. LPC splits weapons into front and back layers composited around the body [S OpenGameArt]. Ragnarok anchors weapon and shield layers to one body anchor per frame [S ACT format docs]. Terraria shows a held item only while it is used [S]. I found no verified stowed visuals for Octopath, Sea of Stars, Hades, Dead Cells, Eastward, Children of Morta, Moonlighter, Hyper Light Drifter, Graal, Tibia, Albion, MapleStory or Stardew. Treat any claim about them as unverified.
7. **Recommendation for PixelDoll [I]:** keep the slot and add a per-character `stowed` boolean plus a per-item `stow` placement (`back | hip | hide`, default by item category). Render stowed art as its own per-facing, per-frame layer, drawn behind the body when facing camera and in front when facing away. Fall back to `hide` when an item has no stowed art, and never to "keep in hand", which contradicts the stowed state.

## Comparison table

| Game / tool                          | Where stowed items go                                                          | Toggle and automation                                                     | Per-hand or per-character                                    | No-placement fallback                                                                       | Evidence                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| World of Warcraft (Midnight 12.0.5+) | Per item: Default, Back, Side (hip), Hide; 2H only Back or Hide                | Z key; `ToggleSheath()`; draws in combat; timers via add-ons              | Placement per slot and weapon type; draw state per character | Hide is explicit; Default per item                                                          | V wiki API enum, V Blizzard Watch, S Icy Veins, V Smart Sheathe |
| WoW model API                        | n/a                                                                            | `SetSheathed(sheathed, hideWeapons)`                                      | Whole model                                                  | `hideWeapons` flag                                                                          | V warcraft.wiki.gg                                              |
| Guild Wars 2                         | Category default (back, hip)                                                   | Auto-draw on combat, auto-stow after short delay, "Stow/Draw Weapons" key | Per character; only active set shown                         | 2019 Wardrobe "hide when stowed" per weapon; Bladesworn gunsaber cannot be stowed (in hand) | S GW2 wiki, S GW2 forum                                         |
| Final Fantasy XIV                    | Job weapon on back or hip (art driven)                                         | Draw/Sheathe key; `/autosheathe on/off` out of battle; draws on combat    | Per character                                                | n/a                                                                                         | S Lodestone command DB                                          |
| Baldur's Gate 3                      | All on back by default; mod moves 1H to hip                                    | U key; locked in combat or near enemies                                   | Per character                                                | n/a                                                                                         | V bg3.wiki, S guides, S Nexus                                   |
| Skyrim (vanilla)                     | 1H hip, 2H and bow on back, shield in hand only                                | R draw/sheathe                                                            | Per character                                                | Non-active weapons hidden; shield vanishes when bow drawn                                   | S Nexus forums and mods                                         |
| ESO                                  | Bows, staves, 2H on back (avoids leg clipping)                                 | Draw is about 1 s delay before skills                                     | Per character                                                | n/a                                                                                         | S ESO forums                                                    |
| Monster Hunter                       | Always on back                                                                 | Draw and sheathe buttons; sheathed = faster, item use; draw attacks       | Per character                                                | Second weapon lives on the mount (Wilds)                                                    | V Capcom manual title, S guides                                 |
| Elden Ring                           | Scabbards on hip are part of the model                                         | Hold E plus attack to sheathe                                             | Per character                                                | Other slots not shown; mods add cosmetic display                                            | S guides, S Nexus                                               |
| Dark Souls                           | "Always unholstered" (stays in hand)                                           | none                                                                      | n/a                                                          | Item stays in hand                                                                          | S forum remark only                                             |
| Mana Seed (2D pixel)                 | Shown in a preview gif; no sheathed-walk sheets                                | n/a                                                                       | n/a                                                          | User arranges weapon sprites per frame                                                      | V itch.io                                                       |
| LPC generator (2D)                   | Weapon front and back layers around body; quiver behind body                   | n/a                                                                       | n/a                                                          | Transparent frames                                                                          | S OpenGameArt                                                   |
| Ragnarok Online (2D)                 | Weapon and shield layers anchored to body anchor per frame                     | n/a                                                                       | n/a                                                          | n/a                                                                                         | S ACT docs                                                      |
| Terraria (2D)                        | Held item drawn only during use; mods add "weapon out"                         | n/a                                                                       | n/a                                                          | Not drawn                                                                                   | S tModLoader thread                                             |
| Spine                                | Placeholder in a slot; skins supply art; keyed attachment visibility           | Animation keys                                                            | Per slot                                                     | Placeholder with no attachment in a skin = nothing drawn                                    | V Spine docs                                                    |
| DragonBones                          | Slot `displayIndex` or `replaceSlotDisplay`                                    | Code                                                                      | Per slot                                                     | Pivot mismatch offsets reported                                                             | S Cocos docs                                                    |
| Unity 2D Animation                   | Sprite Resolver Category/Label                                                 | Keyed label                                                               | Per renderer                                                 | n/a                                                                                         | S Unity docs                                                    |
| Unreal / Unity 3D                    | Socket on hip or back bone, reparent                                           | Montage plus notify at grip frame                                         | Per item                                                     | Missing socket attaches to root (silent)                                                    | V Gokul, S UE forums                                            |
| Godot 3D                             | `BoneAttachment3D` bone switch or reparent; or two meshes with visibility swap | Animation                                                                 | Per item                                                     | n/a                                                                                         | S Godot forums                                                  |

## 1. Visuals

**Placement conventions (3D).**

- WoW: 2H weapons were historically back-only, and players asked for 1H on the back too [S Icy Veins news]. In 12.0.5, 1H and off-hand items get Default, Back, Side or Hide, while 2H gets Back or Hide [S Icy Veins; V Blizzard Watch says hip or back for 1H and no 2H change]. The API enum `Default=0, Back=1, Side=2, Hide=3` is keyed by `slot` (MainHand, OffHand, Ranged) and `option` (OneHandedWeapon, TwoHandedWeapon, RangedWeapon, OffHand, Shield, FuryTwoHandedWeapon...) [V]. Placement depends on the item category, not only the slot. Blizzard Watch's April 2026 article said the feature "isn't live yet", so the shipped labels are confirmed only by the API page.
- Item art can carry its own placement. Wowhead reports variants of one sword differing by bonus ID, hip versus back [S].
- ESO players note that bows, staves and 2H go on the back because hip placement clips through legs [S]. This is a practical rule that also applies to a 2D silhouette [I].
- Skyrim mods add a shield on the back when it is not in use and daggers "on back hip" [S]. Two items of the same type cannot share one spot, as a GW2 player noted about showing both weapon sets [S].
- Monster Hunter keeps everything on the back. Sheathed state has gameplay meaning: faster movement, item use, draw attacks [S].

**Two-handers, shields, bows, polearms, daggers, dual wield [summary of above plus I].** 2H and polearms go on the back diagonally. Shields go on the back. Bows go on the back or slung across the body (Skyrim mod "slung across the body over the left shoulder" [S]). Daggers and 1H go on the hip or small of the back. Dual wield is per hand (WoW) or crossed on the back (common in mods; not verified as a default in any game).

**No stowed placement.** Three observed answers: hide it (WoW Hide, GW2 checkbox, vanilla Skyrim), keep it in hand (Dark Souls per one forum remark; GW2 Bladesworn, which players call out as a defect [S]), or attach to a default root (Unreal attaches to the root when the socket is missing [S]; that is a bug source, not a design). Evidence favors hide as the deliberate fallback.

**2D and pixel specifics.**

- Separate art per facing, not a rotated rigid sprite: every 2D source found composes stowed or held equipment as per-frame layers aligned to the body grid. Mana Seed users arrange weapon sprites per frame [V]. Sprite Layer Splitter requires equipment PNGs "the same size on the same frame grid" and splits one item into back and front layers: "Composite back → body → front" [V]. Ragnarok weapon layers follow the body anchor each frame [S]. I found no 2D game documented as rotating one rigid stowed sprite on a bone. Spine, DragonBones and Godot Skeleton2D can do that, but those are cutout rigs, not pixel-frame games [I].
- Draw order by facing: a back-stowed item sits under the body when facing the camera, so only the hilt or bow tip peeks above a shoulder, and over the body when facing away [I, consistent with Sprite Layer Splitter V and Pixelsource "back items ... hardcoded to appear under the character sprite" S]. Side and three-quarter facings usually need a split: the near part over the body and the far part under it, which Sprite Layer Splitter handles by masking only the overlapping pixels [V].
- Hidden in some facings: a general sprite article notes "some items are hidden from the sides" [S]. Sprite Layer Splitter says to leave a frame fully transparent rather than delete it [V]. Thin stowed items can vanish into the outline at 16 to 32 px [S Comfy Engine], so stowed art may need an exaggerated silhouette [I].
- RPG Maker MZ: one plugin user reports the weapon layer is "always at the bottom" and cannot be reordered [S]. Engines with one fixed z per slot cannot do facing-dependent stowing.

## 2. UI and UX

- **Toggle key plus automation.** WoW Z, BG3 U, GW2 "Stow/Draw Weapons", Monster Hunter draw and sheathe buttons, Elden Ring hold E [S/V as tabled]. Auto-draw when attacking or entering combat is near universal (GW2, FFXIV, WoW) [S]. Auto-stow is either built in after a short delay (GW2) or an opt-in (FFXIV `/autosheathe`) [S]. WoW players install add-ons for it. Smart Sheathe's options form a de facto spec: delay 1 to 60 s, sheathe instantly while resting, cancel on combat or hostile target, do not draw for friendly targets, and pause auto-sheathe after a manual draw [V].
- **Manual override must stick.** FFXIV players complain that auto-sheathe undoes an emote-drawn weapon [S]. Smart Sheathe's "pauses automatic sheathing after manually unsheathing" exists for that reason [V].
- **Where placement is chosen.** WoW puts it in a transmog dropdown per weapon-type collection [V Blizzard Watch; S Icy Veins]. GW2 uses per-weapon Wardrobe checkboxes [S]. Placement is an appearance choice made once per item, not a runtime toggle.
- **Designer tools.** Spine: the animation keys the placeholder ("by keying the slot attachment"), and skins decide the art, so animations stay item-agnostic [V]. Unity: the Sprite Resolver picks Category and Label, and labels can be keyed [S]. A controller cannot mix raw-sprite clips with resolver clips [S]. Unreal: sockets on bones, previewed in the Skeleton editor [S Epic docs title]. Godot: BoneAttachment3D bone name, or RemoteTransform2D plus Z index for draw order in 2D cutout [S Godot docs].

## 3. API and logic

- **State model.** Usually a binary per character: drawn versus sheathed (WoW `GetSheathState`, Gokul `bInCombatMode` and `bIsWeaponDrawn` [V]). Combat state is separate and drives auto-draw. MH adds gameplay rules per state. Nothing found uses per-slot draw state at runtime. Even WoW's per-hand option is placement, not separate drawing per hand [V/I].
- **Per-item data.** Gokul's weapon has `HandSocketName`, `SheathSocketName` and `bIsTwoHanded`, which selects `SheatheWeapon_TwoHanded` or `SheatheWeapon_OneHanded` montage sections [V]. WoW keys placement on slot plus weapon category [V].
- **Swap while sheathed.** No primary source documents it. MH Wilds swaps through the mount [S]. GW2 shows only the active set [S]. Vanilla Skyrim hides inactive weapons [S]. [I] The consistent rule is that the new item inherits the character's current state: if sheathed, it appears stowed in its own placement, or hidden if it has none. Swapping does not draw.
- **Transitions.** Draw and sheathe clips with a notify on the grip or release frame where the attachment switches [V Gokul; S UE]. A two-mesh visibility swap is the low-cost variant [S Godot]. For pixel frames [I]: a 2 to 4 frame draw clip per facing, where the item layer switches from the stowed layer to the hand layer on the grip frame. Skipping the transition, with an instant swap, is acceptable and common in 2D (Mana Seed ships none [V]).
- **Fallbacks.** Missing socket goes to root in Unreal, which is silent and wrong [S]. DragonBones swaps misalign when replacement pivots differ [S]. This is the 2D equivalent of a stowed sprite drawn with the wrong pivot. PixelDoll's shared-pivot rule for held weapons (`padOf`) should apply to stowed art too [I].
- **Spine detail.** A slot shows one attachment at a time, so items visible together need separate slots [S Spine forum]. [I] For holstering, either give the back slot two placeholders (`main_hand_stowed` and `off_hand_stowed`) or swap the hand slot's attachment to a back-bone slot. Spine users do the former.

## 4. Recommendations for PixelDoll [I unless cited]

1. **Keep the slot. Add a state, not a slot.** `equip(slot, item)` stays. Add a character-level `setStowed(bool)` (or `holster()` and `draw()`) in the shared runtime, matching every engine studied. Do not add `back_weapon` slots. That breaks "item never changes slot" and creates the two-items-one-spot conflict GW2 players hit [S].
2. **Per-item placement with category defaults:** `stow: 'back' | 'hip' | 'hide'`. Defaults: 2H, polearm, staff, bow and shield go to back; 1H and dagger go to hip; anything unknown goes to hide. Let users override per item, following WoW's per-slot dropdown [V]. Restrict 2H to back or hide as WoW does [S].
3. **Hide is the fallback, never "stay in hand"** for items without stowed art. Disclose it in the Studio ("Hidden while stowed") so it is not mistaken for a bug.
4. **Stowed art is its own layer per facing and frame**, generated and gated like other layers, not a rigid sprite rotated on a keypoint. This matches all 2D evidence and keeps the pixel grid clean. Split it into under-body and over-body parts by facing (back → body → front [V]).
5. **Main and off hand stowed together need distinct spots:** shield on back with sword on hip, or crossed or side-by-side on the back. Two back items need a defined stacking order, for example shield over the weapon. Avoid two items in the same spot.
6. **Swap while stowed:** the new item appears stowed, or hidden if it has no stowed art. Never auto-draw on equip.
7. **Runtime automation is opt-in sugar.** `playAction` of an attack auto-draws. An optional `autoStowAfter(seconds)` covers the GW2 and FFXIV behavior, and a manual draw pauses auto-stow (Smart Sheathe [V]).
8. **Transitions optional.** Instant swap by default. If draw clips are added later, switch layers on one documented grip frame, like an anim notify.
9. **Exports:** in Spine and Godot terms, emit the stowed layer as a separate slot or attachment (`main_hand.stowed`) on the body skeleton, so engine users get the toggle as a visibility flip.

**Anti-patterns backed by evidence:** stuck-in-hand out of combat (GW2 gunsaber complaints [S]); auto-stow overriding a deliberate draw (FFXIV complaints [S]); silent fallback to a default socket (Unreal root attach [S]); one fixed z for a layer regardless of facing (RPG Maker MZ limit [S]); two items in one spot (GW2 [S]; Skyrim 2H "jumps" when a bow is equipped [S]); pivot mismatch on swap (DragonBones [S]).

**Untested assumptions:** shipped 12.0.5 dropdown labels in-game; GW2 stow timer length; any 2D commercial game's stowed rendering beyond Mana Seed, LPC and Ragnarok; that PixelLab can produce consistent stowed layers per facing (needs an offline or paid spike).

## Sources

WoW

- https://warcraft.wiki.gg/wiki/API:C_TransmogOutfitInfo.SetPendingTransmogSheatheCategory (V)
- https://warcraft.wiki.gg/wiki/API:DressUpModel_SetSheathed (V)
- https://warcraft.wiki.gg/wiki/API:ToggleSheath (S)
- https://blizzardwatch.com/2026/04/03/sheath-one-handed-weapons-back-midnights-patch-12-0-5 (V)
- https://www.icy-veins.com/wow/news/side-back-hidden-wow-patch-12-0-5-lets-you-sheath-your-weapons-your-way (S, 403)
- https://www.icy-veins.com/wow-forever/news/was-back-sheathing-a-bug-that-blizzard-should-un-fix/ (S, 403)
- https://www.wowhead.com/news/the-devouring-cold-one-handed-sword-changes-sheathing-location-323343 (S, body empty)
- https://www.curseforge.com/wow/addons/smart-sheathe (V)
- https://www.curseforge.com/wow/addons/autostow (S)
- https://us.forums.blizzard.com/en/wow/t/weapons-unsheathed-in-combat/1690581 (S)

Other 3D games

- https://wiki.guildwars2.com/wiki/Combat (S, 403)
- https://wiki.guildwars2.com/wiki/Game_updates/2019-12-03 (S, 403)
- https://en-forum.guildwars2.com/topic/110316-gunsaber-into-sheath-gunsaber-as-greatsword (S)
- https://en-forum.guildwars2.com/topic/64660-option-to-show-both-weapon-sets (S)
- https://na.finalfantasyxiv.com/lodestone/playguide/db/text_command/dc5fceea3f6/ (S)
- https://ffxiv.consolegameswiki.com/wiki/Sheathe_Weapon (V)
- https://forum.square-enix.com/ffxiv/showthread.php?p=4773297 (S)
- https://bg3.wiki/wiki/Options (V)
- https://primagames.com/tips/baldurs-gate-3-how-to-sheathe-your-weapon-in-bg3 (S)
- https://nexusmods.com/baldursgate3/mods/949 (S, 403)
- https://forums.nexusmods.com/topic/464329-skyrim-loadout (S)
- https://www.nexusmods.com/skyrimspecialedition/articles/4785 (S)
- https://www.nexusmods.com/skyrim/mods/9614 (S)
- https://forums.elderscrollsonline.com/en/discussion/comment/2343260 (S)
- https://game.capcom.com/manual/MH_Gen/en/page-103.html (S)
- https://www.gameskinny.com/xj4mv/monster-hunter-world-what-is-a-draw-attack (S)
- https://www.destructoid.com/how-to-change-your-primary-and-secondary-weapon-in-monster-hunter-wilds/ (S)
- https://www.nexusmods.com/eldenring/mods/9078 (S)
- https://www.gamerevolution.com/guides/703902-elden-ring-sheathe-weapon-put-away-sword-shield-staff-pc-ps5-ps4-xbox (S, 403)
- https://forums.obsidian.net/topic/68013-spears-holstering (S, 403)

2D and sprite pipelines

- https://itch.io/post/7932982 (V, Mana Seed sheathed-walk answer)
- https://seliel-the-shaper.itch.io/character-base/comments (S)
- https://jstn-1g.itch.io/sprite-layer-splitter/devlog/1834374/how-to-draw-sprite-equipment-in-front-of-and-behind-a-character (V)
- https://opengameart.org/content/lpc-extended-weapon-animations (S, 403)
- https://lpc.opengameart.org/comment/80532 (S)
- http://www.pixelsource.org/Application.html (S)
- https://comfyengine.org/blog/pixel-art-character-sprites/ (S)
- https://ragnarokresearchlab.github.io/file-formats/act (S)
- https://github.com/rdw-archive/RagnarokFileFormats/blob/master/README.MD (S)
- https://steamcommunity.com/app/1281930/discussions/0/3119298624507115942 (S, Terraria)
- https://wiki.stardewvalley.net/Modding:Farmer_sprite (S)
- https://synrecrpgmaker.itch.io/rpg-maker-mz-equip-construct/comments (S)
- https://80.lv/articles/interview-with-the-developers-of-dead-cells (S, pipeline only, nothing on stowing)

Engines and tools

- https://en.esotericsoftware.com/spine-skins (V)
- https://en.esotericsoftware.com/forum/d/28456-cant-assign-attachments-of-the-same-slot-to-different-skins (S)
- https://docs.cocos.com/creator/manual/en/editor/components/dragonbones.html (S)
- https://forum.cocos.org/t/dragonbones/46508/17 (S)
- https://docs.unity3d.com/Packages/com.unity.2d.animation@3.2/manual/SpriteSwapIntro.html (S)
- https://github.com/Black-Horizon-Studios/Emerald-AI/wiki/Setting-up-an-Equippable-and-Unequippable-Weapon (S)
- https://dev.epicgames.com/documentation/en-us/unreal-engine/skeletal-mesh-sockets-in-unreal-engine (S)
- https://forums.unrealengine.com/t/how-do-i-attach-a-sheath-sword-to-my-character/487198 (S)
- https://1gokul.github.io/medievalcombat/2020-07-19/Weapon-Equipping-Drawing-Sheathing (V)
- https://godotforums.org/d/41189-how-to-handle-a-sheathingunsheathing-sword (S)
- https://forum.godotengine.org/t/how-to-parent-another-object/92775 (S)
- https://docs.godotengine.org/en/stable/tutorials/animation/cutout_animation.html (S)
