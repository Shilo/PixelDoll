# Creation redesign: experience critique of directions A, B and C

Round 1 critique, 2026-12-09. Independent reviewer; I built none of the directions.

## How I tested

- Live mockups at `http://127.0.0.1:5291/docs/design/2026-12-09-creation-redesign/mockups/direction-{a,b,c}.html` in the T3 Code preview, with clicks, typing and DOM checks (tab order, autofocus, overflow, scroll containers, font sizes).
- Viewports: A at 1440x900 and 390x844 live; B at 1280x800 and 390x844 live; C at 1280x800 live. Partway through, the preview stopped resizing and then stopped producing screenshots ("The desktop did not draw the page at the new size"). For 844x390, 768x1024 and C at 390x844 I used the designers' own captures in `mockups/shots/` and confirmed behavior in the DOM. Every claim below names its source.
- I also ran a label-growth test: I appended 6 or 7 characters to the rail and track labels inside offscreen iframes and measured overflow.
- Not tested: real light theme interaction (I only looked at light captures), screen readers, touch gestures, reduced motion at runtime (I only checked the code: the kit and all three handle it).

## 1. Scores and verdict

1 is poor and 5 is excellent. Each cell gives the score and the evidence behind it.

| Criterion | A. Command bar | B. Guided path | C. Atelier rail |
| --- | --- | --- | --- |
| Immersion and game feel | **4**. The world fills the screen and one slim bar docks under the hero, but the bar reads as a search box with filters, not a creator. | **4**. The named step track with values (Look, Body, Game view) is the most "character creator" moment of the three, but under it sits a heading and a 900 px textarea that read as a form. | **3**. It is literally Customize with a different panel. That makes it competent, not a creator: on New character a small silhouette stands bottom left under a large empty sky. |
| Subject-first hierarchy | **4**. On desktop and in New item on phones the hero is the largest thing on screen (a-item-start-390x844). Opening any picker shoves the hero sideways and rescales it. | **3**. The hero sits in the top half of the stage and the silhouette is drawn at about 50% gray, so it recedes. The tray takes the bottom 35% at 1280x800. | **4**. Item, move and state show large front and back figures exactly like Customize. New character is the weak case: a roughly 190 px silhouette at bottom left (1280x800). |
| First five seconds | **4**. One line, one disabled button that says why, and "Ideas" beside the line. It is not autofocused (`activeElement` is BODY). | **4**. "Describe your character" is a plain instruction, but nothing is focused and "More options" comes before the textarea in tab order. | **4**. Only C autofocuses the description (character and item), and the idea chips are visible without opening anything. |
| Progressive discovery | **4**. Chips show their values ("Top-down 8", "64 px", "Advanced V3"). The Traits chip says "Traits" when empty, and Advanced is a roughly 1100 px scrolling popover. | **4**. Track tabs show their values. Body nests a second tab row (Kind, Build, Proportions, Skin, Base clothing) inside the step: two levels of tabs. | **5**. Every facet is one click away on the rail with its value under the label, and a changed value gets a marker ("Size: 128 px, changed"). |
| Speed for repeat use | **5**. A helmet takes a click in the field, typing and Make: 2 presses. A template move takes 1 press. | **4**. New item opens on the "What" step with the slot preset, so also 2 presses. Template tiles are 8 separate tab stops. | **4**. Autofocus makes a helmet 1 press plus typing. Move templates are 8 tab stops, and the rail sits after the panel content. |
| Cost and commitment clarity | **4**. Estimates sit on every action. Picker headers say "Costly to change later", but the closed chips don't flag which choices are costly. The verb "Make" names nothing. | **5**. State offers "Keep this pose: Free" and "Edit this pose: Paid" tiles. Looks tiles show "+1 gens, pick one". The actions read "Make head item" and "Generate Idle · ~4 gens", with "No items included". | **4**. The Game view notice says "hard to change later. Adding directions... costs gens." The item action is a bare "Make · ~3 gens". |
| One layout for four flows | **4**. The State free/paid switch inside the bar is elegant. The move template hides in a token at the start of the line, so the eight templates are invisible until you open it. | **5**. Each flow gets a fitting first question: templates as tiles with the template text spelled out, and the state Keep or Edit choice. | **4**. The rail adapts (6, 6, 4 and 3 entries) and holds every flow, but the character rail is crowded and Reference gets an entry of its own. |
| Phone portrait (390x844) | **3**. The hero is big at rest, but with a picker open it shrinks to about 50 px (live). The chip row scrolls, and "Advanced" is cut off at the right edge. | **3**. The sheet takes 57% of the height and half of it is empty (b-item-start-390x844). Camera segments wrap to two lines in English. "Go to Look" is 19 px tall. | **4**. Customize's own sheet with value tabs. All six tabs fill 390 px, and "Advanced" touches the edge (c-item-start-390x844). |
| Phone landscape (844x390) | **3**. The hero is about 60 px tall. "Advanced" is clipped and overlapped by the info icon (a-character-start-844x390). | **3**. The side panel works, but the nameplate is drawn over the floor ring (b-character-start-844x390). | **2**. The hero is about 70 px tall in a corner and the rail drops its values, which are the whole point of C (c-character-start-844x390). |
| Tablet (768x1024) | **4**. The action gets its own row and there is plenty of stage. | **3**. The screen title disappears to make room for the track (b-character-start-768x1024). | **4**. Sheet with a full-width tab row and large figures (c-item-start-768x1024). |
| Continuity with Characters and Customize | **3**. The centered hero and nameplate match Characters; nothing matches Customize's panel. | **2**. A new top track and a full-width bottom tray appear in neither screen. | **5**. Front and back figures, right panel and icon rail match benchmark-customize-1440x900 almost one to one. |
| Honesty of previews | **3**. Side-scroller 2 progress shows four arriving facings. Result shows the front at about twice the scale of the other facings. The Adventurer size comparison hides behind open pickers. | **4**. Standing frames fill labeled per-direction slots (S, SE, E ... SW). The silhouette never pretends. | **4**. Labeled compass marks on the floor (NW, N, NE ...), a true-scale size box, and a plain line saying templates play only after generation. |
| Robustness to longer labels | **2**. It already overflows in English at 1440x900 (bug 1). | **3**. With 7 more characters per label the track grows from 548 to 677 px and still fits at 1280, but the designer reports it truncating from 768 to 1100 px. | **2**. With 6 more characters, rail values ellipsize ("Top-down 8..." at 65 px) and labels wrap. |

**Ranked verdict**

1. **C, Atelier rail (49 points).** It is the right skeleton: continuity with Customize, every value visible, one place for every facet, and it works for all four flows. But it is the least immersive, and its New character stage is weak.
2. **B, Guided path (47 points).** It has the best content per flow (template tiles, the free versus paid state choice, cost per extra look, result-naming verbs). Its tray is a form band and its layout breaks at desktop height.
3. **A, Command bar (46 points).** It feels the most like a game at rest and is the fastest, but it hides the move templates, reflows the hero on every picker, and overflows in English.

The totals are close on purpose. No direction should ship as is. The final design should be C's shell with B's content and A's restraint.

## 2. Per direction: keep and fix

### A. Command bar

**Keep**

1. **The nameplate summary line** "64 px · 8 directions · Low top-down · Elf · Muscular". It shows the costly choices under the hero's feet at all times, so a user never has to open anything to know what they are committing to.
2. **The name derived from the description at send-off.** Surprise me wrote "A sleepy cat-eared archer with messy silver hair", and pressing Create renamed the nameplate "Sleepy cat-eared archer". That is the research's "name later" done right. B kept "Character".
3. **The true-scale size comparison.** In the Body size picker, choosing 128 px grows the silhouette beside the 64 px Adventurer copy, both at the same scale. It makes size felt, not read. Also keep the inline "Edit this pose (Paid)" switch on State, which turns into "Generate state · ~4 gens" in place, plus "Stop editing; make a free copy".

**Fix**

1. **Move templates hidden in a token.** `direction-a.html?flow=move` at 1440x900 shows only "Idle ▾" at the start of the line, so the eight templates and the fact that the character already has Walk and Cross punch are one click away. That is exactly the choice the user came to make.
2. **The hero is moved and rescaled whenever a picker opens.** `?flow=character` at 1440x900: open Ideas, Game view or Size and the hero jumps from x≈640 to x≈900. Open Advanced at 128 px and the silhouette shrinks. This is the "fighting camera" anti-pattern from the research. At 390x844 Traits drops the hero to about 50 px.
3. **The bar overflows with ordinary English values** (bug 1). A single bar cannot absorb four chips of variable width plus a two-line hint plus a 200 px button, let alone German.

### B. Guided path

**Keep**

1. **Move templates as tiles with the template text in words.** `?flow=move` shows Idle, Run, Jump, Slash, Hurt, Death and Cast, each with "Loops · 8 frames" or "Once · 6 frames", then "Template: Breathing gently in place, weight shifting slightly. Describe body motion only; weapons come from items." and "About 3 min · No items included". This is the most honest and most learnable move screen of the three.
2. **Free versus paid as two named tiles.** The State Change step offers "Keep this pose. Free. A copy of the frame you see." and "Edit this pose. Paid. Describe what to change." The Looks step labels each extra candidate "+1 gens, pick one". Cost becomes part of the choice, not a footnote.
3. **Verbs that name the result, and progress by direction.** "Make head item · ~3 gens" and "Generate Idle · ~4 gens" read better than A's and C's "Make". After Create, a slot per facing (S, SE, E, NE, N, NW, W, SW) fills with arriving standing frames, which says exactly what is being bought. Also keep New item opening on step 2 ("What") with the slot preset from the entry point.

**Fix**

1. **The paid action is pushed off screen** (bug 7): `?flow=character` at 1280x800, Game view, More options.
2. **The tray is a form band.** `?flow=character` at 1280x800: "Describe your character" heading, an 84 px tall textarea 900 px wide, a "0 / 2000" counter, and a dimmed silhouette above. That is the web form the owner rejected, moved to the bottom. The Body step then adds a second row of tabs.
3. **Phones waste the sheet and shrink the subject.** `?flow=item` at 390x844 (b-item-start-390x844): the sheet starts at y=364 and its lower half is empty. The hero is about 200 px when it could be 350.

### C. Atelier rail

**Keep**

1. **The rail with values and a changed marker.** "Size: 128 px, changed" (accessible name) is the cleanest progressive disclosure here. It is one roving tab stop, so keyboard users get through it in one press.
2. **Front and back figures with a labeled slot bracket.** `?flow=item` (c-item-start-1440x900) shows the dressed Adventurer front and back, with corner brackets and "Head" on the front head. It is the same composition as Customize, so making an item feels like an extension of dressing up.
3. **Labeled compass marks on the floor.** In the Game view facet (c-character-facet-1440x900), NW, N, NE, E, SE, S, SW and W are on the floor ring, solid for drawn and hollow for mirrored, next to a notice that "Directions and camera are hard to change later". It beats A's unlabeled dots. Also keep autofocus on the description.

**Fix**

1. **New character has no subject.** `?flow=character` at 1280x800: a small silhouette at bottom left (x≈410, about 190 px tall), a big empty sky, and a 340 px panel. For the one flow with no existing character, C has nothing to look at.
2. **Phone landscape loses the rail's values and the hero.** `?flow=character` at 844x390 (c-character-start-844x390): the rail shows icons and labels without values, and the hero is about 70 px. It is the opposite of subject first.
3. **The rail is the first thing to break in translation.** With 6 extra characters at 1440x900, every value ellipsizes inside 65 px. At 390x844, six tabs already fill the width in English (c-item-start-390x844). Reference and Size each spend a rail entry on something that is either an input (Reference) or a second commitment choice (Size).

## 3. Bugs and broken layouts

1. **A: the chip row overflows at 1440x900 in English.** Open `direction-a.html?flow=character`, open Traits, pick Elf, Muscular, Chibi and Tan, then open Advanced. The Traits chip becomes "Elf · Muscular +2" and pushes the Advanced chip under the clock icon of the hint. The chip reads "Advanc" and overlaps. The same clipping shows at first paint at 844x390 (a-character-start-844x390).
2. **A: progress shows facings that were not chosen.** In `?flow=character`, choose Game view: Side-scroller 2, set Size to 128 px, type a description and press Create. Four arriving figures appear (side, back, front, side) for a 2-direction character. They are 64 px figures next to a 128 px silhouette.
3. **A: the result mixes scales.** At `?flow=character&state=result`, the front-facing hero is drawn at about twice the scale of the three other facings beside it, which reads as a different character.
4. **A: the size comparison is hidden by its own picker.** In `?flow=character`, set Size to 128 px, then open Traits or Advanced: the "Adventurer copy · 64 px frame" figure sits behind the picker.
5. **A: the State nameplate collides with the bar.** At `?flow=state` 1440x900, press "Edit this pose". The nameplate line "From Walk, frame 4" (y 751 to 768) runs into the bar's top edge (y 767).
6. **A: a Game view tile label truncates in English.** Open the Game view picker at 1440x900: the tile reads "Side-scroller…".
7. **B: the paid action becomes unreachable.** Open `direction-b.html?flow=character` at 1280x800, go to Game view and press More options. The panel content runs to y≈861, the Create button to y 805 to 861 and the facing grid's bottom row past 800. `body` is `overflow: hidden` and nothing scrolls (no element with overflow auto or scroll), so neither can be reached.
8. **B: the nameplate is drawn over the floor ring** at 844x390 (b-character-start-844x390).
9. **B: the screen title disappears** at 768x1024 (b-character-start-768x1024); the designer acknowledges it.
10. **B: a target is too small.** The "Go to Look" link at 390x844 is 64x19 px, below the 44 px target.
11. **B: Camera segment labels wrap to two lines in English** ("Low top- / down") in the Game view step at 390x844.
12. **A and B: the description is not focused on open.** `document.activeElement` is BODY on character and item. The research says the prompt should be focused on open (keyboard and desktop).
13. **B and C: each template tile is its own tab stop.** The eight templates (plus Describe) are separate stops (`?flow=move`), even though B marks them as a radiogroup. B also puts "More options" before the description in tab order.
14. **C: values are dropped in landscape** at 844x390 (c-character-start-844x390): rail entries show no values.
15. **C: the phone tab row is full in English.** At 390x844 (c-item-start-390x844), six tabs fill the row and "Advanced" touches the right edge.
16. **Across mockups: the estimates disagree.** New item is "~8 gens" in A and "~3 gens" in B and C. The Pro model is "~10 gens" in A and "~6 gens" in B. The estimates are illustrative, but the final design must take them from `PLAN_JOB_LIMITS` and the pricing sources, not from a mockup.

## 4. Recommended final design: "Atelier stage"

One shell: the Customize composition (stage on the left, panel and rail on the right on desktop; stage on top and sheet below on phones). Each flow configures the same five components: **Stage**, **Nameplate**, **Rail** (four entries at most), **Panel** (one facet open) and **Action footer**. C supplies the skeleton, B the content of each facet and the wording, and A the restraint and the nameplate summary.

### Shared rules

- **Stage.** It reuses Customize's actor placement: the front figure on the floor ring, plus the back figure for item, move and state. Integer scale only, and the scale never changes when a facet opens. That fixes A's jumping hero. New character centers its single silhouette in the stage area (not bottom left as in C) at the largest integer scale that fits.
- **Nameplate** under the front figure: the name (Georgia; click to rename, free) and one summary line of the hard-to-change values ("64 px · 8 directions · Low top-down", from A). For item, move and state the line names the target ("Head · for Adventurer").
- **Rail.** At most four entries, each with an icon, a label, its current value and a changed marker (C). One roving tab stop. The first entry is always the primary input. The last is Advanced, and its value is the model.
- **Panel.** One facet at a time, made of tiles, swatches, segments and steppers. It scrolls inside itself; the footer never scrolls (fixes bug 7).
- **Action footer**, pinned: a one-line note (blocker, time, "No items included", or "Free. Nothing is sent to PixelLab.") and one primary button that names the result with its estimate ("Make head item · ~3 gens"; B's wording). Enter never pays; Ctrl or Cmd+Enter does, with a visible hint. Connect carries the target and estimate through.
- **Facets never move the hero.** They draw on the floor or around the figures: compass marks (C), a true-scale size box and a 64 px reference figure beside the hero while Game view is open (A), the slot bracket (C), a frame strip for Timing (C).

### First paint per flow (desktop 1440x900)

Counts are visible interactive controls besides the top bar, with tab stops in brackets.

- **New character: 9 visible [7 stops].** Name; description (autofocused, placeholder "A freckled elf with a kind face"); "Add image" (reference; drop and paste also work anywhere); ideas row with Friendly, Scarred and Surprise me [1 roving stop]; rail with Describe, Body, Game view and Advanced [1 stop]; Create character · ~2 gens. Below the ideas row, a "Start from" strip of up to three finished characters (the demo and your library), which copies their setup. It counts as one roving stop and appears only when you own a character. With it the count is 10 visible [8 stops]. I accept going over the brief's seven for this; see trade-off 3.
- **New item: 7 visible [6 stops].** Description (autofocused, ideas depend on the slot); Add image; ideas row (3) [1 stop]; rail with Describe, Slot, Looks and Advanced [1 stop]; Make head item · ~3 gens. Clicking a body region on the front figure also picks the slot (B), with the Slot facet as the list fallback.
- **New move: 12 visible [5 stops].** Rail with Move, Start from, Timing and Advanced [1 stop]; the Move facet opens with 8 template tiles plus Describe [1 roving stop] and the template text in words under them (B); "Generate Idle · ~4 gens". The tiles are visible because picking one is the task; they form a single roving group, so they cost one stop.
- **New state: 6 visible [5 stops].** Name; the Pose facet with source move tiles (Standing, Walk, Cross punch; 1 roving stop) and a frame stepper; rail with Pose, Change and Advanced [1 stop], where Advanced appears only after Edit; "Create state" with "Free. Nothing is sent to PixelLab." The Change facet holds B's two tiles: Keep this pose (Free) and Edit this pose (Paid). Edit reveals Instructions, pose ideas and Add image, and the action becomes "Generate state · ~2 gens".

### Where the secondary choices live

- **Character.** Body holds Kind, Build, Proportions, Skin and Base clothing as stacked tile rows in one scrolling panel, not B's nested tabs; its value reads "Elf · Muscular +2". Game view holds the direction presets, Camera and Size together under one "Hard to change later" notice, because these three are the commitment, and the summary line repeats them. Advanced holds model cards with prices, Frame, the per-facing compass, Facing angle, Outline, Detail, Seed, Exact prompt with Copy and Enhance, and Copy a setup.
- **Item.** Slot uses body-region tiles plus custom slots. Looks combines the count tiles ("1 look, make it now", "2 looks, +1 gens, pick one") with the 12 color swatches. Advanced holds Fit method, model, name and plan summary, and Import items.
- **Move.** Start from offers move tiles and a frame scrubber; the stage freezes on that frame. Timing has a Loop switch and a frame stepper; the stage shows a strip of frames. Advanced holds the model, More templates, end frames and Import.
- **State.** Advanced holds the model and appears only when editing.

### Phones and tablets

- **Portrait (390x844, and 768x1024).** Customize's sheet with three heights. **Peek** shows the tab row (4 entries with values) and the action, about 150 px, and the stage gets the rest. **Half** is at most 50% of the height. **Full** is used only for Advanced. Each flow opens at Half on its first entry. The hero keeps one integer scale between Peek and Half (never A's 50 px), and the back figure hides on phones. Four tabs at about 90 px each survive labels 40% longer. Description at 16 px. The action spans the full width at the bottom.
- **Landscape (844x390).** The panel is on the right at 45% of the width, and the rail sits inside the panel edge as icons **with values** under them; drop the labels, not the values (fixes C). The hero takes the left 55% at a minimum of 2x.

### Progress and result

- **Character.** The panel becomes the progress panel: Draw and Save steps, one slot per **chosen** facing filling with standing frames (B, fixing A's bug 2), "About 2 min. Keeps running if you leave; Characters shows its progress.", and Back to Characters. On the stage, arriving facings stand around the floor ring at the hero's scale (fixes A's bug 3). The result plays every facing animated at the same scale, lists quality notes as plain lines, and offers Open character (primary) and Discard. On failure the panel says what was bought, then offers Edit setup and "Generate again · ~N gens", never automatic.
- **Item.** It shows on stage what it will produce: the slot bracket gets a progress ring, the panel turns into the Wardrobe slot with the generating tile (C), "Make another" stays one press away, and the user is free at once.
- **Move and state.** The same progress panel; the Moves or States list shows status. A free state saves at once and confirms on the nameplate.

### Trade-offs I am making

1. **A panel is always on screen on desktop.** I give up A's empty-world purity for continuity with Customize ("entering creation changes the panel, not the place") and for values you can see without opening anything. Owner risk: it looks like Customize. Mitigation: the stage composition and nameplate summary carry the creator feel, and the panel shows one facet at a time.
2. **No numbered steps.** I give up B's ceremony; free navigation and visible values deliver most of the "guided" feeling without a wizard. B's track values become the rail values.
3. **New character goes past seven controls** when the "Start from" strip shows. I keep it because starting from a finished preset is the strongest pattern in the research. It appears only when the user has characters, so first-time users see 9.
4. **Size merges into Game view and Reference leaves the rail.** Size is one click further away, but every expensive choice sits in one place. Reference is an input to the description, so it sits beside it as "Add image" and as a pinned thumbnail on the stage.
5. **Move templates are visible at first paint**, which goes past the count, because choosing one is the task (A's token hid it).

## 5. What all three missed

- **A finished preset as the starting point.** All three bury "start from a character" (A in Ideas, B in Ideas as "Copy a character's setup", C in Advanced as "Copy a setup"). The research's strongest pattern is to start on a finished preset. For a returning developer, "Repeat last setup" on their own most recent character is the fastest path, and none offer it.
- **Randomize with locks.** Each Surprise me only rewrites the description. None let the user lock Body, Game view or Size and reroll the rest, which ESO's research shows is cheap and useful when it is local and free.
- **Showing choices in motion.** The brief allows an example on the demo character labeled as an example. None plays a template on the Adventurer labeled "Example on Adventurer", so Jump versus Cast is still read, not seen. C even writes that "nothing here plays it in advance". The research's Lost Ark and Diablo IV lesson goes unused.
- **Reducing fear of committing.** Only A (picker headers) and C (one notice) say what is hard to change, and none says *what it would cost* to change later (for example "Adding 4 directions later: ~2 gens"). None shows the account balance near the action. None mocks the failure state, the Connect step that carries target and cost, or draft restore after leaving. For items, none uses the pipeline's natural cheap-before-expensive gate: review the dressed look on one frame before paying to pose it on every move.
- **First-time and returning variants.** None distinguishes them (WoW's new-player view). A first-time user and a twentieth-item developer get the same screen, so the shell has to compromise for both.
- **Atmosphere.** The research warns that a minimal stage can feel empty (WoW's PC Gamer criticism). All three use the same obsidian plate with no sense of place per flow, and none uses the "send-off" beat: a short, reduced-motion-safe transition as the job leaves, instead of the panel just swapping.
- **Translation.** All three were built at English widths, and each breaks first at its signature element: A's chip row, B's track and C's rail.

## Housekeeping

- An earlier `window.open` probe left four preview tabs open (direction-c, flows character, item, move and state). I cannot close them because they have no agent owner. Please close them in the browser panel.
