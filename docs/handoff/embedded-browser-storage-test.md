# Handoff: test PixelDoll's storage safety in an AI app's built-in browser

Paste the prompt below into a new session of Claude Desktop (Code tab), Codex Desktop or T3 Code, started in this
repository. Each app's agent tests its own built-in browser. Run it once per app.

---

You are testing https://pixeldoll.app (production) in **your own app's built-in browser pane**, not in an external
browser and not through Playwright. Be adversarial: try to find a way that a user's characters can be lost without a
clear warning, or a way the warning blocks or misleads them. Read `docs/known-issues.md` (the "Browsers that refuse
persistent storage" bullet) and `app/src/studio/storageRisk.svelte.ts` first. Report findings; change no code unless I
ask.

Rules: spend no PixelLab credits; never type, paste, print or screenshot a PixelLab token; do not complete any Cloud Sync
sign-in (opening the provider's page is fine); do not click "Continue anyway" in the storage dialog; leave my real
characters alone (use names starting with `zz-test`).

Background. PixelDoll stores everything in the browser's IndexedDB and asks `navigator.storage.persist()` on launch. A
user lost about 75 paid generations because Claude Desktop's browser pane keeps site data in memory only and erases it
when Claude restarts. PixelDoll now detects that pane by `Claude/<version>` in its user agent and then:

- shows a warning toast on every visit until a healthy Cloud Sync connection keeps a copy (even with only the demo,
  even after "Don't remind"); closing it lasts for the visit;
- brings the warning back, worded for new results, when a PixelLab result is saved after the last backup;
- holds the first new PixelLab request of each visit in a dialog: Set up Cloud Sync (primary), Back up library, Cancel
  (focused; Enter, Escape and the backdrop cancel) and Continue anyway (quiet). Set up Cloud Sync also cancels the
  request.

Other browsers get only the ordinary Cloud Sync reminder. PixelDoll's AI tools (`window.pixeldoll`, WebMCP) start only
when the browser offers `navigator.modelContext`; otherwise an agent drives the page by reading and clicking it.

Do this, and record evidence (values, screenshots of the page only):

1. Identify the pane: `navigator.userAgent`, `await navigator.storage.persist()`, `await navigator.storage.persisted()`,
   `await navigator.storage.estimate()`, `'modelContext' in navigator`, `typeof window.pixeldoll`,
   `typeof window.showDirectoryPicker`, service worker registration (does it register or fail?).
2. Check what PixelDoll shows: the toast, its text and buttons; Settings > Library ("Last backup on this device" line);
   Settings > Cloud Sync.
3. Survival across reload: create a marker with
   `indexedDB.open('zz-storage-probe').onupgradeneeded = e => e.target.result.createObjectStore('s')`, write a value
   with the time, reload, read it back.
4. Survival across an app restart: tell me to quit the whole app (not just the tab) and reopen it, then in the same or a
   new session open https://pixeldoll.app in the pane again and read the marker. Also find where this app stores the
   pane's site data on disk (for example under `%APPDATA%`, `%LOCALAPPDATA%\Packages\...\Partitions` on Windows, or
   `~/Library/Application Support/...` on macOS) and whether a `https_pixeldoll.app_0.indexeddb.leveldb` folder exists.
5. Decide: does this pane keep PixelDoll's data across an app restart? If it does not and PixelDoll did not warn, that
   is the main finding: say which signal (user agent, `persist()` answer, missing on-disk folder) could detect it.
6. If the pane is detected as at risk, try to break the flow: close the toast and reload; press Enter, Escape and click
   the backdrop on the dialog; open it twice from two quick actions; switch tabs; resize to phone width and check every
   button is visible and reachable; check light and dark themes. To reach the dialog without spending, ask me to connect
   my own PixelLab key myself, then start the cheapest generation and click **Cancel**. Confirm nothing was sent in
   Activity.
7. Check "Back up library": it should offer a ZIP download (the pane may show a save dialog; tell me rather than
   clicking through an OS dialog) and the Library line should then show a time.
8. Look for anything that would confuse a non-technical, non-English user (copy, language switch in Settings >
   Appearance).

Clean up: delete the `zz-storage-probe` database and any `zz-test` characters you made.

Report: the facts from step 1, whether data survived reload and restart, what PixelDoll showed, every problem found
(severity, steps, evidence), and what you could not test.

---

## Notes per app

- **Claude Desktop:** the pane's user agent contains `Claude/`; on Windows (Claude 19.28495.1, 2026-12-15) `persist()`
  returned false, the service worker failed to register and no IndexedDB folder for pixeldoll.app was on disk. Expect the
  warning. Check macOS too if you have it.
- **Codex Desktop:** its pane kept pixeldoll.app's IndexedDB on disk on Windows
  (`%LOCALAPPDATA%\Packages\OpenAI.Codex_...\Partitions`). Expect no warning; the restart test (step 4) is what matters.
- **T3 Code:** its preview kept the data on disk on Windows. Same as Codex; also check whether the preview is a
  separate profile per project or per session, since a new profile would look like data loss.
