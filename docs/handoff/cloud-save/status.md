# Cloud Sync iteration status

Updated 2026-11-29. Branch `feat/cloud-save`, [PR #8](https://github.com/Shilo/PixelDoll/pull/8).

## Current phase

Critical review, safety fixes, and GitHub transport implementation on the rebased branch. See the [iteration handoff](../2026-11-29-cloud-sync-full-iteration.md) and [review](review-2026-11-29.md). The parent board card remains in Progress with its owner-checklist marker.

## Green

- The Export Settings search regression reproduced at the old index count and passed after the Cloud entry and Dropbox search were accounted for. Pushed as `c100f96b1`.
- The production build and dist guard passed during the focused end-to-end run. Its bootstrap chunk measured 535.51 KB gzip. A same-base main comparison is pending.
- The independently reviewed engine rejects invalid remote bodies and preserves the previous cloud head when required artwork is unavailable. The engine suite (31 tests including the 300-seed fuzz) passed at `7b1c8a2db`.
- The independently reviewed Worker fix bounds streamed payloads and sets `Cache-Control: no-store`. All 21 Worker tests passed at `d8f10e1c5`.
- OAuth now consumes callback state in one IndexedDB transaction. All 22 auth tests and the fake sign-in and disconnect browser test passed at `c9bf5485f`.
- Sync baselines and revision caches are scoped to the intended destination. Auth, three destination-switch scenarios and both fake Dropbox end-to-end flows passed at `fa91ffe6d`.

## Unverified

Full checks and new provider fake coverage are pending. Initial Settings was inspected in the keyless preview. The GitHub export and team library board cards are in Progress. The REST Git Data transport is in development. Real provider sign-in, deployed Worker behavior, CORS and phone flows require the [owner checklist](owner-checklist.md).

## Next three actions

1. Close the challenger review and record the product and provider decisions.
2. Fix the connection lifecycle and destructive operations.
3. Integrate GitHub sign-in and the export and team workflows against fakes.

## Open disagreements

The lead and co-lead agree on preserving the last restorable cloud head and validating records before remote writes. The one-library collaboration boundary, OneDrive support, and recovery behavior still need the challenger review.
