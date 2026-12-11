# Research round 2: how game creators get sections visited without forcing them

Date: 2026-12-10. Question: how do game character creators get players to visit the important sections without a forced wizard, and what evidence says each pattern works or fails? Background on composition and progressive disclosure is in `research-mmo-creators.md` (round 1) and is not repeated here.

## Summary

1. No creator I checked solves "visit every section" with tab markers alone. The creators that care about a consequential choice do one of three things: put it first (race and class before looks in WoW, FFXIV, GW2, Lost Ark, Veilguard), restate it at commit (Cyberpunk's Summary tab, Diablo IV's realm popup, Skyrim's "are you happy" prompt), or make it cheap to change later (Elden Ring, Starfield, Animal Crossing, WoW Barber).
2. Defaults are sticky, so the default is the design. Fewer than 5% of Word users changed any setting; 13% of Mass Effect players used the default Shepard; half of Mass Effect 3 players never changed the face.
3. The best documented "missed section" failure is Dragon Age: The Veilguard: the Inquisitor step sits after the main Rook steps, players skipped it and found out 20 hours later, and it cannot be edited after creation.
4. Linear wizards (FFXIV, GW2, Elden Ring's list) do get every step seen, but NN/g warns they cost clicks and limit control; that cost is fine for a once-per-account MMO hero and wrong for a tool used dozens of times.
5. Warning markers ("!") are used only for required, incomplete choices (D&D Beyond, Sims 4's blocked checkmark). None of the creators uses a marker for "optional, not yet looked at". A marker on an optional tab would be a false alarm.
6. Free tabs plus an always-available finish is the norm for avatar editors (Memoji, Mii, Picrew, Sims 4, Bitmoji, Xbox), where nothing is costly or permanent.
7. Recommendation: keep tabs and the pinned Create; solve the problem by showing the three hard-to-change Game view values as a tappable summary line beside the Create button, and test that first. A "Next: Game view" walk and a first-time confirm sheet are backup options.

## Method and limits

Web search and page reads, December 2026. Many pages (EA forums, PC Gamer, some Steam threads, the GDC schedule, D&D Beyond support) refused automated reads; for those I used the search engine's excerpt and say so. I could not watch videos or query the Game UI Database, so most button placements are from guides, not screenshots. Claims I could not tie to a source are marked "unverified (from memory)". Path of Exile 2, VRChat and Zepeto were dropped: they have little or no multi-section creator relevant to this question, and I found no useful sources in the time available.

## Comparison table

Columns: (1) navigation model, (2) where Finish lives, (3) section state markers, (4) review or confirm, (5) how expensive choices are flagged, (6) randomize or presets, one-press finish, (7) how deep options stay quiet, (8) documented complaints or praise.

| Creator | 1 Navigation | 2 Finish | 3 State markers | 4 Review / confirm | 5 Expensive choices | 6 Random / presets | 7 Deep options | 8 Complaints / praise |
|---|---|---|---|---|---|---|---|---|
| Baldur's Gate 3 | Free tabs (Origin, Race, Class, Background, Abilities, Appearance) plus a Next button; jump any time | Unverified where Accept sits (from memory: bottom right, always visible) | Steam report of "Choices Pending" blocking continue | Persistent "Character Results" panel lists race, class, abilities, spells, skills | Wiki: race and body type locked; class respec and Magic Mirror later | Seven premade origin heroes; random element in appearance | Appearance sub-menus on right edge | Players regret rushed looks and asked for a change option (later added via Magic Mirror) |
| World of Warcraft | Two stages: race/class, then customize, then name (round 1) | End of flow | None found | None found | Race and class permanent; name change is paid | Randomize button (round 1) | New-player mode hides racial abilities (round 1) | User testing found "anxiety around finalizing" (round 1) |
| Final Fantasy XIV | Linear wizard: race, appearance, nameday and deity, class, world, name | Last step | None found | None found ("Is this okay" prompt unverified) | Deity has no effect; world can be visited later; race change paid (round 1) | Presets via saved appearance data | Face choice gates later options | "No way to make a horrible-looking character" (round 1) |
| Guild Wars 2 | 10-step wizard ending in biography questions | Last step | None found | None found | Race, profession, biography locked forever; looks fixable with paid kits | Not checked | Biography is plain multiple choice | Players asked to edit biography; support said no |
| Black Desert / Lost Ark / ESO | Preset then detail (round 1) | Not checked | None found | None found | Class first in Lost Ark (round 1) | ESO randomize with per-option locks (round 1) | BDO "far overkill for most players" (round 1) | See round 1 |
| Elden Ring | Flat menu list: Base, Create Character (name, body, age, origin, keepsake, base template), Detailed Appearance, Finish | "Finish" is the last list entry, reachable any time | None | None found | Wiki: origin and keepsake "permanent" after Finish; name and look editable later | 10 origins, 10 base templates, "Similar Face" gives 15 random nearby faces | Detailed Appearance is its own entry | Praised for presets; not checked further |
| Dragon's Dogma 2 | Not checked in detail | Not checked | None found | None found | Full re-edit needs Art of Metamorphosis (about 500 Rift Coins, also sold for real money) | Presets (from memory) | Not checked | Real-money re-edit item drew criticism; a mod gave 99 copies |
| Monster Hunter Wilds | Not checked | Not checked | None found | None found | Re-edit needed paid vouchers; Capcom announced free, unlimited re-edits with the 2027 expansion | Not checked | Hair, makeup, clothes editable free in tent | Vouchers "widely hated" and removed |
| Dragon Age: The Veilguard | Ordered steps: lineage, appearance, class, faction, then Inquisitor and past choices, then Finalize | Finalize screen at end | None found | None found | Class, lineage, identity locked; Inquisitor and past choices only editable in the initial creator | Head and body presets, three-way body morpher | Four lighting scenes | Players missed the Inquisitor step and learned after 20 hours |
| Cyberpunk 2077 | Tab sequence: Lifepath, body type, appearance, attributes, Summary | Summary is last tab; finish from there | None found | Summary tab lists earlier choices, return to any tab to fix | Appearance was locked at launch; no warning found | Premade Vs | 14 appearance categories | Kotaku: controls "atrocious", can never change appearance |
| Starfield | Three steps: Biometric ID, Background, Traits | End | None found | Unverified (from memory) a final confirm | Background locked; Biometric ID editable later at genetics labs; traits partly removable | Preset faces (from memory) | Detail inside Biometric ID | Not checked |
| Skyrim | One race menu with categories; press R to name and confirm | Key prompt at any time | None | Prompt asks if you are happy with the character | Name, race, gender fixed; looks changeable later for 1,000 gold (DLC) | Race presets (from memory) | Mods (RaceMenu) add depth | Not checked |
| Diablo IV | Class, customize, name; then Start Game | Start Game | None | Popup after Start Game asks Seasonal or Eternal realm | Hardcore and Skip Campaign are permanent (guides) | Not checked | Not checked | Players miss the realm choice (unverified) |
| Pathfinder WotR | Top tab bar plus bottom Next; Next disabled until a step is complete | Last step | Next stays disabled; top tabs still navigate | Not checked | Not checked | Pregenerated characters (from memory) | Many steps | Players stuck when Next stays disabled |
| D&D Beyond builder | Numbered step bar, clickable, plus Quick Build option (from memory) | Character sheet button turns from grey to white when ready | "(!)" icon on anything needing attention | Sheet is the review | Not flagged; everything editable later | Quick Build (from memory) | Optional choices inside steps | Bug reports of "character incomplete" with all filled |
| Mass Effect (all) | Start menu: default male, default female, or custom "New ID" | Default is one press | None | None | Background and class set by defaults | Two default Shepards; face codes | Custom creator behind New ID | 13% used default male Shepard |
| The Sims 4 CAS | Free panels around the Sim (from memory: click body parts) | Checkmark bottom right, always visible | Checkmark blocks if trait or aspiration missing (excerpt) | None | Everything editable later | Randomize dice (from memory) | Detailed edit mode (from memory) | Free form widely praised (unverified) |
| inZOI | Free categories | Not checked | None found | None found | Not checked | Face presets first, partial presets for face or outfit | AI text-to-texture behind a star icon | Not checked |
| Animal Crossing NH | Few short choices at start | End | None | None | Name fixed; face, skin, hair editable at mirror | Not checked | Unlocks later | Not checked |
| Mii (Switch) | Start: scratch or Look-Alike list, then category tabs | "Done", always available | None | None | All editable later | Look-Alike list with Refresh All | None | Not checked |
| Apple Memoji | Horizontal category tabs, opens on skin tone | "Done" top right, always available | None | None | All editable later | None | None | Not checked |
| Bitmoji | Selfie suggested first, then one page per feature | "Save" top right, or on the last page | None | None | All editable later | Selfie generates the start | Outfits in a separate closet | Not checked |
| Xbox avatars | Pick a preset or Shuffle, then Customize and Style | Save | None | None | All editable later | Presets and Shuffle are the first screen | Customize vs Style split | Not checked |
| Ready Player Me | Body type, then photo or template, then editor | "Enter Hub" top right (third party) | None | None | Editable later | Selfie or template | Not checked | Not checked |
| Picrew | Part tabs | Done/Finish button, always available | None | None | None | Die icon randomizes or resets | Not checked | Not checked |
| Hero Forge | Nested menus (Pose, Base, Gear) | Purchase (from memory) | None found | None found | Price is the commitment | Not checked | Kitbash and pose detail in submenus | Not checked |

## Patterns

### 1. Put the consequential choice first

Who: WoW, FFXIV, GW2, Lost Ark, Veilguard, Diablo IV, Starfield. Race, class or background comes before cosmetics.

For: the player cannot reach the fun part without passing the important choice. In WoW and Lost Ark the class step also previews play (round 1).

Against: Veilguard shows the flip side. Its late, optional step (Inquisitor and past choices) came after the long appearance editor, and players skipped it. EA staff confirmed it can only be changed "while you are in the initial Character Creator" (search excerpt of the EA forum). Anything placed after the part players care about most is at risk.

Cost: low. It is an ordering decision, not a new control. It does not force anything if the first section is pre-filled with a good default.

### 2. A summary at commit

Who: Cyberpunk 2077 (Summary tab is the last tab, "you will be able to fix it quickly by returning to the specified tab"), BG3 (a persistent "Character Results" panel), Skyrim (prompt asking if you are happy), Diablo IV (realm popup after Start Game), D&D Beyond (the sheet is the review).

For: it shows the player the choices they did not touch, at the moment they are about to commit, without making them visit anything. It targets exactly the "didn't notice" failure.

Against: modal prompts get clicked through (general UX knowledge, unverified (from memory) for games specifically). Diablo IV's realm popup is the most consequential choice placed at the least attentive moment; I found guides explaining it but no data on mistakes. A separate Summary tab only helps players who go to it.

Cost: low for an inline summary; medium for a modal, which adds a click to every creation.

### 3. Next walks the sections while finish stays available

Who: BG3 (Next button plus free tabs), Pathfinder WotR (top tabs plus bottom Next), Cyberpunk (tab bar in order, finish from Summary). Avatar editors keep Done always visible but have no Next.

For: the primary button teaches the order and hands over the next section without blocking. NN/g recommends naming the destination ("labels like Next give weak cues, so name the step") and showing the whole process.

Against: when Next is disabled until a step is complete, players get stuck (Pathfinder Steam threads). When both Next and Finish are visible, it is unclear which is primary. I found no source with data on this pattern.

Cost: medium. Two actions in the footer; the label changes per tab.

### 4. Warning or incomplete markers on sections

Who: D&D Beyond ("things that require your attention will be marked with an icon (!)", support article excerpt; the sheet icon turns white when ready), Sims 4 (checkmark will not continue if trait or aspiration is missing), BG3 ("Choices Pending").

For: strong for required choices. The player knows exactly where to go.

Against: every example marks required, incomplete work. When markers misfire, users report being blocked ("character incomplete" with everything filled, D&D Beyond forum). No example marks an optional, defaulted section as "not yet seen". Using a warning mark for a section with a valid default would teach users that the mark means nothing.

Cost: low to build; high trust cost if wrong.

### 5. Presets or randomize first, detail later

Who: Mass Effect (default Shepard in one press), Xbox (presets or Shuffle as the first screen), Mii (Look-Alike), Elden Ring (origins and base templates; "Similar Face"), Bitmoji and Ready Player Me (selfie), inZOI and Lost Ark (preset then sliders), ESO (randomize with locks).

For: a game developer article on face customization tests reports players "not knowing where to start" and ending up with presets; it recommends a simple mode and templates. Defaults are what most people keep: Spool found fewer than 5% of Word users changed any setting; 13% of Mass Effect players used the default Shepard; half of Mass Effect 3 players never changed the face; Larian's "most popular choices" produced a generic character; Roblox users who never edited the default avatar formed a distinct, less engaged cluster.

Against: presets alone read as cheap (New World, round 1). Low change rates also mean people do not discover what they skipped.

Cost: low. This is already the app's model: a description plus good defaults.

### 6. Make it cheap to change later instead of flagging it

Who: Elden Ring, Starfield (genetics labs), WoW (Barber), BG3 (Magic Mirror, class respec), Animal Crossing (mirror), Monster Hunter Wilds (vouchers removed in 2027). Paid re-edits (Wilds vouchers, Dragon's Dogma 2's Art of Metamorphosis) drew the strongest complaints I found.

For: removes the need to force a visit at all. Capcom reversing its paid re-edit is the clearest evidence that players hate paying to fix a creation choice.

Against: not always technically possible (GW2 biography; Veilguard Inquisitor).

Cost: product and engineering, not UI.

### 7. Linear wizard

Who: FFXIV, GW2, Elden Ring's menu (a list you walk top to bottom, with Finish last), Veilguard.

For: every step is seen. NN/g recommends wizards "for novice users or infrequent processes".

Against: NN/g also says wizards "limit the users' control and creativity" and cost clicks; for repeated tasks it suggests "another faster alternative". GW2's ten steps fit a once-per-account hero, not a tool used many times a session.

Cost: high for repeat users. The owner already ruled this out.

## What transfers and what does not

The app differs from games in five ways that matter:

1. **One required input, everything else defaulted.** Games mark required, incomplete sections (pattern 4). Here nothing optional is ever incomplete, so warning markers do not transfer. A quiet "you have not looked at this" dot is untested anywhere I found.
2. **The commit costs money and about 2 minutes.** In games, the commit is free and the regret comes later. Here the commit moment is already a deliberate pause, so a summary at commit (pattern 2) costs almost nothing extra in attention. It transfers well, and the closest analogue is Cyberpunk's Summary, which is the last-chance view of earlier choices.
3. **Three choices are hard to change later.** Games handle this by putting them first (pattern 1) or making them cheap later (pattern 6). Pattern 6 is not available here (a new size means new generations). Pattern 1 transfers partly: the description is the natural first thing, so the hard choices cannot literally come first, but they can be visible on the first screen.
4. **Defaults stick.** All the evidence (Spool, Mass Effect, Roblox, Larian) says most people will ship the defaults. So the most important design act is choosing the right defaults for directions, camera and size, and making them visible, not making people visit a tab. If defaults are right for most users, a missed Game view tab is harmless for most users.
5. **One shell, four flows of 1 to 4 sections.** Anything that depends on a fixed step count (a numbered bar, "Next" on every tab) behaves oddly in New move and New state, which often finish in one press. Patterns that live beside the Create button (a summary line) scale down to one section without changes. "Next" disappears when there is one section, which is fine, but it means the shell has two footer states.

What does not transfer: linear wizards (owner rejected, and wrong for a repeated task), warning markers on optional sections, randomize as the main start (a text prompt is the start; an "Inspire me" example prompt is the closest equivalent and was covered in round 1), and paid re-edit models.

## Recommendation candidates

Ranked by expected value for effort, with the first one to test first.

### 1. Commit summary line beside Create (test first)

Above or inside the pinned footer, show the hard-to-change values as one line of chips: "8 directions · Side view · 64 px". Each chip opens the Game view tab focused on that control. The line is present in every tab, so the user sees the values at the moment they press Create, even if they never open Game view. New item, move and state show their own one or two key values, or nothing.
Evidence: Cyberpunk Summary, BG3 Results panel, Diablo IV realm popup (pattern 2) and the stickiness of defaults (pattern 5).
Risk: chips become wallpaper and are ignored; the footer grows on small screens. Measure with a 5-user test: ask people to make a character for a top-down game and see whether they change camera without prompting.
Why first: cheapest, no new step, works in all four flows, and targets exactly the three expensive choices instead of all sections.

### 2. Hard choices on the first tab

Fold a compact Game view row (directions, camera, size as small segmented controls) into the bottom of the Describe tab; leave the full Game view tab for explanations and previews, or drop it. Body stays its own tab.
Evidence: pattern 1 (consequential choices come first) and Elden Ring's single list that keeps everything on one page.
Risk: Describe stops being a calm single-purpose screen; three more controls near the prompt may make casual users think they must set them. Duplicated controls across tabs can confuse.

### 3. "Next: Body" walks the tabs, Create stays available

On every tab except the last, the footer has a secondary "Next: Game view" (destination named, per NN/g) beside the primary Create. Never disabled. On the last tab, only Create. Single-section flows show only Create.
Evidence: BG3 and Pathfinder pair Next with free tabs (pattern 3); NN/g on descriptive labels.
Risk: two buttons compete and many users still press Create first; no data found that this changes behavior. Adds a second footer state across flows.

### 4. First-time confirm sheet

The first time a user creates a character (or whenever Game view was never opened), Create opens a short sheet: the three Game view values with "Change" links, the cost, and "Create". Later creations skip it, with a setting to turn it back on.
Evidence: Skyrim's prompt and Diablo IV's realm popup (pattern 2); WoW found new players anxious about finalizing (round 1), so a calm confirmation may help.
Risk: an extra click on a paid action, and confirmation blindness after the first time. It treats the symptom at the moment of least attention.

### 5. Quiet "not reviewed" dots on optional tabs

A small neutral dot on Body and Game view until opened once per session or per user; never a warning icon.
Evidence: weak. Markers in D&D Beyond, Sims 4 and BG3 all mean "required and incomplete" (pattern 4). I found no game using a marker for optional sections.
Risk: users read it as an error or as required, which contradicts "no setting is required". Lowest priority.

Critical view: the evidence does not show that tabs plus a pinned Create is broken. It shows that games protect expensive choices by placement, by restating them at commit, or by making them cheap later, not by forcing visits. Here the right fix is candidate 1, optionally combined with candidate 2, plus effort on the defaults themselves (for example, defaulting camera and size from the user's last character or project, which NN/g also recommends: reuse past selections as defaults).

## Sources

- https://bg3.wiki/wiki/Character_creation : BG3 sections; race, body type and background locked; Magic Mirror for appearance.
- https://www.gamepressure.com/baldurs-gate-iii/character-creation/z0d2df : BG3 free movement between fields, blue Next button, Character Results panel, seven premade heroes (may reflect an early access build).
- https://wccftech.com/baldurs-gate-3-guide-character-creation-explained/ : BG3 jump between pages without losing changes.
- https://steamcommunity.com/app/1086940/discussions/0/6045572169624929303 : BG3 "Choices Pending" report (search excerpt only).
- https://www.gamepressure.com/cyberpunk-2077/character-creation/z6c78d : Cyberpunk flow and Summary tab used to review and return to tabs.
- https://primagames.com/gaming/cyberpunk-2077-character-creation-guide : Cyberpunk Summary as last tab, appearance locked (search excerpt).
- https://kotaku.com/cyberpunk-2077-s-character-creator-the-kotaku-review-1845882374 : Cyberpunk controls criticized, appearance never changeable.
- https://eldenring.wiki.gg/wiki/Character_Creation : Elden Ring menu list, Finish last, origin and keepsake permanent, base templates, Similar Face.
- https://gameinformer.com/exclusive/2024/06/27/a-deep-dive-into-dragon-age-the-veilguards-expansive-character-creator : Veilguard step order, locked choices, Mirror of Transformation, lighting scenes.
- https://forums.ea.com/discussions/dragon-age-the-veilguard-discussion-en/missed-inquisitor-and-past-choices-options-/5007270 : player missed Inquisitor step (search excerpt; page refused reads).
- https://forums.ea.com/discussions/dragon-age-the-veilguard-discussion-en/missed-inquisitor-creation-/5009411 : more reports, staff says only editable in initial creator (search excerpt).
- https://deltiasgaming.com/?p=76041 : Inquisitor customization comes after Rook steps, before Finalize (search excerpt).
- https://www.videogamer.com/guides/starfield-character-creator : Starfield Biometric ID changeable later at genetics facilities (search excerpt).
- https://www.gamepressure.com/starfield/character-creator/zb10e32 : Starfield traits cannot be changed, some removable (search excerpt).
- https://www.gamesradar.com/skyrim-character-creation-builder-guide-how-to : Skyrim confirm prompt asking if you are happy (search excerpt).
- https://skyrim.wiki.fextralife.com/Character+Creation : Skyrim appearance change later for 1,000 gold; name, race, gender fixed (search excerpt).
- https://www.pcgamer.com/diablo-4-seasonal-character-how-to-start : Diablo IV realm chosen after Start Game (search excerpt).
- https://www.trueachievements.com/game/Diablo-IV/walkthrough/2 : Diablo IV hardcore and skip campaign permanent (search excerpt).
- https://steamcommunity.com/app/1184370/discussions/0/6516193260175504579 : Pathfinder WotR Next not enabling at deity step (search excerpt).
- https://steamcommunity.com/app/1184370/discussions/0/3165461141531092594 : Pathfinder WotR bottom Next disabled while top navigation works (search excerpt; thread identity per search engine).
- https://dndbeyond-support.wizards.com/hc/en-us/articles/7747193953556-Miscellaneous-Features : D&D Beyond "(!)" attention icon, sheet icon grey to white (search excerpt).
- https://www.dndbeyond.com/forums/d-d-beyond-general/bugs-support/47455-cant-complete-my-character-sheet?comment=23 : "character incomplete" blocking reports (search excerpt).
- https://www.engadget.com/2011/07/19/bioware-13-of-mass-effect-players-use-default-hero-18-play-f/ : 13% of Mass Effect players used default Shepard.
- https://gameinformer.com/b/news/archive/2014/05/16/bioware-shares-more-mass-effect-customization-data.aspx : 50% of Mass Effect 3 players changed the face (80% FemShep, 42% male).
- https://screenrant.com/mass-effect-remastered-legendary-character-customization-creation-femshep/ : Legendary Edition default male, default female or New ID (search excerpt).
- https://archive.uie.com/brainsparks/2011/09/14/do-users-change-their-settings/ : fewer than 5% of users changed any setting (search excerpt).
- https://gamepressure.com/newsroom/baldurs-gate-3-devs-disappointed-with-lack-of-player-creativity/zf263d : Larian recreated the most popular choices; generic result.
- https://about.roblox.com/newsroom/2021/10/avatars-identity-metaverse-part-1 : cluster of users who never edited the default avatar, less engaged, causality unclear.
- https://www.nngroup.com/articles/wizards/ : wizard definition, use for novices and infrequent tasks, show the process, descriptive button labels, reuse past selections as defaults, wizards limit control.
- https://www.gamedeveloper.com/design/how-to-help-non-professional-players-better-customize-their-character-faces- : players "not knowing where to start", use presets; simple and expert modes, templates, text-description assistance.
- https://schedule.gdconf.com/session/customizing-a-billion-lightsabers-star-wars-jedi-survivor-ux-workbench/899418 : GDC 2024 talk on 10 customization UI iterations and player menu blindspots (search excerpt; no recording found).
- https://www.gamesradar.com/games/monster-hunter/capcom-is-finally-removing-scummy-character-customization-vouchers-from-monster-hunter-wilds-players-immediately-dance-on-their-grave/ : Wilds paid re-edit vouchers removed, free re-edit with 2027 expansion (search excerpt).
- https://store.playstation.com/en-us/product/UP0102-PPSA07862_00-TICKET0000000013 : Wilds voucher consumed on save; tent edits free (search excerpt).
- https://Gamespot.com/articles/dragons-dogma-2-change-appearance-character-pawn-guide/1100-6522013/ : Dragon's Dogma 2 Art of Metamorphosis for 500 Rift Coins (search excerpt).
- https://www.pcgamer.com/games/rpg/theres-already-a-dragons-dogma-2-mod-to-get-99-copies-of-the-change-appearance-item-capcom-is-selling-for-real-money : re-edit item sold for real money, modded around (search excerpt).
- https://wiki.guildwars2.com/wiki/Character_creation : GW2 steps; race and profession unchangeable; paid makeover kits.
- https://en-forum.guildwars2.com/topic/83523-ability-to-change-personal-story-aspects : GW2 biography cannot be changed (search excerpt).
- https://ffxiv.consolegameswiki.com/wiki/Character_creation : FFXIV step order.
- https://warcraft.wiki.gg/wiki/Character_creation : WoW flow race/class, customize, name; race and class permanent (search excerpt).
- https://www.ea.com/games/the-sims/the-sims-4/new-player-hub/create-a-sim : Sims 4 Create a Sim (listed; not read).
- https://forums.ea.com/discussions/the-sims-4-gameplay-en/sims-4-cas/8702869 : Sims 4 checkmark lower right to leave CAS (search excerpt).
- https://pixeltwelve.com/guides/the-sims-4-create-a-sim-first-household-guide : Sims 4 checkmark blocked by missing trait or aspiration (search excerpt).
- https://www.playnews.gg/en/guides/inzoi-2026-mastering-create-a-zoi-and-generative-ai : inZOI text-to-texture behind a star icon (search excerpt).
- https://www.pcgamer.com/games/life-sim/inzoi-character-studio-tips : inZOI choose face preset first (search excerpt).
- https://nintendo.co.uk/Support/Nintendo-Switch/Can-I-Change-My-Character-s-Appearance-Animal-Crossing-New-Horizons--1747981.html : Animal Crossing mirror changes appearance any time (search excerpt).
- https://www.nintendo.com/au/support/articles/how-to-create-edit-or-delete-a-mii-on-nintendo-switch-2/ : Mii from scratch or Look-Alike, Refresh All, Done (search excerpt).
- https://support.apple.com/111115 : Memoji customize then tap Done (search excerpt).
- https://www.macrumors.com/how-to/create-memoji-ios-12/ : Memoji Done top right, opens on skin tone (search excerpt).
- https://businessinsider.in/tech/how-to/how-to-create-edit-or-delete-a-personalized-bitmoji-on-your-iphone/amp_articleshow/78584347.cms : Bitmoji selfie start, page by page, save at top (search excerpt).
- https://support.microsoft.com/help/4026375 : Xbox Avatars preset or Shuffle, then Customize and Style (search excerpt).
- https://www.vr-wave.store/en-be/blogs/best-game-on-oculus-quest/ready-player-me-vs-vroid-studio-a-step-by-step-avatar-creation-tutorial : Ready Player Me Enter Hub top right (third party, search excerpt).
- https://docs.readyplayer.me/for-partners/become-a-partner : Ready Player Me asks body type first (search excerpt).
- https://support.picrew.me/en/?p=3060 : Picrew Dress-Up Maker, Finish button (search excerpt).
- https://marblemaker.carrd.co/ : Picrew die icon randomizes or resets, Done button (fan guide, search excerpt).
- https://heroforge.com/site-tips : Hero Forge nested Pose and Base menus (search excerpt).
- `research-mmo-creators.md` (round 1, same folder) : WoW, FFXIV, BDO, Lost Ark, ESO, New World notes referenced as "round 1".
