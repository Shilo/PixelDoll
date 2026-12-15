# Holstering held items on the back: research and plan

Status: research complete, plan proposed and revised after two challenge reviews, NOT approved. Board card: "Research and plan holstering held items on the back".
Date: 2026-12-07. Nothing in the app changed. Live spend: 15 generations (0.07 USD).

## Current plan

**[plan-v2.md](plan-v2.md) is the current plan.** It applies the owner's decisions on v1 (any model, Hide without
stowed art, drawn over the cape from behind, a derived back joint shared with the back slot, a plain stowed toggle, flags
instead of gates, one generated Standing frame per facing that follows the back joint, a modular stow target table) and
the route chosen by [live-tests-2/](live-tests-2/README.md). The v1 verdict, design and phases below are kept as history
and are superseded where they differ.

## Question

Many games stow ("holster", "sheathe") a sword, shield or bow on the back or hip outside combat. Can PixelDoll support
that in the shared runtime API (used by Studio Play/Live mode and every engine export) while the item keeps its slot,
and how should the art be made, the state be modeled and the toggle be shown?

## Files

| File                                               | What                                                                                         | By                                |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------- |
| [research-games-opus.md](research-games-opus.md)   | 2D and 3D games, engines, UI and logic patterns                                              | Opus 5.5 (medium)                 |
| [research-2d-deepseek.md](research-2d-deepseek.md) | Independent pass: pixel games, RimWorld, Zomboid, Spine, Godot                               | DeepSeek V4.1 Flash               |
| [codebase-fit.md](codebase-fit.md)                 | Where it fits in the runtime, manifest, depth, exports, collisions                           | Opus 5.5 (medium)                 |
| [offline-spike/](offline-spike/README.md)          | Free spike: rigid stow of the held Standing art on stored frames                             | Opus 5.5 (medium)                 |
| [live-tests/](live-tests/README.md)                | Paid spike: generated stowed art with Pro Flash, then walk follow                            | Opus 5.5 (medium)                 |
| [challenge-deepseek.md](challenge-deepseek.md)     | Red team: should we build it, fact checks, design holes                                      | DeepSeek V4.1 Flash               |
| [challenge-opus.md](challenge-opus.md)             | Final review of the v1 plan                                                                  | Opus 5.5 (medium)                 |
| [plan-v2.md](plan-v2.md)                           | Current plan after owner decisions                                                           | Opus 5.5 (medium) and coordinator |
| [live-tests-2/](live-tests-2/README.md)            | Paid round 2: reference routes, 8 directions, sizes, shapes, capes, follow (150 generations) | Opus 5.5 (medium)                 |

## What the research says (short)

- Stowing is a display state, never an inventory change in the games that matter here: one item, two attachment points
  (hand, stow) and a switch (Unreal/Unity hand and sheath sockets, Spine attachments, Godot bone reparenting). Project
  Zomboid is the exception: it moves the item to an attachment slot. Valheim's sheathe also changes combat rules, so it
  is not purely cosmetic.
- Drawn versus stowed is one flag per character. Placement is per item or per weapon type. WoW 12.0.5 added a per-slot
  choice Default | Back | Side | Hide (two-handers Back or Hide); GW2 has "hide when stowed" per weapon. No game found
  toggles each hand separately at runtime.
- Attacking draws the weapon automatically everywhere. Auto-stow after a timer is common but optional and must not
  fight a manual draw.
- 2D games rarely stow at all, and when they do the stowed item is drawn per facing (Spine's own eight-direction advice:
  key adjusted attachment images per direction). No 2D game found rotates one rigid sprite onto a back bone.
- Depth flips with facing: under the body facing the camera, over it facing away, split in side and diagonal views.
- Known shipped bug class: a stowed copy and an in-hand copy visible at once (RimWorld Holsters mod, Kenshi). One
  decision point must choose exactly one look per item per frame.

## What our spikes showed

- Rigid stow of the held Standing art (free, [offline spike](offline-spike/README.md)): convincing from the back
  (north) only. From the front a short sword nearly vanishes; side views show the guard flat-on. Not a default.
- Generated stowed Standing art (paid, [live tests](live-tests/README.md)): one Pro Flash call (5 generations) with
  south, east and north packed on one canvas, text only, chroma key extraction. North clean, south reads as a hilt over
  the shoulder, east weak (dotted blade, an 11 px detached tip). Body untouched and extraction clean. Then carried
  through walk frames with a back point derived from NECK and hip keypoints: stays on the back. Weaknesses: the sword is
  a redraw, not the held sword (brighter guard, added pommel, shorter); a reference image made shoulder consistency worse;
  the bow came out a third shorter; one seed, one 32 px body, no diagonals, no shield.
- The base body never holds the item, so removing a held item leaves natural open hands.

## Verdict

Worth doing only as a small, opt-in look, and only after a second paid qualification spike passes. Hiding the hand layers
alone is something every game can already do, so the value is real back art, which is not proven yet (one seed, one
32 px body, weak side view, identity drift). The art spike itself is cheap (roughly 0.20 to 0.30 USD); the real cost is
what follows a pass: phase 1 and 2 together are about the size of layered actions, not of `setDirection`.
Recommendation: approve phase 0 only; decide phases 1 and 2 on its results. The final review
([challenge-opus.md](challenge-opus.md)) and red team ([challenge-deepseek.md](challenge-deepseek.md)) both agree.

## Proposed design (if phase 0 passes)

Revised after the final review: the first draft added stow layers next to the hand layers on the same item. That breaks
today's code, because `missingCells` requires every layer of an item to have every cell
(`app/src/lib/runtime/paperdoll.js:606-622`), so the item would vanish from every attack, Play mode and the export
omissions, and joint follow fills each missing layer on its own (`app/src/lib/compose/follow.ts:476`), so it would paint
the stowed art onto the swinging hand.

### Model

- The item keeps its slot. Stowing is a per-character display state: `stowed: boolean`. No per-hand runtime state;
  per-hand differences come from each item's own setting.
- Per item: `stow: 'back' | 'hide' | 'hand'`, shown as "When stowed: On back | Hide | Keep in hand". Default: On back
  when the item has back art, otherwise Hide (owner decision 3). Hip is deferred.
- An item has two layer sets: the hand set (today's `fg` / `bg`) and a stow set with a single `stow` role. Every
  per-item check (completeness, coverage, omissions, the layered-action gear check, follow, recolor) reads one set at a
  time. One stow role is enough: the live art holds only the visible parts in front and side views, and only north lies
  over the body, so a depth per facing covers it. A split is added only if phase 0 shows stow pixels on the body in a
  front diagonal.
- Stow cells are baked for every clip except attack-role clips (and custom moves marked "Draws weapons"), so jump,
  custom moves, States and riding keep the weapon stowed instead of popping it into the hand.
- One rule decides the look per item per frame, in the shared resolver: if stowed and `stow` is `back` and the stow set
  is complete for the clip and facing, draw only the stow set; if `stow` is `hide`, draw nothing; otherwise draw the
  hand set. So attacks draw in hand (the automatic draw every game has), the flag stays set, and the next walk is
  stowed again unless the game clears it. A stowed and an in-hand copy can never show together.
- Swapping weapons while stowed shows the new item by its own rule. Two-handers need no rule: `settleHands`
  (`paperdoll.js:226`) already removes the other hand item. The runtime never draws or stows by itself.
- Layered actions: the upper body plays the attack, so the item uses its hand set for that action; the gear check reads
  the hand set only.

### Depth table (derived at load and export, not stored in saved slots)

| Facing                      | Stowed item    | Relative to back slot (cape, quiver)  |
| --------------------------- | -------------- | ------------------------------------- |
| South, southeast, southwest | under the body | under the back slot                   |
| East, west                  | under the body | under the back slot                   |
| North, northeast, northwest | over the body  | over the back slot (owner decision 4) |

When both hands stow on the back, main hand draws over off hand. Dual wield of two one-handers: main hand diagonal over
the right shoulder, off hand mirrored over the left (checked in phase 0).

### Art pipeline

- "Add back look" on a held item: one priced Pro Flash call per item with the drawn facings packed on one native
  canvas, text only from the item's description plus a fixed placement sentence. Bodies above about 48 px need split
  calls because the endpoint takes only native canvas sizes; the estimate shows the real count. Policy (owner decision 2,
  settled in AGENTS.md): Pro Flash may draw a held item's stowed look, up to three facings per call with the held art as
  a sidecar panel.
- Extraction by the existing chroma key path, plus: keep the main component and parts within 2 px; snap colors to the
  held item's palette so recolor ramps apply; flag (never reject or resend) a visible size under the minimum or a hilt
  shoulder that differs between facings. Stow art gets its own review record.
- Moves: a separate follow pass for the stow set, move only (no turn), from a back point derived from NECK and the hip
  midpoint, limited to the stowed clips. Owner decision 5: this derived point is a new follow target, which the joint
  follow decision rejected for ordinary slots.
- West mirrors east; diagonals are drawn when the character has 8 directions.

### Runtime and exports

- Manifest: items may carry a `stow` layer; `item.stow` default exported. Runtime revision bump.
- API (every engine, contract table and native parity checks): `setStowed(on)` / `isStowed()`; equip, play and
  playAction unchanged.
- Cost warning: the engine ports assume exactly the roles `bg` and `fg` (Unity builds nodes only for those,
  `app/src/lib/export/unity.ts:1183`; Godot's draw order arithmetic in `godot.ts`; `compareDraws` in
  `paperdoll.js:465`), and about 40 files compare roles. Phase 2 must list and update each.
- Export disclosure: Aseprite stow layers hidden by default; RPG Maker and baked outfits export the hand look and say so
  in export notes; notes list items whose stowed look is approximate or hidden. Item variations and copies carry their
  owner's stow set.

### Studio UI

- One Stow / Draw toggle across the Experience views (Play and preview), with a touch button and a keyboard shortcut
  (Z is free in Play today, `WorldStage.svelte:600-634`, but is "up" on AZERTY; pick a layout-safe key or make it
  rebindable). It is view state: not saved, not undoable, not synced. Attacking in Play shows the hand look for the
  attack only, as the runtime does.
- Item details (held items): "When stowed: On back | Hide | Keep in hand" and the priced "Add back look" action with its
  estimate on the button.
- MCP: the setting, "Add back look", and a stowed option for `render_frames` and `inspect_item`.
- All strings localized.

## Phases

0. Qualification spike (paid, about 50 to 70 generations, about 0.20 to 0.30 USD at current billing, approval needed):
   three seeds; an 8-direction body with stored keypoints; one 96 or 128 px body that needs split calls; sword,
   greatsword, round shield, bow; dual wield placement; a livelier walk; recolor after the palette snap.
   Numeric pass bar: hilt on the same shoulder in every facing in 3 of 3 seeds; no detached component after cleanup;
   at least 12 visible stow pixels in south; palette snap error under the held item's ramp spacing; walk follow within
   2 px of the body back edge. Fail: stop and keep this research.
1. Shared runtime, Studio and the JavaScript adapters (Phaser, GDevelop and the web runtime): layer sets, resolver rule,
   Experience toggle, item setting, Add back look, checks, MCP.
2. Native ports (Godot, Unity) with contract and parity tests, export notes.
3. Later: hip placement, auto-stow timer in Play mode, per-hand API if a real user asks.

## Owner decisions needed

1. Approve phase 0 spend (about 50 to 70 generations), or stop here. Approving it does not commit to phases 1 and 2.
2. Allow Pro Flash for held items stowed on several packed facings (AGENTS.md policy).
3. Default for items without back art when stowed: Hide (proposed) or Keep in hand.
4. Back slot stacking: stowed weapon over the cape in north (proposed; under it, it is invisible from every side).
5. Allow a derived back point (from NECK and hip) as a follow target for the stow set only.

## Rejected

- Changing the slot (Zomboid-style): breaks the owner's constraint and `validEquipment`; the same art can live on the
  item.
- Export-only `<item>@stowed` variants: `shownItems` chooses variants by covers only, depth overrides cannot tell them
  apart from hand layers in diagonals, and attack clips would lose the weapon.
- Rigid stow of the held art as the default: fails front and side views (offline spike).
- Reference-image route: no identity gain, broke shoulder consistency, costs more.
- Stow layers next to the hand layers on the same item (first draft): breaks completeness, omissions and follow.
- A Play-only Hide toggle with no runtime change: previews a look no export reproduces.
- Per-hand runtime toggles: no game evidence; per-item settings cover the need.
- Runtime auto-draw or timers: game policy, not paper-doll rendering; Play mode can add them.
