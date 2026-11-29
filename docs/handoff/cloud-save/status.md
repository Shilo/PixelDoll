# Cloud Sync iteration status

Updated 2026-11-29. Branch `feat/cloud-save`, [PR #8](https://github.com/Shilo/PixelDoll/pull/8).

## Current phase

Implementation and the fake provider verification are complete. The final application change is `5e6e974fe`. The parent roadmap card is in Progress with its owner-checklist marker. See the [handoff](../2026-11-29-cloud-sync-full-iteration.md), [review](review-2026-11-29.md), and [decisions](decisions.md).

## Green

- The branch-only Settings search regression reproduced and passed after the Cloud Sync entry was included. The test also opens it by searching for Dropbox (`c100f96b1`).
- The Worker rejects oversized streamed payloads and disables caching. OAuth callback state is consumed once in IndexedDB (`d8f10e1c5`, `c9bf5485f`).
- Destination-scoped history uses provider account IDs. Device-local receipts stay out of Cloud Sync and backup files (`fa91ffe6d`, `00ae53ae5`).
- GitHub App authorization, rotating refresh, non-forced commits, and selected-repository access passed against fakes (`bb3425891`, `f244bc553`).
- Damaged characters retain their published heads while others proceed. Interrupted uploads use provider-confirmed offsets. Rebuild restores available cached history, and uncertain merges wait for their base (`4232d7d6c`, `c93a1c7d2`, `b42a04c3c`).
- The provider contract passed 67 tests with 10 provider-specific skips. The engine passed 46 tests, including 300 convergence seeds, before final UI integration.
- The focused browser suite passed Dropbox's two-device round trip, one-time sign-in state, stale deletion confirmation and disconnect. It also passed the phone-width tip, two GitHub teammates, export without editable source cells, and leader handoff. Drive's two-device round trip passed once the fake waited for the first character's published head. The original Settings search case passed again.
- The full unit run used two workers across 288 files and finished with 4,137 passing tests, four expected failures, and 12 skips.
- `npm run check` passed Svelte, TypeScript, formatting, and consistency checks across all ten locales. Production build and dist guard passed. The largest bootstrap chunk is 1,675 bytes gzip above the same main base (`1366347dc`, 529,230 bytes versus 530,905 bytes), within the 2 KB budget.
- Keyless in-app preview covered desktop dark and 375 px light Settings, unconfigured sign-in, the first-character tip, cloud-full and offline states. Fake browser tests covered connected and handoff behavior. A copy-success toast briefly overlaps the top of the tip on a narrow viewport and clears by itself.

## Full browser verification

The 512-case local run finished with 491 passes and 21 failures. All seven Cloud Sync cases passed. Five failures matched the rebased main CI failures below. Of the other 16 cases, 13 passed on a single-worker retest. Three Studio cases still failed on this workstation and passed in the branch CI run.

- Setup and move drafts after canceled connection. The test timed out waiting for the frame adjustment toast.
- Partial item repair after a later batch fails. The test timed out waiting for the partial repair notice.
- Paid repair review across reload. The test timed out clicking Use repaired frames.

## Branch CI

[CI on the final application change](https://github.com/Shilo/PixelDoll/actions/runs/46294611172) passed build and reported the same five upstream browser failures as [main at the rebased commit](https://github.com/Shilo/PixelDoll/actions/runs/46284643722). The failures are the PWA busy-update keyboard case, item tile menus, two Wardrobe load positions, and the Wardrobe sticky-header reveal case. The branch-only Settings search case from [the post-rebase run](https://github.com/Shilo/PixelDoll/actions/runs/46285493832) passed. The final application run reported no Cloud Sync failures.

## Roadmap

The completed cards cover [name](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315099722), [tip](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=322298779), [timing](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315125498), [GitHub export](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315099855), and [GitHub team libraries](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=315099984). [OneDrive](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=322298933) is Later with the research decision. The [parent](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=313269813) is in Progress for the owner checklist.

## Unverified

All seven Cloud Sync scenarios passed in the full local browser suite and in branch CI. The first full unit run hit two local export-related timeouts. Both passed in the final unit run with two workers. Live provider sign-in, GitHub slash-branch routing and CORS, the deployed Worker, and installed-phone flows remain in the [owner checklist](owner-checklist.md).

## Next three actions

1. Register the provider applications using the [owner checklist](owner-checklist.md).
2. Configure the D34 Worker and the public app IDs.
3. Validate live sign-in, CORS, desktop sync, and installed-phone flows.

## Open disagreements

The challenger preferred a banner and reminder. The team adopted the one-time tip, one active library per profile, and deferral of OneDrive. Decisions and reversal conditions are recorded in the [decision log](decisions.md).
