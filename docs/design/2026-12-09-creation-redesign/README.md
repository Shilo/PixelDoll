# Creation redesign

[Creator screenshots, sidebar behavior and recommendations](creator-findings.md) compares the game references, interactive study and local build.

**Object-first revision** · [Review, research and implementation](object-first.md) · [Interactive mockups](mockups/object-first.html). The earlier rounds below document the starting point at `4c08d4e21`.

Two rounds of research, mockups and critique for New character, New item, New move and New state. **The owner approved round 2's direction on 2026-12-10, and it was built on 2026-12-10 and 2026-12-11** (build order steps 1 to 6 below): New state, New item, New move and New character are creation screens in the shared shell, New character on the Characters host, and Characters honors the saved panel side. What shipped and its known gaps: [Build result](#build-result).

- **Round 2 (2026-12-10), original proposal: one shell, one panel.** This section.
- Round 1 (2026-12-09), "the creation stage": kept below from [Round 1 record](#round-1-record) on, for comparison.

## See the mockups

```
node docs/design/2026-12-09-creation-redesign/serve.mjs
```

Then open http://127.0.0.1:5291/. The gallery starts with round 2: all eight screens, before and after, and every capture. The mockup itself is `mockups/round-2.html` ([spec](mockups/ROUND-2-SPEC.md), [build notes](mockups/round-2.md)); start on Characters and click through, or use the reviewer strip at the top (H hides it). Resize the window for tablet and phone.

## Round 2: one shell, one panel

### What the owner asked

After round 1 ([handoff](HANDOFF-round-2.md)): people can press Create on the first tab and never see Body or Game view; the sidebar should be the same on every screen (side, width, behavior), as it already is across Preview, Top-down and Side-scroller; and the layout needed another round of research and challenge.

### What round 2 found

- **The Studio's panel was already consistent. Creation was the odd one out.** Preview, Top-down and Side-scroller share one panel box from `geometry.ts` (475 px at 1440, a third of the window up to 480). Characters' list sits in the same box and ends with a pinned primary button. Only the creation screens differ: today they are dialogs and a full-window form, and round 1 gave them a fourth geometry (340 to 420 px, its own sheet height, its own hero line). See the [review](review-round-2.md).
- **No creator gets people into optional sections with tabs or markers.** Games protect a permanent choice in one of three ways: put it first, repeat it at the commit, or make it cheap to change later. Most people keep defaults, so the goal is that they see the permanent values, not that they visit a section. See [game creators](research-round-2-game-creators.md).
- **Content in a non-default tab is routinely missed**, collapsed sections with a visible summary of their values are scanned, and tools that take a prompt keep the few consequential settings beside it. A stable layout beats one that rearranges. See [apps and shells](research-round-2-apps-and-shell.md).
- **The risk is not equal across flows.** On New character the skipped choices are permanent: directions cannot be added after creation, the camera cannot be changed, and a different size needs a paid copy (verified in code). New move's start pose and frame count cost one redraw. New item's slot is already shown three ways. New state hides nothing.

### The design in one paragraph

There is one shell, the Studio's: a top bar, the stage, and one panel whose box comes from `geometry.ts` and nothing else. Characters, the three Studio views and the four creation screens are that shell with different panel content, so moving between them changes what the panel holds, not where it is, how wide it is or where the hero stands. Inside a creation panel nothing is behind a tab: every section is on one scrolling page in order of consequence, and the row of names at the top is an index that jumps to a section and follows the scroll. The paid action is pinned under the page with a recap of the choices that are hard to change later; each value in the recap opens its section.

| Screen | Panel tab row | Panel content | Pinned at the bottom |
| --- | --- | --- | --- |
| Characters | none | The character list | Customize Adventurer |
| Studio: Preview, Top-down, Side-scroller | Wardrobe, Colors, Outfits, Moves, States | The open tab | nothing |
| New character | Describe, Game view, Body, Advanced | The four sections on one page | Hard to change later: 8 directions · Low top-down · 64 px, then Create character · ~2 gens |
| New item | Describe, Slot, Looks, Advanced | sections | Head · 1 look, then Make head item · ~3 gens |
| New move | Motion, Start from, Timing, Advanced | sections | From Standing · 8 frames · Loops, then Generate Idle · ~4 gens |
| New state | Pose, Change | sections | Walk, frame 4, then Create state (free) |

### How it answers the three problems

1. **Section discovery without force.** Three mechanisms, none of them a gate. (a) Nothing is hidden: on a desktop first paint New character shows the description and Game view's directions and camera together, and scrolling leads on to Body. (b) The index row gives the "go between each tab" movement the owner asked for; pressing a name jumps there. (c) The recap line states the permanent values in words at the point of commit, on every size including phones, where only the description fits above the fold. Advanced is one closed row at the end with its values on it.
2. **One persistent sidebar.** The mockup ports `layout()` line for line and positions everything from it. On every window that has a side panel (desktop, tablet landscape, phone landscape) the panel box is measured identical on Characters, the three Studio views and all four creation screens, on either side. New item, New move and New state keep Preview's stage, feet and bar slot, so entering them moves nothing but the panel content. New character keeps Characters' feet line for the same reason. On phones and tablets in portrait it is the same bottom sheet, opened taller for creation (see below).
3. **Research and review.** Two research documents with sources and a code-backed review, linked above, then two independent critiques of the working mockup ([experience](critique-round-2-experience.md), [architecture and accessibility](critique-round-2-architecture.md)) and a fix round.

### What changed from round 1, and why

The full table is in the [spec](mockups/ROUND-2-SPEC.md#what-changes-from-round-1). In short: the Studio's panel geometry replaces round 1's own column and sheet; stacked sections with an index replace four real tabs; Game view moves up to second; the summary moves from under the hero to above the paid action and becomes tappable; the "hard to change" warning moves out of the tab people skipped; only New character keeps a nameplate; names are typed in a panel field; the unborn hero fills the stage; and after paying every flow lands where its result will live (Wardrobe, Moves, States, or the new character's own stage) instead of on a separate progress panel.

Kept from round 1: the subject on the world, choices as tiles that answer on the stage (facings on the floor, slot brackets, the frame box), actions that name the result and its price, the honest stage, and all four flows' content and wording.

### What round 2 rejected

- **A Next button that walks the tabs** (round 1's untested idea, and the pattern of linear game creators). It makes two competing primary buttons, adds presses to the default path, and turns New move and New state, one press today, into steps. With stacked sections there is nothing to walk.
- **A confirmation or review step before paying.** People stop reading repeated confirmations; the recap shows the same facts with no extra press.
- **"Not visited" dots on tabs.** No creator marks an optional section that already has a default, and there is no evidence people read such marks. A dot still marks a section the user changed.
- **Tappable stage elements as the way into a section.** Kept as a reaction (the stage shows what Game view will draw), not as navigation: it is invisible on phones and has no keyboard path.
- **Moving the paid action under the hero** so the panel could close during creation (the reviewer's suggestion). It splits the action from its inputs by half a window. Characters already pins its button at the bottom of the same panel box, so that is the shared rule.
- **Changing the Studio.** The owner allowed it; the evidence says it is not needed. The only Studio-side change proposed is that Characters honors the saved panel side.

### Where full consistency stops

Said plainly, with the nearest honest alternative (details in the [spec](mockups/ROUND-2-SPEC.md#where-full-consistency-stops-said-plainly)):

- **Closing the panel** stays a Studio-only action. On Characters and creation screens the panel holds the task and the action.
- **Phones and tablets in portrait** use the bottom sheet on every screen with a panel, not a side panel, and **creation opens that sheet taller** (523 px against the Studio's 380 px at 390x844). The first build used the Studio's height and the experience critique measured 164 px of working room under the index and above the pinned action, less than today's full-screen forms by a wide margin. A wardrobe under a large hero and a form with a pinned action need different heights, so height is the one property that yields. The hero keeps its scale and stands higher. Characters on phones keeps its list on the world as today, so New character on a sheet layout is the one place the feet line does not match the screen it opened from: it takes the shared creation sheet with the subject just above it (`charactersCreation` in `experience/geometry.ts`). On side panels New character keeps Characters' panel box and feet line exactly.
- **Short panels** (phone landscape, small phones, a phone keyboard open) show a compact receipt: one line (the blocker, or the recap values) and the button.
- **Short landscape** keeps a 300 px side panel on every screen.
- **The hero rule** is restated: nothing a user picks moves the hero. The window size, and in the Studio the panel toggle and side, still do, exactly as today.

### What the critiques changed

Both critics got the mockup and the owner's three problems, not the lead's reasoning. The experience critic scored discovery 3 of 5, the shared shell 4 of 5 and the use of research 3 of 5 on the first build. Taken from them and now in the mockup:

- The taller creation sheet and the compact receipt above (the main failure of the first build).
- A shorter page: Body's Kind and Proportions are chips, not large tiles (Body is 355 px tall at 1440x900; the first build's whole page was 2,236 px), and the empty tail after Advanced is gone.
- The index is ordinary links: pressing one moves focus into its section, so a keyboard user can reach Body. Before, Tab jumped back to the description.
- After paying, one rule: you land where the result will live. Move and paid State used to stay on a progress panel while Item returned to the Studio.
- The recap never clips a value, keeps its warning words on phones, adds "Facings edited" when the drawn or mirrored facings differ from the preset, and the note names a non-default model because it changes the price.
- Ctrl or Cmd+Enter pays only from the description field. It used to fire from the Name field too.
- The three values are also a quiet caption under the nameplate on desktop, as in round 1.

Not taken, with the reason:

- **Collapse Body into a closed row** (experience critique). The owner named Body as a section people should not miss. It was made short instead of hidden.
- **Give the index its own look, unlike the Studio's tabs** (experience critique), because it scrolls where the Studio's tabs switch. Kept as one look: the panel should read as one panel on every screen, the underline that follows the scroll shows the difference at once, and a misreading costs nothing because every section is still on the page and the recap guards the permanent choices. Recorded as a dissent.
- **A draggable sheet with two heights** (experience critique). The architecture critique pointed out that a creation panel cannot close, so a handle there is a false affordance. One fixed taller height is simpler.
- **Returning New character to the Characters list while it draws.** Its result lives on the stage it was made on, so it stays there with its progress.

### Components and build order

The shared shell changes the round 1 plan in one way: there is no separate creation shell. Creation becomes a third kind of screen inside `Experience.svelte`, placed by `geometry.ts`. The [architecture critique](critique-round-2-architecture.md) checked this against the code and corrected the plan in four places, folded in below: the creation variant must live inside `layout()` (toasts and the offline banner read it on their own); New character has no Studio panel or world stage to reuse, because the Characters screen has neither, so it is its own host and comes last; the source bar is a sibling of the playback bar that reuses its facing group, not a variant; and creation's frozen frames must not write the Studio's own playback state.

| Component | Job | Change from round 1 |
| --- | --- | --- |
| `Experience.svelte` creation screen | A third `Screen` value. Renders a creation flow in place of the toolbar center, the panel content and the playback bar, with its own history level and guarded exit. Dialogs (Connect, Settings, Activity) open over it and return to it intact. | Replaces `CreationScreen`. No new shell, top bar or sheet. |
| `geometry.ts` | A creation branch inside `layout()`: the Studio's rail unchanged, the taller sheet, the panel-only fallback on very short windows, the hero fit above the sheet. | Replaces `CreationStage`'s own placement. Unit-tested there. |
| `CreationPanel` | The stacked page: sections with sticky headers and values, the closed Advanced row, scroll position per flow. | Replaces `FacetPanel`. |
| `SectionIndex` | The tab row as navigation with scroll-spy and changed dots. Shares the panel tab styles from Bronze. | Replaces `FacetTabs`. |
| `PaidAction` | Recap line, note line and the primary button with its estimate. | Gains the recap (`RecapLine`). |
| `SubjectCanvas`, `FacingMarkers`, `SlotMarker` | Stage overlays drawn by WorldStage on the existing stage. | Unchanged. |
| `SourceBar` | A sibling of the playback bar in the same slot, reusing its facing group, for a frozen source frame (New move, New state). It reads and writes a presentation override, never the Studio's playback state. | New. |
| `Nameplate` | Displays the new character's name where Characters shows a name. | Display only; the input is a panel field. |
| `DescribeField`, `ChoiceTiles`, `CreationProgress`, `CreationResult` | As round 1. | Unchanged. |

Each flow's logic moves out of its old host in the step that builds its creation screen, and the old sheet or form is deleted in that same step. New styling (section headers, recap line, tiles) belongs in `@shilo/bronze-ui` before the app uses it.

Build order, each step shipping alone:

1. **Done 2026-12-10 (Bronze 0.3.17 and 0.3.18).** Release the new recipes in `@shilo/bronze-ui` (recap value button, changed dot on a tab, disclosure row with a summary, priced tile, stepper, frame strip, description field with an inner footer, selection on `aria-checked`) and update the dependency.
2. **Done 2026-12-10.** The creation screen, shipped with New state (the smallest flow, free by default): the creation branch inside `layout()` with unit tests, `CreationPanel`, `SectionIndex`, `PaidAction`, the source bar with a presentation override for frozen frames, and New state's draft in `formDrafts`, kept silently for the session.
3. **Done 2026-12-10.** New item, with slot brackets from rig keypoints; making returns to the Wardrobe.
4. **Done 2026-12-10.** New move; its progress detail and repair reviews stay dialogs at first.
5. **Done 2026-12-11.** New character on the Characters host: the silhouette and facings on the selection world, the creation panel in the list's box, and removal of today's creator return machinery. Reviewed before and after by GPT Sol 6.2 and DeepSeek 4.1 Flash. Decided on review: defaults stay the saved creation settings (not the newest character's); "Match {character}" is not built because body size is not stored for reference or imported characters; no derived name in the Name placeholder (unnamed characters save as "Character"); Ready keeps today's explicit delete path rather than a quiet Discard; the silhouette uses Characters' finished-character height rule so unborn and finished stand alike; Escape in a creation text field steps out of the field and a second Escape leaves, because desktop now opens with the caret in Details.
6. **Done 2026-12-11.** Characters honors the panel side: the list, New character's panel, the stage, nameplate and camera mirror with the saved side on side-panel layouts (sheets ignore it), and the offline banner and the Characters load alert stay on the stage, clear of a left panel and of Preview's stage notices. Reviewed before and after by GPT Sol 6.2 and DeepSeek 4.1 Flash. Kept on review: the list keeps its DOM and keyboard order after the stage on either side, as the Studio's left dock does.

**Dropped on 2026-12-10, when the build started: the separate extraction step 0** that both critiques proposed (item quote, move pricing, exit guard, a shared paid action inside today's sheets, New state's draft, the frozen-frame override). Checked against the code, none of it has a second caller before its flow's own step. Item quoting in New item and in item drafts uses different quotes, not copied logic. The four footers share no behavior beyond a button: each has its own quoting, retry and recovery states. Nothing writes the Studio's playback state from a creation sheet today. The exit guard already lives in `Sheet.svelte`, and creation screens will not prompt (decision 4). Extracting ahead of time would move code twice, against the repo's rule to extract shared code only when a second caller needs it.

Steps 2 to 6 each edit `Experience.svelte`, `layout.css` or `geometry.ts`, so each needs the full end-to-end suite. The critique lists the specs each step rewrites and 17 hard constraints for the build.

### Decisions

Decided by the owner on 2026-12-10:

1. **Round 2's direction is approved:** the shared shell, stacked sections with an index instead of tabs, and the recap above the paid action.
2. **On phones, creation opens the sheet taller than the Studio's** (same sheet, same place; 523 px against 380 px at 390x844).
3. **Characters honors the saved panel side** (left or right), so "same side everywhere" includes it. It is the last build step.
4. **Leaving a creation screen keeps the draft silently, for this session.** No "Discard changes?" prompt; reopening that creation screen restores the input. (The owner left this to the lead's recommendation. Reasons: nothing typed is lost, so the prompt guards nothing; three flows already park drafts in `formDrafts`, and New state joins them in build step 2; keeping drafts across reloads would add stored data for little gain and can come later.)
5. **Build order: New state first**, New character last, as in the build order above.

Still open, not blocking the build:

6. **Examples in motion** (carried): playing a move template on the demo character, labeled as an example, would let people see Jump versus Cast before paying. It needs new bundled demo animations, which cost generations to make.

### Build result

Shipped in `app/src/studio/creation/` (`CreationPanel`, `SectionIndex`, `PaidAction`, `SourceBar`, `SourceFrames`, `NewState`, `NewItem`, `NewMove`, `NewCharacter`, `UnbornStage`) with the creation branch of `layout()` in `experience/geometry.ts`. Deleted: `CharacterForm`, `CreateSheet`, `SizePreview`, `NewItemSheet`, `StateCaptureSheet`, `SourcePreview`, `sheetPage.ts`, MoveSheet's form and the creator return machinery. Every step was planned and reviewed by GPT Sol 6.2 and DeepSeek 4.1 Flash (steps 5 and 6; steps 2 to 4 by one model) and built by Opus 5.5; captures per step are in `build/step-N/` (not committed).

#### Whole-branch review

- Keep the character on the stage while the sidebar changes roles. MetaHuman puts category tools beside the character viewport. Godot's Inspector changes with the selected object while the editor stays in place. PixelDoll shares the geometry and index styling across creation and Studio, with linked sections and the current section announced. [MetaHuman Creator](https://dev.epicgames.com/documentation/metahuman/navigating-metahuman-creator-in-unreal-engine), [Godot Inspector](https://docs.godotengine.org/en/stable/tutorials/editor/inspector_dock.html)
- Preview facts the user can verify before spending. New character shows a measured frame guide in setup. New item clears the selected slot. New state shows the body that will be saved. The move and state frame strips follow the selected frame, and the source toolbar offers the facings available in that frame. [Aseprite timeline](https://aseprite.org/docs/timeline/), [Larian character creation](https://baldursgate3.game/news/community-update-21-forging-your-legacy_77)
- Keep the price, selected non-default model, and move frame warning near the paid action. An approval waiting on a connection or another tab checks the input again before it runs. New move keeps the draft until its queue entry is saved. Back restores the invoking play view, and a character switch closes the form tied to the previous character.
- The compact reference field leaves room for the full Directions group and the Camera heading when New character opens at 1440×900. The Game view index link brings the remaining camera controls and body size into view.
- Short windows and simulated keyboards keep the field and receipt in the visible viewport. Side panels extend the existing Bronze reading gradient across the rail. Cloud Sync reminders wait for the player to return to browsing. The Ready stage was checked using a locally saved fixture.

The mannequin retains its stage height as body size changes so the user can compare pixel density on a stable subject. Batch variants have their own priced New looks flow. The demo's item slot brackets depend on rig keypoints. Reference and imported characters can omit the body-size information needed for Match character. Motion examples remain decision 6. Real phone keyboards, Safari, Firefox and screen-reader output require device or assistive technology verification.

### Known gaps

The rest of this section records the round 2 mockup, before the build.

**Verified** (Chromium through the repo's Playwright, 92 captures from `round-2-jobs.mjs`, no page errors, no horizontal overflow):

- The panel box is identical on every screen at each side-panel size: 475 px at 1440x900 (27 captures), 422 px at 1280x800, 320 px at 1024x768, 300 px at 844x390, and mirrored at 24 px from the left edge with `side=left`.
- On side-panel sizes the hero's box is identical between Preview and New item, New move and New state, and between Characters and New character, in every state.
- On sheets the Studio keeps 380 / 461 / 211 px (390x844, 768x1024, 320x568) and creation opens 523 / 635 / 316 px; the hero keeps Preview's scale there (192 / 256 / 128 px) and stands higher, the same box in all four flows.
- Working room between the index and the receipt for New character: 636 px at 1440x900, 443 at 768x1024, 307 at 390x844, 190 at 844x390, 172 at 320x568. The first build had 164, 137 and 96 at the last three.
- Keyboard: a section link moves focus into its section; a recap value scrolls its group fully into view and focuses it; a blocked action focuses the field that blocks; Ctrl+Enter pays only from the description.
- With every label 40 percent longer (architecture critique, first build): tiles wrap, the action button fits, the index survives down to 300 px. The recap clipped a value then; it wraps now.

**Not verified:**

- Real phones and tablets, touch, and a phone keyboard. Keyboard-open sizes were simulated as short windows (390x500, 320x256).
- A screen reader. Roles and names were checked in the page, not heard.
- Firefox and Safari.
- The research documents mark some claims as from memory or unverified; they are flagged in place.

**Not mocked:**

- Failures and recovery, Connect opening over a creation screen, the import pages, move repair reviews.
- The motion between screens: the sheet growing from the Studio's height to creation's on phones, and the panel content change.
- Real estimates, times and progress (illustrative numbers and timers), and slot brackets from rig keypoints (fixed boxes here).
- The Studio's Colors and Outfits tabs (placeholders) and the Top-down and Side-scroller scenes (sketches). The Studio screens exist to show the shared shell, not to propose changes.

**Known open points:**

- The stage bar is narrower in creation than in Preview (fewer controls), so it shrinks around its center on entry while the hero holds still.
- Creation sheets hide the stage bar, so on phones New move and New state choose the source frame from the panel's frame strip only.
- Light theme on side panels: muted text measured 4.6 to 4.9:1 on the first build, just above the 4.5:1 floor. It needs a measured margin from a Bronze reading surface, not a local fix.
- Bronze styles a selected tile through `aria-pressed`; radio tiles need the same look on `aria-checked`. The mockup copies the style locally; the build must not.
- Whether the app should set `interactive-widget=resizes-content` (so a phone keyboard resizes the layout) is an app-wide choice the build must make first; the mockup assumes it.
- At 844x390 with long labels the index drops to about 11 px type.
- This folder is about 230 MB, mostly captures. Decide what to keep before any commit.

---

# Round 1 record

2026-12-09. Research, audits, three mockup directions, two critiques and one converged design. Superseded by round 2 above where they differ; the audits, round 1 research and both critiques still stand.

## Why

Characters and Customize play like a game: a world, a hero, controls around it. Making something does not. New character is a four-column form with about 44 controls and a grey size guide for a subject. New item, New move and New state are dialogs that cover the character they are for; on phones the character disappears. The four flows use four hosts, four action verbs and four places for a name. See the [visual audit](audit-visual.md) (50 captures in `current/`) and the [code audit](audit-current-flows.md).

## See the mockups

```
node docs/design/2026-12-09-creation-redesign/serve.mjs
```

Then open http://127.0.0.1:5291/. The gallery links the final design and the three directions, each for all four flows. Resize the window for tablet and phone. The server only reads files; it serves the repository root so the mockups can use the app's real world plates, Bronze tokens and demo sprites.

- **Final design:** `mockups/final.html` ([spec](mockups/FINAL-SPEC.md), [build notes](mockups/final.md))
- Direction A, command bar: `mockups/direction-a.html` ([notes](mockups/direction-a.md))
- Direction B, guided path: `mockups/direction-b.html` ([notes](mockups/direction-b.md))
- Direction C, atelier rail: `mockups/direction-c.html` ([notes](mockups/direction-c.md))
- Captures of everything: `mockups/shots/`

## The design in one paragraph

Creation is a mode of the world the user is already standing in, not a form laid over it. The hero stays where Characters and Customize put it and never moves or rescales while choosing. Beside it, where Customize keeps Wardrobe (a bottom sheet on phones), a panel holds one thing at a time: first the one thing to do, then, behind at most four tabs, the choices that already have good defaults. Choices are tiles, swatches and steppers, and they answer on the stage: facings appear on the floor, the silhouette grows to true scale, brackets mark the slot on the body. The nameplate under the hero's feet names what is being made and summarizes the choices that are hard to change. One pinned action names the result and its price ("Make head item · ~3 gens"). After it, the same screen shows the work arriving and lets the user leave.

| Flow | Hero | First thing to do | Behind tabs | Action |
| --- | --- | --- | --- | --- |
| New character | A silhouette at true size, or the reference image | Describe | Body, Game view, Advanced | Create character · ~N gens |
| New item | The dressed character, front and back, slot marked | Describe | Slot, Looks, Advanced | Make head item · ~N gens |
| New move | The dressed character in the start pose | Pick a move tile (one is preselected) | Start from, Timing, Advanced | Generate Idle · ~N gens |
| New state | The dressed character frozen on the source frame | Pick the pose; keep it (free) or edit it (paid) | Change, Advanced (when editing) | Create state, or Generate state · ~N gens |

## How it was decided

1. **Research.** [MMO and RPG character creators](research-mmo-creators.md) (15 games, 15 recurring patterns, what does not transfer) and [crafting, avatar and generative creation UX](research-crafting-and-generative.md).
2. **Audits.** What each flow contains today, control by control, and what it looks like at five sizes.
3. **Three directions** on one shared kit and one [brief](mockups/BRIEF.md), each pushed to its best version by a different designer.
4. **Two critiques.** [Experience](critique-experience.md): hands-on scenarios, scores, bugs. [Architecture](critique-architecture.md): buildability, accessibility, localization, components and migration.
5. **Convergence.** C's composition, B's content and wording, A's restraint.

What each direction contributed, and why it did not win alone:

| Direction | Kept | Why not as is |
| --- | --- | --- |
| A, command bar | The nameplate summary line; the name derived from the description; true-scale size comparison; the emptiest, most game-like resting screen | The hero jumps and shrinks when a picker opens; the chip row overflows in English and hides Advanced in translation; move templates hide in a dropdown |
| B, guided path | Move templates as tiles with the motion in words; free and paid as two named tiles; actions that name the result; one progress slot per chosen direction | The bottom tray reads as a form band; the step track crowds the top bar; the action can end up off screen |
| C, atelier rail | The Customize composition (entering creation changes the panel, not the place); front and back figures; slot brackets; labeled facings on the floor | A six-entry rail with 11 px labels breaks first in translation; New character's silhouette was small under an empty sky; 12 to 13 controls at first paint |

Decisions the converged design makes:

- **A panel, not a bare stage.** A's empty world is the prettiest screenshot, but it only stays empty until the first choice, and then the hero has to move. A steady hero and a panel that matches Customize won.
- **Tabs, not a rail, steps or chips.** At most four underline tabs, the pattern Customize's panel already uses and already survives translation with five. Values live on the nameplate and in each tab's header, not in a narrow cell.
- **No wizard.** Every choice has a default, so nothing forces an order; the first tab is the task and the rest are optional.
- **Size joins Game view.** Directions, camera and size are the three choices that are expensive to change later, so they sit together under one notice and repeat on the nameplate.
- **The reference image belongs to Describe.** It is an input to the description, not a category.
- **New looks folds into New item** as the Looks tab, replacing a second, duplicate item form.
- **Honest stage.** Before paying, the stage shows only what is true and free. A template move is not played on the character, because PixelLab's templates have no local motion data.

## Components

From the [architecture critique](critique-architecture.md#5-recommended-component-architecture), adjusted for the converged design. Flow logic moves out of the four hosts into controllers; the shell and its parts are presentation only.

| Component | Job |
| --- | --- |
| `CreationScreen` | The full-screen shell: top bar, stage, panel or sheet, exit handling, focus |
| `CreationStage` | Places the subject and its overlays from `geometry.ts` |
| `SubjectCanvas` | The silhouette or reference image when no character exists yet |
| `FacingMarkers`, `SlotMarker` | Stage overlays: facings on the floor, the slot bracket from rig keypoints |
| `Nameplate` | The name under the feet (editable where the flow needs it) and the summary line |
| `FacetTabs`, `FacetPanel` | The tab row with changed markers, and the open tab's container |
| `DescribeField` | `PromptField` plus ideas plus the reference trigger |
| `ChoiceTiles` | One radio group of tiles with art, label and hint |
| `PaidAction` | The note and the primary button with its estimate |
| `CreationProgress`, `CreationResult` | The work arriving, then keep or retry |

Each flow provides a typed `CreationFlow` (title, subject, overlays, name, primary, facets, action, draft). Existing pieces are reused inside it: `PromptField`, `PromptSuggestions`, `ReferenceField`, `ModelPicker`, `PlaybackPicker`, `DirectionCompass`, `DirectionPresets`, `TierNotice`, `PaidReview`, `ApiPeek`. Later flows (Generate items, Make copy with new look, Set up character) become new flow definitions on the same shell.

Two structural changes sit under any version of this design:

- **Creation leaves the dialog slot.** Today each flow is a dialog in `ui.sheet`, so opening Connect, Settings or Activity unmounts it and special code rebuilds it. Creation becomes its own screen in `Experience.svelte`; dialogs open over it and return to it intact.
- **Logic leaves the hosts.** `MoveSheet.svelte` (3,652 lines) is four screens and a pricing engine in one file; the item price logic exists twice. Both are split before any layout changes.

## Suggested build order

Each step ships alone. From the architecture critique, section 6.

0. Extract logic with no visible change (item quote, move pricing, exit guard, the paid action).
1. The shell, shipped with New state (the smallest flow).
2. New item, with the slot marker and Looks.
3. New character, with the silhouette, facings and progress on the stage.
4. New move. Its progress and repair reviews stay dialogs at first.
5. Other generating flows.

New character can go first instead, since it is the most visible; that puts the largest test rewrite in the first release.

## Open decisions for the owner

1. **Approve the direction**, or name what to change, before any app code is written.
2. **Leaving a creation screen:** keep today's "Discard changes?" prompt, or keep the draft silently and restore it on return (and if so, for this session only or across reloads).
3. **Build order:** New state first (safest) or New character first (most visible).
4. **Examples in motion:** playing a move template on the demo character, labeled as an example, would let people see Jump versus Cast before paying. It needs new bundled demo animations, which cost generations to make.

Kept without asking: Ctrl or Cmd+Enter still presses the action from the description (the owner asked for it on New item earlier); plain Enter never pays.

## Known gaps

- Estimates in the mockups are illustrative. The real prices come from the pricing code, and New item's arrives asynchronously.
- Slot brackets in the mockups are fixed boxes. In the app they must come from the character's stored rig keypoints.
- New tab, tile and nameplate styling belongs in `@shilo/bronze-ui` before the app uses it.
- The unborn character is a flat silhouette of the base body. It is honest (nothing exists yet) but plain; a shaded mannequin is worth trying during the build.
- The floor ring does not reshape with the chosen camera, and a 128 px body can reach into the top bar's empty middle on the smallest stages.
- Not mocked: the failure and recovery screens, Connect PixelLab over a creation screen, the import pages, and typing with a phone keyboard open.
- The mockups were checked in Chromium through the T3 Code browser only; no real phone or tablet.
