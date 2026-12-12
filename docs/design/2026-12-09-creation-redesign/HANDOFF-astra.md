# PixelDoll creation experience handoff for GPT-6.2 Astra

Own the design and implementation of PixelDoll’s creation experience. Make creating a character, item, move, or state feel like working with a character inside a game. Keep the character, equipment slot, motion, or pose at the center of attention. Give common actions clear defaults and visible entry points. Use progressive disclosure where it helps, with enough visible to make a confident first choice and optional depth easy to reach.

## Starting point

Continue from local `t3/immersive-creation-redesign` at `4c08d4e21` (`t3/creation-redesign-steps-5-6` points to the same commit). Review the whole redesign with `git diff c793c09a5..4c08d4e21` and exercise the current app. [Build notes](README.md) link the earlier research, mockups, and known gaps. Treat those as evidence you can challenge. The branch is unpublished. Follow the repository’s `AGENTS.md`, [product context](../../../PRODUCT.md), and [design context](../../../DESIGN.md).

The branch review found two examples worth checking in the live flows. The [user guide](../../user-guide.md) still describes controls from the old character and state dialogs. Move Redraw uses Standing as the stage fallback for the [original saved source views](../../../app/src/studio/creation/NewMove.svelte#L429).

The review checkout passed both Pixiful update cases. The original worktree still has a pending dependency repair and rerun of those cases. See `41389dac5:docs/design/2026-12-09-creation-redesign/HANDOFF-build.md` for the history.

## Design ownership

Research widely and in depth. Study actual creation flows in widely used MMOs and MMORPGs and other games with well-regarded creators. Draw on relevant interaction research and object-centered creative tools where they help explain a pattern. Compare what players see first, what they can do directly, and how they discover deeper choices. Cite the evidence behind your decisions and account for PixelDoll’s generated previews, wait times, and paid actions when transferring a pattern.

Think from the ground up. Reconsider every creation flow and whatever surrounding Studio interactions affect it. Use one reusable, responsive sidebar scaffold throughout the stage-based experience, including the Characters browser, character creation and customization, Preview, Top-down, Side-scroller, and item, move, and state creation. The contents can adapt to the object and task. You own the layout, interactions, visual direction, and component boundaries. Use GPT-6.2 Sol at high reasoning effort when independent research, critique, or verification would help. Make every design decision and implement the design yourself.

## Delivery

Carry the work through locally. Show the owner viewable mockups covering all four creation flows and how the sidebar works across Studio views, including at small sizes. Implement the design, exercise the real journeys in the T3 Code browser and relevant tests, and iterate on what you find. Hand back the mockups, an evidence-backed rationale for the major choices, and what you verified or could not verify.

Preserve saved and paid work, informed generation consent, and accessible interaction. Use keyless fixtures for validation. Keep the branch local pending publication approval.
