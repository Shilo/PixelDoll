# Research: how top MMOs and RPGs design character creation

Date: 2026-12-09. Scope: layout and interaction patterns from best-regarded game character creators, and what transfers to PixelDoll's creation screens (New character, New item, New move, New state).

## Executive summary

The best creators share one shape: **the subject fills the screen, one compact rail of categories sits at an edge, and the player starts from a finished preset rather than a blank form.** WoW's Shadowlands redesign is the clearest documented case: Blizzard removed side art because it "took focus away from your character," spotlit the model with a vignette, hid racial ability text from new players, and previewed options on hover. Presets ("base templates") are universal, from Elden Ring to Diablo IV to Dragon's Dogma 2, and Larian deliberately used presets instead of face sliders so custom characters would not look "mediocre."

The loudest player complaints are not about too few options. They are about **commitment anxiety** (Blizzard saw new players fear finalizing; Monster Hunter charges for re-edits and its voucher DLC is rated poorly) and **preview mismatch** (Monster Hunter World characters "looked better at creation"; Dragon Age Inquisition's green lighting). Games fixed these with lighting toggles, free standalone creators before launch, and cheap re-edit paths.

For PixelDoll, the slider-driven live preview does not transfer: every change is a paid, minutes-long generation. What does transfer: subject-first stage with the prompt as the hero control, preset and example starts, structured choices as visual tiles with instant local previews (size against the floor ring, direction count on a ring), one category rail, naming deferred and auto-suggested, a single confirm moment that names the cost and scope, and reassurance that the result can be reviewed and redone. Treat the confirm as a "send off" moment, not a form submit.

## Method and limits

- Research used web search over official developer posts, wikis, reviews, guides and player forums, December 2026. Search returned page excerpts; several full pages (notably paywalled PC Gamer pieces and the full Game Developer posts) could not be read in full. Claims are limited to what the excerpts state.
- Every game-specific claim below carries a URL. Statements marked **(unverified)** come from general knowledge or a single weak source and should be checked against footage (for example on the Game UI Database, https://www.gameuidatabase.com/, whose character-creation filter I could not query directly) before being relied on.
- Several sources are launch-era (2013 to 2022). Live games change; note dates.

## Per-game notes

### World of Warcraft (Shadowlands redesign, 2020)

The most thoroughly documented redesign, by Senior UI Designer Jeff Liu.

- **Layout:** race portraits on both sides of the screen, class icons along the bottom, character in the middle ([Blizzard preview](https://worldofwarcraft.blizzard.com/en-gb/news/23529005/shadowlands-preview-character-customization)). A large shadow at the screen edge works as a spotlight on the character; elaborate side art such as faction banners was removed "as they were too visually distracting and took focus away from your character" ([Liu, via Warcraft Secrets](https://warcraft-secrets.com/news/shadowlands-an-inside-look-at-the-character-creation-ui-redesign); [Blizzard forum post](https://us.forums.blizzard.com/en/wow/t/1121966)).
- **Progressive disclosure for newcomers:** new players see a different, simpler version: only core races, names labeled under portraits, racial abilities hidden by default ("We didn't want new players to worry about racial abilities") ([devtrackers copy of Liu's post](https://devtrackers.gg/warcraft/p/4aa62ebb-shadowlands-an-inside-look-at-the-character-creation-ui-redesign)).
- **Old pattern rejected:** the old layout had large preview portraits on the right that were "difficult to tell the difference between" ([same post](https://devtrackers.gg/warcraft/p/4aa62ebb-shadowlands-an-inside-look-at-the-character-creation-ui-redesign)).
- **Options:** appearance options moved into drop-down menus that preview on mouse-over in real time ([Warcraft Secrets summary](https://warcraft-secrets.com/news/shadowlands-an-inside-look-at-the-character-creation-ui-redesign); [Blizzard preview](https://worldofwarcraft.blizzard.com/en-gb/news/23529005/shadowlands-preview-character-customization)).
- **Camera:** in customization the camera zooms in and the background blurs "which makes the character pop" ([Liu post](https://us.forums.blizzard.com/en/wow/t/1121966)); players can zoom, reset camera, rotate and randomize ([Icy Veins](https://icy-veins.com/forums/topic/61637-an-inside-look-at-the-character-creation-ui-redesign)).
- **Confirm anxiety:** user testing showed "some new players had anxiety around finalizing their character" ([Blizzard forum post](https://us.forums.blizzard.com/en/wow/t/1121966)).
- **Re-edit:** one shared UI serves creation and the Barber Shop ([Engineer's Workshop](https://worldofwarcraft.blizzard.com/en-us/news/23564386/)); players can change new customizations at any Barber ([Blizzard preview](https://worldofwarcraft.blizzard.com/en-gb/news/23529005/shadowlands-preview-character-customization)).
- **Complaints:** PC Gamer's writer said the minimalism felt "empty instead of clean" and the round portrait buttons suited a thumb more than a mouse ([PC Gamer](https://www.pcgamer.com/world-of-warcraft-is-changing-its-character-creation-screen-for-the-first-time-ever-and-i-hate-it)); fans missed faction banners and "soul" ([Wowhead comments](https://classic.wowhead.com/news/improved-character-creation-previews-in-shadowlands-316321?page=2)).
- **Naming:** name entry at the end before Create **(unverified)**.

### Final Fantasy XIV

- **Step order:** race and gender first, then clan, then face, hair and details ([Console Games Wiki](https://ffxiv.consolegameswiki.com/wiki/Character_creation); [WePC](https://www.wepc.com/gaming/how-to-create-a-new-character-in-final-fantasy-xiv/)). The base face chosen changes which later options are available ([Console Games Wiki](https://ffxiv.consolegameswiki.com/wiki/Character_creation)). This is a wizard of tabbed steps with the model center stage **(layout unverified)**.
- **Guardrails:** DualShockers said there is "basically no way to make a horrible-looking character" ([DualShockers](https://www.dualshockers.com/review-final-fantasy-xiv/)). Choices with stat effects are minor ([Console Games Wiki](https://ffxiv.consolegameswiki.com/wiki/Character)).
- **Lighting and environment:** Dawntrail added a clock icon next to the background selector to change lighting by time of day, a brighter neutral option, and removed a vignette haze "to improve the visual accuracy of character looks" ([Pro Game Guides](https://progameguides.com/final-fantasy/ffxiv-dawntrail-benchmark-updated-with-further-graphic-improvements-after-player-feedback/); [GamesRadar](https://www.gamesradar.com/games/final-fantasy/final-fantasy-14s-dawntrail-benchmark-gets-a-glow-up-now-with-a-new-photo-studio-like-environment-and-less-soulless-eyes)).
- **Free sandbox before commitment:** the free official benchmark contains the creator and saves appearance data usable in the full game ([official benchmark](https://na.finalfantasyxiv.com/benchmark/); [appearance backup FAQ](https://na.finalfantasyxiv.com/uiguide/faq/faq-cbkup/bkup_looks.html)).
- **Re-edit cost:** race changes need a Fantasia, bought with real money ([Bounding Into Comics](https://boundingintocomics.com/2022/01/25/final-fantasy-xiv-character-creator-guide-what-can-be-changed-later-starting-classes-and-more)); Fantasia outfits get a 60-minute try-out window ([Pro Game Guides](https://progameguides.com/final-fantasy/ffxiv-dawntrail-benchmark-updated-with-further-graphic-improvements-after-player-feedback/)).

### Black Desert Online

- **Depth as identity:** widely called the gold standard for MMO creators ([MMOGames](https://www.mmogames.com/articles/archives/exploring-depths-black-deserts-character-creator); [Softpedia](https://news.softpedia.com/news/Black-Desert-Has-the-Most-Detailed-and-Powerful-Character-Editor-Ever-Seen-436407.shtml)). Players adjust features by hovering over parts of the face ([GameSkinny](https://www.gameskinny.com/listicle/5-mmos-with-the-best-character-creation/)).
- **Preset first:** pick a preset, then press Appearance to customize in detail ([Gamepressure](https://www.gamepressure.com/blackdesert/character-creation/z18711)). The mobile version lists sections Preset, Face, Face Shape, Makeup, Hair, Body Shape, Preview, Other, with a default look or 10 presets ([Black Desert Mobile guide](https://www.world.blackdesertm.com/Ocean/Wiki?wikiNo=34)).
- **Touch:** on mobile, facial editing was "optimised for touch screen", letting players drag on the face directly ([Android Central](https://www.androidcentral.com/black-desert-mobile-vs-black-desert-online)); one reviewer called its depth "far, far overkill for most players" ([same](https://www.androidcentral.com/black-desert-mobile-vs-black-desert-online)).
- **Complaint:** some parts are "much harder to deal with" than the face ([MassivelyOP](https://massivelyop.com/2017/04/06/choose-my-adventure-muddling-through-the-start-of-black-desert/)). The standalone creator was released free ([GameSkinny](https://www.gameskinny.com/news/black-desert-onlines-character-creator-now-free-for-download/)).

### Lost Ark

- **Class before looks:** base class, then advanced class; the Advanced Class Preview screen has a button that plays an animation of the playstyle; appearance editing follows ([Fextralife](https://lostark.wiki.fextralife.com/Character+Creation); [Gamertweak](https://gamertweak.com/character-creation-guide-lost-ark)).
- **Presets:** start from presets then refine with basic and advanced settings; looks save as local .cus files ([PCGamesN](https://www.pcgamesn.com/lost-ark-online/character-creation-customisation); [eXputer](https://exputer.com/guides/lost-ark-character-presets/)).
- **Preview mismatch advice:** a guide tells players to inspect the character up close, in strong colored lighting and in full armor rather than the creation outfit ([eXputer](https://exputer.com/guides/lost-ark-character-presets/)), implying the default stage hides how the character will really look.

### Guild Wars 2

- **Wizard with story:** a 10-step process; race, gender and profession first, then appearance (body, head, face), then biography questions ([GW2 Wiki](https://wiki.guildwars2.com/wiki/Character_creation)). Three race-specific biography questions shape the personal story; personality and profession questions are flavor ([GW2 Wiki](https://wiki.guildwars2.com/wiki/Character_creation); [Kotaku 2010](https://kotaku.com/guild-wars-2-character-creation-asks-personal-questions-5548511)).
- **Lesson:** questions with visual multiple-choice answers make narrative input feel like play rather than a form. The cost is length: ten steps.
- **Camera:** a search summary mentioned a 2014-era bug that kept players from zooming into the face, but the source page was not identified **(unverified, dated)**.

### Elder Scrolls Online

- **Randomize with locks:** a Randomize button in the bottom right, and each option has a lock that excludes it from randomizing ([UESP](https://en.uesp.net/wiki/Online:Character_Creation)). The official guide frames randomize as a valid way to start: "let fate decide" ([Bethesda](https://bethesda.net/en-NZ/news/crafting-your-character-in-the-elder-scrolls-online-morrowind)).
- **Visual controls:** triangular body sliders show at a glance where the body sits on a thin, fat, muscular scale ([Engadget 2013](https://www.engadget.com/2013-11-08-tamriel-infinium-the-critical-elements-of-elder-scrolls-online.html)).
- **Both audiences:** the game is "built for both" endless tweakers and players who randomize and play ([Escapist via search](https://escapistmagazine.com/?p=56606)).
- **Camera:** players reported a bug that stopped the automatic zoom to face ([ESO forums](https://forums.elderscrollsonline.com/en/discussion/69900/character-creation-initial-zoom-to-face-bug)), which confirms the creator auto-zooms by category.

### Throne and Liberty

- **Presets then sliders,** no race or class step at creation ([Destructoid](https://www.destructoid.com/review-throne-and-liberty/); [GGRecon](https://cms.ggrecon.com/articles/throne-and-liberty-review-in-progress/); [Mein-MMO](https://mein-mmo.de/en/new-mmorpg-throne-and-liberty-lets-first-players-create-their-characters-heres-what-the-editor-looks-like,1060586)).
- **Sharing broke:** preset import reportedly did not work at launch, with nowhere to share presets ([Gamepressure](https://www.gamepressure.com/newsroom/problems-with-character-presets-in-throne-and-liberty/z97369)) **(may be outdated)**.

### New World (cautionary)

- **Preset-only:** about 20 to 22 face presets, no sliders to adjust them ([Game8](https://game8.co/games/New-World/archives/338371)). A beta preview predicted everyone would pick the best-looking presets and look identical ([Mein-MMO](https://mein-mmo.de/en/new-world-receives-much-praise-and-criticism-during-the-beta-however-everyone-agrees-on-one-point,701162)); a Steam user called it "10 years behind" ([Steam](https://steamcommunity.com/app/1063730/discussions/0/2959418287754602992)).
- **Lesson:** presets alone, without a way to make the result one's own, read as cheap. The defense is that constrained presets cannot produce broken results ([Sea of Thieves forum argument](https://www.seaofthieves.com/community/forums/post/385879)).

### Baldur's Gate 3

- **Free tabs, not a locked wizard:** Origin, Background, Race, Class, Skills, Abilities; players can jump back and forth without losing changes ([Wccftech](https://wccftech.com/baldurs-gate-3-guide-character-creation-explained/); [SegmentNext](https://segmentnext.com/baldurs-gate-3/mechanics/character-creation)).
- **Origins as the ultimate preset:** seven premade Origin characters with fixed race, class and backstory serve players who do not want to build ([Wccftech](https://wccftech.com/baldurs-gate-3-guide-character-creation-explained/)).
- **Curated presets over sliders:** Larian used preset faces plus "attachments" (hair, scars, tattoos) instead of sliders, which kept custom characters from looking "mediocre" ([Game Developer](https://gamedeveloper.com/art/building-an-inclusive-character-creator-for-the-fantasy-world-of-baldur-s-gate-3); [80.lv](https://80.lv/articles/larian-explained-why-there-are-no-face-sliders-in-baldur-s-gate-3)). Skin, freckles, hair and makeup alone make the same head unrecognizable ([80.lv](https://80.lv/articles/same-head-in-baldur-s-gate-3-can-be-unrecognizable-with-different-presets)).
- **Class intros:** class choice plays a flashy intro animation on the character ([PC Gamer](https://www.pcgamer.com/baldurs-gate-3-character-creation-deep-dive-reveals-tailed-dragonborn-flashy-class-intros-and-bespoke-genitals)).
- **Complaints:** can feel "a bit too overwhelming for newcomers" ([Wccftech](https://wccftech.com/baldurs-gate-3-guide-character-creation-explained/)); no body type control ([Collider](https://collider.com/baldurs-gate-3-review/)); the Magic Mirror for re-editing arrived only in Patch 3, free and unlimited ([GamesRadar](https://gamesradar.com/baldurs-gate-3-patch-3-adds-a-camp-tool-to-finally-let-you-change-your-characters-appearance-with-a-catch)). PC Gamer argued creation should not "feel like taking an exam that you can fail," citing BG3's hard-to-predict Dark Urge origin ([PC Gamer](https://www.pcgamer.com/most-rpgs-are-getting-character-creation-wrong)).

### Elden Ring

- **Order:** origin, name, keepsake, appearance; a Finish action ends it ([Elden Ring wiki](https://eldenring.wiki.gg/wiki/Character_Creation); [Character Creator](https://eldenring.wiki.gg/wiki/Character_Creator)). The name comes early, before appearance.
- **Base templates:** about 10 cosmetic presets, then fine-tune voice, skin, face and hair ([Fextralife](https://eldenring.wiki.fextralife.com/Character+Creation); [PC Gamer](https://pcgamer.com/elden-ring-character-creation)).
- **Complaints:** few hairstyles, especially for Black players ([CBR](https://www.cbr.com/elden-ring-character-creation-fail-poc-players/)); wants faster feature-level controls ([GameRant](https://gamerant.com/elden-ring-character-creator-improvements-more-hairstyles-body-types/)).

### Dragon's Dogma 2

- **Branching presets:** head presets and base bodies, then sliders; selections open further presets based on earlier choices ([VideoGamer](https://www.videogamer.com/guides/dragons-dogma-2-character-creation-settings); [Game8](https://game8.co/articles/featured/is-dragons-dogma-2-character-creator-really-that-good)).
- **Free creator before launch:** Capcom released the creator as a free demo ([TechRadar](https://www.techradar.com/gaming/you-can-design-your-dragons-dogma-2-character-for-free-right-now-thanks-to-a-new-demo)).
- **Praise:** recreated celebrity faces were cited as proof it is the best creator ([VideoGamer](https://www.videogamer.com/news/dragons-dogma-2-character-creator-celebrity-faces/)). Its camera behavior in the creator is **unverified**.

### Monster Hunter Wilds (and World)

- **Preset strength, paid re-edit:** Laptop Mag called its presets "one of the best character creator setups," but full re-edits after the first free one need Character Edit Vouchers (3 for $6.99) ([Laptop Mag](https://laptopmag.com/gaming/monster-hunter-wilds-couldve-beat-the-best-rpgs-at-this-one-critical-feature-but-capcom-got-greedy)). Hair, brows, makeup and clothing stay free in the tent Appearance Menu ([PlayStation Store listing](https://store.playstation.com/en-us/product/UP0102-PPSA07862_00-TICKET0000000003)). The voucher DLC is "Mostly Negative" on Steam ([Steam](https://store.steampowered.com/app/3968930)).
- **Preview mismatch:** Laptop Mag blamed the voucher need on a mistake that "could've been prevented" with a better way to test the look in the creator ([Laptop Mag](https://laptopmag.com/gaming/monster-hunter-wilds-couldve-beat-the-best-rpgs-at-this-one-critical-feature-but-capcom-got-greedy)); in World, players widely felt characters "looked better at creation" because of lighting and armor ([GamesRadar](https://gamesradar.com/its-not-just-you-a-bunch-of-monster-hunter-world-players-think-their-characters-looked-better-at-creation-too)).
- **Sharing:** design codes can be downloaded from a Design tab ([ComicBook](https://comicbook.com/gaming/news/monster-hunter-wilds-design-codes-how-to-use-them)); the beta creator transferred to the full game ([PC Gamer](https://pcgamer.com/games/action/monster-hunter-wilds-character-creator-beta-transfer-to-final-game)).

### Diablo IV

- **Class first, presets second:** about eight presets per class, then Customize to adjust ([PC Gamer](https://pcgamer.com/diablo-4-character-creation); [Fextralife](https://diablo4.wiki.fextralife.com/Character+Creation)).
- **Showcase replaces scene:** patch 2.0 replaced the campfire with class icons, hover animations and gameplay footage ([Icy Veins](https://icy-veins.com/d4/news/the-campfire-is-gone-diablo-4-2-0-has-a-new-character-creation-screen)).
- **Reception:** "not the deepest ... but it has enough and looks really good" ([PC Gamer](https://pcgamer.com/diablo-4-character-creation)); GamesRadar wished it went further ([GamesRadar](https://www.gamesradar.com/diablo-4-open-beta-character-creator-customization-is-good-but-i-wish-it-went-further)).

### Cyberpunk 2077

- **Order:** lifepath first, body type, then appearance, then attributes ([GameSpot](https://www.gamespot.com/articles/cyberpunk-2077s-life-paths-and-character-creation-/1100-6469530/); [Fandom](https://cyberpunk.fandom.com/wiki/Cyberpunk_2077_Character_Customization)).
- **Cautionary on option display:** a critic contrasted instant slider feedback with Cyberpunk's numbered "multiple choice selections, which force the user to memorize a book of options" ([But Why Tho](https://butwhytho.net/2020/12/13/cyberpunk-2077s-character-creator-should-have-been-better)). Presets and randomize exist ([same](https://butwhytho.net/2020/12/13/cyberpunk-2077s-character-creator-should-have-been-better)).
- **Re-edit:** no appearance changes at launch ([PC Gamer](https://www.pcgamer.com/uk/it-really-is-wild-that-you-cant-change-your-appearance-in-cyberpunk-2077)); later, most features except body type, voice and tattoos became editable at a mirror ([Fandom](https://cyberpunk.fandom.com/wiki/Cyberpunk_2077_Character_Customization)).

### Dragon Age: The Veilguard (best in class for preview environment)

- **Lighting before confirm:** four lighting presets so players see the character in different light "before you confirm their look," fixing Inquisition's notorious green void ([PC Gamer](https://pcgamer.com/games/dragon-age/dragon-age-the-veilguards-character-creator-fixes-my-old-nemesis-from-inquisition-the-lighting)); backgrounds sit at the bottom right ([Mein-MMO](https://mein-mmo.de/en/tips-for-the-character-creator-in-dragon-age-the-veilguard-how-to-avoid-blocky-heroes,1193381)).
- **Accessibility:** UI hold inputs can be set to tap ([EA accessibility](https://www.ea.com/en-gb/able/resources/dragon-age-the-veilguard)). A standalone creator was released later ([PC Gamer](https://www.pcgamer.com/games/rpg/dragon-age-the-veilguard-gets-a-standalone-character-creator-and-a-new-patch-for-dragon-age-day)).

### Cross-game research and guidance

- Non-expert players get stuck combining features and fall back on presets; suggested fixes are mix-and-match preset parts and randomized faces to pick from ([Game Developer](https://www.gamedeveloper.com/design/how-to-help-non-professional-players-better-customize-their-character-faces-)).
- Auto-zoom by category is common; complaints are that it snaps back, cannot zoom further, or covers the face with the menu ([search roundup: Blizzard forums](https://us.forums.blizzard.com/en/wow/t/character-creation-options/1523969); [Arc Games](https://forum.arcgames.com/pwi/discussion/602763/character-creation-default-camera-suggestions); [SWTOR forums](https://forums.swtor.com/topic/915790-character-creation-feedback-thread/page/4/)).
- Xbox guidance: avoid hold-to-adjust sliders; tap to select, then adjust with stick or D-pad ([Xbox Accessibility Guideline 107](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/107)).

## 1. Strongest recurring patterns

1. **Subject center stage, UI at the edges.** WoW, FFXIV, BDO, Veilguard. Blizzard removed decorative side art and added a vignette spotlight ([Liu](https://us.forums.blizzard.com/en/wow/t/1121966)). Works because the thing being made is the feedback. Cost: minimalism can feel empty ([PC Gamer](https://www.pcgamer.com/world-of-warcraft-is-changing-its-character-creation-screen-for-the-first-time-ever-and-i-hate-it)); the stage must carry atmosphere.
2. **Start from a finished preset, then tweak.** Elden Ring, Diablo IV, BDO, Lost Ark, Dragon's Dogma 2, Throne and Liberty, BG3 Origins. Players are never on a blank canvas, and non-experts rely on presets anyway ([Game Developer](https://www.gamedeveloper.com/design/how-to-help-non-professional-players-better-customize-their-character-faces-)). Cost: preset-only creators feel samey (New World).
3. **Identity choice first, cosmetics after.** Race/class (WoW, FFXIV, Lost Ark, Diablo IV), lifepath (Cyberpunk), origin (Elden Ring, BG3). The big decision frames everything else. Cost: front-loading an irreversible choice the player cannot yet judge ([PC Gamer](https://www.pcgamer.com/most-rpgs-are-getting-character-creation-wrong)).
4. **One category rail, one open panel.** Tabs or a list of categories at one edge; only the active category's controls show (BDO sections, BG3 tabs, WoW drop-downs). Keeps the screen calm. Cost: deep trees hide options; BG3 is still called overwhelming.
5. **Free navigation between steps, never losing work.** BG3 lets players jump between tabs without erasing changes ([Wccftech](https://wccftech.com/baldurs-gate-3-guide-character-creation-explained/)). Removes wizard dread. Cost: needs clear "what's still required" signaling.
6. **Hover or select previews instantly.** WoW mouse-over previews ([Warcraft Secrets](https://warcraft-secrets.com/news/shadowlands-an-inside-look-at-the-character-creation-ui-redesign)); Diablo IV hover animations. Cuts trial-and-error. Cost: hover does not exist on touch; needs a tap-to-preview equivalent.
7. **Camera follows the category.** Zoom to face, blur background (WoW, ESO). Shows the affected detail. Cost: fights the player when it snaps back or hides details behind panels.
8. **Visual choices over labels.** Portraits, swatches, ESO's triangle body chart. Cyberpunk's numbered lists are the counterexample ([But Why Tho](https://butwhytho.net/2020/12/13/cyberpunk-2077s-character-creator-should-have-been-better)). Cost: thumbnails must be legible and distinct (Blizzard dropped hard-to-tell-apart portraits).
9. **Randomize, with locks.** ESO's per-option locks ([UESP](https://en.uesp.net/wiki/Online:Character_Creation)); WoW, Cyberpunk randomize. Instant inspiration and a fast path for players who do not care. Cost: random results can be bad; locks add UI.
10. **Show it in context before confirm.** Veilguard lighting presets, FFXIV time of day, Lost Ark's advice to test in armor and colored light. Prevents preview mismatch. Cost: more environment toggles.
11. **Show what a choice does in motion.** Lost Ark's class playstyle animation, Diablo IV gameplay footage, BG3 class intros. Makes abstract choices concrete. Cost: content production.
12. **Simplified first-run view.** WoW's new-player variant hides allied races and ability text ([devtrackers](https://devtrackers.gg/warcraft/p/4aa62ebb-shadowlands-an-inside-look-at-the-character-creation-ui-redesign)). Cost: two variants to maintain.
13. **Cheap re-edit path reduces confirm anxiety.** WoW Barber Shop shares the creator UI; BG3 Magic Mirror free and unlimited; MH Wilds tent edits free for cosmetics. When re-edits are paid (MH Wilds vouchers, FFXIV Fantasia), players resent it.
14. **Free sandbox and shareable codes.** FFXIV benchmark, Dragon's Dogma 2 demo, BDO standalone, Veilguard standalone, MH Wilds design codes, Lost Ark .cus files. Lets players explore with zero stakes and reuse others' work. Cost: import/export must actually work (Throne and Liberty).
15. **Guardrails over raw freedom.** FFXIV ("no way to make a horrible-looking character"), BG3 presets over sliders. Good output by default. Cost: power users feel boxed in.

## 2. Anti-patterns

- **Everything visible up front.** BDO's depth is "overkill for most players" ([Android Central](https://www.androidcentral.com/black-desert-mobile-vs-black-desert-online)); BG3 can overwhelm newcomers. A creator that lists all fields at once is a form.
- **Decoration competing with the subject.** WoW's old banners and large side portraits ([Liu](https://us.forums.blizzard.com/en/wow/t/1121966)).
- **Abstract or numbered options.** Cyberpunk's memorize-a-book lists.
- **Preview that lies.** MH World, Dragon Age Inquisition, Lost Ark creation lighting.
- **Exam-style irreversible choices** whose consequences cannot be predicted ([PC Gamer](https://www.pcgamer.com/most-rpgs-are-getting-character-creation-wrong)), and paywalled fixes for them (MH Wilds vouchers).
- **Preset-only with no ownership** (New World).
- **Fighting camera** that snaps back or hides the edited part.
- **Hold-to-adjust controls** and fiddly sliders on controller ([Xbox XAG 107](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/107)).
- **Long linear wizards** for low-stakes flavor (GW2's ten steps, where only three biography answers matter).
- **Broken sharing** (Throne and Liberty preset import).

## 3. Comparison table

| Game | Layout archetype | Steps | Preset first | Live preview behavior |
| --- | --- | --- | --- | --- |
| WoW (Shadowlands) | Center stage, portraits at sides, classes at bottom, drop-downs | Race/class screen, then customize | Default look per race; randomize | Hover preview, zoom and background blur, rotate |
| FFXIV | Center stage, tabbed steps (layout unverified) | Race, clan, appearance, then class and name | Default faces per clan | Background and time-of-day lighting toggles |
| Black Desert | Center stage, deep category menu | Class, preset, detailed appearance | Yes, 10 presets on mobile | Direct hover/drag on face |
| Lost Ark | Class showcase, then editor | Class, advanced class, appearance | Yes | Playstyle animation; lighting weak per guides |
| Guild Wars 2 | Linear wizard | About 10 | Defaults | Category zoom (dated bug reports) |
| ESO | Center stage, option list | Alliance, race, class, appearance | Randomize with locks | Auto-zoom to face |
| Throne and Liberty | Center stage, presets then sliders | Few (no race or class) | Yes | Sliders (details unverified) |
| New World | Preset picker | Few | Preset only | Instant preset swap |
| BG3 | Free tabs | 6 tabs, free order | Origins as full presets; face presets | Class intro animations |
| Elden Ring | Menu list | Origin, name, keepsake, appearance | Base templates | Sliders with live model |
| Dragon's Dogma 2 | Center stage, branching presets | Body, head, details | Yes, branching | Sliders; free demo creator |
| MH Wilds | Center stage, tabs incl. Design | Hunter, Palico, name (order unverified) | Strong presets; design codes | Lighting mismatch reported in World |
| Diablo IV | Class showcase, then customize | Class, preset, customize | Yes, about 8 per class | Hover animations, gameplay video |
| Cyberpunk 2077 | Center stage, list menus | Lifepath, body, appearance, attributes | Presets and randomize | Numbered options, criticized |
| Veilguard | Center stage | Lineage, appearance, background | Presets | Four lighting presets before confirm |

## 4. Recommendations for PixelDoll

PixelDoll's situation differs from every game above in three ways that decide what transfers:

1. **No live morphing.** A game re-renders the model per slider tick at zero cost. PixelDoll's "model" exists only after a paid, minutes-long generation. Anything that relies on iterate-by-tweaking does not transfer as is.
2. **The main input is free text.** Games almost never ask for text except the name. A prompt is closer to GW2's biography or to a design code than to a slider.
3. **Every commit costs money and time.** The confirm moment carries the weight of MH Wilds' paid vouchers on every single attempt.

### What to adopt

- **Subject-first stage (pattern 1).** Open each creation screen on the world stage, with the placeholder subject (a mannequin silhouette for New character, the current character for New item, New move and New state) standing where the result will appear. No page header plus form. The prompt is the only control visible at first, anchored near the subject, phrased as a question about the subject ("Who is this?" / "What are they wearing?").
- **Preset and example starts (patterns 2, 15).** Offer a short row of example subjects as visual chips (for New character: knight, mage, robot, slime; for New item: hat, cape, sword) that fill the prompt. Use the bundled demo and existing library characters as "Origins": ready-made starts that need no generation. This is the BG3 and Diablo IV lesson applied to text: nobody starts from blank.
- **"Surprise me" with locks (pattern 9).** A randomize action that writes a plausible prompt locally (no generation), with locks on structured choices the user has set. Costs nothing, which matters here.
- **Structured choices as visual tiles with instant local previews (patterns 6, 8).** Body size: show the actual frame square at true scale beside the stage's floor ring and an existing character, so size is felt, not read. Camera view: a small top-down vs side tile showing the same silhouette. Directions: a ring of 4 or 8 ghost arrows around the floor ring. These previews are cheap and honest, which is the one live-preview loop PixelDoll can afford.
- **One category rail, defaults collapsed (patterns 4, 12).** Prompt and examples first; "Size", "View", "Directions" as one compact rail of chips showing current values with strong defaults. Advanced options live behind the chips. First-time users get the minimal variant (WoW's new-player view).
- **Free movement between sections, nothing lost (pattern 5).** Draft auto-saves; closing and reopening restores it.
- **Context before confirm (pattern 10), done the PixelDoll way.** Show the subject at in-game scale on the floor ring next to existing characters before paying. Do not add lighting toggles on actor pixels: brand rules forbid world lighting touching actor pixels, and pixel art has no lighting mismatch problem to solve.
- **A single, heavy confirm moment (pattern 13 inverted).** The confirm button names target, scope and cost ("Create knight: 8 directions, 64 px, about N gens"). Because PixelDoll cannot offer free re-edits, reduce anxiety through honesty instead: what happens next, how long, that the user can leave and Activity will notify, and that the result is reviewed before it is final where the pipeline allows.
- **Send-off, not submit.** After confirming, the subject on stage transitions into a "being made" state (silhouette shimmer on the floor ring) while the user can walk away. This is the game "start your adventure" beat, adapted to minutes of latency.
- **Name later.** Suggest a name from the prompt and let users rename on the result. Elden Ring asks early, WoW at the end; for a tool, asking at all before the result exists is friction.
- **Show motion for move and state choices (pattern 11).** For New move, preview the move's motion on the existing character from stored skeleton data or a sample clip before generating, like Lost Ark's playstyle animation.
- **Share and reuse (pattern 14).** Prompts and settings of past creations as reusable "codes" (copy prompt, duplicate settings). Ensure it works first time, unlike Throne and Liberty.

### Input and form factors

- **Touch:** no hover previews. Tap a tile to preview, tap again or press the main action to apply. BDO's drag-on-subject direct manipulation fits rotation only.
- **Keyboard:** the prompt field is focused on open; Enter in the prompt should not trigger a paid action. Confirm must be an explicit button.
- **Portrait phones:** stage on top, a bottom sheet with prompt and chip rail; the sheet must leave the subject visible (WoW's lesson about menus covering the face). Landscape: stage center, rail at one side.
- **No hold-to-adjust** and no sliders for discrete values (XAG 107). Size and directions are discrete: use tiles.

### What does not transfer, and why

- **Slider sculpting and per-tick live preview** (BDO, Dragon's Dogma 2, Elden Ring): no live model exists before generation. Faking it with sliders would promise control the AI cannot honor.
- **Category-driven camera zoom to face:** sprites are small and a single frame; zooming to the head shows nothing new. Zoom is useful only for inspecting a finished result.
- **Lighting and environment toggles:** solve a 3D preview mismatch PixelDoll does not have, and conflict with the rule that world lighting never touches actor pixels.
- **Lore wizards and biography questions** (GW2, BG3 backgrounds): flavor steps with no output effect would be pure form filling. Exception: optional guided prompt chips (style, outfit, palette) that only write prompt text.
- **Hover-dependent previews** as the only path: hover does not exist on touch.
- **Big-identity-choice-first** (race/class before looks): PixelDoll's identity is the prompt itself; putting Size, View and Directions first would recreate the form. They come after the subject, with defaults.
- **Free unlimited re-edit** (WoW Barber, BG3 Mirror): impossible at zero cost. The honest equivalent is reuse (start from a previous prompt) and clear review before acceptance, not a promise of free redos.
- **Paywalled fixes for unclear previews** (MH Wilds): the anti-pattern PixelDoll is closest to by nature; the mitigations above (true-scale previews, clear cost, examples) exist to avoid it.

## Open questions and unverified items

- FFXIV, MH Wilds and Throne and Liberty exact screen layouts and naming order: check footage on the Game UI Database.
- Dragon's Dogma 2 and BG3 creator camera behavior: not documented in the sources found.
- Diablo IV 2.0 screen: sources disagree on whether the campfire was removed or modernized ([Icy Veins](https://icy-veins.com/d4/news/the-campfire-is-gone-diablo-4-2-0-has-a-new-character-creation-screen) vs [WowVendor](https://wowvendor.com/media/diablo/diablo-4-character-creation-screen/)).
- No source found on how games handle on-screen keyboard name entry on console or touch.
