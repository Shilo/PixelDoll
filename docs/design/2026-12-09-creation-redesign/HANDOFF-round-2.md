# Handoff: creation redesign, round 2

You are taking over round 2 of PixelDoll's creation-screen redesign. The owner (Shilo) reviewed the round 1 mockups and is not convinced. Your job is to research, review and challenge the whole layout again, then deliver revised mockups that answer the owner's feedback. Mockups and docs only: write no app code until the owner approves a design.

## Where the work is

- Worktree: `C:\Users\shilo\.t3\worktrees\PixelDoll\t3-c2670d46-c2277dd2da201bb3`, branch `t3/immersive-creation-redesign`. Work on this branch in this worktree. The round 1 session has stopped working here.
- Everything from round 1 is uncommitted in `docs/design/2026-12-09-creation-redesign/` (plus one index line in `docs/README.md`), so a different checkout will not have it. Do not commit or push unless the owner asks. The folder is about 104 MB, mostly PNG screenshots, so if a commit is requested, raise the size with the owner first.
- Board card: `PVTI_lAHOAAg2ds4Boo7NzhQGfc4` "Redesign creation flows as immersive, game-like screens", status Progress. The owner handed this card to you by passing you this file. Keep it in Progress and keep its last "Left:" line accurate (`node scripts/board.mjs` from `app/`, see AGENTS.md).
- AGENTS.md applies in full. The parts that bite here: Bronze UI owns shared appearance, use the Impeccable skill for design work (including delegates), no em dashes, American English, never print or screenshot a PixelLab token, no paid generations, manual browser checks go through the T3 Code preview tools, and close preview tabs you opened.
- An automated start of round 2 ran for two minutes on 2026-12-10 and was stopped. It wrote nothing; start fresh.

## Read first

1. `README.md` in this folder: the round 1 decision record, component plan, build order and open decisions.
2. `mockups/FINAL-SPEC.md` and `mockups/final.{html,css,js,md}`: the round 1 design ("the creation stage").
3. `critique-experience.md`, `critique-architecture.md`: why round 1 converged where it did.
4. `research-mmo-creators.md`, `research-crafting-and-generative.md`, `audit-current-flows.md`, `audit-visual.md` with `current/` screenshots: use these, do not redo them. Round 2 research fills the gaps named below.
5. The Studio layout you must now match: `app/src/studio/experience/geometry.ts`, `layout.css`, `Experience.svelte`, `panelSettings.svelte.ts`.

## What round 1 proposed

One full-screen stage for New character, New item, New move and New state. The character stands on the world floor and never moves or rescales. A right panel (bottom sheet on phones) holds at most four underline tabs. Character: Describe, Body, Game view, Advanced. Item: Describe, Slot, Looks, Advanced. Move: Move, Start from, Timing, Advanced. State: Pose, plus Change and Advanced when editing. The paid action is pinned at the bottom of the panel with its estimate.

## The owner's feedback, which is the brief for round 2

In the owner's words, lightly trimmed:

> "most character creation screens allow you to go between each tab. In our case, it looks like we start on the first tab and they can create the character from there, but they might miss the important stuff like the body tab and game view tab."

> "I want the user to be able to naturally go between all of them in a way that they don't obviously miss it but not force them to actually use the settings. I really don't know how other character creations do this, and advanced is probably not going to be used by many people but it's still useful to have in the advanced cases."

> "I like that we're doing the same sidebar type thing as the studio view. I would like it to all be persistent throughout all screens if possible. So we might need to rework the layout and behavior of everything... like the studio sidebar is the same for preview, top down, and side-scroller. It could also be the same for character creation for new character, new item, and new move and new state... the sidebar and the main view is always the same layout between all content if possible... it should be the same width in all screens if possible because on desktop for the studio the sidebar is bigger width but on the new move and new state and new character and new item it's smaller width."

> "there needs to be another round of reviewing the previous and new design as well as reviewing and researching online on how other games and applications do character creation."

That gives three problems to solve:

1. **Section discovery without force.** On round 1's first tab a user can press Create and never see Body or Game view, which matter (Game view sets directions, camera and size, which are hard to change later). Find a way for people to move through the sections naturally and notice the important ones, with no forced wizard and no required settings. Advanced stays available but quiet. Apply the answer to all four flows, since Item, Move and State have the same shape.
2. **One persistent sidebar for the whole app.** The owner wants the same sidebar and main-view layout on every screen: Studio (Preview, Top-down, Side-scroller) and all creation screens, same side, same width, same behavior at every size class. The code confirms the inconsistency: the Studio panel grows to a third of the window, up to 480 px (`geometry.ts`, near the "Desktop panels grow to a third" comment), can sit left or right and can close, while the round 1 mockup used its own `clamp(340px, 24vw, 420px)` column. Work out whether creation can reuse the Studio's panel geometry outright, what each screen then puts in it, and what happens to the round 1 rule that the hero never moves. The owner accepts that this "might need to rework the layout and behavior of everything", so the Studio layout is in scope for mockups. Say plainly if full consistency is not achievable somewhere (phones, short landscape, the Characters list) and show the nearest honest alternative.
3. **Another round of research and review.** Research online how games and apps let people move between creator sections so none are missed: MMO and RPG creators, life-sim and avatar creators, and non-game tools with multi-part setup (generative tools, editors, onboarding flows). Round 1 research covered composition and progressive disclosure; it did not answer "how do you get people to visit the important tabs without forcing them". Look for concrete patterns and evidence: free tab navigation with a persistent Finish, Next and Back that walk the tabs, visited or changed markers, a summary or review step before commit, choices shown on the subject itself, randomize and presets, and how each handles rarely used advanced options. Then review round 1's final mockup and the current Studio against what you find.

## Requirements that still stand from the original request

Full-screen and immersive, simplicity first, the subject at the front, everything else behind progressive discovery, heavy inspiration from MMORPG character creators, built as modular reusable Svelte components shared by every flow that creates or generates content. The paid-consent rules stay: the estimate sits on the paid action in real units, plain Enter never pays (Ctrl or Cmd+Enter does), nothing is resent automatically. Previews must be honest: template moves have no local motion data, so nothing can pretend to play one on the user's character before paying.

## How to work

- Challenge everything, including round 1's conclusions and the owner's suggestions. If the evidence says a shared sidebar or a particular navigation pattern hurts the experience, say so with the evidence and show the better option. Do not agree to please.
- The owner originally asked for this work to use a team of Opus 5.5 at medium effort. Use delegates for independent work (research, an independent critique of your design, mockup building) with target `{"providerInstanceId":"claudeAgent","model":"claude-opus-5-5","options":{"effort":"medium"}}`. Brief each one fully, give critics the mockups and not your conclusion, and tell each exactly which commands it may run. Settle technical trade-offs with them, not the owner.
- Ideas round 1 did not test, offered as candidates to compare against what research finds, not as answers: a Next button that walks the tabs while Create stays available; the nameplate summary ("64 px, 8 directions, Low top-down") as tappable chips that open the matching tab; a short "check these before you create" line by the paid action naming the defaults that are hard to change later; tapping stage elements (facing marks, slot bracket) to open their tab.
- Review in the browser, not from code alone. For the mockups: `node docs/design/2026-12-09-creation-redesign/serve.mjs` from the repo root serves http://127.0.0.1:5291/ (run it in the background with the longest timeout; it dies at the background limit, which stopped it three times in round 1). For the real Studio: `npm run dev` from `app/`, then set `localStorage.setItem('pixeldoll.developerMode', '1')` and reload before the first click. `app/node_modules` is already installed. Python is not installed on this machine.
- The mockup kit is in `mockups/kit/` (`kit.js` exposes `window.PD`, `kit.css` loads the real Bronze tokens and world plates, and the demo fixture supplies real sprites). `mockups/index.html` is the gallery. Screenshots go in `mockups/shots/`; capture with `preview_snapshot` using `save: true` and copy the file. Snapshots without `save` return a huge accessibility tree, so read saved PNGs to review visuals.
- Keep round 1 files intact for comparison. Put round 2 in new files in this folder (for example `mockups/round-2.*` and `research-round-2-*.md`) and add them to the gallery and README.

## Deliverables

1. A round 2 research document on section navigation and discovery in creators, with sources, and what transfers to PixelDoll and what does not.
2. A written review of round 1's final design and of the current Studio layout against the three problems above.
3. A revised spec and working mockups that show: all four creation flows and the Studio views (Preview, Top-down, Side-scroller) in one shared shell with one sidebar rule; the section-navigation answer in use; start, mid-edit, ready, progress and result states; dark and light; desktop, tablet, phone portrait and phone landscape. Verify them yourself at each size and fix what is off before presenting.
4. An updated component plan and build order if the shared shell changes them (it probably folds the creation shell into the Studio's panel shell).
5. An updated `README.md` decision record: what changed from round 1 and why, what you rejected and why, known gaps, and the decisions the owner must make. Three round 1 decisions are still unanswered, so carry them forward: whether leaving a creation screen prompts "Discard changes?" or silently keeps the draft; whether to build New state first or New character first; whether to make example animations for move templates, which costs generations.

## Finishing

Show the owner the result in the thread with before and after images (current app, round 1, round 2) and the gallery address, then list the decisions needed. Keep the reply short: what changed, then decisions. Report honestly what you verified, what you could not, and anything not mocked. One leftover from round 1: a critic left four stray `direction-c` preview tabs that the round 1 session could not close; close them if they belong to a thread you can reach, otherwise ignore them.
