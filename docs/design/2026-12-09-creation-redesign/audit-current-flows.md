# Audit: current creation and generation flows

Date: 2026-12-09. Read-only code audit for the creation redesign. All paths are relative to `app/src/studio/` unless they
start with `app/` or `docs/`. Line numbers are from the tree at commit `e09585f10`. Labels are the English strings in
`app/src/locales/en.json`.

Frequency scale used in the tables: **always** (every run of the flow), **sometimes** (a meaningful minority of runs),
**rarely** (specialist or recovery use), **dev** (developer mode or diagnostics only). "Disclosed" says whether the control
is already behind a tab, `<details>` disclosure, popover or conditional state at first paint.

## Contents

1. [Flow inventory](#1-flow-inventory)
2. [New character](#2-new-character)
3. [New item](#3-new-item)
4. [New looks (item variations)](#4-new-looks-item-variations)
5. [Generate items for a move or State](#5-generate-items-for-a-move-or-state)
6. [New move (and Redraw move)](#6-new-move-and-redraw-move)
7. [New state](#7-new-state)
8. [Other creation and generation flows](#8-other-creation-and-generation-flows)
9. [Hosting, entry points and shared chrome contracts](#9-hosting-entry-points-and-shared-chrome-contracts)
10. [Shared code, tangling and seams](#10-shared-code-tangling-and-seams)
11. [Free live previews](#11-free-live-previews)
12. [Test blast radius](#12-test-blast-radius)
13. [Risks and constraints](#13-risks-and-constraints)

## 1. Flow inventory

| Flow | Host component | Sheet id (`ui.sheet`) | Paid? | Size |
| --- | --- | --- | --- | --- |
| New character | `CreateSheet.svelte` + `CharacterForm.svelte` | `create` | yes | 559 + 853 lines |
| New item (also Create a variant, Make copy for self, Redraw item, Make new from a shared item, Finish a look) | `NewItemSheet.svelte` | `newitem` | yes | 812 |
| New looks (several previews of one item) | `ItemDrafts.svelte` inside `ItemShop.svelte` inside Wardrobe "Try on" | none (inline panel) | yes | 1,520 |
| Generate items for a move or State | `ItemGenerationSheet.svelte` (+ `ItemGenerationList`, `ItemFitPicker`, `ItemGenerationFooter`) | `itemGeneration` | yes | 197 + 175 + 81 + 89 |
| New move, Redraw move, repair/redraw progress and review | `MoveSheet.svelte` | `move` | yes | 3,652 |
| New state (free copy or paid edit, including Riding) | `StateCaptureSheet.svelte` | `stateCapture` | free or paid | 884 |
| Make copy with new look (Edit appearance) | `AppearanceSheet.svelte` | `appearance` | yes | 775 |
| Set up character (rig setup for imported characters) | `SetupSheet.svelte` | `setup` | yes | 902 |
| Import from device / PixelLab | `ImportSheet.svelte` | `importZip`, `importPixelLab` | free (setup after is paid) | 1,251 |
| Import items / moves / states (inner pages) | `ImportItemsPane`, `ImportMovesPane` inside the New item / New move / New state sheets | page of host | free | |
| Item repair, redraw, match colors, generate missing moves | `ItemPane.svelte` (item window) | `item` | yes / free | 2,768 |
| Image editor Generate (Pixiful AI) | `UnifiedImageEditor.svelte` + `editorAi.ts` | editor | yes (Pixiful's own UI) | 1,354 |
| Enhance prompt | `PromptField.svelte` (inside every form) | n/a | yes (0.05 gens per character enhance, `CreateSheet.svelte:110`) | 313 |
| Save outfit, Add slot | `Outfits.svelte`, `SlotsSheet.svelte` | inline / `slots` | free, no generation | |

The New character screen and the New item / New move / New state sheets are the four flows the owner named. The rest are
listed in section 8 so nothing creative is lost.

## 2. New character

**Host:** `CreateSheet.svelte` renders `<Sheet screen wide className="character-sheet">` (`CreateSheet.svelte:273-281`),
which makes it a full-window native `<dialog>` that covers the top bar and paints the theme's creation world as its
backdrop (`Sheet.svelte:154` sets `--creator-world`; `experience/layout.css:1676-1687`). The form itself is
`CharacterForm.svelte`. The draft starts from saved Settings > Creation defaults
(`CreateSheet.svelte:64-67`, `creationSettings.ts:146-157`) or the restored in-memory draft (`formDrafts.character`).

**Layout:** a three-column grid at desktop (`CharacterForm.svelte:614-618`): Appearance column, a middle "rail" with the
size guide and reference, then Geometry plus Facing. Two columns at 850 px or less, one column at 599 px or less or
499 px tall (`CharacterForm.svelte:794-839`).

### 2.1 Controls in order

| # | Label (as shown) | Type | Default | Req. | What it changes | Frequency | Disclosed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| H1 | Back | header button (screen) | n/a | n/a | Leaves; asks "Discard changes?" when typed text exists (`CreateSheet.svelte:276`, `Sheet.svelte:89-96`) | always | no |
| H2 | New character | title | n/a | n/a | n/a | n/a | no |
| H3 | Name | text input in header `heading` snippet (`CreateSheet.svelte:322-331`) | empty, placeholder "Name" | optional; blank becomes "Character" and `unnamed: true` (`CreateSheet.svelte:127-128`) | `spec.name`, saved character name | always | no |
| H4 | Inspect API calls (ApiPeek) | header tool | n/a | n/a | Shows planned request JSON for Create and both Enhance targets (`CreateSheet.svelte:282-320`) | dev | developer mode only |
| H5 | Full screen, Audio, More | header end (`GlobalActions`, `MoreMenu context="creator"`, `Sheet.svelte:180,191`) | n/a | n/a | App-level | rarely | no |
| 1 | Appearance / Prompt | tablist (2 tabs, `CharacterForm.svelte:239-263`) | Appearance (`d.tab`) | n/a | Which editor shows; both edit the same `d.prompt` | sometimes (Prompt) | no |
| 2 | Appearance help / Prompt help | icon help button (`CharacterForm.svelte:264-271`) | n/a | n/a | Tooltip | rarely | no |
| 3 | Details | textarea via `PromptField` (`CharacterForm.svelte:281-303`), 2,000 chars, placeholder "A freckled elf with a kind face" | empty | **required** unless a reference image is attached (`characterConfig.ts:506-508`) | Prose lines of `d.prompt` (`writeDetails`) | always | Appearance tab |
| 3a | Undo / Copy details / Enhance | PromptField toolbar buttons (`PromptField.svelte`; Undo only after an enhance) | n/a | n/a | Enhance rewrites the whole appearance via `enhance-character-v3-prompt`, ~0.05 gens, connects first if no key (`CharacterForm.svelte:299`, `CreateSheet.svelte:151-163`) | sometimes / rarely | no |
| 4 | Look ideas | pill group (`PromptSuggestions`, 6 defaults in `promptSuggestionDefaults.ts:23-54`, user-editable in Settings) | none | optional | Replaces Details text | sometimes | no |
| 5 | Base clothing: Underwear / Nothing worn | help + segmented (`CharacterForm.svelte:311-326`) | Underwear (or saved default) | n/a | Writes the base-body line of the prompt (`writeNudeBase`) | rarely | no |
| 6-9 | Kind, Build, Proportions, Skin | help + `<select>` each (`CharacterForm.svelte:327-340`), options from `characterConfig.ts:18-38` | Not set | optional | Writes "Kind: Elf" style trait lines into the prompt | sometimes | no |
| 10 | Exact prompt | textarea via `PromptField` (`CharacterForm.svelte:344-363`), 2,000 chars, no spellcheck | `UNDERWEAR_BODY` template line | required (same rule) | The full prompt sent (`exactPrompt: true`, `CreateSheet.svelte:135`) | rarely | Prompt tab |
| 10a | Undo / Copy exact prompt / Enhance | PromptField toolbar | n/a | n/a | as 3a | rarely | Prompt tab |
| 11 | Size guide | live canvas, not interactive (`SizePreview.svelte`) | 64 px body in 80 px frame | n/a | none (preview) | n/a | no |
| 12 | Reference (optional): Add image, Paste, drop target, Remove | `ReferenceField` (`CharacterForm.svelte:390-400`, wrapper `data-create-reference`) | none | optional | `spec.reference` (image sent to PixelLab); can replace the Details requirement | sometimes | no |
| 13 | Body size | help + 4 preset buttons 48/64/96/128 (`aria-pressed`) + number input (px), step 4 (`CharacterForm.svelte:403-439`) | 64 (or saved) | required, model-range validated (`bodyErrors`) | `spec.size` | sometimes | no |
| 14 | Frame | help + Auto toggle + number input (px), 32 to 256 (`CharacterForm.svelte:440-473`) | Auto (80 for 64 body, `autoFrame` `characterConfig.ts:233`) | required | `spec.frame` (cell size) | rarely | no |
| 14a | "Frame above 80 / 128" note | text (`CharacterForm.svelte:474-476`) | hidden | n/a | Warning only | n/a | conditional |
| 15 | Camera | help + `<select>` Low top-down / High top-down / Side (`CharacterForm.svelte:477-489`) | Low top-down | required | `spec.view` | sometimes | no |
| 16 | Directions | help + 5 preset buttons Top-down 8, Top-down 4, Diagonal 4, Side-scroller 2, Unique 8 (`DirectionPresets.svelte`, `characterConfig.ts:65-101`) | Top-down 8 (west, SW, NW mirrored) | required | `spec.directions` and `view` | sometimes | no |
| 17 | Facing directions | `DirectionCompass` with 8 toggles plus mirror toggles on mirrorable facings (`CharacterForm.svelte:501-508`) | 8 selected, 3 mirrors | at least one valid facing (`facingErrors`) | Per-direction drawn vs mirrored | rarely | no |
| 18 | Facing angle: Profile 0° / Slight turn 22.5° / Three-quarter 45° | radiogroup (`CharacterForm.svelte:510-539`) | Profile | n/a | `spec.sideFacingAngle`; non-zero raises minimum tier (`create.ts:290`) | rarely | shown only for side facings with an unmirrored horizontal view |
| 19 | Advanced (with summary note of non-defaults) | `<details>` (`CharacterForm.svelte:540-609`) | closed unless a non-default is restored (`CharacterForm.svelte:118`) | n/a | n/a | rarely | yes |
| 19a | AI model | `ModelPicker picker="character"` with per-model prices and cautions (`CharacterForm.svelte:548-555`) | V3 | n/a | `spec.model` (V3, Pro, Pro Flash, Standard); changes body limits (`characterConfig.ts:173-197`) | rarely | Advanced |
| 19b | Outline | `<select>` (V3 and Standard only) | Default (black) | optional | `spec.outline` | rarely | Advanced |
| 19c | Detail | `<select>` (V3 and Standard only) | Default (medium) | optional | `spec.detail` | rarely | Advanced |
| 19d | Model body range note | text | n/a | n/a | n/a | n/a | Advanced |
| 19e | Seed | numeric text input, placeholder "Random" | empty (fresh seed at submit, `CreateSheet.svelte:248`) | optional, validated | `spec.seed` | rarely | Advanced |
| F1 | Blocker note ("Describe your character first", or the first error) | `aria-live` foot note (`CreateSheet.svelte:526-528`) | shown while blocked | n/a | n/a | always at first paint | no |
| F2 | Create character ~N gens (or "Create anyway" when only fit warnings remain) | primary button with cost (`CreateSheet.svelte:530-541`) | disabled until valid | n/a | Starts `startCreate` through `withKey` | always | no |

**Tier gating:** `TierNotice` above the form (`CreateSheet.svelte:436-441`); Create is disabled when `tierDecision` says the
plan is too low (`CreateSheet.svelte:139-141, 535`). Only the facing angle raises the minimum tier today.

**Validation:** `draftErrors` (`characterConfig.ts:488-521`) covers size, frame room, reference fit, facings, seed and
prompt. `PreflightWarning`s (frame room) do not block; the button becomes "Create anyway" and the attempt records the
accepted warnings (`CreateSheet.svelte:84-88, 249`). Body size errors render inline (`CharacterForm.svelte:438`).

**No API key:** Create and Enhance go through `withKey` (`state.svelte.ts:891-906`), which opens Connect with the
purchase name and estimate (`ConnectSheet.svelte:77-89`); the draft is parked in `formDrafts.character` and restored, and
an Enhance resumes itself after connecting (`CharacterForm.svelte:227-233`).

**Draft persistence:** in memory only (`formDrafts.ts:19`), never persisted. Sheets opened over the screen (More, Connect,
Activity, Settings) step back to it with the draft intact (`CreateSheet.svelte:74-77`, `state.svelte.ts:391-449`).
Settings > Creation stores defaults per section in `localStorage['pixeldoll.creation.characters']`
(`creationSettings.ts:69`).

**After submit:** the same screen switches to progress (`CreateSheet.svelte:371-434`): steps list (`CREATE_STEPS`: draw,
save), standing frames as they arrive in a review grid, estimated time, and the footer note "keeps running". The screen can
be closed; the Characters library shows a pending row with progress (`experience/Experience.svelte:1143-1187`). On
success: "Ready" heading, all directions animated on the walk move with a context menu, quality notes, and **Open
character** (`CreateSheet.svelte:332-370, 452-459`). On failure: `ProblemNotice`, `PaidReview` of what was already bought,
and Discard / Edit setup… / Generate again ~N (`CreateSheet.svelte:407-428, 460-519`).

**First paint count (desktop 1440 wide, defaults, no key, developer mode off):** about 44 interactive controls: header 4
(Back, Name, Full screen, More; Audio adds one when enabled), tabs 2, help buttons 10, Details 1, its Copy and Enhance 2,
Look ideas 6, Base clothing 2, trait selects 4, Reference 2 (Add image, Paste), body presets 4 + input 1, Auto + frame
input 2, Camera 1, direction presets 5, compass toggles 8 + mirror toggles 3, Advanced 1, Create 1. That is well over the
"few primary inputs" a game creator shows.

**Happy path minimum:** type Details (or attach a reference image) and press Create character. Name, size, frame, camera,
directions and model all have defaults.

**Irreversible or expensive to change later:** body size, frame size (Adjust frame exists but re-registers,
`AdjustFrameSheet.svelte`), camera, the direction set and mirroring (`DirectionsSheet.svelte` adds or changes views at a
cost), model, facing angle, base clothing and the appearance itself (the base body is frozen; "Make copy with new look"
creates a paid copy). Name is free to change later.

## 3. New item

**Host:** `NewItemSheet.svelte`, a standard `<Sheet>` (centered dialog on desktop, bottom sheet on phones, side panel in
phone landscape, `Sheet.svelte` comment line 2). Behind it: the Studio scene with the Wardrobe panel.

**Modes in one component:** demo notice (`NewItemSheet.svelte:556-579`), Finish a look (`variation`, lines 580-609),
Import page (`ImportItemsPane`, line 554, via header opener "Import"), and the main form (lines 610-799).

### 3.1 Controls in order (main form)

| # | Label | Type | Default | Req. | What it changes | Frequency | Disclosed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| H1 | Import | compact header opener (`NewItemSheet.svelte:536-538`) | n/a | n/a | Opens Import items page (Back returns) | rarely | no |
| H2 | New item | title | n/a | n/a | n/a | n/a | no |
| H3 | Inspect API calls | header tool | n/a | n/a | planned item requests (`itemPlan`) | dev | developer mode |
| H4 | Close (X) | header | n/a | n/a | Discard confirm when prompt, name or reference changed (`NewItemSheet.svelte:116-123`) | always | no |
| N1 | Pose issues, "Replaces X", saved-model fallback, joint-check cost, plan error notices | conditional notices (`NewItemSheet.svelte:611-638`) | hidden | n/a | n/a | n/a | conditional |
| N2 | "Make the standing design first…" | explanatory text (`NewItemSheet.svelte:640-642`) | shown | n/a | n/a | n/a | no |
| 1 | Where does it go? | `SlotPicker` dropdown of every category, shown ones first (`NewItemSheet.svelte:644-652`) | the opener's category | required | `slot` | sometimes (usually preset by the entry point) | no |
| 1a | Not shown / base clothes / hand side / mirrored hands notes | text (`NewItemSheet.svelte:653-664`) | conditional | n/a | n/a | n/a | conditional |
| 2 | What is it? | `PromptField` textarea, 600 chars, Ctrl/Cmd+Enter submits (`NewItemSheet.svelte:666-684`) | empty or prefilled | **required** | `prompt` | always | no |
| 2a | Copy prompt / Enhance | PromptField toolbar | n/a | n/a | Item enhancer at canvas size (`NewItemSheet.svelte:309-314`) | sometimes | no |
| 3 | Ideas | pills (`item.<profile>` suggestions, `NewItemSheet.svelte:685-690`) | none | optional | Replaces prompt | sometimes | no |
| 4 | Shortcut hint | text (`NewItemSheet.svelte:692`) | shown | n/a | n/a | n/a | no |
| 5 | Reference (optional) | `ReferenceField sideBySide inspectColors` (`NewItemSheet.svelte:693-701`), max = cell plus padding | none, or the item's first frame for Make copy / Redraw | optional | `reference`, chroma key adjustment | sometimes | no |
| 5a | "Did you mean the off hand?" + Use off hand | notice + button (`NewItemSheet.svelte:702-709`) | conditional | n/a | `group = off_hand` | rarely | conditional |
| 6 | Color hint (optional): Any + 1 dot per swatch | radiogroup (`NewItemSheet.svelte:710-737`, `SWATCHES` in `lib/dress/dress.ts`) | Any | optional | appends ", <color> colored" to the prompt (`NewItemSheet.svelte:156`) | sometimes | no |
| 7 | Consistency checks note | text (`NewItemSheet.svelte:738-740`) | shown | n/a | n/a | n/a | no |
| 8 | Advanced | `<details>` (`NewItemSheet.svelte:741`) | closed unless a non-automatic model or method is saved (`NewItemSheet.svelte:110`) | n/a | n/a | rarely | yes |
| 8a | Fit method: Direct edit / Skeleton fit | `<select>` (`NewItemSheet.svelte:744-759`) | Automatic route | n/a | `method` (`anchor` / `skel`) | rarely | Advanced, only when skeleton fit is possible |
| 8b | AI model | `ModelPicker picker="itemStanding"` with priced Automatic / Pro Flash / Pro (`NewItemSheet.svelte:760-771`) | Automatic (or saved) | n/a | `model` | rarely | Advanced |
| 8c | Name | text input, placeholder from prompt (`NewItemSheet.svelte:775-781`) | derived from prompt (`itemNameFrom`) | optional | item name | sometimes | Advanced |
| 8d | Plan summary (calls, cells, route, canvas) | text (`NewItemSheet.svelte:782-795`) | n/a | n/a | n/a | dev-ish | Advanced |
| F1 | "About N min. You can keep working." | foot note | shown when planned | n/a | n/a | n/a | no |
| F2 | Make ~N gens | primary button with cost (`NewItemSheet.svelte:492-515`) | disabled until prompt, plan, joint quote and tier allow (`canMake`, lines 286-294) | n/a | `startItem` via `withKey` | always | no |

**Tier gating:** `TierNotice id="new-item-tier"` (`NewItemSheet.svelte:555`); `minimumTier` comes from the item plan
(`NewItemSheet.svelte:275-278`).

**Cost:** plan gens plus joint-check gens quoted asynchronously (`quoteItemJoints`, `NewItemSheet.svelte:232-268`);
the button shows "–" until priced.

**Demo character:** form replaced by a notice with "Create your character…" and "Copy the demo" (`NewItemSheet.svelte:556-579`).

**Draft persistence:** `formDrafts.item` keyed by project, source group, source prompt and source item
(`NewItemSheet.svelte:85-93`), saved just before connecting (`NewItemSheet.svelte:448-461`).

**After submit:** the sheet closes immediately (`NewItemSheet.svelte:367`), the new draft appears as a generating tile
with a progress ring in the Wardrobe category; if opened from Equipped it is worn as it generates
(`NewItemSheet.svelte:374-379`). On a failure to start, the sheet reopens with the draft (`NewItemSheet.svelte:380-384`).
Review opens later from the tile (`docs/design/production-experience.md`, Item generation feedback).

**Finish a look mode** (opened from New looks): category picker disabled, an Advanced disclosure that only states "Direct
edit", notices, and a footer "Keep" (free) or "Finish · ~N gens" (`NewItemSheet.svelte:500-507, 580-609`).

**First paint count (desktop):** about 17 plus swatches: Import, Close, category picker, prompt, Copy, Enhance, idea pills
(4 to 9 depending on category), Reference Add image and Paste, color Any plus each swatch dot (`SWATCHES`, 14 colors in `lib/dress/dress.ts`),
Advanced, Make. Roughly 30 focusable controls.

**Happy path minimum:** type "What is it?" and press Make. Category comes from the entry point.

**Irreversible or expensive later:** the standing design itself (redraw is a new paid item), the category (moving an item
between categories exists in the item menu, "Move item to…", but the fit was computed for the slot), method and model.
Color can be changed free later in Colors.

## 4. New looks (item variations)

**Host:** inline `<form>` in `ItemDrafts.svelte:1088-1237`, mounted by `ItemShop.svelte:65-88` inside the Wardrobe's Try
on area (`Wardrobe.svelte:2216`). Not a dialog. Opened by the "New looks" add tile (`ItemDrafts.svelte:934-947`,
`data-trail="shop.newDrafts"`) or the header action (`Wardrobe.svelte`, `shop.newDraftsHeader`). Escape and a Back arrow
step back (`ItemDrafts.svelte:1095-1104`).

| # | Label | Type | Default | Req. | What it changes | Frequency | Disclosed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Back | icon button | n/a | n/a | closes the form | always | no |
| 2 | New looks + description "Preview several designs…" | heading + text | n/a | n/a | n/a | n/a | no |
| 3 | Where does it go? | `SlotPicker` (category snippet from `ItemShop.svelte:79-89`) | active category | required | `slot` | sometimes | no |
| 4 | How many looks? | range slider over allowed counts (`ItemDrafts.svelte:1111-1131`) | `defaultItemVariantCount` by tier | n/a | `count` (one paid request makes several previews) | sometimes | no |
| 4a | cost line ~N gens | text | n/a | n/a | n/a | n/a | no |
| 5 | What is this? | `PromptField` (`ItemDrafts.svelte:1133-1146`) | empty | required | `prompt` | always | no |
| 6 | Reference (optional) | `ReferenceField` with "reference sent" note (`ItemDrafts.svelte:1148-1161`) | none | optional | `reference` | sometimes | no |
| 7 | Advanced: Source pose note, AI model (multi-look forces Automatic), Item name | `<details>` (`ItemDrafts.svelte:1162-1194`) | closed | optional | `model`, `name` | rarely | yes |
| 8 | Create looks · ~N gens | submit button (`ItemDrafts.svelte:1214-1234`) | disabled until priced and valid | n/a | `startItemVariations` | always | no |

**Tier:** a reserved tier line under the form (`ItemDrafts.svelte:1207-1213`). **Draft:** `formDrafts.newLooks` map
(`formDrafts.ts:5-17`). **After submit:** a folder tile with a progress ring; candidates can be previewed on the stage
(`previewItemVariation`, `itemVariations.svelte.ts:380`) and finished through the New item sheet's Finish mode
(`openNewItem(... { variation })`, `itemVariations.svelte.ts:1057`).

This is a second, independent item-creation form with its own model logic duplicated from `NewItemSheet`
(`ItemDrafts.svelte:258-331` vs `NewItemSheet.svelte:206-268`).

## 5. Generate items for a move or State

**Host:** `ItemGenerationSheet.svelte`, standard Sheet titled "Generate items for {move}". Opened by `openItemGeneration`
(`state.svelte.ts:7940`) from the move/State window (`ClipWindow.svelte`) and item flows; Back returns to the clip window
when `ui.returnTo === 'clip'` (`ItemGenerationSheet.svelte:127-129`).

| # | Label | Type | Default | Req. | What it changes | Frequency | Disclosed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Note: choose items for {move} / refit / unavailable reason | text | n/a | n/a | n/a | n/a | no |
| 2 | Fit method (all items) | `ItemFitPicker` (`ItemFitPicker.svelte`) | Settings > Creation > moves `itemDrawing` (Skeleton) | n/a | per-batch `ItemDrawing` | rarely | no |
| 3 | Items | checkbox list with per-row price and per-row method override (`ItemGenerationList.svelte`) | items the opener chose | at least one | which items get posed onto this move | always | no |
| 4 | access / unposed notices | notices | conditional | n/a | n/a | n/a | conditional |
| F | Generate N items ~N gens (or "Add {name}" / "Replace on {move}") | `ItemGenerationFooter` | disabled with no selection | n/a | `queueMoves(projectId, seeded(specs))` then opens the Move sheet progress (`ItemGenerationSheet.svelte:106-108`) | always | no |

**Safety:** before spending it re-reads the saved project and reopens with a "changed" warning if the approved specs or
tier differ (`ItemGenerationSheet.svelte:76-104`). Focus lands on the first selectable row (`ItemGenerationSheet.svelte:117-123`).

## 6. New move (and Redraw move)

**Host:** `MoveSheet.svelte`, standard Sheet. The same component is also the move progress view, the paid repair/redraw
review, the "skeleton" retry review, and the Import moves page (title logic at `MoveSheet.svelte:2450-2469`). At 840 px
wide or more on centered sheets, Advanced opens as a second column (`MoveSheet.svelte:324-333, 3367-3372`).

### 6.1 Controls in order (form state, `ok` and no progress)

| # | Label | Type | Default | Req. | What it changes | Frequency | Disclosed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| H1 | Import | compact header opener (`MoveSheet.svelte:2483-2490`) | n/a | n/a | Import moves page | rarely | no |
| H2 | New move / Redraw {move} | title | n/a | n/a | n/a | n/a | no |
| H3 | Back to {move} | header, only from the clip window | n/a | n/a | n/a | sometimes | conditional |
| H4 | Inspect API calls | header tool | n/a | n/a | `movePlan` | dev | developer mode |
| H5 | Close | header; Discard confirm only when typed text (`MoveSheet.svelte:2496`) | n/a | n/a | n/a | always | no |
| N1 | Frames fallback notice | warning (`MoveSheet.svelte:2964-2971`) | conditional | n/a | n/a | n/a | conditional |
| 1 | Start from | `PlaybackPicker` (move and State list with thumbnails, `MoveSheet.svelte:2973-2986`) | Standing (or first usable frame) | n/a | `source` clip of the start pose | sometimes | no |
| 2 | Start preview with frame stepper and turning | `SourcePreview` (`MoveSheet.svelte:2987-2999`) | last frame of the source | n/a | `source.cell` | rarely | no |
| 3 | Check joint fitting cost → Measure joints ~N → Save fit / Back | fit panel (`MoveSheet.svelte:3001-3111`) | collapsed state | n/a | Paid joint measurement for non-standing starts (`offersFit`, line 581) | rarely | conditional |
| 4 | Describe the motion (or Describe the replacement) | `PromptField` 900 chars (`MoveSheet.svelte:3109-3127`) | first template's prompt (`MoveSheet.svelte:351-353`) | required (text or template) | `text`, motion description | always | no |
| 4a | Copy / Enhance | PromptField toolbar (animation enhancer) | n/a | n/a | n/a | sometimes | no |
| 5 | Move templates | pills: idle, walk, run, jump, slash, hurt, death, cast filtered to missing moves (`promptSuggestionDefaults.ts:88-97`) | first available pressed | n/a | `action` and template text; pressed state shows "described" when edited | always | no |
| 5a | "Describe body motion only. Add weapons and props as items." | hint | shown | n/a | n/a | n/a | no |
| 6 | Redraw directions | `DirectionCompass compact` + warning (`MoveSheet.svelte:3145-3175`) | all available | at least one | `dirs` | sometimes | only when replacing |
| 7 | Loop / "Repeat by default in exports." | switch (`MoveSheet.svelte:3177-3197`); may ask a confirm (`changeLoop`, line 1855) | template default | n/a | `loop`; changes frame and end-frame defaults | sometimes | no |
| 8 | Frames + help + "Default (N frames)" reset | range slider (`MoveSheet.svelte:3199-3236`), or "kept N frames" text | model default | n/a | `frameCount` | sometimes | no |
| 9 | Advanced (with note) | toggle button (side column) or `<details>` (`MoveSheet.svelte:3237-3262`) | closed unless the draft changed something | n/a | n/a | rarely | yes |
| 9a | AI model | `ModelPicker picker="move"` (pixminimax, skeleton-v3, v3), priced on open (`MoveSheet.svelte:2215-2236`) | Skeleton V3 (Settings default) | n/a | `animation.model` | rarely | Advanced |
| 9b | More templates | `<select>` of qualified PixelLab templates, with Connect PixelLab recovery (`MoveSheet.svelte:2237-2294`) | none | optional | `action` / template | rarely | Advanced, Skeleton V3 only |
| 9c | Start and end frames | per-direction tabs + two `ReferenceField exactFrame` with picker menus "From this character", "From device", "Same as start/end" (`MoveSheet.svelte:2295-2446`, `1990-2041`) | standing frame, end auto | optional | `animation.references[dir].start/end` | rarely | Advanced |
| N2 | motion access error + Try again, reserved move, motion issue, upload issue, preflight warnings + "Make room", already queued, "waits for current" | notices (`MoveSheet.svelte:3263-3332`) | conditional | n/a | Make room enlarges the frame (free, `room()` line 1435) | n/a | conditional |
| N3 | Tier notice | `TierNotice id="move-action-tier"` with recommendation (`MoveSheet.svelte:3334-3340`) | conditional | n/a | n/a | n/a | conditional |
| 10 | Details: pipeline summary | `<details>` (`MoveSheet.svelte:3341-3363`) | closed | n/a | n/a | dev-ish | yes |
| F1 | "About N min · No items included" + joint checks and registration costs | foot note (`MoveSheet.svelte:2128-2142`) | shown when priced | n/a | n/a | n/a | no |
| F2 | Generate {move} ~N gens / Generate anyway / Replace views / Queue {move} / Connect PixelLab | primary (`MoveSheet.svelte:2143-2203`) | disabled until priced and valid | n/a | `queueMoves` via `withKey`, or skeleton review | always | no |
| F3 | worn items estimate note | text (`MoveSheet.svelte:2204-2211`) | conditional | n/a | n/a | n/a | conditional |

**Progress, review and recovery states** in the same sheet (`MoveSheet.svelte:2560-2958`): held-by-another-character
notice, repair/redraw review comparing current and repaired frames with Keep current / Use repaired, skeleton retry
review, steps list, `ProblemNotice`, "Use saved frames", `PaidReview`, keep-frames review, measurement recovery, Match
colors recovery, paid-result reload, warnings and a skeleton offer. Footer variants: Done, Keep current / Use repaired,
Discard / New setup / Generate again ~N, "keeps running" + Queue another move (`MoveSheet.svelte:2043-2127`). Two
`ConfirmDialog`s cover a custom start and a loop change (`MoveSheet.svelte:3377-3395`).

**No key:** `withKey` with the job name and total gens (`MoveSheet.svelte:1666-1674`); `connectForMove` remembers the form
(`MoveSheet.svelte:1460-1487`). Templates that need a PixelLab character show "Connect PixelLab" inside Advanced.

**Draft persistence:** `formDrafts.move` with action, text, source, frames, references, loop and Advanced state
(`formDrafts.ts:49-70`, restored at `MoveSheet.svelte:237-239`).

**After submit:** the sheet stays open and turns into progress for that move (`ui.sheet = 'move'` after `queueMoves`,
`MoveSheet.svelte:1663`); closing keeps it running and the Moves list shows status rows (`Moves.svelte:335-410`). Finished
moves go to `MoveReviewSheet.svelte` (review before keeping).

**First paint count (desktop 1440, standing source, Advanced closed):** about 22: Import, Close, Start from, frame stepper
(2) and turn controls, prompt, Copy, Enhance, 4 to 8 template pills, Loop, Frames slider, Default, Advanced, Details,
Generate.

**Happy path minimum:** press Generate (a template is preselected with its prompt). Typing is optional.

**Irreversible or expensive later:** frame count (kept frames lock model choices, `MoveSheet.svelte:2224-2233`), the
motion itself (redraw is paid), start pose, loop affects exports only (free to change later in the clip window).

## 7. New state

**Host:** `StateCaptureSheet.svelte`, standard Sheet, narrow (`max-inline-size: 360px`) until "Edit this pose" is on,
then `wide` with a second panel (`StateCaptureSheet.svelte:546-551, 821-823`). Back returns to the clip window or the
Import page; `backDiscards` asks before losing edits (`StateCaptureSheet.svelte:553-559`).

| # | Label | Type | Default | Req. | What it changes | Frequency | Disclosed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| H1 | Import | header opener | n/a | n/a | Import states page | rarely | no |
| 1 | Source | `PlaybackPicker` (`StateCaptureSheet.svelte:570-578`) | the opener's move, else Standing | required | source clip | sometimes | no |
| 2 | Source preview + frame stepper | `SourcePreview` (`StateCaptureSheet.svelte:579-586`) | last frame | required | source frame | sometimes | no |
| N1 | Concurrent edit notice + Reload source / unavailable notice | notice (`StateCaptureSheet.svelte:587-600`) | conditional | n/a | n/a | n/a | conditional |
| 3 | State name | text input, 64 chars (`StateCaptureSheet.svelte:603-618`) | "<source>-pose" suggestion | required, unique (`stateCaptureNameIssue`) | State id and label; "Saved as" note | sometimes | no |
| 4 | Edit this pose / "Describe what to change. PixelLab charges for this." | switch (`StateCaptureSheet.svelte:625-639`) | off (free copy) | n/a | Free copy vs paid edit | sometimes | no |
| 5 | Instructions | `PromptField` 500 or 2,000 chars, pose enhancer (`StateCaptureSheet.svelte:646-660`) | empty | required when editing (or a reference for Pro / Pro Flash) | edit description | always when editing | after switch |
| 6 | Pose ideas (includes Riding) | pills (`StateCaptureSheet.svelte:661-667`) | none | optional | description; Riding names the State and guides the pose | sometimes | after switch |
| 7 | Reference (optional) | `ReferenceField` 512 px max, disabled for Pixen (`StateCaptureSheet.svelte:667-678`) | none | optional | reference image | rarely | after switch |
| 8 | Advanced: AI model (Pro, Pro Flash, Pixen), priced while open | `<details>` + `ModelPicker picker="state"` (`StateCaptureSheet.svelte:689-707`) | Pro (or saved) | n/a | model | rarely | yes, after switch |
| N2 | Quote summary (managed vs local only, joint checks, transfer, sheet warning) | neutral notice (`StateCaptureSheet.svelte:710-740`) | after pricing | n/a | n/a | n/a | conditional |
| N3 | busy status, failure, price failure with Report | status and danger notices (`StateCaptureSheet.svelte:744-760`) | conditional | n/a | n/a | n/a | conditional |
| F1 | "Free. Nothing is sent to PixelLab." or the quoted cost, plus "Equipment isn't copied." | foot note (`StateCaptureSheet.svelte:769-781`) | free text | n/a | n/a | n/a | no |
| F2 | Create state / Connect PixelLab / Generate state / Try again | primary (`StateCaptureSheet.svelte:782-817`) | Create state (free) | n/a | `createCopy` (free) or `generateState` | always | no |

**Cost on the paid action:** unlike the other flows, "Generate state" carries no cost in the button; the cost is in the
foot note beside it (`StateCaptureSheet.svelte:776, 793-799`). The price is quoted automatically and Generate stays
disabled until the shown price matches the draft (`StateCaptureSheet.svelte:251-268`).

**No key:** with editing on and no key, the primary reads "Connect PixelLab" and stores the draft in a module-level
`connectionDraft` (`StateCaptureSheet.svelte:1-15, 346-360`), separate from `formDrafts`.

**After submit:** free copy saves immediately; a paid edit runs through `withStateHandoff`, the sheet closes and the
States tab shows the job until reviewed in `StateReviewSheet.svelte` (`StateCaptureSheet.svelte:504-525`).

**First paint count (desktop, free copy):** about 9: Import, Close, Source, preview stepper (2), name, Edit this pose,
Create state. With editing on: about 20.

**Happy path minimum:** press Create state (free copy of the current frame with a suggested name).

**Irreversible later:** the copied pose; a State can be redrawn or deleted, and renamed.

## 8. Other creation and generation flows

| Flow | Where | Entry points | Notes |
| --- | --- | --- | --- |
| Create a variant… | `NewItemSheet` prefilled with slot and prompt | Item details Item actions ⋮ (`ItemActions.svelte:203-222`) | Same form, priced before spending. |
| Make copy for self… | `NewItemSheet` with `referenceFrom` = first frame (`state.svelte.ts:7119-7126`) | Item actions on another character's item, stage note (`StageNote.svelte:282`) | Reference is read like a picked file. |
| Redraw (Try again) item | `NewItemSheet` with `supersedes` and `redrawRoute` (`redrawItem.ts`) | Item pane (`ItemPane.svelte:1318`), clip window (`ClipWindow.svelte:404`), stage note | Keeping replaces the old item (old goes to Trash). |
| Make new from a shared item | `NewItemSheet` prefilled (`ItemMenu.svelte:283-298`), or Import page "Make" (`NewItemSheet.svelte:349-361`) | shared offer tile menu | |
| Make copy with new look… (Edit appearance) | `AppearanceSheet.svelte` titled "Edited copy" | Character menu (`CharacterMenu.svelte:89`), item actions (`ItemActions.svelte:190-201`), Activity, Import | Segmented Underwear / Nothing worn / Custom, instructions `PromptField`, `ReferenceField`, Advanced model picker, priced footer "Generate · cost", then side-by-side review and Save/Discard. |
| Set up character | `SetupSheet.svelte` | Import, Cost sheet, stage note (`StageNote.svelte:275`) | Standing reference select, appearance textarea + Save description, PixelLab link id, Details estimate, priced "Start dressing". |
| Import from device / PixelLab | `ImportSheet.svelte` (separate dialogs per source) | Add character menu (`NewCharacterButton.svelte:61-90`) | ZIP pick or PixelLab character list with paging, preview, Save / Save and edit. |
| Import items / moves / states | Inner page of the creating sheet (`sheetPage.ts`) | header "Import", ZIP dropped on Wardrobe / Moves / States (`state.svelte.ts:5314-5325`) | |
| Item repair, redraw, Match colors | Item window Quality group (`ItemPane.svelte:620-660, 777, 1190, 1811-1825`) | Item details | Paid Repair/Redraw per facing; Match colors free. Progress and review land in the Move sheet. |
| Generate missing moves for an item | Item window "Moves & States" with checkboxes and one priced Generate (`ItemPane.svelte:1585`, `itemPane.generateMoves`) | Item details | Funnels into `queueMoves`. |
| Redraw move / New state from a move | `ClipWindow.svelte:335-366` sets `ui.redrawMove` or `ui.stateCaptureMove` | Move or State window tools | |
| Riding state for mounts | Riding pose idea in New state (`RIDING_STATE`, `StateCaptureSheet.svelte:159-162, 270-285`); mount pose choice in `MountSettings.svelte:92` | Settings > Mount, New state | No separate creation form. |
| Image editor Generate | Pixiful's AI tool on PixelDoll's connection (`editorAi.ts:1-60`, `UnifiedImageEditor.svelte:436`) | Item, move and State menus "Open in editor" | UI owned by Pixiful, out of scope for layout. |
| Enhance prompt | `PromptField.svelte` Enhance button; connects first when keyless | Every creation form | Paid; an Undo restores the exact prior text. |
| Save outfit, Add slot | `Outfits.svelte` (`outfits.saveCurrentLook`), `SlotsSheet.svelte` (`slots.create`) | Outfits tab, Wardrobe | Free organization, no generation. Probably out of scope; listed so nothing is missed. |
| Cost estimate planner | `CostSheet.svelte` using `costEstimate.ts` | More / Settings | Planning only; can open Setup (`CostSheet.svelte:942`). |

## 9. Hosting, entry points and shared chrome contracts

### 9.1 How each flow opens

All sheets are mounted lazily by `ui.sheet` in `Studio.svelte:616-660` (`parts.create`, `parts.newitem`, `parts.move`,
`parts.stateCapture`, `parts.itemGeneration`, `parts.appearance`).

| Flow | Host type | Entry points | Context it has | Visible behind |
| --- | --- | --- | --- | --- |
| New character | full-window `<dialog>` (`screen`) | Add character menu "Create…" (`NewCharacterButton.svelte:61-68`), New item demo notice (`NewItemSheet.svelte:562-568`), stage note "Make your own" (`StageNote.svelte:210`), MCP reference tool (`automation/referenceTools.ts:79`), failed-create row (`state.svelte.ts:7536-7540`) | none (new project); saved creation defaults | nothing: covers the top bar and paints the creation world backdrop |
| New item | standard sheet | Wardrobe category New tile and + (`Wardrobe.svelte:868, 1991`), Equipped New item (`Wardrobe.svelte:2190`, wears it), item menus, redraw, import drop | current character, category, optional prompt, name, reference, superseded item | Studio scene and panel, dimmed by the modal backdrop |
| New looks | inline panel in Try on | New looks tile or header action | current character and active category | Wardrobe panel and scene (live try-on preview) |
| Generate items | standard sheet | clip window, item pane | character, move or State, chosen items | scene |
| New move | standard sheet | Moves "New move…" (`Moves.svelte:412-417`), running/queued rows, clip window Redraw, item flows, stage note, ZIP drop | character, optional redraw target, `ui.returnTo` | scene |
| New state | standard sheet | Moves "New state…" (`Moves.svelte:419-424`), phone panel (`PhonePanel.svelte:161-166`), clip window, ZIP drop | character, optional source move | scene |

### 9.2 Contracts a redesign must keep

- **One header** (`SurfaceHeader.svelte`): Back only at the start and only inside an inner pane, centered title, tools,
  then the X named Close. Full-window screens put the title beside Back and end with Full screen and More instead of the X
  (`Sheet.svelte:170-180`, `docs/design/production-experience.md` "Bars and sheet chrome").
- **One close request** for X, Escape, backdrop and browser Back (`Sheet.svelte:89-117, 155-165`, `sheetExit.ts`). An
  edited form asks "Discard changes?" first (`Sheet.svelte:196-213`); `locked` blocks exits during an atomic save. Closing
  running work keeps it running in Activity, with an `exitNote` read by the exit control.
- **Footer only for a commit:** note first, actions with the primary last; never repeats Close, Cancel or Done.
- **Cost on the paid action:** the estimate is inside the primary button with an `aria-describedby` hidden sentence
  (`CreateSheet.svelte:530-541`, `NewItemSheet.svelte:509-512`, `MoveSheet.svelte:2187-2200`). New state is the exception
  (section 7). Connect repeats the target and estimate (`state.svelte.ts:512-517`, `ConnectSheet.svelte:77-89`).
- **Focus:** a sheet focuses its first visible text field on fine pointers, otherwise its title; on close focus returns to
  the opener, or to the scene when dismissed from the backdrop (`Sheet.svelte:118-150`). Inner pages focus their title and
  restore scroll on return (`sheetPage.ts`).
- **Return to New character:** sheets opened over it (More, Connect, Activity, Settings) step back to it with the draft
  (`state.svelte.ts:391-449`, `Sheet.svelte:87-88`).
- **Layout kinds:** centered on desktop, bottom sheet on phones, trailing side panel in phone landscape (`Sheet.svelte:151-153`).
- **Busy state:** `ui.sheetBusy` mirrors `locked` (`Sheet.svelte:101-107`).
- **Ellipsis openers:** labels that open a dialog or picker use `openerLabel` and `SurfaceChevron`
  (`docs/design/production-experience.md`).

## 10. Shared code, tangling and seams

### 10.1 Already shared

| Piece | Used by | Notes |
| --- | --- | --- |
| `Sheet.svelte`, `SurfaceHeader.svelte` | every sheet | Chrome contract above. |
| `PromptField.svelte` | character Details and Exact prompt, item, looks, move, state, appearance | Copy, Enhance (paid, connects first), Undo. Props at `PromptField.svelte` `let {...}`. |
| `PromptSuggestions.svelte` + `promptSuggestions.svelte.ts` | look ideas, item ideas, move templates, pose ideas | Ideas vs pressed templates (`active`, `described`). Lists editable in Settings > Creation (`CreationSettings.svelte` `PromptSuggestionsEditor`). |
| `ReferenceField.svelte` | character, item, looks, move start/end frames, state, appearance | Add image, Paste, drop, Remove, size limit, exact-frame mode with custom picker snippet. |
| `ModelPicker.svelte` + `modelPickers.ts` | character, item standing, looks, move, state, appearance, Settings | Prices, cautions, unavailable reasons. Shared test helper `test/e2e/model-picker.ts`. |
| `SlotPicker.svelte` | New item, New looks | |
| `PlaybackPicker.svelte` + `SourcePreview.svelte` | New move (Start from), New state (Source) | Same pair, same thumbnails (`bodyClipThumbnail`). |
| `DirectionCompass.svelte`, `DirectionPresets.svelte` | New character, Redraw move, Directions sheet | |
| `TierNotice.svelte` | character, item, move, appearance | |
| `PaidReview.svelte` | character and move failure recovery | |
| `ApiPeek.svelte` | every sheet's developer slot | |
| `ImportFoot`, `ImportItemsPane`, `ImportMovesPane`, `sheetPage.ts` | item, move, state import pages | |
| `formDrafts.ts` | character, item, looks, item generation, setup, move | State uses its own module variable instead (`StateCaptureSheet.svelte:1-15`). |
| `creationSettings.ts` + `CreationSettings.svelte` | saved defaults per section, read at form open | |
| `withKey`, `generationPurchase` (`state.svelte.ts:512-517, 891-906`) | every paid action | Carries the estimate into Connect. |

### 10.2 Logic tangled with presentation

- **`MoveSheet.svelte` (3,652 lines):** lines 1-1980 are script. It reads the stored project from IndexedDB
  (`MoveSheet.svelte:188-218`), resolves start sources and fallbacks (`242-320`), computes models, frame counts,
  templates, PixelLab template access and registration (`564-800`), preflight and uploads (`818-935`), pricing
  (`936-1023`), and owns the whole recovery state machine (`1024-1460`) and submit (`1488-1675`). The template then has
  four distinct screens (form, progress, repair review, skeleton review) plus Import. Natural seams:
  1. **Move form** (`2958-3373` + `advancedFields` `2214-2448` + `framePicker` `1990-2041`) as presentation over a
     `moveDraft` store holding `action`, `text`, `source`, `frameChoice`, `loopChoice`, `frameReferences`, `modelChoice`.
  2. **Pricing and access** (`936-1023`, `564-800`) as a pure module beside `movePricing.ts`.
  3. **Move progress and recovery** (`2648-2958`, footer `2085-2127`) as its own component (it is "Activity for one move").
  4. **Repair/redraw review** (`2582-2680`) and **skeleton review** (`2681-2706`), each a component.
  5. The import page is already a component.
- **`CharacterForm.svelte` (853):** mostly presentation, but holds draft mutations through `characterConfig.ts` helpers
  (`writeDetails`, `writeTrait`, `writeNudeBase`, `setPreset`, `toggleDirection`); those helpers are already pure and
  reusable. Model fit computation (`CharacterForm.svelte:121-143`) could move to `characterConfig.ts`.
- **`CreateSheet.svelte` (559):** form spec building (`116-137`), estimate (`142-150`), paid-result review effects
  (`190-222`) and three screens (form, progress, result) in one template. Seams: `CreateProgress` (lines 371-434) and
  `CreateResult` (332-370) are self-contained.
- **`NewItemSheet.svelte` (812):** item route planning, joint quotes and model prices (`172-294`) live in the component.
  The same model and price logic is reimplemented in `ItemDrafts.svelte:258-331`. A shared `itemQuote` module would serve
  both and the MCP plans.
- **`StateCaptureSheet.svelte` (884):** quoting (`251-268, 400-500`), naming (`131-145, 255-277`) and the free-copy path
  sit in the component; `stateGeneration.ts` and `moveActions.svelte.ts` already hold the requests.
- **`ItemDrafts.svelte` (1,520):** looks grid, folder panels, edit mode and the New looks form in one file; the form
  (`1088-1237`) is a clean seam.
- **Oversized hosts to be aware of:** `Wardrobe.svelte` (3,166), `ItemPane.svelte` (2,768), `create.ts` (6,681, request
  logic, not presentation), `state.svelte.ts` (over 8,000 lines, holds `withKey`, `openNewItem`, `startCreate`,
  `queueMoves`).

### 10.3 What a shared creator layout could reuse as is

Every flow already decomposes into: a **subject** (none for a new character, the character plus slot, the character
plus start pose, the character plus source frame), a **describe** block (`PromptField` + `PromptSuggestions`), an
optional **reference** (`ReferenceField`), **shape choices** (size, directions, frames, loop, category), **Advanced**
(model, method, seed, outline, detail, name, start/end frames), a **tier/estimate** and one **paid primary**. Those map
onto existing components; only the subject stage and the ordering are new.

## 11. Free live previews

What can honestly be shown before anything is paid, and which code renders it today:

| Preview | Flow | Renderer | Cost | Status |
| --- | --- | --- | --- | --- |
| Body-in-frame silhouette that follows body size, frame size and side facing angle | New character | `SizePreview.svelte` (canvas silhouette in `--bu-muted`) | free | exists |
| Reference image the user attached | all | `ReferenceField.svelte` thumbnail, with color inspection for items (`inspectColors`) | free | exists |
| Facing set and mirrors as a compass | New character | `DirectionCompass.svelte` | free | exists |
| The current character on stage, animated, with live equipment | item, looks, move, state | `experience/WorldStage.svelte` (sheets currently cover it with a modal backdrop) | free | exists, hidden by modal |
| Slot or category on the character | New item | no highlight code exists; the stage's try-on layer (`WorldStage.svelte:144, 264-275`) and `itemReferenceFrame` give the hooks. A slot region would need anchors from the rig keypoints (`clipKeypoints`, `lib/items/items.ts`) | free | missing |
| Start pose of a new move in every facing, with frame stepping | New move | `SourcePreview.svelte` with `startPreviews` (`MoveSheet.svelte:295-320`) | free | exists |
| Source frame of a new State in every facing | New state | `SourcePreview.svelte` with `previews` (`StateCaptureSheet.svelte:190-200`) | free | exists |
| Joint keypoints over a start frame | New move (non-standing start) | fit review overlay (`MoveSheet.svelte:3002-3030`) | **paid** measurement, free once stored | exists |
| Move thumbnails in the source picker | move, state | `PlaybackPicker.svelte`, `moveThumbnails.ts` | free | exists |
| Template motion played on the current character | New move | not possible before paying: `MOVE_TEMPLATES` (`lib/pixellab/routes.ts:137`) are PixelLab server templates with no local skeleton frames. Honest alternatives: play the same move on the bundled demo (`app/public/fixtures/s2/`) as an example, or the character's own existing move of that name | free (demo) | missing |
| Look candidates on the character | New looks after the first paid request | `previewItemVariation` (`itemVariations.svelte.ts:380`) draws a candidate in the stage | paid once, previews free | exists |
| Standing frames arriving during creation | New character progress | `CreateSheet.svelte:392-406` | during paid run | exists |
| Planned request JSON | all | `ApiPeek.svelte` / `RequestFields.svelte` | free | developer only |
| Cost per model choice | all | `ModelPicker` price rows; State and move price on open | free quotes (State quoting calls the API, `quoteStateModels`) | exists |
| Base body before a character exists | New character | none; nothing to show but the silhouette. The bundled demo or the user's other characters could stand in as a scale reference, but must not imply the result | free | missing |

The strongest free hero today is the current character on the live stage for item, move and state creation; for a new
character only the size silhouette and the reference image are honest.

## 12. Test blast radius

### 12.1 End-to-end specs (`app/test/e2e/`)

| Spec / helper | Covers | Notable selectors |
| --- | --- | --- |
| `character-creator.spec.ts` (2,109 lines) | New character form, enhance, undo, presets, mirrors, tooltips, paste reference, layouts at many viewports (`1207`), touch tablet targets (`1168-1206`), offline creation per preset and frame (`1611`), model switch keeps Advanced open (`1916`), move queueing (`424`) | roles: `dialog 'New character'`, `button 'Create character'`, `textbox 'Details'`, `textbox 'Exact prompt'`, `tab 'Appearance'/'Prompt'`, `button 'Enhance'/'Undo'/'Copy exact prompt'`, `spinbutton 'Body size'/'Frame size'`, `button 'Auto'`, `combobox 'Kind'/'Build'/'Outline'`, `radiogroup 'Base clothing'`, `radio 'Underwear'/'Nothing worn'`, `radiogroup 'Facing angle'`, `button 'Top-down 8'/'Side-scroller 2'`, `button 'Mirror …'`, `textbox 'Seed'`, `textbox 'Name'`, `button /^Advanced/`, `button 'Open character'`, `button 'Add image'`; classes `.character-sheet`, `.creator-grid`, `.creator-rail`, `.creator-tabs`, `.body-presets`, `.size-guide`, `.create-blocker`, `.steps-list`, `.review-grid`, `.sheet-foot`, `.sheet-body`, `.cost`, `.advanced` |
| `creator-request-matrix.spec.ts` (322) | request payloads per creator choice | same dialog roles |
| `studio.spec.ts` (18,463; narrow with `-g`) | New item (`4869`, `5302`, `6706`, `8278`), New move (`4957`, `5013`, `8651`, `9263`, `9380`, `10173`), New looks (`10769`, `18122`), Generate items ("Generate items for"), New state ("Edit this pose", "Start from"), Edited copy | `dialog 'New item'/'New move'/'New state'`, "Where does it go?", "What is it?", "Describe the motion", "Move templates", "Create looks", "New looks" |
| `characters.spec.ts` | New item, New move, New state from the library and setup, "Create state", "Generate state", "State name", "Edit this pose", "Edited copy" | |
| `concurrency.spec.ts` | New character and New move across tabs, "What is it?" | |
| `shared-equipment.spec.ts` | New item from shared offers ("Where does it go?") | |
| `api-peek.spec.ts` (1,173) | ApiPeek targets in every sheet | `button 'Inspect API calls'`, `.peek-call` |
| `experience-parity.spec.ts`, `scene-zoom.spec.ts`, `pwa*.spec.ts`, `cloud-sync.spec.ts`, `export-picker.spec.ts`, `experience.spec.ts` | open New character or New looks incidentally | `dialog 'New character'` |
| helpers `dialog-dismissal.ts` (run as `studio -g "dialog dismissal"`), `model-picker.ts`, `immersive-helpers.ts` | close request contract, model picker, scene | |

AGENTS.md routes: creator changes run `character-creator`; item/move/state/looks run `studio -g "<title>"`;
`Experience.svelte`, `layout.css` and Sheet changes are cross-cutting and need `npm run e2e -- --all`.

### 12.2 Unit tests (`app/test/unit/`)

`character-config`, `creation-settings`, `create-flow`, `create-review`, `create-publication`, `cost-estimate`,
`model-pickers`, `prompt-enhance`, `prompt-suggestions`, `enhance-plan`, `desktop-paid-enhance`, `move-reference-end`,
`direction-fits`, `state-capture-fitting`, `state-generation-plan`, `state-generation-source`,
`state-generation-transport`, `rig-setup`, `setup-concurrency`, `automation-reference`. These cover logic, not markup;
extracting presentation should leave them untouched if helper signatures stay.

### 12.3 Non-test DOM dependencies

- `[data-create-reference]` (`CharacterForm.svelte:390`) is queried by the MCP tool `automation/referenceTools.ts`
  (`revealReferencePicker`) to reveal the reference picker.
- `data-trail` attributes on every action feed the problem-report trail (`trail.svelte.ts`).
- `.sheet-body`, `.sheet-title`, `.sheet-start` are used by `sheetPage.ts` and `Sheet.svelte` focus logic.
- `data-tip-anchor="add-drafts"` anchors onboarding tips (`ItemDrafts.svelte:940`, `tips/`).

## 13. Risks and constraints

1. **Paid consent and estimates.** Every paid primary must keep its estimate on the button (fix New state's exception
   rather than copy it), keep `withKey` carrying name and estimate into Connect, keep re-validation before spending
   (`ItemGenerationSheet.svelte:76-104`, `MoveSheet.svelte:1501-1520`), and never resend automatically.
   Progressive disclosure must not hide a choice that changes the price without showing the new price.
2. **Discard and draft behavior.** `dirty` rules differ per flow (typed text only for character and move; reference too
   for item; name, description or reference for state). Drafts live in `formDrafts` except New state's module variable.
   A multi-step creator must keep drafts across Connect, More, Settings and tab switches.
3. **Irreversibility disclosure.** Size, frame, camera, directions, model and facing angle on a character cannot be
   cheaply changed; a "decide later" disclosure for them needs a clear statement at the paid action.
4. **MCP parity.** `automation/` creates characters, items, looks, moves and states through the same planners
   (`automation/paid/plans.ts`, `statePlans.ts`, `variationPlans.ts`, `enhancePlan.ts`, `setupPlan.ts`) and opens the New
   character screen with a draft (`referenceTools.ts:61-80`). It depends on `formDrafts.character`, `ui.sheet = 'create'`,
   `createPresentation`, `characterDraftWithDefaults` and `[data-create-reference]`. Any feature added to the UI must stay
   runnable by MCP (owner rule: full feature parity).
5. **Localization.** All labels go through `whisper-i18n` keys in `app/src/locales/*.json` (en, de, es, fr, id, ja, ko,
   pt-BR, tr, zh-Hans). German and French run long; the character form already has a test for wider fallback-font labels
   (`character-creator.spec.ts:1525`). New copy must be translated with the `whisper-translate` skill.
6. **Bronze UI ownership.** Tabs, segmented controls, tiles, notices, switches and popovers come from
   `@shilo/bronze-ui`; shared appearance changes go there, layout stays local. `SegmentedControl` is imported from the
   kit (`CharacterForm.svelte:5`).
7. **Accessibility.** Keep the tablist keyboard model (`CharacterForm.svelte:213-225`), radiogroups with roving tabindex
   (color dots, `NewItemSheet.svelte:714-735`), live regions (blocker, direction announcement, off-hand hint), 44 px touch
   targets, accessible names matching labels (tests rely on them), reduced motion for any animated hero.
8. **Hero subject honesty.** Before a character exists there is no body to show; previews must not imply a generated
   look. The stage is currently behind a modal backdrop for item, move and state sheets, so showing it means changing the
   sheet host (cross-cutting: `Sheet.svelte`, `Experience.svelte`, `layout.css`).
9. **Test blast radius.** Role and label selectors in section 12 are the contract; renaming "Create character", "Make",
   "Where does it go?", "What is it?", "Describe the motion", "Edit this pose" or dialog titles breaks many tests.
   Structural classes (`.creator-grid`, `.create-blocker`, `.steps-list`, `.review-grid`) are referenced too.
10. **Shared tabs and concurrency.** Only the managing tab runs paid jobs (`ui.waitingForTab`, `queue.role ===
    'follower'`); forms must keep showing the "managed in another tab" guidance.
11. **Oversized components.** Redesigning MoveSheet without first extracting its form from its progress and recovery
    screens will multiply risk; recovery paths (Use saved frames, Keep frames, Match colors, PaidReview) are tied to the
    same footer.
