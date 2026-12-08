# Round 2 review triage (coordinator)

Sources: review-r2-opus.md (O#), review-r2-deepseek.md (D#).

## Accepted, to fix
- O1 / D2: revert stowView to per-facing hiding. Screenshot 24 was a correctly placed sword (hilt over the shoulder facing south); the real bug was only that stowReach, the details note and export notes said the whole move was hidden. Make stowReach and every note per facing ("hidden facing east in Walk"), so view and notes agree.
- O2: intent says attacking draws the weapon. Make attack roles (playRole/play_role/PlayRole) unstow in every runtime, matching Studio Play; update runtime docs and plan-v2 decision 5.
- O3: pad the generation canvas instead of refusing heights that are not a multiple of 4 or under 32 px (never block).
- O4: flag a stowed look as out of date when the held item's Standing art changed since it was drawn (offer Redraw, never block).
- O5: ignore and drop checks for facings the rig no longer has.
- O6: Try saving again must not overwrite stowed-look edits made while the draw ran (refuse with the existing art-changed message, or merge only untouched facings).
- O7: stage note: "Draw" means take out the weapon there; reword with the section rewording and give the note a way to add a look.
- O8 to O11 nits: attack unstows only when an attack actually plays; the save refusal checks only the Standing art the look was drawn from; verify mergeStow on a changed canvas (fix if real); mention R in the stage's accessible description.
- D1: validFrameEdits must accept layer id 'stow' so editable ZIP export/import keep stowed-look edit history.
- D3: a failed Redraw keeps the old facing; the toast must not call it undrawn.
- D4: disable the Stow toggle (R, More row, touch) during try-on comparison, or render the comparison stowed; pick the simpler.
- D5: a missing stowed-look blob must not fail project load or export: drop the look with the existing stowDropped notice.
- D6: refuse paid Add when the item is stale for this body (baseHash mismatch), like unfitted.
- D7: localize StowError messages on the draw catch path too.

## Rejected
- O open gap (MCP tools have no card): a Later board card "Add stowed look tools to the desktop MCP server" already exists.
