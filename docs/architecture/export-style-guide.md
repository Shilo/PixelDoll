# PixelDoll export style guide

Start each character package with `README.txt`. It should name the native entry
point or the portable manifest and describe the optional files present. The ZIP
contents and linked character folder use the same character-relative paths.

```text
<character>/
  README.txt
  manifest.json
  sprites/
    layers/<slot>/<item>/<layer>/<clip>.png
    palettes/<slot>/<item>/<layer>/<clip>.png
    actions/<part>/<slot>/<item>/<layer>/<clip>.png
    outfits/<outfit>/<clip>.png
  extras/
    strips/<slot>/<item>/<layer>/<clip>_<direction>_strip<count>.png
  source/
    project.json
    cells/<rgba-sha256>.png
  <target>/
  AGENTS.md
  CLAUDE.md
  docs/<target>.md
```

Use lowercase ASCII stable IDs for generated path segments. Built-in category
segments use the snake-case form of their fixed English labels. For instance,
`sprites/layers/base/` holds the base and `sprites/layers/body/` holds Body
equipment. Custom categories use their saved keys with numeric suffixes for
collisions. Editable source retains saved category IDs. Escape Windows device
names, bound generated names and reject
collisions case-insensitively. Keep each segment meaningful and avoid encoding
multiple independent IDs in one filename. Preserve engine-defined filenames and
established native entry points, including their case.

## Shared playback assets

Use lossless straight RGBA PNG grids and one authoritative JSON manifest for
portable playback. A grid stores one layer of one clip. Direction order comes
from the rig, with mirrored views already reflected, unless the manifest lists
`export.rows`: then the grid stores only those rows, and a missing direction is
its `mirrorOf` source's row drawn flipped about the pivot. Columns are the stored
cells, including transparent cells. Use the ordered playlist for cell reuse,
duration and loop behavior. A State uses the same representation as a Move,
with one cell. Use the exported clip ID, including `standing` for the standing
State. Layer dimensions and pivots can differ from the body.

Stable item IDs, slot and layer order, visibility, coverage, cover variants,
palettes, outfit selections and applicable action and contact metadata preserve
the character's behavior. `sprites/palettes/` contains original ramp pixels
only when the normal sheet carries a default colorway. Runtime recipes start
from those original pixels when the manifest provides them. `sprites/actions/`
contains explicitly requested action fragments. Whole-layer dependencies can
reuse the normal and palette sheets. Read every runtime sheet path relative to
the manifest. Do not derive runtime paths from IDs.

## Deliverables

- Start with target essentials. The PNG + JSON package needs the shared grids
  and manifest. JavaScript, Godot, Unity and both Phaser targets use those assets through
  their respective integrations. Native project and document formats can use
  their own asset representation where the host requires it.
- Include flattened outfit sheets when requested. They serve engines and
  workflows that draw one sprite. In PNG + JSON, direction strips optionally
  write each nonempty facing of each layer and clip as a horizontal PNG for
  importers such as GameMaker. Neither affects equipment playback.
- Offer editable PixelDoll data separately from additional game artwork. The
  game does not require raw authoring cells and reference images. The runtime
  manifest carries existing provenance, including authoring image hashes.
  Playback resolves the sheet paths. The editable copy supplies original
  images and is available only in ZIP downloads. A ZIP with
  `source/project.json` can be opened in PixelDoll. Scoped quick downloads keep
  their editable workflow.
- Preserve native import requirements. GDevelop uses registered frame resources
  alongside its project, and can share identical frame PNGs. Aseprite opens one
  layered document. Both exports also include the portable core so the same
  package can serve the native editor and a generic player. This stores a second
  representation of the pixels. RPG Maker takes flat native walking sheets with the target's
  grid and filename conventions. Its project destination defines where users
  copy those files.
- ZIPs are self-contained. A linked folder stores one `pixeldoll-<engine>/`
  adapter beside its character folders where sharing is supported. Preserve the
  public controller entry point and loading behavior for older character
  folders when a shared bundle changes. Linked publishing preserves existing
  files, including engine import sidecars and files from older layouts.

## Review criteria

Compare emitted paths, file counts, uncompressed bytes and ZIP bytes on the
same character. Disk and importer savings can be measured independently of
runtime texture loads. Packing the whole character into one page could reduce
file count while increasing resident texture size and limiting import on some
hardware. Preserve uniform, independently loadable grids until a packing change
can be measured across targets.

Verify the manifest and native references resolve, the optional files are
independent of playback, and re-import restores editable data. Exercise sparse
and mirrored views, States, repeated and unevenly timed Move cells, padding,
palette defaults and restoration, covers, outfit changes, and action fragments.
Test multiple linked characters and an older export with any revised shared
runtime. Compare native playback against the compositor on the appropriate
fixtures.

### Bundled character comparison

The same S2 character and outfit demonstrate the change from the former default
to the initial v2 default, before the English category naming change was merged.
Sizes are compressed ZIP bytes. The counts include documentation.

| Target       | Previous files | Current files | Previous ZIP bytes | Current ZIP bytes |
| ------------ | -------------: | ------------: | -----------------: | ----------------: |
| PNG + JSON   |            444 |            33 |            357,638 |            59,212 |
| Godot        |            397 |            51 |            318,977 |            85,151 |
| Phaser       |            410 |            36 |            341,361 |            87,618 |
| Phaser AE    |            384 |            38 |            326,688 |            92,788 |
| Unity        |            385 |            39 |            306,137 |            72,279 |
| GDevelop     |            768 |           422 |            521,369 |           287,610 |
| Aseprite     |            381 |            35 |            372,880 |           139,140 |
| RPG Maker    |            348 |             6 |            207,384 |            17,478 |
| RPG Maker XP |            348 |             6 |            210,830 |            20,939 |

The earlier PNG + JSON export included 342 editable source files, 64 direction
strips and 4 flattened outfits. Phaser also emitted 28 atlas JSON sidecars.
The Phaser adapter now derives the same frame metadata from the manifest. These
package measurements do not measure resident memory or rendering performance.

### Native qualification

The v2 fixtures passed the Phaser 3.80.1, 3.90.0 and 4.1.0 Canvas and WebGL
matrix, including playback through an earlier character manifest with the new
runtime. Phaser AE v3-82bf126 (kernel 3.0.0-2) passed the WebGL2 suite and
played the earlier manifest and grids with the current adapter. Godot
4.7.1 imported and played the new grids, including alongside an earlier
character. The same unit run exercised Godot packed resources and Aseprite
1.3.18.6 CLI rendering. GDevelop 5.6.285 loaded its native project and ran the
official web export. RPG Maker MV 1.6.1 loaded new and earlier walking sheets.
Unity's data contract tests passed. Unity 6000.4.0f1 stopped before import
because no active Editor license was available. RPG Maker XP was checked at
the PNG layout and filename level.

## Format references

- [PNG specification](https://www.w3.org/TR/png-3/)
- [Phaser texture and sheet conventions](https://docs.phaser.io/phaser/concepts/textures)
- [Godot image importing](https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/importing_images.html)
- [Unity asset workflow](https://docs.unity3d.com/Manual/AssetWorkflow.html)
- [GDevelop resources](https://wiki.gdevelop.io/gdevelop5/interface/project-manager/resources/)
- [Aseprite file specification](https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md)
- [RPG Maker MZ character asset standards](https://rpgmakerofficial.com/product/MZ_help-en/01_11_01.html)
- [GameMaker sprite strips](https://manual.gamemaker.io/beta/en/The_Asset_Editors/Sprite_Properties/Sprite_Strips.htm)
