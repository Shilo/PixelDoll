# Stow terminology: what games call putting a held item away

Date: 2026-12-07. Scope: player-facing labels (keybind names, manuals, wikis) and dev-facing wording (asset stores, engine tutorials). Counts below are tallies of the sources sampled in this pass, not a corpus study; they show direction, not exact share.

## Tally of sampled sources

| Game or source | Label used | Covers |
| --- | --- | --- |
| Skyrim (UESP, Fextralife) | "Ready/Sheathe Weapon" (R) | all weapons, spells, bows |
| Final Fantasy XIV (official manual) | "Draw & Sheathe Weapon" (Z), `/sheathe`, `/autosheathe` | all jobs, including staves and bows |
| Elder Scrolls Online (UESP) | toggles weapon "between ready and sheathed" (Z) | all weapons, bows, staves |
| World of Warcraft (Warcraft Wiki API) | `ToggleSheath()`, `GetSheathState()`; addons "Smart Sheathe", "AutoSheath" | all weapons, shields |
| Monster Hunter Rise, World, 4U (Capcom manuals, guides) | "Sheathe Weapon", "auto-sheathe" setting | every weapon class, including bows and guns (Bowguns) |
| Elden Ring (guides) | "sheathe", "put away sword, shield, staff" | swords, shields, staves |
| The Witcher 3 (mods, wikis) | "Sheathe Sword" | blades only |
| Red Dead Redemption 2 (StrategyWiki) | "Holster/Unholster Weapon" (Tab) | guns |
| Cyberpunk 2077 (PC Gamer, GamesRadar) | "holster", "put away your guns" | guns, blades |
| GTA VI (control guides) | "Holster" (L1) | guns |
| Stalker 2 (official support) | "hide or draw your current weapon"; press calls it "stow" | guns |
| Unity Asset Store | "Sheath Script", sword "Sheathe/Unsheath" animations and SFX; FPS kits use "Draw/Holster" states; one inventory kit has "Holster, Scabbard slots" | split: melee says sheathe, guns say holster |
| Unreal forums and tutorials | "Weapon Back Holster" (UE5 community tutorial), "Sword Draw and Sheathe Function", "socket" | dev wording mixes both |
| Skyrim mods | "Dual Sheath Redux", "BackshieldsSE" / "shield on back" | shields described as "on back" |
| itch.io pixel packs | "sword in back" idle and walk frames | plain description, no verb |

Rough tally: sheathe family 8 games plus most melee assets; holster family 4 sources, all gun-centric or engine tutorials; plain "put away", "hide" or "stow" 3, mostly in press and guides rather than as the official label. The paired opposite is almost always "Draw" (FFXIV, Skyrim "Ready", Stalker 2, Unreal threads).

## Top three terms

1. **Sheathe (Draw/Sheathe)**. Most common official label in fantasy and RPG games, which is the genre our 2D pixel users mostly make. Games stretch it to every weapon, shields, bows and staves included (FFXIV, ESO, Monster Hunter, WoW). Weakness: the literal meaning is a blade in a scabbard, and non-native players sometimes confuse "sheath" (noun) and "sheathe" (verb). Localizes well (de "Waffe wegstecken", ja 納刀).
2. **Holster (Holster/Unholster)**. Standard for guns in shooters and open-world games (RDR2, Cyberpunk, GTA), and common in engine tutorials as a generic dev word ("weapon back holster" in UE5). Reads as guns-only to most players; odd for a shield or staff.
3. **Put away (also hide, stow)**. Plain English used by guides across every genre ("put away sword, shield, staff"); fits any item and any body spot. Rarely the official keybind label; "Stow" itself appears mainly in press wording and military or survival games, so it is understood but not a gaming convention.

Item fit: Put away and Stow work for anything (sword, shield, bow, staff, gun). Sheathe works by game convention for any weapon but literally only for blades; least natural for shields. Holster is guns (and sidearms) only for players.

## Recommendation

Keep **Stow** as the label: it is generic across items and body targets (back now, waist or leg later), which Sheathe, Holster and "on the back" are not. Pair it with **Sheathe** as the secondary term, because it is the word fantasy players and indie devs recognize most for this exact toggle, and games already apply it to shields, bows and staves. Use it in the hint, tooltip and search keywords, not as a second label, for example section "Stowed look" with the hint "Like sheathing: how the item looks put away on the body." Use **Draw** as the opposite verb everywhere (Attack draws the item), matching Draw/Sheathe conventions. Add "holster" as a search keyword only, for gun users.

Plain explanation for casual users: "Stowing puts a held item away on the character's body, like sheathing a sword or slinging a shield on the back, and drawing brings it back to the hand."

Localization note: translators should use each language's established game term for sheathing (納刀, 收刀, Waffe wegstecken, rengainer), not a literal "store".

## Sources

- Skyrim controls: https://en.uesp.net/wiki/Skyrim:Controls, https://skyrim.wiki.fextralife.com/Controls
- FFXIV: https://na.finalfantasyxiv.com/game_manual/operation/, https://ffxiv.consolegameswiki.com/wiki/Sheathe_Weapon, https://ffxiv.consolegameswiki.com/wiki/Draw_Weapon
- ESO controls: https://en.uesp.net/wiki/Online:Controls
- WoW API: https://warcraft.wiki.gg/wiki/API_ToggleSheath, https://www.curseforge.com/wow/addons/smart-sheathe
- Monster Hunter: https://game.capcom.com/manual/MH4U/en/page-81.html, https://shacknews.com/article/128285/monster-hunter-rise-pc-controls-keybindings, https://www.destructoid.com/the-first-thing-youll-want-to-do-in-monster-hunter-rise-turn-on-gyro-aiming-turn-off-auto-sheathe/
- Elden Ring: https://www.gamerevolution.com/guides/703902-elden-ring-sheathe-weapon-put-away-sword-shield-staff-pc-ps5-ps4-xbox
- Witcher 3: https://www.nexusmods.com/witcher3/mods/9257, https://thewitcher3.wiki.fextralife.com/Controls
- RDR2: https://strategywiki.org/wiki/Red_Dead_Redemption_2/Controls
- Cyberpunk 2077: https://www.pcgamer.com/how-to-cyberpunk-2077-holster-weapon-pc, https://www.gamesradar.com/cyberpunk-2077-holster-gun-put-away-weapon
- GTA VI: https://www.bisecthosting.com/blog/gta-vi-controls-guide-all-console-key-bindings
- Stalker 2: https://support.stalker2.com/hc/en-us/articles/27929320406929, https://shacknews.com/article/142280/how-to-hide-stow-weapon-stalker-2
- Unity Asset Store: https://assetstore.unity.com/packages/tools/animation/sheath-script-130587, https://assetstore.unity.com/packages/3d/animations/sword-sheath-animset-195119, https://assetstore.unity.com/packages/audio/sound-fx/weapons/sword-sheathe-and-unsheathe-sound-effects-296525, https://marketplace.unity.com/packages/templates/systems/hq-fps-weapons-177306, https://assetstore.unity.com/packages/templates/systems/inventory-and-weapon-modding-icwm-89433
- Unreal: https://forums.unrealengine.com/t/community-tutorial-how-to-make-a-simple-weapon-back-holster-in-unreal-engine-5/922693, https://forums.unrealengine.com/t/sword-draw-and-sheathe-function/2399991
- Skyrim back mods: https://www.nexusmods.com/skyrimspecialedition/mods/17763, https://www.nexusmods.com/skyrimspecialedition/mods/3182
- itch.io: https://atari-boy.itch.io/oldherocharacter

Gaps: no source found for a Destiny 2 or GTA V stow keybind, Godot tutorials, Terraria-likes (no stow mechanic surfaced), Baldur's Gate 3 or Dragon's Dogma 2.
