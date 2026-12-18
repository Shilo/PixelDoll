# Mockup brief (round 1)

Read [the design brief](../design-brief.md) first, then skim both research reports and both audits beside it. The repo's `PRODUCT.md`, `DESIGN.md` and `docs/usability-principles.md` are binding. Use the Impeccable design skill (`impeccable`) with `PRODUCT.md` and `DESIGN.md` as context if it is available to you.

You build one direction as a working HTML mockup of all four flows. Three designers build three directions in parallel from this same brief, so that the owner compares arrangements, not content.

## The kit

`kit/kit.css` and `kit/kit.js` give every mockup the same real material: Bronze UI tokens and component recipes (copied from `@shilo/bronze-ui` 0.3.16), the app's world plates, and the bundled demo character drawn like the app's compositor. Open `kit/demo.html` and read both kit files before you start.

- `PD.actor(canvas, { items, move, dir, playing, frame, ghost, silhouette })` draws the demo character (64 px cells; moves `walk` and `cross-punch`; directions south, east, north, west). `PD.OUTFIT` is the dressed Adventurer, `PD.BARE` the base body. `ghost` items pulse (not made yet); `silhouette` fills the subject with one flat color (not born yet).
- `PD.mannequin(canvas, { body, frame })` is the app's Size guide silhouette. `PD.thumb(canvas, itemId)` is a tightly cropped item thumbnail.
- `PD.mockbar(flows, current)` adds the reviewer strip (flow and theme links; hidden with `?chrome=0`). `PD.params` holds the query string. `?theme=light` switches the theme.
- `.pd-world`, `.pd-ring`, `.pd-display`, `.pd-pixels` and every `.bu-*` Bronze recipe (`.bu-btn`, `.bu-action[data-variant]`, `.bu-tile`, `.bu-input`, `.bu-segmented`, `.bu-tabs`, `.bu-steps`, `.bu-notice`, `.bu-popover`, `.bu-floating`, `.bu-switch`, `.bu-swatch`, ...) are available. Read `kit/bronze-components.css` for exact names and states.
- Lucide icons: `<script src="https://unpkg.com/lucide@0.468.0/dist/umd/lucide.min.js"></script>`, `<i data-lucide="sword"></i>`, then `PD.icons()`.
- Do not edit the kit. If something is missing, add it in your own file and say so in your notes.

## Rules for every direction

- Full screen and immersive: the world is the screen. No dialog, window, card or sheet hosts the flow. On phones a panel may rise from the bottom the way Customize's panel does, but the hero stays visible above it.
- The hero is large and stands on the floor ring. Sprite pixels are never smoothed, lit, tinted or shadowed. Nothing decorative is added to the world.
- At first paint a flow shows at most about seven interactive controls besides the top bar. Count them and report the number.
- No native `<select>`, no label-over-input stacks, no grids of equal-weight fields, no bordered form boxes. Choices are visual tiles, swatches, segments and steppers. The description is the only free text besides a name.
- Every secondary choice shows its current value before it is opened and has a good default. Nothing must be opened to finish.
- Bronze only: one accent (selection, focus, links, the primary action), Georgia only for the screen title and names, Lucide line icons, Bronze radii and materials, no new colors, glows, glass or gradients beyond the kit's reading gradient.
- The paid action carries its estimate in real units ("Create character · ~2 gens"). Enter in the description never pays. A blocked action says why in a short note beside it.
- Honest previews only (see the design brief). A template move cannot be played on the user's character before paying; an example on the demo character must be labeled as an example.
- Keyboard order and visible focus must make sense; primary targets are 44 px; inputs are 16 px on phones.
- American English, sentence case, no em dashes. Reuse the app's existing labels from the code audit where they are good.

## Content to place (the same in every direction)

Rank is the lead designer's proposal from the audit; argue with it in your notes if your direction suggests better.

### New character (entered from Characters; there is no character yet)

- **Hero:** a neutral silhouette at true relative size on the floor ring, replaced by the reference image when one is attached. The chosen facings can be drawn on the floor around it.
- **Primary:** Describe the character (placeholder "A freckled elf with a kind face"). Required unless a reference image is attached.
- **Ideas (free):** look ideas (Friendly, Freckled, Determined, Elderly, Scarred, Glowing eyes), Surprise me, and starting from an existing character's setup.
- **Name:** optional, on the nameplate; blank becomes "Character"; renaming later is free.
- **Facet: Traits.** Kind (Human, Elf, Dwarf, Orc, Undead), Build (Slender, Broad, Muscular, Rounded), Proportions (Natural, Chibi), Skin (Deep brown, Brown, Tan, Light tan, Light, Pale), Base clothing (Underwear, Nothing worn). All optional ("Not set"); each writes a line into the prompt. This is the closest thing to an MMO race, body and skin picker: tiles and swatches.
- **Facet: Game view.** Directions preset (Top-down 8, Top-down 4, Diagonal 4, Side-scroller 2, Unique 8) and Camera (Low top-down, High top-down, Side). Default Top-down 8, Low top-down, or the saved default. Expensive to change later.
- **Facet: Size.** Body size 48, 64, 96, 128 px or a custom number (default 64). Expensive to change later.
- **Facet: Reference image (optional).** Add image, paste, or drop.
- **Advanced:** Frame (Auto, or 32 to 256 px), per-facing toggles and mirror toggles, Facing angle (side views), AI model (V3, Pro, Pro Flash, Standard, with prices), Outline, Detail, Seed, the exact prompt, Enhance (about 0.05 gens) and Copy.
- **Paid action:** "Create character · ~2 gens". Blocker note "Describe your character first".
- **After:** progress on the same screen (steps "Draw" and "Save", standing frames arriving, an estimated time, "keeps running" if you leave; Characters shows a pending row). Result: "Ready", every direction animated, quality notes, "Open character". Failure: what was bought, then Discard, Edit setup, "Generate again · ~N gens".

### New item (entered from a Wardrobe slot in Customize; the character is on stage)

- **Hero:** the current character wearing its outfit, with the target slot marked on the body.
- **Primary:** "What is it?" (600 characters). Ideas depend on the slot.
- **Facet: Slot** ("Where does it go?"), preset from the entry point: Head, Hair, Face, Body, Hands, Legs, Feet, Back, Main hand, Off hand, plus custom slots.
- **Facet: Looks.** How many candidate designs to preview (1 by default; more costs more). Today this is a separate "New looks" form; fold it in.
- **Facet: Reference image (optional).**
- **Facet: Color hint (optional).** Any, or one of 14 swatches.
- **Advanced:** Fit method (Direct edit, Skeleton fit), AI model (Automatic, Pro Flash, Pro, with prices), Name (derived from the description), plan summary. Import items is an alternative start.
- **Paid action:** "Make · ~N gens", with the note "About N min. You can keep working."
- **After:** the item becomes a generating tile in its Wardrobe slot with a progress ring and is reviewed later. The user is free immediately.
- **Demo character:** items cannot be made for the bundled demo; offer "Create your character" and "Copy the demo body".

### New move (entered from Moves in Customize)

- **Hero:** the current character in the start pose.
- **Primary:** pick a move template (Idle, Walk, Run, Jump, Slash, Hurt, Death, Cast; only the ones the character lacks) or describe the motion (900 characters). A template is preselected, so the default path is one press.
- **Facet: Start from.** A move or State and a frame of it (default Standing).
- **Facet: Loop** (on or off, default from the template) and **Frames** (a count, default from the model).
- **Advanced:** AI model (Skeleton V3 default, with prices), More templates, Start and end frames per direction, pipeline details. Import moves is an alternative start.
- **Paid action:** "Generate Walk · ~N gens", with the note "About N min · No items included".
- **After:** progress with steps on the same screen, can leave, the Moves list shows status, review before keeping.

### New state (entered from States in Customize)

- **Hero:** the character frozen on the source frame.
- **Primary:** the default is free: "Create state" copies this pose. The source is a move and a frame of it (picker and frame stepper).
- **Name:** required and unique, suggested ("walk-pose"), on the nameplate.
- **Secondary: Edit this pose** (paid). Turns on a description ("Instructions"), pose ideas (Sitting, Kneeling, Riding, ...), an optional reference image, and under Advanced the AI model (Pro, Pro Flash, Pixen, with prices).
- **Action:** "Create state" with the note "Free. Nothing is sent to PixelLab.", or "Generate state · ~N gens" when editing (today's button omits the estimate; fix that).
- **After:** a free copy is saved at once; a paid edit shows in States until reviewed.

## What to deliver

Your direction letter is `x` below.

1. `mockups/direction-x.html` (plus `direction-x.css` and `direction-x.js` if you want them): one responsive page, `?flow=character|item|move|state`, built on the kit. It must be interactive enough to judge: typing in the description enables the action, facets open and close and change their values, the stage reacts, and pressing the action shows the send-off. Show a result state for New character.
2. States, reachable by interaction and by `?state=`: `start` (first paint), `facet` (the most important secondary choice open), `ready` (valid, about to pay), `progress` (after confirming), and for New character `result`.
3. It must work at 1440x900, 768x1024, 390x844 and 844x390, in dark and light.
4. Check your own work in the T3 Code preview tools (the mockup server is already running: `http://127.0.0.1:5291/docs/design/2026-12-09-creation-redesign/mockups/direction-x.html`; open your own tab with `reuseExistingTab=false` and always pass your `tabId`; close it when done). Save screenshots with `?chrome=0` to `mockups/shots/x-<flow>-<state>-<width>x<height>-<theme>.png`: all four flows at `start` and `facet` at 1440x900 dark and 390x844 dark; character and item also at `ready` and `progress`; character `result`; plus character and item `start` at 844x390 and 768x1024, and one light capture per flow.
5. `mockups/direction-x.md`, at most 500 words: the idea in two sentences, the first-paint control count per flow, where each facet and Advanced live, what the stage does in response to choices, how it adapts on phones, which game it borrows what from, and its three weakest points stated honestly.

Run no builds, tests, npm or git commands and start no servers. Edit nothing outside `docs/design/2026-12-09-creation-redesign/mockups/` and touch no other direction's files. Do not start subagents.
