<h1 align="center">
  <a href="https://pixeldoll.app/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="app/public/brand/stacked.svg">
      <img src="app/public/brand/stacked-light.svg" width="224" alt="PixelDoll">
    </picture>
  </a>
</h1>

**Dress up your 2D game characters with pixel-perfect paper dolling.** A 2D character and equipment editor that generates swappable, frame-aligned gear layers with PixelLab AI and exports them to any game engine.

**[Open PixelDoll](https://pixeldoll.app/)** · [Export formats](#export-to-your-engine-or-art-tool) · [Runtime API](#control-equipment-in-your-game) · [User guide](docs/user-guide.md) · [Brand assets](docs/brand.md)

Create animated pixel-art characters with gear your game can swap at runtime. PixelDoll makes **paper dolls** by
keeping the body and each item on separate layers that line up across frames and facing directions.

Try the bundled Adventurer without an account. Choose **Customize**, swap or recolor a piece of gear, then choose
**Export** to take it into your game. On compact layouts, find **Export** under **More options**. Connect a PixelLab key
when you're ready to generate new artwork.

<p>
  <img src="docs/media/studio-dark.png" width="74%" alt="PixelDoll Studio in dark mode on desktop, with two views of the dressed Adventurer and the Wardrobe beside them">
  <img src="docs/media/studio-dark-mobile.png" width="21%" alt="PixelDoll Studio in dark mode on mobile, with the Adventurer preview above the Wardrobe">
</p>

## Make a paper-doll character

One body can wear a helmet, cape, and sword in one outfit and a different set in the next. Each transparent item layer
shares the body's anchor point and follows its animation, so changing the sword leaves the character's walk intact.

| Feature                          | What you can do                                                                                                                                                                                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Create or import a character** | Start from a prompt or reference image, import a supported PixelLab character, or reopen an editable PixelDoll ZIP. Work with side-view or top-down characters and choose their facing directions.                                                                                    |
| **Build a wardrobe**             | Generate gear to fit the character, reuse compatible items from your library, recolor individual palette ramps, and save combinations as outfits.                                                                                                                                     |
| **Add moves and poses**          | Add animated **Moves** such as walks and attacks, and still **States** such as a riding pose. Fit equipment to the moves and poses you want it to appear in; where an item has no frames, it can follow its joint (held items also turn with the hand).                               |
| **Preview and refine**           | Watch animations, try the character in Top-down or Side-scroller, or preview a riding pose on the built-in test mount. Review flagged artwork, step through frames by direction, and reimport fixes made in your pixel editor. Studio has light and dark themes and adjustable audio. |
| **Share and back up**            | Share PNGs or animated GIFs, download editable ZIPs for a character, outfit, item, or move, and back up or restore your local library.                                                                                                                                                |

## Export to your engine or art tool

Export runs on your device and is free. Choose an engine integration for swappable gear, a layered art file for editing,
or finished sprites for a fixed outfit.

| Target             | What you get                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Godot 4            | A scene, animation resources, and a runtime for swapping equipment.                                                          |
| Unity 6            | An Editor importer that builds a layered prefab, animation clips, and a controller.                                          |
| Phaser 3.80+ and 4 | Shared PNG sheets and a JavaScript container that builds atlases in memory.                                                  |
| Phaser AE          | Layer sheets and a runtime for Phaser Game Agent projects.                                                                   |
| GDevelop           | An editable project with Sprite objects and a controller event.                                                              |
| RPG Maker          | Finished walking sheets per outfit for MZ, MV, VX Ace, VX, XP, and Pokémon Essentials. Requires front, side, and back views. |
| Aseprite 1.3+      | An editable layered animation with move and direction tags.                                                                  |
| PNG + JSON         | Layer images, frame timing, anchor points, and equipment rules for a custom integration.                                     |

Each export ZIP includes a quick start. Choose **3 & 4** or **AE** on the Phaser card to match your game.
Layered exports share one sheet per item and move in `layers/` and a manifest. You can add dressed character sheets
(`outfits/`), direction strips for PNG + JSON (`strips/`), or editable PixelDoll source (`.pixeldoll/`) to reopen a ZIP.
Folder and file names use readable Export IDs that you can change when renaming. See the [export style guide](docs/architecture/export-style-guide.md).
In supported desktop browsers, **Project folder** can publish an export directly to your game's asset folder and
update it as you edit. See [project-folder setup](docs/user-guide.md#publish-to-a-project-folder) and the
[manifest reference](docs/manifest-spec.md).

![In each slash frame, the helmet, vest, cape, and sword follow the character's pose](docs/media/outfit-slash-sheet.png)

_A combined outfit sheet with one facing per row and one slash frame per column._

## Control equipment in your game

After adding the Adventurer's exported Godot 4 scene to the tree as `doll`, start a walk, switch to the base
outfit, and equip the steel sword.

```gdscript
doll.play_anim("walk", "south")
doll.set_preset("base-only")
doll.equip("main_hand", "sword_steel")
```

Later, call `doll.equip("main_hand", "")` to clear that slot while the walk continues.

To move the character the way PixelDoll's Play mode does, ask for an action and a direction or the stick's vector. The
runtime runs the same code as Play mode: it picks the clip you chose (or its fallback, such as Walk when there is no
Run) and turns to the nearest facing that has art:

```gdscript
doll.play_role("walk", "north-east")      # a character drawn only facing east and west walks east
doll.play_role("walk", input_vector)      # an analog stick picks exactly what Play mode picks
doll.play_role("idle", Vector2.ZERO)      # stop, keeping the current facing
```

A character with no Attack or Jump clip still attacks and jumps: the export adds a short clip made from three of its
Run, Walk or Idle poses (a wind-up, the widest stride, a recovery), such as `walk-attack`, so no runtime needs extra
code. With none of those in a facing, `play_role` leaves the doll as it is and returns an empty Dictionary, so the game
can hold the current pose, as Play mode does.

Every runtime has the same calls (`playRole` and `resolveRole` in JavaScript, Phaser, Phaser AE and GDevelop; `PlayRole`
and `ResolveRole` in Unity). See [Play mode actions](docs/manifest-spec.md) in the manifest reference. The runtime APIs also cover
turning, applying saved outfits, changing exported palette variants, and playing one-shot actions. Compatible
exports can layer an attack over a walk. An attack can also be steered mid-swing. Gear that follows its joint has those frames baked into the export, and gear
still missing art for part of a clip stays hidden for that clip in that facing instead of blinking. See the [Godot demo walkthrough](docs/user-guide.md#try-the-runtime-in-godot)
and [runtime operations by engine](docs/architecture/javascript-runtime.md#cross-engine-behavior-contract).

## Costs, saving, and help

Dressing, recoloring, saving outfits, and exporting are free. PixelDoll runs in your browser and sends generation
requests directly to PixelLab with your key. Generation actions show an estimate before using credits.
Availability depends on your PixelLab plan.

PixelDoll saves your work in the current browser. Keep a Library backup to protect it if you clear browser data or
move to another device. You can install PixelDoll in a supported browser and use local tools offline once the app
files are ready. See the [user guide](docs/user-guide.md) for setup and recovery.

[Known issues](docs/known-issues.md) · [Roadmap](https://github.com/users/Shilo/projects/7) ·
[Report a problem](https://github.com/Shilo/PixelDoll/issues) · [Development guide](docs/development.md)

PixelDoll is [MIT-licensed](LICENSE) and independently built. Artwork generation and bundled demo art are powered by
[PixelLab](https://pixellab.ai). Interface icons are from [Lucide](https://lucide.dev).
See [Terms & privacy](https://github.com/Shilo/Shilo/blob/main/TERMS.md) and the [PixelDoll privacy policy](https://pixeldoll.app/privacy.html).
