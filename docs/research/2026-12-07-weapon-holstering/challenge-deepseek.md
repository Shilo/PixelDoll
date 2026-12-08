# Challenge: weapon holstering

Red-team review of `research-games-opus.md`, `research-2d-deepseek.md`, `codebase-fit.md` and
`offline-spike/README.md`. Review only: no app code changed, no tests, builds or servers run, no PixelLab credits
spent. Web checks were made on 2026-12-07; each claim below carries its URL.

Design findings are numbered F1..F18 and each has a severity: **blocker** (the proposal should not be built as written),
**major** (material cost, rework or user-visible failure) or **minor** (worth fixing, not decisive). Fact-check rows in
section 2 are numbered C1..C9 and give a status per claim.

## Verdict

Do not build the runtime holstering feature now. The runtime flag is the cheap half of the idea and almost all of its
value is in art that does not exist yet: the only free path (rigid transform) fails east/west and diagonals, and the
acceptable path costs a second weapon-sized art pass that the project's own accepted limits say is unqualified
(F1, F2, C8). The proposed data shape also does not do what `codebase-fit.md` says it does (F3, F4, F8, F9).
If the owner still wants it, gate it behind a paid art spike and then ship a much smaller shape than the one proposed
(section 6). Approve the art experiment as research, not the cross-engine feature.

## 1. Should PixelDoll build this at all?

### Strongest case against

1. **The feature is art, not API.** PixelDoll's promise is frame-aligned layers that look right in every facing. A
   `setStowed` flag with no stowed art can only hide the weapon, which is one line in every engine (do not draw the
   `main_hand` sheet). A flag with art needs the art generated per facing, and `docs/known-issues.md:149-153` already
   says the pipeline "cannot ... create missing directional weapon artwork" and that "the single authored east axe is
   not evidence that weapons work correctly in all eight views". Holstering asks for a _new pose_ of an item in every
   facing, which is strictly harder than the case the project says it cannot yet guarantee.
2. **The leading 2D paper-doll product declined to solve it.** Mana Seed, the reference commercial pixel base, tells
   users sheathed animations are "not officially supported" and to "take the weapon sprites ... and arrange them as
   necessary" (https://itch.io/post/7932982). That is evidence both that users want it and that the art is the hard
   part, not the state bit.
3. **The cheap visual path fails where players spend their time.** The spike's own sheets show the sword nearly
   vanishing from the front (`south`) and the side views "wrong" because a three-quarter view cannot be turned flat
   (`offline-spike/README.md:74-86`). A brand that ships "pixel-perfect" layers cannot ship a stowed state that is
   good only from behind.
4. **Cross-engine cost is understated.** A new public operation needs a contract-table row, GDScript and C# ports,
   native verifier cases and a revision bump plus digests (`docs/architecture/javascript-runtime.md:250-316`), and
   unlike `setDirection` it also threads a state through equipment selection, action eligibility, export omissions
   and Play UI (F3, F9). For "hide two layers", that is a bad ratio.
5. **Games can already do the useful half.** Exported sheets are separate layers in every live controller, so a game
   hides the weapon out of combat without PixelDoll. The only thing PixelDoll adds is baked stowed art (expensive) and
   convenience (small). RPG Maker and Aseprite get no live API at all, so they gain nothing from the runtime flag.
6. **Scope creep is guaranteed.** The moment the flag exists, the next asks are per-hand state, hip placement, a
   draw/sheathe clip, auto-stow timers, back-slot capacity, and "why is my shield on my back". Every one of those is a
   design decision the research itself says no reviewed 2D game has settled.
7. **The defining constraint may be wrong.** "Without the item changing slot" is imported from 3D games where the
   item is one mesh. Project Zomboid, the model the 2D research praises most, actually _moves_ the item to a separate
   Back/belt/holster slot (C2). For a frame-based paper doll, a back slot is the natural representation, and holding on
   to the 3D constraint is what makes the design expensive.

### Strongest case for

1. **The default look is wrong without it.** Every exported character in a town, cutscene or idle screen holds a
   sword. That is the exact look the owner wants to avoid, and no other tool generates art that lines up with the body
   on every frame. This is the product's differentiator: PixelDoll can produce the art aligned to its own grid, which
   an engine cannot.
2. **The data model is nearly free if the art is drawn.** One character-level bit plus one selection rule is small
   next to layered actions. Joint follow already proved the pattern "compute once in JS, bake for engines, engines
   stay unchanged" (`docs/architecture/joint-follow.md:25-33`), so the runtime addition can be a visibility rule over
   ordinary cells, not a transform in every engine.
3. **The alternative workarounds are worse for users.** Hide the weapon and the user loses the equipment read; equip a
   separate back item and the user duplicates art, recolor and slots by hand. A single state bit with optional art is
   less user work than either.
4. **It unlocks a natural authoring case.** Riding, resting and town states are common, and the mount code already
   keeps held items in the rider pass (`codebase-fit.md:143`), so "stowed while riding" is a real workflow.

### Verdict on section 1

The case for rests on the art, and the art is unproven and is the project's weakest generation area. The case against
rests on cost and on the quality bar, which is the project's stated priority. Defer. Spend research money on the art
question only, and only if the owner wants stowed characters enough to fund a paired spike.

## 2. Fact-check

| #   | Claim                                                                                      | Status                                         | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C1  | WoW 12.0.5 adds a per-slot sheathe choice `Default / Back / Side / Hide`                   | **Confirmed**                                  | `Enum.TransmogOutfitSlotOptionSheatheCategory` = 0 Default, 1 Back, 2 Side, 3 Hide (https://warcraft.wiki.gg/wiki/Enum.TransmogOutfitSlotOptionSheatheCategory). The setter takes `slot` (WeaponMainHand/OffHand/Ranged) plus `option` (OneHanded/TwoHanded/Ranged/OffHand/Shield) (https://warcraft.wiki.gg/wiki/API:C_TransmogOutfitInfo.SetPendingTransmogSheatheCategory). Wowhead: 2H only Back or Hide, dual wield per weapon, casters per main/off hand (https://www.wowhead.com/news/sheath-weapons-on-back-or-hip-with-new-transmog-options-in-midnight-patch-12-0-5-381071).                 |
| C2  | Project Zomboid `AttachmentType` details                                                   | **Confirmed, but mislabeled as a state model** | Types (`BigBlade`, `Rifle`, `Holster`, `Knife`, ...) map to separate hotbar slots `Back`, `SmallBeltLeft/Right`, `HolsterLeft/Right/Shoulder/Ankle`, each with its own animset (`back`, `belt left`, `holster right`) (https://pzwiki.net/wiki/AttachmentsProvided). 42.23 adds `AttachSound`/`DetachSound` and `WeaponAttachmentPoint_SlotTypeToParameterValue` 0.0 back, 1.0 small belt, 2.0 holsters (https://pzwiki.net/wiki/AttachmentType). This is an item **moving to a slot**, not a render state that keeps the slot, so it argues _against_ the proposal's defining constraint, not for it. |
| C3  | GW2 has per-weapon "hide when stowed" checkboxes                                           | **Confirmed**                                  | 2019-12-03 notes: "Wardrobe: New checkboxes have been added to each weapon, giving players the option to hide their weapon when it is stowed" (https://wiki.guildwars2.com/wiki/Game_updates/2019-12-03).                                                                                                                                                                                                                                                                                                                                                                                              |
| C4  | Valheim sheathing is cosmetic, the same item moves to a socket, stats unchanged            | **Wrong as stated**                            | The cited thread shows the sheathed weapon no longer counts as equipped for the death-penalty rule, that the player "swing[s] punches with it active", and that running is faster stowed (https://steamcommunity.com/app/892970/discussions/0/570427964577029882/). That is gameplay, not a visual-only state, so Valheim is not the clean separation the 2D research uses it for. The "just a visual thing" line is one player's reply, not the behavior.                                                                                                                                             |
| C5  | RimWorld draws the weapon only while drafted, hides it otherwise                           | **Observed, not verified**                     | The drafting wiki confirms the draft state, the 10,000-tick auto-undraft and that drafting drops carried items (https://rimworldwiki.com/wiki/Drafting). The "weapon drawn only while drafted" rendering claim comes from the Holsters mod page, i.e. a user description, not a primary spec. Usable as a design example, not as proof.                                                                                                                                                                                                                                                                |
| C6  | Spine's eight-direction advice is to key all eight directions and adjust attachment images | **Unconfirmed**                                | The cited thread did not render on fetch (https://en.esotericsoftware.com/forum/d/18478-8-waydirection-sprites). The claim is plausible and the underlying geometry is sound (a back view cannot be rotated into a front view), but cite it as inference, not as Spine guidance.                                                                                                                                                                                                                                                                                                                       |
| C7  | Leading sprite products have no stowed asset class                                         | **Confirmed for Mana Seed, inferred for LPC**  | Mana Seed: not officially supported, arrange the weapon sprites yourself (https://itch.io/post/7932982). LPC: no sheathed/back weapon asset class in the README; the research already labels this inferred.                                                                                                                                                                                                                                                                                                                                                                                            |
| C8  | A rigid transform of Standing art is good enough for a shipping stow                       | **Refuted by the spike itself**                | `offline-spike/README.md:74-86`: north convincing, south nearly invisible for a short sword, east/west "wrong", diagonals untested.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| C9  | `DressUpModel:SetSheathed(sheathed, hideWeapons)` exists                                   | **Confirmed**                                  | https://warcraft.wiki.gg/wiki/API:DressUpModel_SetSheathed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

The two research documents are honest about their own confidence markers, and the central WoW and GW2 claims hold up.
The two that need correcting before anyone quotes them in a plan are C4 (Valheim is not cosmetic) and C2 (PZ moves
slots). Both corrections weaken, not strengthen, the case for a slot-preserving render state.

## 3. Hide or keep in hand when an item has no stowed art

The two documents disagree: Opus says hide, DeepSeek says keep in hand. For **exported game sprites**, hide is the
right default, with disclosure:

- **Keeping it in hand is unrecoverable.** The game asked for "stowed" and got a drawn weapon. The host cannot fix it at
  runtime because the art is wrong; the player sees the exact look the developer paid to avoid. Hiding is recoverable:
  the developer can show the weapon again, or author the art later.
- **Hide matches shipped behavior.** WoW's `Hide` is a first-class enum value, not an error case (C1); GW2 added it as a
  checkbox (C3); vanilla Skyrim hides inactive weapons. The "hide" complaint in the RimWorld case is about a game that
  hides _by default_ and shows only in combat, not about a deliberate stow.
- **The DeepSeek concern is real but belongs to the default state.** "Silently hiding removes the equipment read the app
  exists to provide" applies when stowing is default or automatic. Stowing is opt-in and explicit here, so the user has
  already chosen to remove the hand read.
- **Disclose it in the Studio.** "Hidden while stowed. Generate stowed art." with a link to the paid action. That keeps
  the promise of visible equipment (the user is told, and can fix it) without lying in pixels.

Reject the third option (a neutral scabbard placeholder). It invents an asset class, lies about item identity, and
needs the same generation and review work as real stowed art. Reject "keep in hand" as the fallback for an item that
has no stowed art at all, but accept it as a **per-clip** fallback: an attack is not a resting pose, so a stowed item
should draw in hand for clips where its stowed set has no cells (see F3 and F4).

This is a fallback rule, not the feature. Hide alone does not justify a new cross-engine operation, because a game can
already choose not to draw the hand layer (F1).

## 4. Challenge to `codebase-fit.md`

### F1. The runtime flag delivers no art, and the art is the feature. **Blocker.**

`codebase-fit.md:159-162` recommends shipping approach D (hide) first because it "fixes 'no stowed visuals' for
free". It fixes nothing visual: it removes the weapon. The visible outcome is identical to the game not drawing the
`main_hand` sheet, which every live controller can do today. The real feature is approach B or C, and `codebase-fit.md:170-172`
itself lists the open risks: no diagonal test, no shield test, unproven paid prompts, and generated stowed art that
cannot be priced or quality-gated yet. `docs/known-issues.md:149-153` says the pipeline cannot create missing
directional weapon artwork. Building the state before the art reverses the dependency.

### F2. The stowed variant cannot be selected by `shownItems` as claimed. **Blocker.**

`codebase-fit.md:84` says `shownItems` "gains one condition". Two problems:

- `shownItems` picks a variant only when `required.length > count` (`app/src/lib/runtime/paperdoll.js:288-310`). A
  stowed variant has no covers (`variantCovers` returns `[]`), so `0 > 0` is false and it can never win. The selection
  rule must change for every variant user, including body variants and the native ports.
- `shownItems` has no state parameter and is called from at least five places in the canonical module alone: the draw
  list (`paperdoll.js:480`), `exportOutfit` (`:524`), the layered-action planner `prepareActionSet` (`:1116`, `:1124`),
  the exported action gate `canExportLayerAction` (`:1243`), and through the exported `drawList`. Adding a parameter
  changes all of them plus the Phaser, Phaser AE, GDevelop, Godot and Unity adapters.

There is a second break in the same function: `exportOutfit` resolves an omission by matching the **shown** item's id
against the omission row (`paperdoll.js:524-526`). With a stowed variant shown, `export.omissions` entries keyed by the
owner id stop matching, so exported gear that should be hidden for a clip silently reappears. "One condition" is not
an accurate estimate.

### F3. Attacking while stowed shows no weapon at all. **Blocker for the "no auto-draw" rule as written.**

Stowed art is scoped to non-combat moves (`research-2d-deepseek.md:217`, `codebase-fit.md:97-98`). With the flag on,
`shownItems` returns the stowed variant, so the hand art is not drawn. For an attack clip the variant has no cells, so
`missingCells`/`itemComplete` hides it for the whole clip (`paperdoll.js:594-631`): the character swings with nothing
visible. That is worse than keeping the weapon in hand. "The host must unstow first" pushes a correctness requirement
onto every integrator and contradicts Play mode's own auto-draw policy. The runtime must either auto-draw for action
clips or fall back to the hand item per clip; pick the fallback, it is a pure function of data. The layered-action
planner has the same problem: `prepareActionSet` reads the shown (stowed) item and will refuse or drop gear for the
action (`paperdoll.js:1103-1130`), and `canExportLayerAction` blocks the export pair by the shown item id (`:1243`).
The native ports compare the shown id the same way (`app/src/lib/export/godot.ts:490`, `unity.ts:463`), and the
blocked list is built from owner ids (`src/lib/export/sheets.ts:185-190`), so the break reaches every engine.

### F4. Per-facing depth cannot split the stowed art, so diagonals are unsolvable with slot overrides. **Major.**

`resolveZ` matches overrides by layer **role** and facing only, never by item or variant
(`paperdoll.js:436-453`). `main_hand` carries `heldBgOverCape()` overrides that force the bg role to z 5 in south and
the front 3/4 views (`app/src/lib/items/slots.ts:62-70,98-99`). A single stowed layer can ride that: give it role `bg`
and z 95, and it lands under the body in south (5) and over the cape in north (95). But a diagonal needs **two depths
in one facing** (near shoulder over, far hip under, `codebase-fit.md:110-112`). The front part would need role `fg`,
and a fg layer keeps one z in every facing because the slot's overrides only set `bg`. Adding a per-facing fg override
to put the stowed front under the body would also pull the drawn in-hand fg layer to that depth in the same facing,
which breaks every held item there. There is no way to say "stowed front at z 12 in south-east and z 95 in north"
without a state-keyed override, a new concept the document claims to avoid, or a separate slot, which breaks
`validEquipment` (`paperdoll.js:132-137`), `hiddenSlots`, `settleHands` and `handHides`.
The claimed "no runtime depth change is needed" (`codebase-fit.md:113-115`) is false for the case it was written for.

### F5. Two (or three) items want the back, and nothing defines the outcome. **Major.**

A bow in `off_hand`, a shield in `off_hand`, a greatsword in `main_hand` and a quiver in `back` all compete. The
document offers "shield over the weapon" (`:82`) but no rule for which items stow together, no capacity, and no
arbiter. WoW needed a per-slot dropdown precisely because one spot cannot hold everything (C1). Worse, items are
authored independently on a chroma-keyed copy of the base, so two stowed items at the same derived back point overlap
in pixels that no one ever saw together. This is the tuck-variant combinatorics problem, but for every stowable item at
once.

### F6. Category defaults are not derivable from the manifest. **Minor.**

`codebase-fit.md:81` proposes `Item.stow` "defaulted per slot like `Item.follow`". A slot cannot express WoW's
per-weapon-type rule: `main_hand` holds a sword or a greatsword, `off_hand` holds a shield or a bow, and the manifest has
no weapon category. "Two-handed" is inferred from an item hiding the other hand (`paperdoll.js:211-219`), not stored.
So every item needs a manual placement, or the default is one placement per slot, which is visibly wrong for the
common sword plus shield. This is a small data-model gap, but it is the difference between "pick defaults" and "every
user configures every item".

### F7. Option C is blocked by the follow code it depends on. **Major.**

Option C (generated Standing plus joint follow for moves) assumes the stowed variant can be followed. `follow` is off
for variants and the resolver never fills them (`docs/architecture/joint-follow.md:42-43`, `app/src/lib/compose/follow.ts:428`;
`codebase-fit.md:141` admits it). Turning it on means changing the invariant that a variant inherits its owner's mode
and never carries its own followed pixels, which changes caching keys, export materialization and the variant tests.
The document lists this as a collision but still prices C as "medium, reuses dressing and follow".

### F8. States and later moves silently hide the stowed item. **Major.**

A State is an ordinary one-cell clip added after the item (`codebase-fit.md:68,144`). If the stowed set has no cells
for that State, `missingCells` hides the item for the whole clip and facing, and the only trace is an export omission.
Users add States late, so this becomes a recurring "my sword disappeared in this pose" report. The document's "or
follow fills them, or they hide" is not a design, it is the deferral of one.

### F9. The cross-engine cost is a state threaded through behavior, not a direction. **Major.**

`codebase-fit.md:129-133` compares the cost to `setDirection`. A direction changes a row lookup; a stowed state changes
which **item** is resolved, which then feeds action eligibility (`canLayerAction`), export omissions (`exportOutfit`),
the hidden-gear notice, the layered-action gear checks, and the Play UI. Native ports need `_shown_in` plus
`set_stowed` plus the same selection rule, and the contract table, verifiers, revision bumps and digests all follow
(`docs/architecture/javascript-runtime.md:175-190,250-316`). It is closer to layered actions than to a direction.

### F10. Recolor is only exact if the stowed art is an exact copy. **Major.**

Recolor is exact palette swapping on stored pixels, and the promise is exact ramps. A rigid copy keeps that for free.
A **generated** stowed cell (edit-animation-v2 or edit-image-pro-flash) is new pixels that must land on the same ramps
or the user's sword changes color when it goes on the back. `codebase-fit.md:146` says it "must pass the same palette
ramp checks", which is a new gate for a new asset class, not a reused one. The spike never tested recolor.

### F11. Held canvas padding may clip a stowed blade. **Minor.**

Held items get 16 px per side (`app/src/lib/items/items.ts:479-485`), sized for a hand pose. A diagonal greatsword or a
bow slung across the back has a different extent; the spike used the 96 px canvas and never tried a shield or a
greatsword. Exports keep per-layer canvases, so this may only need a bigger pad, but it is untested and the failure mode
is a silently clipped tip.

### F12. "Export-only" contradicts Play mode. **Minor.**

`codebase-fit.md:82` calls the stowed pixels an "export-only baked variant", but Play mode must show them, and Play
composes through the canonical runtime (`docs/architecture/javascript-runtime.md:57-60`). Unlike tuck variants, there is
no live compositing rule to reproduce them; the cells must exist in the live project. Either the wording is wrong or
Play mode gets a second resolution path, which the project explicitly avoids.

### F13. Mirrored west flips the stow side. **Minor.**

West is a mirrored east for generated rows. A hilt drawn over the right shoulder in the east side view is mirrored to
the left shoulder in west, as held items already are, and one-sided back items flip (`docs/known-issues.md:167`). That
is physically consistent, but it means a stowed item authored on one shoulder must be acceptable on both, and any
asymmetric strap or quiver will look wrong in half the facings. The document notes mirroring only in passing.

### F14. Body fitting multiplies the art. **Minor, but it compounds F1.**

`followView` runs after body fitting, and drawn stowed art needs fitting like any item (`codebase-fit.md:147`). A user
with three body fits pays three times for a second weapon art pass. The rigid path is free here, which is the only
reason it is tempting, and it is the path that fails the quality bar.

### F15. Per-character state excludes the case in the item list. **Minor.**

The brief names sword _and shield_. A single flag moves the shield to the back, but many games keep the shield on the
arm while the sword is stowed (the 2D research itself calls this the common hybrid, `research-2d-deepseek.md:143`).
Dismissing per-hand state as YAGNI (`codebase-fit.md:86-89`) is defensible only if the shield is declared out of scope,
which it is not. Decide it, do not let it emerge.

### F16. No path for a developer who wants a custom rule. **Minor.**

`setStowed(bool)` is all-or-nothing. A game that wants "stow only while walking", "stow in towns", or "stow the shield
only" must bypass the API. Since the runtime cannot know combat, that is mostly fine, but the contract should say the
flag is pure presentation and the host owns the policy, and it should not pretend to be a game-mode system.

### F17. The Play toggle is a new control on the most curated screen. **Minor.**

Live/Play is the immersive preview. Adding a stow toggle there is a product decision with layout, keyboard and
discoverability cost, and it also needs a state to preview items with no stowed art (which will be most of them for a
long time). The document treats it as a checkbox.

### F18. The spike's own images are the strongest argument against the free path. **Major (evidence).**

`sword-moves-lossless.png` shows the sword dragged through the legs in walk east; `bow-standing.png` shows the bow
turned into "a second spine" in profile; `sword-standing.png` shows the front view as stray pixels. The measurements
(`offline-spike/README.md:56-70`) also show the lossless turn landing 26 degrees off target in east (126 vs 100), which
is part of why east is judged wrong. Any plan that keeps A as a fallback should keep it as a labeled preview, never as
a default, and the README already says so.

## 5. Simpler alternatives

| Option                                       | What it is                                                                                                                                                                        | Runtime cost                      | Art cost                             | Verdict                                                                                                                                                                   |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Nothing**                               | Document that games hide the weapon sheet out of combat, and add a Studio note.                                                                                                   | 0                                 | 0                                    | Honest, zero cost, gives the user nothing visual.                                                                                                                         |
| **B1. Stowed art as an ordinary slot layer** | Author the stowed form as a separate item in a custom "Stowed weapon" slot (neck anchor, per-facing depth overrides). The game equips the stowed item and unequips the hand item. | 0                                 | One extra item's art, shared palette | Best cost/benefit if the owner wants visible stowed weapons. Works in Aseprite and RPG Maker too. Violates the "slot" constraint, which may be the wrong constraint (C2). |
| **B2. "Make stowed copy" Studio action**     | One button on an item clones it into that custom slot, keeps the material and palette link, and generates the stowed Standing art with the existing dress pipeline.               | 0                                 | Same as B1, priced per item          | The user-facing form of B1. Needs a recolor link so the copy follows the owner's color.                                                                                   |
| **C. Stowed clip**                           | A "Sheathed idle" State.                                                                                                                                                          | 0                                 | 1 cell per facing                    | Does not work: a State is a body clip, so equipment still composes in hand. It cannot swap item art. Reject.                                                              |
| **D. Minimal runtime flag**                  | `setStowed` + per-item stowed art + per-clip fallback to hand.                                                                                                                    | 6 controllers plus 2 native ports | Same as B1 plus review               | Only after the art spike passes. Smallest defensible version of the proposal.                                                                                             |

The reason B1/B2 beat the proposal is that they delete the two most expensive parts (the cross-engine state and the
variant selection rule) and keep the only part users can see (baked, aligned art). The tradeoff is honest: the item
does change slot, exactly as Project Zomboid does, and the game already knows how to toggle two slots.

## 6. Minimal viable version and what to defer

If the owner insists on visible holstering, this is the smallest shape I can defend.

**Prerequisite (paid, reviewed, no code):** one paired art spike on one real body: a sword, a bow and a shield, one
stowed pose per facing, Standing only, checked against the drawn-in-hand reference and the back-slot bar. Include
recolor. If east, west or a diagonal does not clear the bar, stop and ship B1 as documentation instead.

**MVP after the spike:**

1. One character-level `setStowed(bool)` per doll. Not saved in the outfit, not in the manifest, no per-hand variant.
2. One placement only: back. No hip, no placement dropdown. `Item.stow` collapses to "has stowed art" plus an optional
   off switch.
3. Stowed art as its own layer set on the same item's slot, real cells, with a per-facing depth chosen once per
   direction and flagged "Needs a look" where the split is approximate.
4. Selection rule: stowed art draws when the flag is on **and** the item has cells for the current clip and facing;
   otherwise the hand art draws. Never an invisible weapon.
5. Hide only when the item has no stowed art at all, disclosed in the Studio with a generate action.
6. No automatic change of the flag. Document that the host owns combat state and should call `setStowed` before
   attacks. The per-clip fallback makes a missed call visual, not broken: the weapon simply draws in hand for that
   clip.
7. Play mode gets a single "Stowed" switch, default off, and the toggle is not shipped until the art exists for the
   demo fixture.

**Defer:** hip placement, per-hand state, draw/sheathe transitions, auto-stow timers, back capacity and stacking,
dual-wield mirroring, generated art for every move, Aseprite and RPG Maker live behavior, and any per-item placement
UI beyond a preview. Revisit each only when a user asks and the art exists.

## 7. What I did not check

No tests, builds or servers were run, and no PixelLab call was made. I did not verify the shipped in-game labels of
WoW 12.0.5 (only the API enum and press coverage), the GW2 auto-stow timer, the RimWorld vanilla render claim from a
primary source, the Spine forum thread (did not render), or any claim about Ragnarok, Terraria, Ultima Online or
MapleStory behavior. I did not test diagonals, a shield, or recolor because no stored art exists for them, and I did
not measure export size growth.
