# Cloud Sync architecture

Optional backup and sync of the library in Google Drive, Dropbox or a private GitHub repository. Local saving works independently.
Decisions: [docs/handoff/cloud-save/decisions.md](../handoff/cloud-save/decisions.md). Research:
[docs/research/2026-11-22-storage-sync/](../research/2026-11-22-storage-sync/README.md). Policy: PLAN.md D34.

## Pieces

| Path                              | Role                                                                                                                                                                                                      |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/src/lib/sync/connection.ts`  | Startup hook: loads `client.ts` after first paint for a connected device or a returning sign-in; deletes sync data with Delete local work; Studio hooks                       |
| `app/src/lib/sync/client.ts`      | Connection, one syncing tab per browser (Web Lock `pixeldoll-sync`, BroadcastChannel `pixeldoll:sync`), triggers (open, online, foreground, 5 s after an edit with a 30 s cap, 1/2/5 min foreground polling), Settings actions          |
| `app/src/lib/sync/core/engine.ts` | Pull, reconcile, push; revisions, item objects, ZIP packs, repair, status                                                                                                                                 |
| `app/src/lib/sync/core/merge.ts`  | Three-way merge: objects per key, keyed arrays per id with atomic elements, conflicts keep side A live                                                                                                    |
| `app/src/lib/sync/core/store.ts`  | IndexedDB `pixeldoll-sync` (`kv`, `revs`, `objects`)                                                                                                                                                      |
| `app/src/lib/sync/pixeldoll.ts`   | The only PixelDoll-specific file: which records sync, stripped fields, artwork refs and pixel-hash verification, writes through `editIdleCharacter`, manifest checks, merge policy                        |
| `app/src/lib/sync/providers/`     | `list/get/put/del/destroy` over Google Drive (`drive.file`, `PixelDoll` folder found by `appProperties`) and Dropbox (app folder); shared retry rules in `http.ts`; `sim.ts` for tests and folder imports. GitHub uses a branch snapshot and atomic batches. |
| `app/src/lib/sync/auth/`          | Full-page redirect with PKCE; Google and GitHub exchange and refresh through the token endpoint. Dropbox refreshes directly. GitHub stores its current expiring access token and rotating refresh token together under a cross-tab lock.                                                                                      |
| `services/sync-token/`            | The D34 Cloudflare Worker: POST `/exchange`, `/refresh`, `/github/exchange`, `/github/refresh`. Origin allow-list, rate limiting and no storage or logs                                                   |

Saved Google, Dropbox and GitHub tokens are encrypted with AES-GCM (`auth/stored-sign-in.ts`). The key is generated on
the device, cannot be exported by page code and stays in the same database. This protects the stored record. It does not
protect against code running in the page or someone who has the whole browser profile. Plaintext sign-ins from earlier
versions, or from one still open in another tab, are encrypted when read, in one transaction that gives way to a newer
change. An open older tab pauses syncing until it reloads. If the key or WebCrypto is unavailable, the connection asks
for a new sign-in and keeps its account and sync state. The Dropbox email is read when a screen needs it and is kept in
memory only, because Dropbox does not allow storing it.

Disconnecting deletes this device's token. Dropbox is also told to revoke it, in the background, because its revocation
covers a single sign-in. Google's revocation removes the whole grant and would sign out the user's other devices, so the
Google token is only deleted. Delete local work deletes the database without contacting a provider.

The engine and providers are independent of Studio UI and its translations. The Studio sets `studioHooks` (connection.ts) so a
remote change never overwrites a character open with unsaved edits in the syncing tab, and reloads it after a write.
On hide, the leader schedules a best-effort flush and releases its leadership lock. A separate state lock serializes
an in-flight flush and the next leader's sync. If a browser suspends a tab during an engine operation, another tab
waits for the state lock until the suspended work resumes or the browser releases it. An already-open disconnected tab
starts its sync client when another tab connects. A remote deletion waits while a local tab still has that character
open, including in the background. After a tab releases the view lock, an unload snapshot also defers the deletion
until it is recovered and saved. Browsers without Web Locks pause Cloud Sync and keep local editing available.

## Remote layout

```
pixeldoll-sync.json                               format marker ("pixeldoll-sync/1")
packs/<sha>.zip, packs/<sha>.json.gz              stored ZIP of <pixelhash>.png (≤ 4 MB), and its hash list
objects/<sha>.json.gz                             one item, shared by every revision that has it
revs/<character>/<depth>.<rev>.<parents>.json.gz  one revision or deletion; the name carries the graph
devices/<device>.json                             this device's head per character; only this device writes it
```

Drive and Dropbox write artwork, items, revisions, then heads. A damaged current revision keeps its prior published head
while other characters continue syncing. A complete successor can publish when older artwork is missing. Recovery from
a cloud rollback republishes cached dependencies before updating heads. Before applying a merge, the engine saves
the proposed revision and the changes it was built from so it can resume if the tab closes between database writes.
When publishing edits, the engine repairs missing cached revision ancestors and item objects, and recreates missing
artwork indexes from archives it verifies. Drive and Dropbox read the item inventory and the edited revision graph
before publication. Idle sync keeps its normal request budget.
Personal cloud deletion targets Cloud Sync files in the destination. Dropbox validates a file ID and revision at deletion.
Dropbox checks content hashes after ambiguous overwrites and pauses through the provider's throttle window. Drive reuses a
pre-generated ID for resumable creates and verifies ambiguous completions against the exact file. When delayed Drive
listings expose more than one sync folder, it reads all visible copies. Reconciliation reads divergent copies of a
device's heads so both revision histories remain reachable. New files use a single folder and existing device heads
are updated in place. Alternate folders stay on Drive because they can still hold referenced history and artwork.

Version restore checkpoints the displaced revision and its verified artwork until publication. A cloud revival restores
local Trash receipts and drafts in the workspace transaction. Draft saves update touched IDs, and an outfit save only
changes hide rules edited in the current view. OAuth callbacks must still match the latest attempt for their destination
slot when their credentials are saved.

A GitHub team library uses these same paths under a folder chosen during setup on an initialized private repository's
default branch. The default folder is `pixeldoll-sync/`, which also applies to connections saved before folder selection.
The folder stays fixed while connected and forms part of the sync destination identity.
A sync reads one branch snapshot. It publishes the complete batch with a single fast-forward GraphQL ref
update conditioned on the exact parent commit. The blobs, trees, and commit are built through REST. The provider
checks that the repository is still private and the default branch is unchanged before publishing. Team readers pull a local
copy, and publishing requires write access and a branch that accepts direct commits. GitHub history retains earlier
library commits after removal. The Export window independently publishes a selected asset subtree or opens a pull
request from a separate branch. It previews changes at the reviewed snapshot and refuses any destination that would
overwrite part or all of a team library. GitHub receives the game export without the editable project and source cells.
An export never removes the user's files. It commits `.pixeldoll-export.json` beside its files, recording the character
(a digest of its storage ID, never an account) and each file's blob hash. The next export of that character removes only
files that record lists and that are unchanged since. Writes follow the Project folder rule (`planPublish`): a file is
replaced only when it holds what that export wrote, or bytes the user approved replacing in the review. Unlike a Project
folder, whose record stays outside the folder so nothing in it can forge it, a repository has no private place every
device and teammate reads. A forged record can at most get files it names replaced or removed while they still hold the
bytes it lists, in a commit the user reviews. A folder without a record is adopted on its first export, and nothing in it is removed. For a
folder whose record names another character, the review warns and offers
`pixeldoll/<export id>_<4 hex of this character's digest>/<format>` (or the custom folder with that suffix). Taking the
folder over, as after a re-import gave the character a new storage ID, needs approval of its record and differing
files, and removes nothing of its. Links, submodules, folders and names that differ
only in letter case block the paths they are in the way of.
Both flows call GitHub from the browser with the GitHub App user grant.
A revision is applied only after every cell it needs is available and verified (pack SHA-256, then each cell's pixel hash).
When a conflict involves a deletion, the live edit stays available and the deletion is offered as the other choice. Item
conflict actions build their resolution inside the sync lock and use the library's write check to preserve later edits.
Character Export IDs sync as written. Two characters can share one, for example after creating or renaming characters on
two devices at once, as Rename and Import also allow. Export says so and offers Rename. Nothing renames a character
automatically: devices with different library views would choose differently, and a game may already use either ID.
Keep both keeps the copy's Export ID unless another saved character holds it, and otherwise picks a free one. Two
devices choosing Keep both on the same conflict at once can pick different IDs, which shows up as a conflict on the
copy.

## What syncs

Studio characters (`rig-*`, origin `studio`) minus `creationSpec`, `moveRecovery`, `moveReviews`, `setupReceipt`,
`stateGenerations`, `appearanceEdits`, `itemVariations`, `shopTrashFolders`, and `savedAt`. Saved direction versions include
their artwork. Try on batches stay with the local job ledger, and a pulled direction change preserves the original pose
for local batches. PixelLab links retain main’s account-access checks, and a changed link waits for pending local move
reviews. Jobs, drafts, flow records, settings, and credentials stay local. A deliberate character deletion on a connected
profile records local sync intent in the same transaction as the delete. The intent survives Trash cleanup and contains no artwork.
A destination acts on the deletion when the device has shared revision history with it, and tracks the intent it has
reconciled independently of other destinations while the character is absent. If a concurrent edit wins and restores the
working character, switching destinations syncs the live character. Applying a cloud deletion to a character already on
this device creates a local Trash entry. A clean device honors the deletion without creating a Trash entry. Delete local
work removes local intent. If the deletion never reached the cloud, reconnecting can recover the last uploaded copy. If a same-ID character returns from a destination before
this device has shared history with it, Studio explains that the deletion was local.

## Recovery from Trash

Cloud recovery reads the connected destination's published revision graph. It discovers deleted characters after a local
wipe and shows saved versions with missing parts for active characters. A restore from a published deletion keeps the
original character ID and keeps a different local Trash snapshot available as a copy. Different revivals of the same
deletion become a whole-character conflict. Recovering an item or State checks compatible body artwork and adds the
selected work. A recovered item leaves the current outfit and material links as they are. A separate copy is available
when a part does not fit. Undo snapshots for clips absent from the live character stay with the archived version.

Recovery verifies the selected artwork and compares the reviewed cloud head, current local record, and any intervening
local deletion before writing. The record and artwork commit together, and normal sync publishes the result. The local
Trash action removes its copy from this device. Earlier synced versions may remain available in cloud history.

## Changing the manifest

Each new keyed collection (an array of objects with unique `id`) merges per id automatically. A field that must never
raise a conflict goes in the `quiet` policy in `pixeldoll.ts`. A new manifest format number makes older devices pause
with "Update PixelDoll on this device" instead of merging across formats.

## Tests

- Unit: `npm test -- sync` (engine scenarios, 30 seeds, provider contracts against fakes, auth) and
  `npm test -- sync-token` (the Worker). For all 300 convergence seeds use `npm run test:all -- sync/engine.test.ts`.
- End-to-end: `npm run e2e -- e2e/cloud-sync --all` (two browser contexts as devices against fetch-intercepted fake providers).
