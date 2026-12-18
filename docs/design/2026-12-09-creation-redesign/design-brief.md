# Creation redesign: design brief

Round 1, 2026-12-09. Working brief for the team; the owner approves mockups before any app code changes.

## The problem

PixelDoll plays like a game until you make something. Characters and Customize are a world scene with the character as the hero. New character is a four-column form over that scene, and New item, New move and New state are dialogs full of inputs. The owner's words: it "feels like a website because it's just a form with many text inputs and buttons."

## The goal

Every flow that creates or generates content uses one full-screen creation stage that feels like the character creator of a great MMO RPG:

1. **Full screen and immersive.** No modal, window or sheet as the host. The world scene is the screen.
2. **Subject first.** The thing being made, or the character it is made for, is the hero: large, on the world floor, where Characters and Customize put it.
3. **Simplicity first.** One obvious thing to do at first paint. Strong defaults carry everything else.
4. **Progressive discovery.** Every other choice is one clear step away, shows its current value before it is opened, and never needs to be opened to finish.
5. **Modular.** One shell and a small set of reusable Svelte components that New character, New item, New move, New state and later flows configure.

## Evidence

- [MMO and RPG character creators](research-mmo-creators.md)
- [Crafting, avatar and generative creation UX](research-crafting-and-generative.md)
- [Current flows: code audit and field inventory](audit-current-flows.md)
- [Current flows: visual audit with screenshots](audit-visual.md)

What the research agrees on: the subject fills the screen and controls sit at the edges (WoW Shadowlands removed side art for this reason); nobody starts from a blank form (presets, examples, randomize); one category rail with one open panel; visual tiles instead of labeled lists; free movement between sections with nothing lost; a single clear confirm moment; and a cheap way to recover from a choice. What does not transfer: slider sculpting and per-tick live previews (the subject does not exist until a paid generation finishes), lighting toggles, lore wizards, hover-only previews, gacha-style reveals and fictional currencies.

## What PixelDoll must keep

- Every capability the current flows have (see the code audit). Nothing real is removed; it is re-ranked.
- Paid consent: the estimate sits on the paid action in real units ("~2 gens"), Enter in a text field never pays, nothing is resent automatically, and a Connect step carries the target and estimate through.
- Honest previews only. Before a generation, the stage may show what is true and free: the current character, the base body, a neutral silhouette at true relative size, the chosen facings, a slot marker, a reference image, a template's stored motion. It never fakes the result.
- Drafts persist; leaving and returning loses nothing. A long generation never traps the user on the screen.
- Bronze UI owns colors, materials, states, borders and radii. One bronze accent. Georgia only for screen titles and names. Lucide icons. No pixel fonts, no glows, no decorative gradients or glass, no props added to the world, and nothing lights, tints or smooths sprite pixels.
- Keyboard, touch and mouse; visible focus; 44 px primary targets; 16 px inputs on phones; reduced motion.
- Desktop, tablet and phone in both orientations, dark and light. Check 1440x900, 768x1024, 390x844 and 844x390.
- All copy is localized, so layouts must survive labels 30 to 40 percent longer than English.

## Shared anatomy

Every direction is built from the same parts, so the directions differ in arrangement and behavior, not vocabulary:

| Part | Job |
| --- | --- |
| Stage | The world scene with the hero subject on a floor ring, positioned and scaled like Characters and Customize. |
| Top bar | Back at the start, the flow's title, quiet tools at the end (API calls, audio, full screen, More). |
| Nameplate | The subject's name under its feet, the way Characters shows it. Editing a name happens here. |
| Primary input | The one thing to do first. Usually a description, sometimes a pick (a move template). |
| Ideas | Free starting points: example prompts, Surprise me, start from an existing character or item. |
| Facets | The secondary choices. Each is a named unit with a visible current value and one focused picker made of visual tiles. |
| Paid action | One primary button that names the result and carries the estimate. |
| Send-off and review | After confirming, the stage shows the work in progress, lets the user leave, and later presents the result on the stage to keep or retry. |

## Directions to mock up

Three arrangements of that anatomy, each covering all four flows:

- **A. Command bar.** The hero alone on the stage and one docked bar at the bottom center: the description line, the facets as compact value chips, the paid action. A chip opens a small anchored picker. The lightest possible screen; the bet is that a prompt plus defaults is all most people need.
- **B. Guided path.** A short, freely navigable step track in the tradition of Final Fantasy XIV and Lost Ark: one question per step, answered with large visual tiles in a tray, while the stage reacts. Three steps or fewer, every step prefilled, and the paid action reachable as soon as the creation is valid. The bet is that a little ceremony makes irreversible choices clear and the flow memorable.
- **C. Atelier rail.** The World of Warcraft and Black Desert arrangement: an icon rail of categories at one edge with one open panel beside it, sitting where Customize keeps its Wardrobe panel, so entering creation changes the panel, not the place. The bet is that continuity with Customize and one-click access to every facet beat minimalism.

Each direction must state its own weaknesses. After critique, the best parts are combined into one final design.
