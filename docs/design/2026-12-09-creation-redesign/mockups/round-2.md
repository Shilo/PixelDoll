# Round 2 mockup: build notes

Design evidence only; nothing here ships. Open `round-2.html`. Params: `screen`, `state` (`start`, `mid`, `ready`, `progress`, `detail`, `result`), `tab`, `panel=closed`, `side=left`, `theme=light`, `demo=1` (New item), `chrome=0`. H hides the reviewer strip.

## Files

- `round-2.html`: the one page; loads `kit/kit.css`, `kit/kit.js`, Lucide 0.468.0, then the files below. Flow files load after the shell; a missing one only logs a 404 and its shell placeholder stays.
- `round-2-geometry.js`: `window.R2Geometry`. Line-for-line port of `layout()`, `heroRoom()`, `heroScale()`, `liveRoom()`, `liveFeetY()` and `placeWorld()` from `app/src/studio/experience/geometry.ts`, plus mockup-only `charactersLayout()`, `mirrorCharacters()` and `creationLayout(w, h, kind, side)`. Departures are commented where they happen.
- `round-2-shell.js`: `window.R2`. Top bar, stage, stage bar, panel, tab row, navigation, URL sync, toasts, the creation panel framework, the reviewer strip, the four non-creation screens and placeholders for item, move and state.
- `round-2-character.js`, `round-2-item.js`, `round-2-move.js`, `round-2-state.js`: the four flows. `round-2-flows.css`: move and state layout.
- `round-2.css`: layout, geometry and spacing only; color, material, radii and states come from Bronze tokens and kit classes (one exception below).

## Flow API

`R2.flow(id, def)` registers a creation screen; a later call with the same id replaces the earlier one. `def`:

- `title`, `owner`, `parent: { screen, tab }` (Back target when there is no trail), `stage: 'preview' | 'characters'`, `bar: null | 'playback' | 'source'`, `initial()`, `init(S, state, st)`.
- `sections(S)` returns `[{ id, label, value, changed, closed, summary, render }]`. The first section has a visually hidden `h2` (its tab sits right above it). `render()` returns HTML built with `R2.ui` helpers (`group`, `tile`, `priced`, `segment`, `describe`, `chips`, `radioChips`, `notice`, `rowLink`, `stepper`, `strip`, `progressList`, `slotGrid`).
- Receipt: `recap(S)` returns `{ lead, items: [{ text, section, group, focus }] }`; `note(S)` returns `{ text, tone }`; `action(S)` returns `{ label, est, blocked }`; `blockedSection(S)` returns a section id or `{ section, focus }`.
- Modes: `phase(S)` returns `'edit' | 'progress' | 'result'`; `progress(S)` and `result(S)` return `{ heading, content, note, buttons, quiet }`; `run(S, R2)` starts the work. `gate(S)` (optional) returns the same shape and replaces tab row, sections and receipt.
- Hooks: `act[name](S, el, R2)`, `set(S, key, v)`, `segment(S, key, v)`, `input(S, key, el)`, `drawStage(ctx)` (ctx.lineup has `s, n, cell, top, front, back` on Preview's stage), `identity(S, g)`, `urlState(S)`, `entered(S, R2, opts)`, `after(S, R2)`.
- `R2.app.making = { slot, name, p, drawStage(ctx) }`: an item in the making (Wardrobe tile, stage brackets). `R2.app.startJob({ flow, tab, name, p, eta })` and `R2.app.setJob(flow, p)`: a move or state being generated, a row with a percent ring in Moves or States; `data-act="show:<flow>"` reopens its progress panel. `R2.app.addState(name, { from, move, frame })` adds a saved state.

`R2.goSection(id, { focusGroup, focusSel, focus, heading })` scrolls to a section and moves focus (`heading`: its `h2`; otherwise the control, with its whole group scrolled into view). `R2.refresh()` rerenders panel, bar, top bar and stage.

Shell rules for every flow: the index is plain links (`aria-current="location"`, "Changed" as `aria-describedby`); a focused text field is never rebuilt; the receipt is built once and only its text changes (one stable live region); Ctrl or Cmd+Enter pays only from a `.f-desc` field; tiles and chips are `role="radio"` with `aria-checked` only.

## Layout rules (this fix round)

- Creation sheet height: `min(h - headerBottom, max(screenSheet, min(round(0.62 h), h - headerBottom - 200)))`. Under 300 px below the top bar the panel fills it and the stage is hidden (`panel-only`). Creation sheets have no handle, no stage bar and no view-tabs row.
- Hero on creation sheets: the feet sit 44 px above the sheet and the hero takes the largest whole scale at which its body size (64 for the lineup and the default New character) fits between them and 12 px under the top bar, minimum 1.
- Compact receipt (panel under 420 px, or window 600 px tall or less): one text row (the blocker when blocked, else the recap) and the button. The lead words and the time note stay as visually hidden text. Elsewhere the recap wraps.

## Measured (capture.mjs, `measure`)

Sheet heights: 523 at 390x844, 635 at 768x1024, 316 at 320x568, 248 at 390x500, 204 at 320x256 (panel only). Content between the index row and the receipt, New character start: 1440x900 636, 768x1024 443, 390x844 307, 844x390 190, 320x568 172, 390x500 104, 320x256 61. New item, move and state at 390x844: 335.

- 1440x900 first paint: Size tiles from y 717, content ends at 752. Body section 355 px tall.
- Keyboard: Enter on "Body" focuses `h2#r2-h-body`; Tab then lands on Kind's "Not set" chip. All four index links have tabindex 0.
- Recap "64 px" at 390x844: Size group 453 to 669 inside content 370 to 677, focus on the 64 px tile.
- Typing "xyz" into the description reads "xyz"; Ctrl+Enter from Name does nothing; the note node survives typing.
- Nameplate: under the marks at 1440x900 (with the caption); beside the ring at 1920x1080 and 2560x1080.

## Not done or done differently

- Bronze keys tile, swatch and outline selection on `aria-pressed`; radios here use `aria-checked` only, so `round-2.css` maps the same selected look onto `aria-checked`. Bronze should accept `aria-checked`.
- Move and state hide the source bar on sheets (as every creation sheet hides its stage bar); the Start from section keeps its frame strip.
- The Wardrobe mockup has only Head, Hair and Face sections, so a making tile shows only for those slots.
- Lineup is two figures from a 900 px stage, one below it, per spec; the app captures show three.
- The light world shows a thin vertical line through the stage center; it appears to be the porcelain image's center grid line.
- `shots/r2-zoom-check.png` is a stray diagnostic capture.
