# Menus and details

Where an action goes for items, characters, moves and states, now and later. Agreed on 2026-11-26 by the owner, the
coordinating agent and two independent reviewers (Bob and Ada, GPT Sol 6.2 medium), after research cited below.

## The rule

Ask one question about the action: **can the player do it without looking at anything first?**

- **Yes: it goes in the menu.** They already know they want it just from seeing the object in a list. Examples: Rename,
  Download ZIP, Move to Trash, Recolor, and Make copy with new look, pose, or motion. A window that opens next may still ask for the
  remaining choices.
- **No, they need to look at something first: it goes in the object's window,** right next to what they look at.
  Something to look at means frames, facings, problems the checks found, or how a setting changes the outfit. Examples:
  Fix frames and Redraw (look at the frames first), the re-fit beside the fit problems, Two-handed, layer order. An
  action on one part of the object (one frame, facing or slot) always needs that part in view, so it is always in the
  window.

How often an action is used and what it costs decide its order and its confirmation, never where it lives.

**One home per action, with one exception.** When the object's tile already shows a warning icon, the action that fixes
that warning may also appear in the menu as a shortcut, with the same label and the same flow. Example: an item that
cannot be worn on this body shows a red icon, so **Make copy for self…** is in its menu as well as in its window,
beside the explanation.

The menu is the object's ⋮, right-click and press-and-hold: one shared menu wherever it opens, including the ⋮ in the
object's window (which leaves out the row that opens that window).

In Characters and Customize, right-clicking a sprite or character name opens actions for that character. This gives the
character on the stage the same shortcuts as its library row. The New character review offers those actions on the saved
result's sprites. On the Customize stage this works only in Preview; in Top-down and Side-scroller, right-click always
attacks.

**Name: View and edit…** (owner decision, 2026-11-26), with an eye icon; the window is titled with the object's name.
"Details" read as text only, so players could skip the window that fixes their item, and "Inspect" promised a closer look
but not changes. The stage's frame-by-frame window, formerly Inspect, is now **View frames**.

**Open in image editor…** (owner decision, 2026-12-07), with a brush icon, follows View and edit… in every item, character, move and
State menu, including the menus in their windows. Opening the editor needs nothing inspected first: the editor is where
the artwork is inspected. It opens on the move, facing and frame the stage shows when that object is drawn there, else on
its first editable frame. The same label replaces Edit body frames, Edit item frames and the preview menu's Edit, so one
name means the editor everywhere; the window already names the body, item or move. It names the tool, not
the goal: "Edit image…" was tried and collided with View and edit…, whose window is where the item is changed, and
"Open image…" read as the enlarged viewer. The bare "Edit" is avoided because it no longer says what is edited. In the enlarged
viewer it is an icon button beside play and the arrows, named by its tooltip, so it never covers the artwork. When it
cannot open (the demo, Standing's reference pose, another tab working on the character), it stays in place, unavailable,
with the reason underneath. Shared items, drafts, outfits and slot menus have no artwork of this character to open and do
not show it.

**Select…** starts choosing several items in the list (formerly Edit, which promised changing the item itself).

Every row that opens a window, section, sheet or submenu instead of acting at once ends with the right arrow, Recolor
(which opens the item's Colors section) included.

## Applied

In Wardrobe and Colors, keep applicable actions visible when their prerequisites are missing, such as
**Take off all** on an empty outfit or **Reset** on unchanged colors. Use `aria-disabled` so users can
reach the action with the arrow keys and hear its state. Guard activation before closing the menu or
changing anything. Omit actions that belong to a different target or workflow, such as an item's
**Add to favorites** on the Character colors section.

Every menu ends with **Rename…, Download ZIP, Move to Trash…**, in that order. Dividers group a menu's rows: opening
rows (View and edit…, Open in image editor…), then making new art from it (items: Recolor, Make copy with new look…,
Create a variant…; States: Make copy with new pose…; Moves: Make copy with new motion…), then organizing it, then Move to Trash… on its own.

**Recolor** opens an item's Colors section from its menu. For an unworn item, Colors adds a temporary **Not worn**
section and rail entry with an item-only preview. This makes every item with a palette reachable from Wardrobe
without filling Colors with gear the current outfit does not use. Leaving Colors closes the temporary section.
Color changes use the usual undo and save behavior and apply when the item is worn.

Words: anything the Trash keeps (characters, items, categories, moves, states, outfits) is **moved to the Trash**,
in every label, lock reason, history step and error. **Delete** means gone for good: Delete forever in the Trash and
Delete local work.

| Object    | Menu                                                                                                                                                                                                                  | Details                                                                                                                                                                                                                          |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item      | View and edit, Open in image editor │ Recolor, Make copy with new look, Create a variant (or Make copy for self as a blocker shortcut) │ Add to favorites, Move to slot, Select, Rename, Download ZIP │ Move to Trash | Preview and facings, coverage and drawing missing frames, Quality findings with Fix frames and one-view repair or redraw, the re-fit beside its findings, Outfit (hand settings, layer order, hiding), About; Wear in the footer |
| Character | View and edit, Open in image editor │ Make copy with new look, Make editable copy (demo), Rename, Download ZIP │ Move to Trash                                                                                        | Frame & Directions (Adjust frame, Directions), Cost (recorded cost, Cost estimate), About; Open character in the footer when it is not the open one                                                                              |
| Move      | View and edit, Open in image editor │ Make copy with new motion │ Rename, Download ZIP │ Move to Trash                                                                                                                                            | Facings and frames, Fix frames, Redraw (after seeing the facings), Add state from frame (the frame in view), which items are drawn for it and drawing the missing ones                                                           |
| State     | View and edit, Open in image editor (unavailable on Standing) │ Make copy with new pose │ Rename, Download ZIP │ Move to Trash                                                                                                                  | Facings, Fix frames, Add state from frame, items drawn for it; special Standing artwork uses the character menu                                                                                                                     |
| Outfit    | Rename, Download ZIP, Move to Trash (on a demo, which has no Trash: Delete, which asks first and Undo reverts; its own outfits are locked)                                                                            | None: wearing it is the row itself                                                                                                                                                                                               |

Redraw sits in the window for moves, as an item's redraw does: you look at the facings before paying. Repairing body
frames is deferred: every item layer is drawn on the body, so a repair would need to show the affected layers and keep
the original.

## Sources

- Apple Human Interface Guidelines, [context menus](https://developer.apple.com/design/human-interface-guidelines/context-menus)
- Material 3, [menus](https://m3.material.io/components/menus/guidelines)
- Fluent 2, [menu usage](https://fluent2.microsoft.design/components/web/react/core/menu/usage)
- Nielsen Norman Group, [contextual menus](https://www.nngroup.com/articles/contextual-menus-guidelines/) and
  [progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/)
- Object windows that mix information and settings: macOS Finder
  [Get Info](https://support.apple.com/guide/mac-help/get-file-folder-and-disk-information-mchlp1774/mac), Windows
  [property sheets](https://learn.microsoft.com/en-us/windows/win32/shell/propsheet-handlers), Aseprite
  [sprite properties](https://aseprite.org/docs/sprite-properties/), Unity and Godot inspectors.
