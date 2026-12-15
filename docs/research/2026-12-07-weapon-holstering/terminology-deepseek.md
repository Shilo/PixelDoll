# Terminology: stow, sheathe, holster

Research note for the stowed-look feature. Checked live game controls, wikis, guides, asset listings and code on Dec 7, 2026. PixelDoll's main term is already "Stow"; this note tests that choice and picks a partner term.

## Ranking

| Rank | Term | Why it ranks here | Works for |
| --- | --- | --- | --- |
| 1 | **Sheathe / sheathed / unsheathe** | The default label in most games' control menus. Highest instant recognition among players and in 2D sprite packs, where "Idle, Sheathed" and "Walk, Sheathed" are standard sheet names. Literally means a blade going into a scabbard, but shipped games already apply it to bows, staves and shields. | Any held item in practice. Best fit: swords, daggers, axes. Weakest fit: shields (no scabbard), but WoW and ESO still use "sheathe" while a shield hangs on the back. |
| 2 | **Stow / stowed** | Generic verb for putting an item away anywhere on the body or a mount, with no implication about scabbard or gun. Official in Guild Wars 2, Destiny 2 and ESO, and the rules word in D&D 5e 2024 and Baldur's Gate 3. Slightly less familiar as a weapon word to casual players, very familiar as an inventory word. | Any item, any slot (back now, waist or leg later). The only one of the three that is correct for swords, shields, bows and staves at once. |
| 3 | **Holster / holstered** | Extremely common in shooters and in game code, but reads as firearms to nearly everyone. Not used by fantasy MMOs for melee weapons. | Guns only. Wrong signal for a sword, shield, bow or staff. |

Raw familiarity puts holster close to stow. It drops to third for PixelDoll because the item set is sword, shield, bow and staff, and "holstered" on a shield is a visible mistake.

## Game and UI evidence

Official control labels and in-game wording, 14 titles checked:

| Game | Label or wording | Term |
| --- | --- | --- |
| WoW | "Sheathe/Unsheathe Weapons" (Z) | sheathe |
| FFXIV | "Draw/Sheathe Weapon" (Z) | sheathe, draw |
| ESO | "Ready Weapon/Sheathe Weapon" (Z); also "Stow Siege Weapon" | sheathe, stow |
| Skyrim | "Ready Weapon/Sheath Weapon" (R) | sheathe |
| Morrowind | "Ready Weapon/Sheathe Weapon" | sheathe |
| Guild Wars 2 | **"Stow / Draw Weapons"** | stow, draw |
| The Witcher 3 | sheathe/unsheathe (C) | sheathe |
| Monster Hunter | sheathe, "auto-sheathe" setting | sheathe |
| Destiny 2 | Handling affects "ready and stow speed" | stow |
| RDR2 | holster sidearms, stow long guns and horse weapons | holster, stow |
| GTA 6 | "Holster pistols, and stow or drop long guns" | holster, stow |
| Starfield | guide titled "How To Holster Weapon", body says "stow away their weapon" | holster, stow |
| Baldur's Gate 3 / D&D | "draw or stow a weapon" | stow, draw |
| Valheim (mod keybind list) | "Sheathe / unsheathe weapons" | sheathe |

Count: sheathe 8 of 14, stow 7 of 14, holster 3 of 14 (all firearms). "Draw" is the common opposite of all three, and "Ready" is the other common opposite in the Elder Scrolls games.

The split is consistent and useful: sheathe names the hand-weapon toggle in most menus, while stow names putting an object away somewhere on the body, a horse or a siege engine. That is exactly PixelDoll's action, which is why "Stow" is the better main term even though "Sheathe" is more common overall.

Links: [GW2 controls](https://wiki.guildwars2.com/wiki/Controls), [ESO controls](https://en.uesp.net/wiki/Online:Controls), [Skyrim controls](https://en.uesp.net/wiki/Skyrim:Controls), [Morrowind controls](https://en.uesp.net/wiki/Morrowind:Controls), [FFXIV Draw Weapon](https://ffxiv.consolegameswiki.com/wiki/Draw_Weapon), [WoW Z key](https://www.reddit.com/r/wow/comments/4f5v9g/question_about_sheathunsheath/), [Witcher 3 sheathe key](https://www.reddit.com/r/witcher/comments/3h7yzm/no_auto_sword_sheathe_unsheathe_mod/), [Monster Hunter auto-sheathe](https://www.reddit.com/r/MonsterHunterWorld/comments/11sr26j/new_player_here_why_does_my_weapon_keep_holstering/), [Destiny handling and stow speed](https://farewelld2.github.io/), [RDR2 stow on horse](https://www.reddit.com/r/reddeadredemption/comments/becgls/how_do_i_stow_weapons_on_my_horse/), [GTA 6 guide](https://www.redbull.com/us-en/gta-6-beginners-guide), [Starfield](https://www.dualshockers.com/starfield-how-to-holster-weapon/), [BG3 draw or stow](https://steamcommunity.com/app/1086940/discussions/0/3944650462442769138/).

## Indie-dev and asset evidence

- 2D pixel packs name the state "sheathed": "Draw Sword; Sheath Sword; Idle, Sheathed; Walk, Sheathed" ([Otsoga, Swordswoman](https://otsoga.itch.io/swordswoman)), "Back Sheathed Swords" ([finalbossblues](https://www.patreon.com/cw/finalbossblues/sitemap)), and buyer requests for "a sheathed sword idle" ([ZeggyGames](https://zegley.itch.io/2d-platformermetroidvania-asset-pack/comments?before=393)). This is the strongest term for discovery when devs shop for art.
- itch.io search counts are small and noisy but point the same way: "sheathed" 7 projects (3 game assets), "holstered" 6 (2 assets), "unsheathe" 3, "stow" 1 (a Godot inventory asset, unrelated to weapons). The word "stow" barely appears in weapon art listings today.
- Code is gun-biased: GitHub repository search returns 52 for "holster weapon" (mostly GTA/FiveM gun scripts), 11 for "sheathe weapon", 2 for "stow weapon". The stow hit is telling: a GTA V plugin described as showing "a stowed weapon on characters", the same on-body meaning PixelDoll needs ([BackWeapon](https://github.com/willpv23/BackWeapon)).

## Recommendation

**Keep "Stow" as the main term, and pair it with "Sheathed".** Put the pair where a user first meets the feature, for example a section titled "Stowed look" with the helper line "Sheathed: put away on the back instead of held." "Sheathed" carries the recognition that "stow" lacks, matches the sheet names devs already search for, and shipped games apply it to bows and staves, so it does not contradict the item type in most cases. It is only a helper synonym, not a second control label, so per-item copy for shields and bows can stay generic without adding UI states.

Do not use "Holstered" in the UI: it signals firearms, and the feature is item-agnostic. If an action label is needed, use "Draw" for the reverse (Guild Wars 2's "Stow / Draw Weapons" is the direct precedent), and keep "Held" and "Stowed" as the two state names.

Plain explanation for casual users: "Stowed means the item is put away on the character's back instead of being held in their hand."

## Limits

The 14-game count is a hand-picked sample weighted toward games with public control docs, not a frequency study. Search result counts come from itch.io and GitHub keyword matching on titles and descriptions, so they measure naming, not player vocabulary. Shield-on-back usage of "sheathe" is observed game behavior (WoW), not a documented rule.
