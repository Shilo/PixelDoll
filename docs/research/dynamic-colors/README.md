# Player-selected colors in layered game exports

Research decision for PixelDoll at `c793c09a5`, 2026-12-11. The prototype uses existing Adventurer artwork. It adds material definitions, defaults, one link, a seam fixture, and a stowed fixture to the research copy. Both reviewers independently caught that the untouched demo export has zero materials. The harness calls Studio’s `deriveMaterials` before exporting.

Status on 2026-12-17: research only, no app or export code changed. The parity prototype passes on merged `main` at `bc30d1d52`, now with 14 comparisons whose colors are also checked against independent expected pixels. They are saved as `studioProofCurrent` in [measurements.json](measurements.json), beside the original 10-comparison `studioProof`. The original 10 comparisons also passed at `e6f129fc3`, alone and in a trial merge with an earlier head of PR #26 (upright stowed looks). Timings are from 2026-12-11 unless a later date is given.

![One exported character drawn by the JavaScript runtime with five sets of colors](recolored-export.png)

One exported character, drawn by the shipped JavaScript runtime with the prototype supplying the color ramps. Left to right: original; hair `#2dbd91`; hair `#d44b92`; hair `#2dbd91` and vest `#3f6fd8`; hair `#e8e8f0`, vest `#7a2f9e` and skin `#6fae5c`. It differs from the parity fixture: the helmet is off because it hides the hair, the cape is unlinked from skin, and unpicked materials use source colors instead of the authored defaults. The prototype redraws the image and fails if its pixels differ from the committed file.

## Decision

| Approach                                                   | Decision                                                     | Where it fits                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exact CPU swaps with preindexed source and a bounded cache | **Go for occasional dye. Conditional go for a live picker.** | Keep current source PNGs and material ramps. Cache and upload on appearance changes. For a picker, coalesce to the latest color per display frame and recolor only the affected visible cells or a reusable strip. Qualify that narrower path on target hardware. The measured full-sheet path is viable for the small fixture and consumes more time and upload bandwidth on large sheets. |
| Exact GPU indices plus a palette lookup                    | **Conditional go for fast pickers and unique-color crowds.** | Prototype a native renderer first. The browser probe reproduced the exact bytes and bounded crowd texture memory. Native batching and physical device latency are release gates. Generate indices from source at load or on demand first.                                                                                                                                                   |
| CPU grayscale multiply with material masks                 | **No-go as the gameplay color contract.**                    | The benchmark uses the same full-sheet processing and upload path as CPU exact. The independent masks work, but this is a different color transform from Studio’s picker. Only the raw, unnormalized multiplier was tested. Keep authored tint variants usable through exact swaps.                                                                                                         |
| GPU grayscale multiply with material masks                 | **No-go as the gameplay color contract.**                    | The GPU update is cheap and the shader reproduces CPU multiply. The tested two-texture mask scheme costs more texture bytes than the exact LUT for this workload and does not reproduce Studio’s picker.                                                                                                                                                                                    |
| Current Godot full refresh on each sample                  | **No-go for live drag.**                                     | The shipped setter clears both color caches and rebuilds every layer with an active ramp, including defaults and links, so its time is not the cost of the one changed material. At 64 px it exceeded a 60 Hz frame on a desktop PC. The native test confirms the underlying source path and clock work.                                                                                    |

Use **exact RGB replacements on straight RGBA** as the public pixel contract. Defaults and named palettes stay available. A custom hex uses Studio’s OKLab ramp transform, with one canonical implementation for the JavaScript consumers and cross-language vectors for Godot and Unity. Preserve original alpha and every unclaimed texel. The material’s declared source ramp defines the set of replaceable colors. A single RGB shared by two semantic regions within the same layer cannot be independently dyed with today’s metadata. Keep the authored grouping in that case. A spatial mask or distinct authored source shades would be needed to enable both selections.

### Existing export and proof

The JavaScript loader, draw commands, and native ports use `sourceSheets[clip] ?? sheets[clip]`. A baked default gets a second source PNG. Equipment action draws reuse the corresponding source sheet; body fragments are exported in source colors. Tucked and stowed variants inherit owner-local materials through `variantOf`. Flattened outfit sheets are baked snapshots for static consumption.

The unmodified exported JavaScript controller currently resolves stored names only. The prototype adapts it by materializing the current generated ramp in a private in-memory manifest. `#2DBD91` and `#D44B92` are absent from the exported manifest. The harness asserts that the regular body PNG differs from its `.source.png` and that the vest uses its regular sheet as source. It tests A → B → A on ordinary, tucked, stowed, and layered-action draws and compares the output to Studio’s Play compositor. Skin and its linked cape retain independent ramps driven by the same selection. Default and source resets have distinct expected pixels. A mid-animation outfit change preserves skin and a re-equipped vest returns to its dye. Studio and the runtime agree on the current cell and its subsequent 49 ms and 1 ms steps. Every walk comparison also checks the whole frame against fixture cells recolored with literal expected ramps. Its RGB values are independent: they come from the fixture cells and literal ramps, not the shared resolver, the link rules or the exported sheet’s colors. Draw order, placement and alpha coverage are not independent: they come from the runtime’s draw commands and exported sheets, so only the Studio comparison covers them. The check reports visible pixels per material. It covers the linked cape, skin, and the default and source resets. The helmet hides all hair pixels in this pose, so hair A, B, default and source are checked without it. The action frames are compared with Studio only. The controlled seam reuses one existing pose with a supplied hip anchor. The stowed test reuses the drawn sword pixels to exercise routing and ownership.

Sources in the implementation are [generic export](../../../app/src/lib/export/generic.ts), [fragment preparation](../../../app/src/lib/export/sheets.ts), [exact swap operation](../../../app/src/lib/runtime/colors.js), and [Studio’s ramp resolver](../../../app/src/lib/dress/dress.ts). The [runtime contract](../../architecture/javascript-runtime.md) specifies reset, clock and lifecycle behavior.

### Reproducible measurements

Run from `app/` with Node 24.22.1. Use a dedicated scratch directory. The harness writes every file directly beneath it.

```powershell
$colorScratch = Join-Path $env:TEMP 'pixeldoll-dynamic-color-research'
node --experimental-transform-types ../docs/research/dynamic-colors/prototype.mts $colorScratch --serve
```

Open `http://127.0.0.1:5429/` in the assigned preview tab and run the benchmark. Save its JSON output. The loopback server publishes the generated fixture and harness. Stop it after testing. Before running any browser automation, follow the workstation browser budget instructions and the repository test rules. This benchmark uses one T3 preview tab and no Playwright spec. The `frames` query parameter defaults to 85 frames per case.

The browser renderer uses a WebGL 2 quad per visible draw command and holds draw order and fixture art constant. It intentionally exercises an unbatched path. Every "CPU" update recolors one vest sheet whose index was built before timing. It leaves out the shipped runtime’s per-frame palette and index work, multiple materials, links, and tucked or stowed variants, so those costs are unmeasured. Each 64 px walk sheet for the dyed vest is 512 × 192. The large case nearest-neighbor expands that one sheet to 2048 × 768, keeping the screen footprint constant. Cold dye is the first new color after 12 warmup frames. Picker samples are generated by a nominal 120 Hz timer and only the latest sample is consumed each frame. Repeated outfit swaps alternate Adventurer and Base only. The 64-character crowd uses distinct vest colors. The plateau test cycles 512 pick values and samples every 16th update. Cache entries are keyed by pick for this workload. Production should deduplicate equal resolved ramps. Preset-only playback uses a prebuilt texture without a color update.

Tested on Windows with an i7-13700K. The T3 preview reported Chrome 158 and ANGLE SwiftShader. The browser’s rAF delta measures frame cadence. The input latency proxy is sample timestamp to the start of the rAF after frame submission. It includes one presentation opportunity and may differ from actual display latency. GPU timer queries were unavailable. The allocation ledger counts texture payload in the renderer API, excluding driver overhead, framebuffers and physical residency. The shared textures and decoded source data are recorded separately. The saved heap figures carry no information: every trial in both passes reads exactly 39,600,000 bytes, so the browser returned a coarse constant. They are stored as a `jsHeap` peak and last value, while the current harness writes raw `jsHeapSamples`.

The native Godot benchmark uses the freshly exported scene and an in-memory ramp injected through its existing named-variant API. It renders on the RTX 3070 Ti with OpenGL Compatibility, targets 60 Hz, and reports engine CPU allocation and texture/video counters. Its latency proxy is the start of the call to `frame_post_draw`. That signal marks viewport rendering and cannot measure display scanout. The native picker applies a new selection each frame. The crowd is spawned and dyed before its playback timing starts.

To reproduce the native run, execute the prototype without `--serve` into its own scratch folder, then copy [native.gd](native.gd) into that folder. Place this `project.godot` beside the exported `manifest.json`.

```ini
config_version=5

[application]
config/name="PixelDoll color research"

[display]
window/size/viewport_width=768
window/size/viewport_height=512
window/vsync/vsync_mode=0

[rendering]
renderer/rendering_method="gl_compatibility"
```

```powershell
& $godot --headless --editor --path $colorScratch --import --quit
& $godot --path $colorScratch --script res://native.gd --position -4096,-4096 --quit-after 8000
```

Set `$godot` to the Godot 4.7.2 console executable. The second invocation uses a real renderer and writes `native-results.json`. Read its adapter string before comparing numbers. Godot documents that monitor values can lag. [Performance monitors](https://docs.godotengine.org/en/stable/classes/class_performance.html), [RenderingServer frame signals](https://docs.godotengine.org/en/stable/classes/class_renderingserver.html).

### Result and release gates

Exact lookup and CPU exact swaps matched every displayed pixel on the tested Adventurer pose. The WebGL straight-RGBA oracle exercises a translucent selected texel, a translucent unselected texel, a fully transparent texel with RGB data, and two independently dyed regions. The GPU multiply path matched CPU multiply. The alpha oracle ran in the second pass only. On the vest, masked multiply changed 109 displayed pixels from Studio’s exact picker, with up to 131 levels of difference in one channel. Those figures apply only to this vest, this pick and the raw multiplier, which uses each shade’s own gray. Its brightest gray is `#929292`, so even a white pick stays mid-gray. A normalized multiplier would come out brighter and was not tested. The highlight for `#2DBD91` was `#4EEFBB` with exact palette generation and `#196C53` with multiply. The white pick also collapsed seven exact shades to four, so exact ramp gamut clipping still deserves a near-black and near-white visual check. Ramp detection runs once in authoring. The runtime can build its index by exact matching against manifest data alone.

First pass, 85 frames per case. A single dye is one sample, not a percentile.

| Browser case               |   CPU exact p95 frame / change | GPU exact p95 frame / change | CPU gray p95 change | GPU gray p95 change |
| -------------------------- | -----------------------------: | ---------------------------: | ------------------: | ------------------: |
| Preset-only, one character | 16.8 ms / no change (baseline) |                              |                     |                     |
| Warm steady playback       |               16.7 / no change |             16.7 / no change |           no change |           no change |
| One new dye (one sample)   |                  16.7 / 0.6 ms |                16.8 / 0.1 ms |              0.5 ms |             <0.1 ms |
| Picker, 64 px              |                  16.7 / 0.7 ms |                16.8 / 0.2 ms |              0.5 ms |             <0.1 ms |
| Outfit changes             |                  16.7 / 0.5 ms |                16.7 / 0.1 ms |              0.5 ms |             <0.1 ms |
| 64 dyes, steady crowd      |                33.4 / prepared |              33.4 / prepared |            prepared |            prepared |
| Picker, 256 px equivalent  |                  16.7 / 5.2 ms |                16.7 / 0.1 ms |              4.8 ms |             <0.1 ms |

"Change" times only the CPU-side `material.set` call. For the GPU paths that is the cost of submitting a palette row, with no GPU execution time, since timer queries were unavailable. The outfit row times the recolor and leaves out `applyPreset`. The frame column is cadence at the display rate, so it hides work that fits inside a frame. The browser clock advanced in 0.1 ms steps, so 0.1 ms and below means "near the timer limit" and does not rank the GPU paths.

The single-character browser maximum frame interval was 16.8 ms in these cases. With 85 browser or 90 Godot frames, p99 is the maximum. Picker proxy latency p95 was roughly 24 ms for all four paths, with 85 or fewer updates consumed from 149–181 samples in the first pass. A second pass reproduced the LUT allocation and the visual result. Its 256 px exact update was 4.4 ms p95 on CPU, against 5.2 ms in the first pass, and 0.1 ms for the lookup update. The second pass measured all crowd modes at 16.7–16.8 ms p95, including a preset-only crowd that the first pass lacks. The first pass took 33.4 ms p95 in every crowd mode. Its cause was not isolated, so it says nothing about the cost of unique dyes. These were software-rendered trials. They cannot establish shipping GPU costs or batch behavior. The second pass reported 11.34 MiB of decoded source pixels and 3.38 MiB of baseline texture payload. Both runs and sampling details are in [measurements.json](measurements.json).

| Browser texture payload above baseline                              | CPU exact or CPU gray |       GPU exact |        GPU gray |
| ------------------------------------------------------------------- | --------------------: | --------------: | --------------: |
| 64 unique character dyes, retained                                  |                24 MiB |        0.47 MiB |        0.56 MiB |
| 512 colors, 64 px, peak / retained                                  |       3.75 / 3.38 MiB | 0.47 / 0.47 MiB | 0.56 / 0.56 MiB |
| 512 colors, 256 px, peak / retained                                 |           18 / 12 MiB | 7.50 / 7.50 MiB |       9 / 9 MiB |
| After removing the benchmark characters and their palette resources |                     0 |               0 |               0 |

At 256 px, 512 changes uploaded 3 GiB of CPU-recolored RGBA payload. Exact lookup uploaded 7.51 MiB including the source and index and 14 KiB of palette rows. The CPU path retains one shared 16-bit index and allocates one temporary RGBA output at a time. For the large case those buffers are 3 MiB and 6 MiB respectively, plus a 6 MiB expanded source copy in both prototypes. A shipping hot path can keep the current texture and stream only the visible region. At 64 characters, full-sheet CPU colors add one full sheet per distinct active dye regardless of the idle LRU limit. The GPU path instead holds one source and index and one row per distinct active palette. The browser probe released the owned textures and left the shared baseline resident as designed.

| Native Godot case     | p95 / max frame |    p95 setter / draw proxy | Peak incremental texture |
| --------------------- | --------------: | -------------------------: | -----------------------: |
| Preset-only           |  17.1 / 18.0 ms |                            |                  6.0 MiB |
| Single dye            |  17.1 / 77.7 ms | 61.0 / 61.6 ms, one sample |                  6.0 MiB |
| Picker, 64 px         |  62.8 / 77.4 ms |             61.5 / 62.1 ms |                  6.0 MiB |
| Repeated outfits      |  77.8 / 87.2 ms |             69.7 / 70.4 ms |                  6.0 MiB |
| 64 unique dyes        |  23.2 / 24.5 ms |    61.8 ms per initial dye |                384.0 MiB |
| 512 updates, one doll |  64.6 / 77.7 ms |             63.5 / 64.4 ms |                  6.0 MiB |

The 384 MiB is the cost of 64 dolls, not of 64 dyes. Each doll keeps its own recolored atlases, and a preset doll already takes 6 MiB because the preset and authored defaults are recolored too. A control run on 2026-12-17 confirmed it: 64 preset-only dolls also took 384 MiB, at 32.9 ms p95 against 32.4 ms for 64 unique dyes in the same run. The setter time is likewise not specific to a custom dye: switching back to the Adventurer preset, with no custom color, took about 70 ms.

Godot texture memory reached the same 24.15 MiB process-wide counter at 8, 32, 128 and 512 colors, with about 18.15 MiB shared before spawn. The 64-doll run reached 402.15 MiB of texture memory and 387 draw calls. Its engine-managed static CPU memory increased about 21.1 MiB above baseline at peak and retained about 1.25 MiB after removal. That retention follows the first crowd in a process, dyed or not: in the control run the preset-only crowd came first and kept 1.25 MiB, and the dyed crowd after it kept only 0.006 MiB more. This is not evidence of a leak, and the cause was not isolated. The texture/video counters and resource count returned to baseline after removal in both original runs and the control. The repeat measured 59.7 ms p95 for picker updates and reproduced the 384 MiB crowd allocation. Windows process working set sampled approximately every half second was 174 MiB at first capture, 207 MiB at peak and 187 MiB at the final sample, before the process exited. Engine counters and process working set measure different memory scopes.

The physical lower-end device requirement and on-display input latency are open. The software renderer is one useful stress point. It cannot model a lower-end mobile GPU or memory pressure. The available Pixel 8 Pro is also above the intended lower-end class. On a target low-end device, compare against preset-only at the same layer and actor counts, with warmup and repeated trials. Require no measurable difference beyond baseline run-to-run noise in p95 and p99 steady frame time. Require latest-sample application within the target frame budget, where practical at 60 Hz use 16.7 ms with remaining headroom for the game. Record actual presentation latency with platform frame telemetry or a high-speed capture. Record physical process RAM, GPU memory where the platform exposes it, and resource counts before spawn, at peak, after 512 changes and after actual removal. Test device loss, source release, identical-palette sharing, and a crowd exceeding the active CPU byte budget.

### Engine decisions

| Consumer                  | Measured here                                                                   | Path and remaining work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plain JavaScript / Canvas | Shipped JS pixel and timeline parity, plus an independent WebGL 2 host renderer | Cache only affected cells for Canvas. `frame()` currently rebuilds per-pose swaps and `layers()` builds maps per draw. Add stable resolved-palette identity on changes. The raw shader proves a host integration path only.                                                                                                                                                                                                                                                                                                     |
| Phaser 3 / 4              | Source inspection                                                               | Full-sheet Canvas textures are memoized at game scope. Give the cache a byte budget and live references. The shader path needs a Phaser 3 pipeline and Phaser 4 render-node implementation. Measure actual batch flush counts, WebGL and Canvas. [Phaser game configuration](https://www.phaser.io/oss/docs/phaser/concepts/game).                                                                                                                                                                                              |
| Phaser AE                 | Source inspection                                                               | Whole palette grids and the first outfit are prepared and retained by the game cache. Verify version-specific grid replacement, release and shader access. Keep the CPU path for supported targets. [Phaser AE render texture](https://www.phaser.io/packs/render-texture).                                                                                                                                                                                                                                                     |
| GDevelop                  | Source inspection                                                               | Per-doll recolored PIXI cell textures are freed on destroy and otherwise accumulate. Resolve once per appearance update. Validate straight-alpha decode, since a Canvas readback can change translucent RGB before exact matching. Test the built-in Web/desktop export and any shader’s filter pass overhead. [GDevelop PIXI filters](https://docs.gdevelop.io/GDJS%20Runtime%20Documentation/modules/gdjs.PixiFiltersTools.html).                                                                                             |
| Godot 4                   | Hardware-rendered shipped CPU controller, native phase and pixel restoration    | Invalidate the changed palette dependencies only. Test a shared shader with a per-instance row or a managed palette atlas in Compatibility and Vulkan renderers. Require lossless index and source sampling, and compare native batch counts. [Godot CanvasItem](https://docs.godotengine.org/en/stable/classes/class_canvasitem.html).                                                                                                                                                                                         |
| Unity                     | Source inspection                                                               | Recolors readable sprite cells and retains the new textures per doll until destruction. Avoid building swap dictionaries and signatures each frame. Compare a palette-atlas row with separate materials and property blocks on the shipped render pipelines, and verify cleanup after deferred `Destroy`. [Unity Texture2D.Apply](https://docs.unity3d.com/en-us/6000.0/ScriptReference/Texture2D.Apply.html), [Unity MaterialPropertyBlock](https://docs.unity3d.com/en-us/6000.0/ScriptReference/MaterialPropertyBlock.html). |

Keep exact CPU as the portable fallback. For cached committed colors, key by immutable source identity, owner ramp layout, resolved palette signature and sheet/fragment identity. Retain shared sources while in use. Pin current resources and use byte-weighted LRU for idle entries. Release old handles after their render references are replaced. Hard-bound active CPU textures too. If a crowd exceeds the active budget, use shared indexed rendering where qualified. A CPU-only engine can use a bounded visible-cell working set with a game-owned cap on simultaneous unique appearances. On picker cancel or supersession, drop pending jobs and free unneeded assets.

For GPU lookup, use an unfiltered integer or linear-data shade index, a reserved passthrough index, and a compact palette row assigned from a shared pool. Preserve source alpha independently and use the correct straight-to-premultiplied conversion at blend time. Test multiple simultaneous materials, index-width overflow and safe index and palette upload after device loss. Avoid one full material or offscreen filter pass per character where a row can ride with sprite data. WebGL’s subimage update can replace one palette row. [WebGL subimage updates](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/texSubImage2D).

Keep the current export format. There is already enough information to generate index images once from the current sources. Measure index startup time, peak decode memory, retained shared data, and compatibility before adding an optional precomputed sidecar. Treat flattened output as a separate baked asset.

### Proposed API and saves

Keep existing preset and named-variant calls working. Add a strict, atomic `applyAppearance({ outfit, items, colors })` operation and a `setColors(patch)` convenience that touches only the specified IDs. Add `getColors()` for explicit selections, with resolved selections available for UI and debugging. An appearance update must validate every target before mutating, apply equipment and colors in one redraw, and leave both gait and action clocks alone. Linked materials read the root selection and generate a ramp from their own original shades for a custom hex. Expose the root ID so the game can direct changes there. The setter should reject writes to a dependent link, broken links, malformed hex, and unknown IDs. Reject partial application. Keep existing legacy unknown-name handling on the existing API.

```ts
// For applyAppearance, saves and setColors.
type ColorChoice =
  | { kind: "custom"; hex: `#${string}` }
  | { kind: "variant"; id: string }
  | { kind: "default" }
  | { kind: "source" };

// setColors only: remove the explicit choice and show the outfit’s color again.
type ColorPatch = Record<string, ColorChoice | { kind: "outfit" }>;
```

Accept exactly six hex digits, normalize the case, and keep stored variant IDs distinct from procedural values. A source reset explicitly bypasses the authored default. A default reset explicitly picks the authored material default. An `outfit` patch is different from both: it removes the explicit choice, so the material returns to the outfit’s stored color, or to the authored default if the outfit has none. The controller must therefore keep the outfit’s choices separate from explicit ones. Today’s setters cannot do this, since a null selection goes to the authored default. In a save, the same reset is deleting the entry. If the equipped item has its own inventory dye, the game sends that dye instead of an `outfit` patch. A batch should resolve only dirty material owners and links once, without regenerating ramps or keys during unchanged playback.

The **game owns persistence and precedence**. Save a schema version, stable character and outfit IDs, explicit player choices, and inventory item instance dyes. Commit only the final color. A game that always presents one copy of an item can store by immutable item ID. A game with independently dyed copies needs an instance ID. Share the same material IDs for normal, tucked, stowed and split-action looks. Keep published material IDs stable across re-exports. Today derived IDs are ordinal per owner, so re-derivation can change meaning. Document that boundary and reject or map stale identities explicitly on save load.

```json
{
  "version": 1,
  "character": "adventurer",
  "outfit": "adventurer",
  "playerColors": {
    "base_2": { "kind": "custom", "hex": "#d44b92" },
    "hair_brown_1": { "kind": "custom", "hex": "#2dbd91" }
  },
  "equipmentDyes": {
    "vest-42": {
      "item": "vest_leather",
      "colors": { "vest_leather_1": { "kind": "custom", "hex": "#2dbd91" } }
    }
  }
}
```

```ts
// Proposed API. These are the material IDs from the prototype.
const custom = (hex: `#${string}`) => ({ kind: "custom", hex }) as const;

// Persistent hair color. The game saves the player choice after picker release.
save.playerColors.hair_brown_1 = custom("#2dbd91");
doll.setColors({ hair_brown_1: save.playerColors.hair_brown_1 });

// One-off dye for the currently equipped vest. An unequipped vest keeps its inventory dye.
const vest = save.equipmentDyes["vest-42"];
vest.colors.vest_leather_1 = custom("#2dbd91");
doll.setColors(vest.colors);

// Remove the player’s hair color and show the outfit’s own color again.
delete save.playerColors.hair_brown_1;
doll.setColors({ hair_brown_1: { kind: "outfit" } });

// Apply an outfit atomically mid-animation. next.colors merges the equipped inventory
// dyes, then player choices. The controller keeps the outfit’s own choices underneath.
const next = appearanceFor("base-only", save);
doll.applyAppearance(next);
// next.colors.base_2 still selects #d44b92. Re-equipping vest-42 reapplies its dye.
```

For a picker, store the pre-drag explicit selection, overwrite a single pending sample, and update the renderer at most once per displayed frame. On commit, update the save once. On cancel, restore the explicit selection snapshot. The game keeps a semantic skin or hair choice at character scope if it can replace the corresponding item or body. The host maps that choice to the relevant authored material. A local dye remains scoped to its equipped inventory instance.

### Studio integration

| Sharing option                                           | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Share color operation only                               | Go first. The canonical map and raster operation already span Studio and export. Share hex resolution and the dirty-material calculation, and build parity around the actual Play renderer as well as the authoring preview. Clock, coverage, and outfit policy need their own checks.                                                                                                                                                                                                                                                                                                                                                                          |
| Shared controller over editable assets                   | Conditional go for Studio Play. Give the shared state logic an editable pixel source and a revision boundary. Use the same state tests against the export-backed controller. Keep edit transactions, pending drafts, live fitting, and UI reporting with Studio.                                                                                                                                                                                                                                                                                                                                                                                                |
| Run the shipped controller over export-equivalent assets | Conditional go for a later Play adapter. A cold in-memory re-pack without PNG or ZIP took 53–58 ms on Adventurer across 10 saved runs on 2026-12-17, and 119 ms in the saved run from 2026-12-11. Updating one regular walk cell in its existing source grid and rendering it through the same shipped controller took 0.54–1.17 ms in those 10 runs and 1.10 ms in the earlier one. The incremental path displayed the current edit and kept the clock. A rebuild on every edit or picker sample exceeds the budget. Qualify per-revision, incremental preparation for tuck and action dependencies and avoid blocking the editor when a revision is prepared. |

Studio needs unsaved try-ons, loading diagnostics, brush and mask edits, undo and cancel, fitting at a specific pose, and supported Studio-only movement policy such as backward attack gait. These belong to the editor and game preview host. The gameplay preview should reproduce default/source resets, material link resolution, color persistence, final pixels and phase on the same asset revision. The proof drives the actual Studio presentation helpers and shipped JS controller headlessly. A mounted Studio interaction test and cross-engine appearance sequences remain open.

### Verification commands

The prototype fails on a byte-level mismatch, a wrong expected pixel or an animation-phase change. It refuses a non-empty folder it did not create, and `--serve` serves only files written by that run. The native renderer asserts A → B → A on the captured viewport and preserves the frame and fractional progress. The browser benchmark fails on CPU/GPU disagreement or the RGBA mask oracle. The existing runtime suites were run with Godot 4.7.2 using `GODOT_BIN` and passed 98 tests in eight files. The eighth file is `project-folder-shared-runtime.test.ts`, which the `runtime.test.ts` filter also matched.

```powershell
npm test -- --maxWorkers=5 runtime.test.ts project-folder-shared-runtime.test.ts runtime-preset.test.ts export-javascript.test.ts stow-runtime.test.ts tuck-variants.test.ts play-role-parity.test.ts godot-export.test.ts
```

The recommended implementation still needs cross-language ramp vectors for out-of-gamut shades, exact rounding at byte boundaries, a native translucent pixel control, per-instance dye isolation, and a bounded-cache eviction control. Run the [native parity workflow](../../architecture/javascript-runtime.md#maintaining-cross-engine-consistency) when changing runtime code. No production behavior or assets were edited for this research.
