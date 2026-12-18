# Creation redesign research: crafting, dress-up and generative tools

Date: 2026-12-09. Scope: everything except MMO/RPG character creators (researched separately). Covers in-game crafting and loadout screens, avatar and dress-up creators, generative AI creation tools and core UX evidence, then synthesizes patterns for PixelDoll's New character, New item, New move and New state flows.

## Executive summary

The strongest common thread across forges, wardrobes and the friendlier AI tools is **"the subject is the stage, the recipe is a drawer"**: the thing being made (or the character wearing it) fills the screen, one short primary input sits under it, and everything else is reached contextually. Games make paid creation feel safe through **preview before commitment** (Monster Hunter smithy preview, FFXIV Try On and Trial Synthesis, Guild Wars 2 hover dye preview) and **cost on the confirm control** (Leonardo shows the token cost on the Generate button; Destiny 2 uses hold-to-unlock with the currency shown on screen).

AI tools that feel simple pair a **single prompt plus chips or presets** (Suno Simple mode, Ideogram styles, NN/g's "hybrid" prompt plus GUI) with a **cheap draft, then refine** split (Meshy preview then refine), and they treat results as **candidates to pick from**, not final output (Midjourney Vary subtle or strong).

Recommendation: use one shared "creation stage" (the character on a pedestal, the slot or move chosen by touching the stage, a one-line prompt with suggestion chips, a collapsed "More" drawer, and a single paid action labeled with its gens). Give each flow its own skin: **Tailor/forge** for items, **Trainer/dojo** for moves, **Pose studio** for states, **Mirror** for characters. Run generation as a visible **work order** you can leave, then review candidates side by side to keep, retry (with fresh consent) or discard. Avoid hidden currencies, auto-retries, gacha framing, hold-to-confirm as the only confirm, and phone-only full-screen takeovers on desktop.

---

## Method and confidence

- Sources are web search results read through their excerpts (official help pages, developer posts, wikis and press). I did not play the games or open the AI tools for this report. Claims backed only by fan wikis or third-party guides are marked **(secondary)**; claims I could not confirm at all are marked **(unverified)**.
- PixelLab: public pages and docs only. No PixelLab source code was read.
- UI layout details (where a panel sits, portrait versus landscape) are the least documented area online. Treat layout claims about specific games as indicative, not verified, unless a citation says otherwise.

---

## A. In-game creation of things other than the character

### Forge and smithy screens

- **Monster Hunter Wilds smithy.** The crafting screen lets you preview the selected weapon or armor piece shown next to your current equipment, which supports choosing by look ([GameWith](https://gamewith.net/monster-hunter-wilds/52992), secondary). A wishlist tracks a target item's required materials and stats, reached from the smithy menu ([Kotaku](https://kotaku.com/monster-hunter-wilds-mhw-wishlist-bug-materials-track-1851785153), [Destructoid](https://destructoid.com/how-to-use-your-wishlist-in-monster-hunter-wilds)). The smithy splits "make or upgrade" from "change or sell equipment" into two tabs ([Monster Hunter Wiki](https://monsterhunterwiki.org/wiki/MHWilds/Smithy), secondary). Players have asked for the crafting list to show whether an appearance is already unlocked ([Steam discussion](https://steamcommunity.com/app/2246340/discussions/0/508454775456594452)).
  - Transferable: preview on the wearer before paying; making and equipping are separate places; "what you already have" should be visible in the make list.
- **FFXIV crafting log.** The recipe view puts **Synthesize** at the bottom right with **Quick Synthesis** (batch) and **Trial Synthesis** (a free practice run that yields no item) beside it ([consolegameswiki Trial Synthesis](https://consolegameswiki.com/wiki/Trial_Synthesis), [Fandomspot](https://www.fandomspot.com/ffxiv-quick-synthesis/), [Icy Veins crafting basics](https://www.icy-veins.com/ffxiv/crafting-basics-in-ffxiv), secondary). Quick Synthesis states a success condition up front: at recommended Craftsmanship the crafts are guaranteed ([Fandomspot](https://www.fandomspot.com/ffxiv-quick-synthesis/), secondary).
  - Transferable: a free "trial" beside the paid action, and an honest statement of when the result is reliable. For PixelDoll, the free trial is the local try-on of an existing or shared item, the bundled demo, or a dry-run estimate, not a hidden free generation.
- **WoW crafting orders.** An order form asks who can fill it (public, guild, personal), minimum quality for personal orders, reagents, then a commission plus a small posting fee before sending ([warcraft.wiki.gg](https://warcraft.wiki.gg/wiki/Crafting_order), [Blizzard Dragonflight professions post](https://worldofwarcraft.blizzard.com/en-us/news/23876529/dragonflight-making-it-with-professions)). The commission field can auto-fill to the highest existing public order plus one silver ([warcraft.wiki.gg](https://warcraft.wiki.gg/wiki/Crafting_order)). The system attracted low-effort spam orders ([Blizzard forum](https://us.forums.blizzard.com/en/wow/t/public-orders-without-mats-was-a-mistake/1557138?page=4)).
  - Transferable: an order is a good metaphor for an asynchronous paid job: you place it, leave, and collect it later. Smart defaults for the price field reduce decisions. Failure mode: an order form with many fields is still a form.
- **Zelda Tears of the Kingdom Autobuild.** Autobuild is opened from an ability wheel and rebuilds saved or found schematics; your own past builds sit in a separate history you can favorite ([Zelda Wiki Autobuild](https://zeldawiki.wiki/wiki/Autobuild), [Zelda Wiki Schematics](https://zeldawiki.wiki/wiki/Schematics), [GameSpot guide](https://www.gamespot.com/articles/zelda-tears-of-the-kingdom-autobuild-guide/1100-6514038/)). Missing parts are paid for with Zonai Charges per the guides ([Zelda Wiki Zonai Charge](https://zeldawiki.wiki/wiki/Zonai_Charges)); the exact preview behavior before charging is **(unverified)**.
  - Transferable: "rebuild from history" and "start from a blueprint" are cheaper than "describe from scratch". PixelDoll analog: start a new item from a past prompt or a shared item.
- **Minecraft recipe book.** Clicking a recipe places the available ingredients into the grid, and a toggle shows only what you can craft now ([Minecraft Wiki recipe book](https://minecraft.wiki/w/Furnace_recipe_book)). Transferable: a filter for "possible right now" (what the account plan and character support) instead of letting users discover impossibility after filling the form. This matches PixelDoll's rule to show which options are possible before opening a picker.

### Glamour, transmog and dye stations

- **FFXIV glamour dresser and plates.** Plates hold one glamour per category slot (head, body and so on); right-click on an item offers **Try On**, which opens a Fitting Room, and dye preview can be enabled there ([official UI guide: plates](https://na.finalfantasyxiv.com/uiguide/fashion/equipment-glamours/fashion_plate_what.html), [dresser how-to](https://na.finalfantasyxiv.com/uiguide/fashion/equipment-glamours/fashion_dresser_how_to.html), [PC Gamer](https://www.pcgamer.com/how-to-ffxiv-glamour-prism-dresser-quest-plate)). Players criticize the plate interface heavily and want previews of unowned items ([Square Enix forum](https://forum.square-enix.com/ffxiv/showthread.php?p=5947290)).
  - Transferable: slot-structured outfits; Try On as a non-committal verb. Failure mode: deep right-click menus hide the preview.
- **WoW transmog in Midnight.** Blizzard moved from overwrite-each-piece to saved outfits that are free to switch once unlocked, can sit on the action bar, and can switch by situation; the window was made bigger ([Blizzard: updated transmog](https://worldofwarcraft.blizzard.com/en-us/news/24247155/dress-for-every-situation-with-the-updated-transmog-system), [Icy Veins](https://www.icy-veins.com/wow/news/outfits-on-action-bars-and-dozens-of-slots-midnight-transmog-revamp-revealed/)). Beta pricing backlash forced cost cuts of roughly 60 to 80 percent ([PCGamesN](https://www.pcgamesn.com/world-of-warcraft/midnight-transmog-costs-decreased)).
  - Transferable: separate "make an appearance" (costly, once) from "wear it" (free, often). Cost that feels like a tax on experimentation generates backlash.
- **Destiny 2 Appearance Customization.** Pick an armor piece on the left, browse ornaments, then **hold** a key to spend one Synthweave; the currency balance sits at the top of the screen ([GameSpot](https://www.gamespot.com/articles/destiny-2-transmog-system-how-to-use-season-of-the-splicers-armor-synthesis/1100-6491364/), [Bungie help](https://help.bungie.net/hc/en-us/articles/360059413251)). Reviewers called the system confusing and grindy because of new currencies ([PC Gamer](https://www.pcgamer.com/destiny-2s-new-transmog-system-is-incredibly-confusing-and-involves-grinding-bounties-for-some-reason)).
  - Transferable: balance visible at the moment of spending; a deliberate confirm gesture. Failure mode: extra currencies obscure real cost.
- **Diablo IV wardrobe.** Transmog and dye at a wardrobe; dyes from a menu at the bottom right; "ensembles" store looks ([Maxroll](https://maxroll.gg/d4/currency/wardrobe-transmogs), [TechRadar](https://www.techradar.com/how-to/diablo-4-transmog-explained), secondary). Blizzard later removed the need to visit the wardrobe to change appearance ([Icy Veins](https://www.icy-veins.com/d4/news/you-no-longer-have-to-visit-the-wardrobe-to-change-your-appearance/)).
  - Transferable: a diegetic place is charming once, friction the tenth time. Let the "station" be reachable from anywhere.
- **Guild Wars 2 dye.** The 2014 design previewed a color by selecting it and hovering a dye channel on the paper doll, without committing ([Guild Wars 2 official dyes post](https://guildwars2.com/en/news/dyes-in-the-new-account-wardrobe), [GW2 wiki feature pack](https://wiki.guildwars2.com/wiki/User:Dr_ishmael/Feature_pack/Dye)). Later updates moved dye into per-skin fashion slots ([GW2 wiki Dye](https://wiki.guildwars2.com/wiki/Dye)).
  - Transferable to PixelDoll recolor: hover or press-and-hold to preview a palette ramp on the actual sprite, commit on release or tap.
- **Animal Crossing New Horizons custom designs.** Pixel painting is an in-world app on the NookPhone; the Pro Editor is bought with in-game Nook Miles and unlocks garment-specific designs ([Nookipedia](https://nookipedia.com/wiki/Item:Custom_Design_Pro_Editor_(New_Horizons))). Designs are shared by QR or code ([GameSpot](https://www.gamespot.com/articles/custom-designs-in-animal-crossing-new-horizons-qr-/1100-6475822/)). Whether touch drawing is supported is **(unverified)** in my sources.
  - Transferable: garment templates (a "pro design" is a pattern on a known garment shape) mirror PixelDoll slots: the slot constrains the shape so the prompt can be short.

### Skill, move and emote loadouts

- **Street Fighter 6 World Tour.** You equip one master's fighting style (normals, stance, taunts) and separately fill special-move slots that grow with level, mixing moves from several masters ([Red Bull](https://www.redbull.com/us-en/world-tour-mode-street-fighter-6), [PlayStation guide](https://www.playstation.com/en-fi/games/street-fighter-6/everything-you-need-to-know-about-street-fighter-6/), secondary). Masters are characters you learn from.
  - Transferable: "learn a move from a master" is a strong metaphor for move templates. Slots make the set feel finite and legible.
- **Fortnite locker and emote wheel.** Up to six emotes on the first wheel, editable from the Locker ([Epic help](https://www.epicgames.com/help/en-US/c-Category_Fortnite/c-Fortnite_Gameplay/how-do-i-change-my-fortnite-emote-wheels-a000087915)). The Chapter 5 locker redesign split cosmetics into separate sections and drew sustained player backlash ([Dot Esports](https://dotesports.com/fortnite/news/fortnite-players-are-grilling-epic-for-utterly-ruining-the-locker-restricting-emote-slots), [Charlie Intel](https://charlieintel.com/fortnite/fortnite-players-weigh-in-on-the-locker-ui-in-chapter-5-season-1-297968)).
  - Failure mode worth noting: a redesign that scatters related slots across sections makes managing a whole set harder. Keep the full set visible while editing one member.
- **Photo mode pose pickers.** Patterns seen in guides: a dedicated Pose tab, custom poses marked in a different color from presets (inZOI), pausing the scene to pose, per-character assignment, and setups lost on exit as a known pain ([game8 inZOI](https://game8.co/games/inZOI/archives/504550), [inZOI forum request](https://forum.playinzoi.com/t/topic/4022), [Roblox Selfie Mode docs](https://create.roblox.com/docs/resources/modules/selfie-mode), all secondary). These are observed practice, not guidelines.
  - Transferable to New state: a grid of pose thumbnails played on the actual character, user-made poses visibly distinct from templates, and state that survives leaving the screen.
- **The Sims 4 walk style and aspirations.** Walk style is picked in Create a Sim ([Gamepressure](https://www.gamepressure.com/thesims4/creating-a-sim/z66853), secondary); a 10-question personality quiz can fill traits, career and funds instead of hand-picking, and leaves the manual route intact ([PC Gamer](https://www.pcgamer.com/the-sims-4-will-soon-let-you-create-a-sim-from-a-personality-quiz), [Kotaku](https://kotaku.com/the-new-sims-4-stories-feature-has-me-making-sims-id-ne-1836604027)). Players had trouble finding it ([EA forum](https://forums.ea.com/discussions/the-sims-4-general-discussion-en/the-sim-story-thing/626323)).
  - Transferable: an optional guided path layered on the same editor, not a separate product. Failure mode: discoverability.

### What layout puts the made thing first (A summary)

Across forge and wardrobe screens the recurring structure is: **wearer or item preview as the largest element**, a **slot or category rail** on one side, a **list or grid of candidates** on the other, and a **single confirm with cost** in a fixed corner (bottom right on console UIs: FFXIV Synthesize; Destiny 2 hold prompt). Slot is shown by highlighting the body area or slot icon; cost is shown beside the confirm and balance at the top; preview is on the character, not on a detached icon.

---

## B. Avatar and dress-up creators outside MMOs

- **The Sims 4 Create a Sim: direct manipulation.** You click and drag on the Sim's body to sculpt it instead of using menus and sliders ([Sims Community 2014](https://simscommunity.info/2014/05/21/up-close-and-personal-with-the-new-create-a-sim-in-the-sims-4/), [EA Create a Sim](https://www.ea.com/games/the-sims/the-sims-4/new-player-hub/create-a-sim), [PC Gamer](https://pcgamer.com/the-sims-4-trailer-shows-off-improved-create-a-sim-character-customization)). Console players reported they could not click the body with a controller ([EA forum](https://forums.ea.com/discussions/the-sims-4-technical-issues-consoles-en/how-do-i-edit-a-sims-appearance-using-a-ps4-controller/10996462)), and some users say drag sometimes does nothing ([EA forum](https://forums.ea.com/discussions/the-sims-4-gameplay-en/click-and-drag-not-working-in-create-a-sim/8600502)).
  - Lesson for PixelDoll: **touch the slot on the character to pick it** (head for headgear, hand for weapon) is approachable, but must have an equivalent list for keyboard, screen readers and tiny sprites. At 32 to 64 px sprites, body-part targets are too small to hit on a phone without zoom or an overlay of slot hotspots.
- **Nintendo Mii.** Two entry points: **Start from scratch** or **Create from likeness / Choose a look-alike**, a grid of pre-made faces you refine, with a control to refresh the grid ([Nintendo support: create a Mii](https://en-americas-support.nintendo.com/app/answers/detail/a_id/22378/~/how-to-create-a-mii), [Nintendo UK Switch 2 help](https://www.nintendo.com/en-za/Support/Troubleshooting/How-to-Create-Edit-or-Delete-a-Mii-on-Nintendo-Switch-2-2879085.html), [Nintendo UK Wii](https://www.nintendo.co.uk/Support/Wii/Wii-Channels/Mii-Channel/Mii-Channel-Creating-more-Miis/Mii-Channel-Creating-more-Miis-242279.html)). The 3DS offered **Create from photo** ([Nintendo Mii Maker](https://www.nintendo.com/en-za/Hardware/Nintendo-3DS-Family/Instant-Software/Mii-Maker/Mii-Maker-115540.html)).
  - Lesson: **recognition over recall.** Picking the closest of several starts beats describing from nothing. PixelDoll analogs: start a character from the demo, an imported PixelLab character or a style example; start an item from a shared item or past prompt.
- **Bitmoji Deluxe.** Each option previews on your current character, and a selfie stays on screen as a reference while you build ([Snap newsroom](https://newsroom.snap.com/bitmoji-deluxe), [Digital Trends](https://digitaltrends.com/photography/bitmoji-deluxe-launches-selfie-feature)). One reviewer spent over 20 minutes on a single attribute and found accuracy pressure stressful ([Digital Trends](https://www.digitaltrends.com/phones/my-bitmoji-gives-me-anxiety/)).
  - Lesson: keep the reference image visible during creation; too many fine options become anxiety. PixelDoll's optional reference image for items should stay pinned on the stage, not vanish into a form field.
- **Ready Player Me.** Start from a selfie or a template, then customize hair, eyes, clothes and more; roughly 200 options are claimed ([Ready Player Me](https://readyplayer.me/avatar-creation), [UploadVR](https://uploadvr.com/vrchat-avatar-creator/), secondary). Their developer guidance includes mobile layout best practices and warns that too many modals make a layout harder to manage ([RPM mobile best practices](https://docs.readyplayer.me/ready-player-me/integration-guides/ux-ui-guidelines/ux-and-ui-guidelines-and-essentials/mobile-best-practices), excerpt only).
  - Lesson: generate a plausible start, then edit. The AI produces the first draft; the editor is where control lives.
- **Picrew.** Image makers are built from canvas, layers, parts and items; only the panels that apply to the selected part appear (no color switch if a part has no colors); a Random maker produces a result from one Start press ([Picrew support: basics](https://support.picrew.me/en/?p=1642), [Picrew parts setting](https://support.picrew.me/en/creator_functions/parts_setting), [Picrew dress-up maker](https://support.picrew.me/en/?p=3060)).
  - Lesson: contextual panels (show only options that apply to the selected part) are exactly PixelDoll's "show which options are possible" rule. A one-press random start is a great empty-state cure.
- **Roblox avatar editor.** Try-on of unowned items and outfit bundles drive multi-item purchases; Roblox reports users buy more than one item 60 percent of the time ([Roblox newsroom 2024](https://about.roblox.com/newsroom/2024/04/making-creation-and-expression-easier-for-anyone-on-marketplace)). Mobile has historically lagged desktop in fine controls such as per-part body color ([DevForum request](https://devforum.roblox.com/t/add-the-ability-to-change-individual-body-colors-in-the-mobile-avatar-editor/927266)).
  - Lesson: try-on before buy; plan for the phone version to have parity, not a cut-down subset.
- **Infinity Nikki.** Wardrobe saves looks, the 3D model rotates by touch or mouse, and saved looks can be switched from a shortcut ([GameWith](https://gamewith.net/infinitynikki/51374), secondary). Apple's developer story notes the team worked on mobile UI optimization ([Apple developer news](https://developer.apple.com/news/?id=9mgkwjnm)). Exact portrait versus landscape layout is **(unverified)**.
- **Splatoon 3.** Gear is bought at in-world shops; Adjust Gear subtly changes an item's look ([Inkipedia Adjust Gear](https://splatoonwiki.org/wiki/Adjust_Gear), [Nintendo beginner basics](https://splatoon.nintendo.com/en/news/beginner-basics-for-splatoon-3-choosing-the-right-gear/)). Diegetic shops add charm at the cost of speed.
- **Hero Forge.** A deep web-based 3D miniature builder with drag-to-rotate camera; reviewers find it rich, with some sliders producing odd results ([Hero Forge site tips](https://heroforge.com/site-tips), [Arcane Eye](https://arcaneeye.com/product-spotlights/hero-forge/), [D&D Beyond forum](https://www.dndbeyond.com/forums/d-d-beyond-general/general-discussion/84152-thumbs-down-on-hero-forge?comment=44)). It is the closest analog to PixelDoll as a paid-output web creator, and its cost appears at checkout, not per edit.
- **ZEPETO.** I found no documentation of its editor layout (bottom sheet, categories); only the scope of options and its Jetpack Compose migration ([Android Developers blog](https://android-developers.googleblog.com/2022/10/zepeto-plans-to-migrate-80-percent-of-apps-ui-to-jetpack-compose.html)). Layout claims **(unverified)**.

### Phones in portrait and landscape (B summary)

Documented evidence is thin. The pattern commonly seen in mobile avatar editors (character in the upper half, category tabs and an option grid in a bottom sheet in portrait; character on one side and options on the other in landscape) is consistent with general one-handed portrait advice ([GameAnalytics](https://www.gameanalytics.com/blog/mobile-desktop-ui-design)) and Ready Player Me's call for flexible layouts, but I could not find a primary source that specifies it for any named product. Treat it as **(unverified common practice)** and validate it in PixelDoll's own browser checks.

---

## C. Generative AI creation tools

| Tool | Prompt entry | Presets and chips | Advanced disclosure | Cost display | Progress and review | Variations and retry |
|---|---|---|---|---|---|---|
| **Suno** | Simple mode: one song description ([Suno help](https://help.suno.com/en/articles/2462273)) | Style tags in Custom | Custom mode adds lyrics, style, title, instrumental ([Suno help](https://help.suno.com/en/articles/3726721)) | 10 credits per generation of 2 songs, widely reported (secondary; [flexprice](https://flexprice.io/pricing-index/suno)); 50 free daily credits make about 10 songs ([Suno help](https://help.suno.com/en/articles/2410049)) | Two candidates per request | Extend, remix in Custom |
| **Midjourney web** | Imagine bar at top of Create page ([MJ docs](https://docs.midjourney.com/hc/en-us/articles/33390732264589)) | Personalization, style references | Settings icon holds defaults (aspect ratio, model) | Plan hours, not per-click (secondary) | Results stream into a feed | Hover shortcuts: Vary subtle or strong; Remix edits the prompt ([MJ variations](https://docs.midjourney.com/docs/variations)) |
| **Ideogram** | Prompt box | Style picker in the prompt box ([Ideogram styles](https://ideogram.ai/features/styles/)); Magic Prompt toggle, on by default ([Ideogram docs](https://docs.ideogram.ai/using-ideogram/generation-settings/magic-prompt)) | Settings panel | Per-image costs vary by quality (secondary, sources disagree) | Auto batch of 4, or 2 with references ([Ideogram docs](https://docs.ideogram.ai/llms-full.txt)) | Remix, edit |
| **Leonardo** | Prompt box | Model and style presets | Settings sidebar | **Token cost shown on the Generate button**, recomputed from settings ([Leonardo help](https://intercom.help/leonardo-ai/en/articles/8942360-how-to-generate-images-using-leonardo-ai), [tokens FAQ](https://intercom.help/leonardo-ai/en/articles/9044700-tokens-faq)) | Batch grid | Fast mode for cheap ideation, Ultra for final |
| **Krea Realtime** | Canvas plus prompt | | Fast 512 px versus quality 1024 px models | | **No generate button**: output updates live as you draw ([Krea docs](https://www.krea.ai/docs/user-guide/features/realtime)) | Paint over the output to iterate |
| **Meshy** | Prompt | | | Preview 5 to 20 credits, refine 10 to 15 ([Meshy pricing](https://docs.meshy.ai/en/api/pricing)) | Web app returns **four untextured previews**, you click Refine on one ([Meshy web docs](https://docs.meshy.ai/en/webapp/text-to-3d)) | Two-stage: cheap shape, then paid texture |
| **Scenario** | Prompt and custom models | Trained styles | | `dryRun=true` previews exact cost without charging ([Scenario help](https://help.scenario.com/articles/8811829644-model-costs-for-asset-generation)) | | |
| **Layer** | Prompt, node workflows | Custom trained style first ([Layer help](https://help.layer.ai/en/articles/8177673-from-sketch-to-production-ready-asset-the-end-to-end-journey-with-layer)) | Node editor | Most agent actions free, heavy ones charge ([Layer](https://www.layer.ai/features)) | Batch one edit across a set | |
| **Rosebud** | Prompt to game | Remix trending games or templates below the prompt ([Rosebud guide](https://lab.rosebud.ai/blog/beginner-guide)) | Code editor | | | Remix, fork |
| **character.ai** | Quick create: name, greeting, short description (secondary) | | Advanced definition up to a long limit, first 3,200 characters weighted (secondary; [Medium](https://medium.com/@adlerai/creating-a-character-ai-character-profile-5d50d2007a7f)) | Free | | |
| **AI Dungeon** | Quick Start skips setup and picks a setting and character ([AI Dungeon help](https://help.aidungeon.com/faq/the-basics)) | Scenarios as templates | World builder | | | Retry a turn |
| **PixelLab** | Text description for character creator ([PixelLab llms.txt](https://www.pixellab.ai/llms.txt)) | Template skeletons for animation ([skeleton docs](https://www.pixellab.ai/docs/tools/skeleton-animation)) | Init images, forced palettes, inpainting in the skeleton tool | Per-call prices on the API page ([PixelLab API](https://www.pixellab.ai/pixellab-api)) | Queued jobs return IDs at once; 2 to 3 minutes for 4 directions, 3 to 5 for 8 (secondary, from search excerpt) | |

### Evidence on AI creation UX

- NN/g's **articulation barrier**: text-only prompting is hard; better outputs need detailed prompts, so hybrid UIs that suggest richer prompts or let users pick visual styles help ([NN/g](https://www.nngroup.com/articles/ai-articulation-barrier/)).
- NN/g's **four stages of AI image generation**: Define, Explore, Refine, Export; participants were frustrated by lack of control ([NN/g](https://www.nngroup.com/articles/ai-imagegen-stages/)).
- NN/g **prompt suggestions** come in three kinds (use-case, autocomplete, follow-up) and are often ignored when badly placed or not useful ([NN/g](https://www.nngroup.com/articles/prompt-suggestions/)). NN/g also covers adding UI controls to prompting ([NN/g](https://www.nngroup.com/articles/prompt-controls-genai/)).
- NN/g **apple picking**: users refer back to parts of earlier outputs, which costs effort; this was observed in text tools, not image tools ([NN/g](https://www.nngroup.com/articles/accordion-editing-apple-picking/)). Implication: keep previous candidates visible and selectable instead of replacing them.

---

## D. Core UX evidence

- **Progressive and staged disclosure.** Defer advanced or rarely used features to a secondary screen; "staged disclosure" is the wizard variant; ad hoc hiding without workflow data gives poor results, and discoverability is the central risk ([NN/g video](https://www.nngroup.com/videos/progressive-disclosure/), [IxDF summary of Nielsen 2006](https://ixdf.org/encyclopedia/progressive_disclosure.html), secondary for the 2006 wording).
- **Wizards.** A wizard is a prescribed-order flow where later steps depend on earlier ones; suited to novices and infrequent tasks, at a higher interaction cost ([NN/g wizards](https://www.nngroup.com/articles/wizards/)). Microsoft: "one wizard, one task", use a lighter UI if one fits, and simple wizards have three or fewer pages ([Microsoft wizard guidelines](https://learn.microsoft.com/en-ie/Windows/Win32/uxguide/win-wizards)).
- **Single form versus steps.** Baymard found a one-page checkout does not automatically beat an optimized multi-step one; **perceived effort from form fields matters more than step count** ([Baymard one-page checkout](https://baymard.com/blog/one-page-checkout), [Baymard checkout flow](https://baymard.com/blog/checkout-flow-ux-research)). Accordion steps should collapse into summaries and the Back button should go back a step ([Baymard accordion checkout](https://baymard.com/blog/accordion-style-checkout)).
- **Defaults.** NN/g: assume users will not change defaults and design for that ([NN/g Danger of Defaults](https://www.nngroup.com/videos/the-danger-of-defaults/)). The oft-quoted "under 5 percent change settings" is Jared Spool's observation, not a controlled study (secondary).
- **Modal versus page.** Modal dialogs suit cases where the system needs information to continue a process the user started; nonmodal leaves the main interface usable ([NN/g](https://nngroup.com/articles/modal-nonmodal-dialog/)). Smashing's 2026 decision tree defaults to a page, keeps modals for interruption and focus, and suggests drawers for subtasks too complex for a modal but not worth a page ([Smashing Magazine](https://www.smashingmagazine.com/2026/03/modal-separate-page-ux-decision-tree/)).
- **Full-screen takeovers.** Material: full-screen dialogs suit complex tasks with keyboard input, grouped steps saved together, and nested pickers, and are for mobile; tablet and desktop should use a regular dialog ([Material M2 dialogs](https://m2.material.io/components/dialogs), [Material M1](https://m1.material.io/components/dialogs.html)). Apple: use modality only when it helps people focus or make choices that affect their content; sheets keep the parent visible for simple tasks ([Apple HIG modality](https://developer.apple.com/design/human-interface-guidelines/modality.md), [Apple HIG sheets](https://developer.apple.com/design/human-interface-guidelines/sheets.md)).
- **Waits.** Spinners only for 2 to 10 seconds; beyond 10 seconds show percent done or time remaining, or a list of completed and remaining steps, and let people do other things ([NN/g progress indicators](https://nngroup.com/articles/progress-indicators), [NN/g designing for waits](https://www.nngroup.com/articles/designing-for-waits-and-interruptions/)).
- **Game UX.** Celia Hodent frames every game as a learning experience and argues for learning by doing in a meaningful context ([PocketGamer.biz](https://www.pocketgamer.biz/interview/76630/celia-hodent-on-the-importance-of-cognitive-science-and-a-ux-framework-to-improve-your-game/), [Hodent foreword](https://routledge.com/rsc/downloads/Hodent_Foreward.pdf), [GDC 2016 onboarding talk listing](https://classcentral.com/classroom/youtube-the-gamer-s-brain-part-2-ux-of-onboarding-and-player-engagement-158058/642ff5042be47)).

### When a full-screen takeover helps and when it hurts

Better:
- On phones, when the task needs a keyboard and a large preview at once (Material).
- When the subject itself is the content and must be large (pixel art at 32 to 64 px needs scale to judge).
- When the flow has nested pickers (slot, template, reference image) that would stack dialogs inside a dialog.
- When the user should focus on one consequential, paid decision (Apple: focus and choices that affect content).

Worse:
- On desktop and tablet, where it hides context the user is comparing against (the rest of the outfit, other moves). Material reserves full-screen for mobile.
- When the job outlives the screen: a minutes-long generation should not trap the user in a takeover. NN/g says long waits should let people move on.
- When people need to reference the background (Smashing step 3), for example matching a new item to the outfit already worn.
- When exit is unclear or loses input (photo mode setups lost on exit are a known complaint).

Implication: a **stage that is a route (a page with its own URL and Back behavior) rather than a modal**, full-bleed on phones, and a split stage plus side panel on wide screens, with the character and current outfit always visible.

---

## Synthesis

### 1. Strongest transferable patterns per flow

**New character**

| Pattern | Source | Why it works | Cost or failure mode |
|---|---|---|---|
| Start from a look-alike, from scratch, or from a photo | Mii ([Nintendo](https://en-americas-support.nintendo.com/app/answers/detail/a_id/22378/~/how-to-create-a-mii)), Ready Player Me | Recognition beats recall; removes the blank page | Needs good starting examples; examples bias style |
| Generate a draft, then edit | Ready Player Me, Suno Simple then Custom | One field to start, control later | Users may not find the editing step |
| Optional guided path beside manual | Sims 4 story quiz ([PC Gamer](https://www.pcgamer.com/the-sims-4-will-soon-let-you-create-a-sim-from-a-personality-quiz)) | Helps novices without slowing experts | Discoverability ([EA forum](https://forums.ea.com/discussions/the-sims-4-general-discussion-en/the-sim-story-thing/626323)) |
| Pinned reference image | Bitmoji Deluxe ([Snap](https://newsroom.snap.com/bitmoji-deluxe)) | Compare while creating | Accuracy anxiety if options are endless |

**New item**

| Pattern | Source | Why it works | Cost or failure mode |
|---|---|---|---|
| Pick the slot on the wearer | Sims 4 direct manipulation, GW2 hover on paper doll | Spatial, no taxonomy to learn | Tiny targets on small sprites; needs a list fallback |
| Preview on wearer next to current gear | MH Wilds smithy ([GameWith](https://gamewith.net/monster-hunter-wilds/52992)) | Judges fit, not just look | Preview must be honest about what generation can do |
| Garment template constrains the prompt | ACNH Pro designs ([Nookipedia](https://nookipedia.com/wiki/Item:Custom_Design_Pro_Editor_(New_Horizons))) | Slot answers shape questions, prompt stays short | Template limits feel arbitrary if unexplained |
| Cheap draft, then paid refine | Meshy ([web docs](https://docs.meshy.ai/en/webapp/text-to-3d)) | Fail cheaply before the expensive stage | Two charges must both be disclosed; PixelDoll already splits "dress once" from "pose onto every move", which maps well |
| Try On before you own | FFXIV Fitting Room, Roblox try-on | Lowers risk | Only possible for existing or shared items |
| Order placed, collect later | WoW crafting orders | Fits minutes-long async jobs | Order forms with many fields re-create the web form |

**New move**

| Pattern | Source | Why it works | Cost or failure mode |
|---|---|---|---|
| Learn from a master (template) | SF6 World Tour ([Red Bull](https://www.redbull.com/us-en/world-tour-mode-street-fighter-6)) | Named, previewable templates; text is the exception | Templates must animate on the actual character to be useful |
| Visible finite slot set | Fortnite emote wheel ([Epic](https://www.epicgames.com/help/en-US/c-Category_Fortnite/c-Fortnite_Gameplay/how-do-i-change-my-fortnite-emote-wheels-a000087915)) | Shows what the character can already do | Scattering the set across sections angered players ([Dot Esports](https://dotesports.com/fortnite/news/fortnite-players-are-grilling-epic-for-utterly-ruining-the-locker-restricting-emote-slots)) |
| Template skeleton as starting point | PixelLab skeleton tool ([docs](https://www.pixellab.ai/docs/tools/skeleton-animation)) | Aligns with PixelDoll's rig pipeline | Must hide skeleton jargon in ordinary use |

**New state**

| Pattern | Source | Why it works | Cost or failure mode |
|---|---|---|---|
| Pose grid played on the character | Photo modes (inZOI, Roblox Selfie Mode, secondary) | Immediate recognition | Previews of not-yet-generated poses can only be generic |
| Custom versus preset visibly distinct | inZOI blue custom poses ([game8](https://game8.co/games/inZOI/archives/504550), secondary) | Users know what they made | Color-only marking fails accessibility; add a label or icon |
| State persists after leaving | Complaint about Aniimo wiping setups (secondary) | Avoids rework | Requires saved drafts |

### 2. Proposed mental model

| Flow | Metaphor | Stage shows | Primary input | Verb on the paid action |
|---|---|---|---|---|
| New character | **Mirror** (or "studio casting") | Empty pedestal with look-alike starts, demo, import | Describe the character, size and directions as chips | Create character (gens) |
| New item | **Tailor and forge** | Current character wearing the outfit, slot hotspots on the body | Slot (picked on the body or rail), one-line description, optional reference pinned | Forge (gens) |
| New move | **Trainer or dojo** | Character on a training floor, template moves as cards that play a sample | Pick a template, or "describe a move" | Learn (gens) |
| New state | **Pose studio** | Character on a set, pose cards (sit, ride, sleep) | Pick a pose template or describe; static or looping toggle | Pose (gens) |

**One shared "creation stage" layout: for**
- One learned structure (stage, one input, chips, More drawer, cost button) across four flows halves the learning cost; Hodent's learning-by-doing favors a consistent model.
- PixelDoll's principles already demand estimate on the action, scope beside what it changes, and one destination per task; a shared shell enforces them everywhere.
- Engineering: one responsive component, one queue integration, one review step.
- The character stays central in every flow, which is PixelDoll's brand commitment.

**One shared layout: against**
- The four flows differ in what is previewable: items can be tried on before purchase only if they already exist; moves and states can only preview a template on a generic or rigged body. A uniform stage may imply previews it cannot deliver.
- Characters are created from nothing; there is no wearer to put on the stage. The empty-stage state needs its own design (look-alike grid).
- Diegetic skins (forge, dojo) risk being decoration that slows experts (Diablo IV dropped the trip to the wardrobe).
- Moves benefit from a list of what already exists (the slot set) more than items do; a too-rigid shared shell can bury it.

**Recommendation:** one stage component with **flow-specific stage content and copy**, and keep metaphor in naming, iconography and motion, not in extra steps. Skins should cost zero clicks.

### 3. Paid, slow, uncertain generation, handled like a game without hiding cost

1. **Estimate on the action, in real units.** "Forge, 12 gens" on the button, recalculated live as chips change (Leonardo pattern). Balance visible near it (Destiny 2 pattern), never converted into a fictional currency.
2. **Free things first.** Try On existing and shared items, the bundled demo, template previews and a dry-run estimate (Scenario `dryRun`, FFXIV Trial Synthesis) before the first paid action.
3. **Cheap stage before expensive stage.** Where the pipeline allows, review the first result (for an item, dressed on the base in one pose) before paying to pose it on every move (Meshy preview then refine). Disclose both costs up front and ask again before the second stage.
4. **Work order, not a spinner.** After confirm, the stage hands the job to a visible queue card ("Forging Iron helm, about 2 min, step 2 of 4"), and the user can leave. NN/g: over 10 seconds, show steps or time remaining, and let people do other things.
5. **Review as a reveal, not a gamble.** Present candidates side by side on the character (Suno's two songs, Ideogram's batch, Midjourney's grid), keep earlier candidates visible (counter "apple picking" cost), and show quality-gate findings as plain notes.
6. **Keep, retry or discard, each explicit.** Keep is free. Retry is a new paid action with its own estimate and consent, never automatic (PixelDoll principles). Offer "Retry with changes" that reopens the stage prefilled. Never offer a retry that cannot change the outcome.
7. **Confirm proportionate to cost.** A plain tap with cost on the button for normal generations; a short confirmation only when the cost is unusually large or a fallback changes what is bought. Hold-to-confirm (Destiny 2) can add ceremony but must not be the only accessible way to confirm.

### 4. Anti-patterns and non-transferable patterns

**Avoid**
- **Hidden or abstract currency.** Destiny 2's extra currencies were called confusing ([PC Gamer](https://www.pcgamer.com/destiny-2s-new-transmog-system-is-incredibly-confusing-and-involves-grinding-bounties-for-some-reason)). Show gens, not "sparks".
- **Gacha or loot-box framing** of generation results (spinning reveals, rarity colors). Results are uncertain, but presenting uncertainty as a reward loop around real money is manipulative and contradicts paid-consent rules. (Design judgment, not a cited finding.)
- **Auto-retry or "regenerate" that silently spends.**
- **Front-loaded forms.** Baymard: field count drives perceived effort more than step count.
- **Long wizards for a short task.** NN/g and Microsoft: wizards are heavy; keep any staged flow to three steps or fewer.
- **Scattering a set across sections** (Fortnite locker backlash).
- **Deep right-click menus for core preview** (FFXIV plate complaints).
- **Losing input on exit** (photo-mode complaints). Drafts should persist.
- **Color-only distinctions** for custom versus template items.

**Popular patterns that do not transfer well to a developer web app on desktop, tablet and phone**
- **Walking to a diegetic station** (smithy NPC, Diablo wardrobe, Splatoon shops). Charming once, slow forever. Keep the metaphor in visuals only.
- **Controller-first radial wheels** (emote wheel, ability wheel). Poor for mouse precision and screen readers; use them only as an optional shortcut if at all.
- **Hold-to-confirm as the sole confirm.** Hard for some motor abilities and unclear on touch.
- **Direct manipulation on tiny sprites.** Sims-style body clicking needs scaled-up hotspots and a list equivalent; 32 px sprites cannot carry it alone.
- **Unlock progression and grind** (Pro Editor bought with Nook Miles, SF6 master levels). PixelDoll users pay real money already; artificial gating is hostile.
- **Real-time generation as in Krea.** Paid PixelLab calls taking minutes cannot update live; borrowing the "no button" feel would mean spending without consent.
- **Full-screen dialogs on desktop.** Material reserves them for mobile; on wide screens use a split stage that keeps the outfit and moves visible.
- **Social remix feeds as the main entry** (Rosebud). Useful as a secondary "start from shared item", but developers come with a specific asset need, not to browse.

---

## Open questions and gaps

- Phone portrait versus landscape layouts of named avatar editors (Infinity Nikki, ZEPETO, Roblox) are undocumented in sources I could reach; validate with PixelDoll's own browser checks rather than borrowed claims.
- Whether PixelDoll's pipeline can offer a genuinely cheaper "draft" stage for every flow (moves and states especially) is a technical question for the pipeline owners, not a UX one.
- Game UI Database and interfaceingame.com did not surface in search results for these screens; browsing them directly for forge and loadout screenshots would strengthen the layout claims in sections A and B.
