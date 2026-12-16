# Handoff: test PixelDoll's storage safety in an AI app's built-in browser

Paste the prompt below into a new session of Claude Desktop (Code tab), Codex Desktop or T3 Code, started in this
repository. Each app's agent tests its own built-in browser. Run it once per app.

---

You are testing https://pixeldoll.app (production) in **your own app's built-in browser pane**, not in an external
browser and not through Playwright. This is an honest live test: use PixelDoll the way a real user and their AI
assistant would, and actively try to lose a user's work despite PixelDoll's safeguards. Do not steer around a risky
button or path to keep the test clean; a safeguard that only works when nobody clicks the wrong thing has failed. Read
`docs/known-issues.md` (the "Browsers that refuse persistent storage" bullet) and `app/src/studio/storageRisk.svelte.ts`
first.

Background. PixelDoll stores everything in the browser's IndexedDB and asks `navigator.storage.persist()` on launch. A
non-technical user asked Claude to make characters and items in Claude Desktop's built-in browser; Claude drove
PixelDoll by reading and clicking the page and spent about 75 paid generations. Claude Desktop's pane keeps site data in
memory only, so everything vanished when Claude restarted. PixelDoll now detects that pane by `Claude/<version>` in its
user agent and then:

- shows a warning toast on every visit until a healthy Cloud Sync connection keeps a copy (even with only the demo,
  even after "Don't remind"); closing it lasts for the visit;
- brings a closed warning back once PixelLab work finishes, even with Cloud Sync connected, while results still wait
  to be kept in Activity (Library backups and Cloud Sync carry neither) or while Try on looks (never in Cloud Sync) or
  the library are newer than the last backup; its wording follows: keep first, then back up;
- holds the first new PixelLab request of each visit in a dialog: Set up Cloud Sync (primary), Back up library, Cancel
  (focused; Enter, Escape and the backdrop cancel) and Continue anyway (quiet; after a complete backup it becomes a
  normal Continue). Set up Cloud Sync also cancels the request.

Other browsers get only the ordinary Cloud Sync reminder. PixelDoll's AI tools (`window.pixeldoll`, WebMCP) start only
when the browser offers `navigator.modelContext`; otherwise an agent drives the page by reading and clicking it.

What you may and may not do:

- Real generations are part of this test. I connect my own PixelLab key myself in the pane (you never type, paste,
  print or screenshot a token). Before each paid action, tell me what it does and the cost PixelDoll shows, and go ahead
  once I agree; keep it to a few cheap generations. Never resend a paid request that failed; tell me instead.
- Answer the storage dialog the way the situation calls for, including "Continue anyway", and try every other answer
  too across visits.
- For Cloud Sync, opening its setup is fine; I complete any sign-in myself if we test that path.
- Use names starting with `zz-test` for anything you create, and leave my other characters alone.
- If you break a safeguard (work lost with no clear warning, a warning that is wrong, misleading or easy to miss, a
  dialog that traps or blocks the user), find the root cause and fix it in this repository following AGENTS.md (track
  it on the board, add a regression test, run the checks it names), or tell me if a fix needs my decision.

Do this, and record evidence (values, screenshots of the page only):

1. Identify the pane: `navigator.userAgent`, `await navigator.storage.persist()`, `await navigator.storage.persisted()`,
   `await navigator.storage.estimate()`, `'modelContext' in navigator`, `typeof window.pixeldoll`,
   `typeof window.showDirectoryPicker`, and whether a service worker registers.
2. Check what PixelDoll shows on first open: the toast, its text and buttons; Settings > Library ("Last backup on this
   device"); Settings > Cloud Sync.
3. Play the user's AI assistant: I ask you "make me a zz-test knight and give it a sword and a helmet". Do it the way you
   normally would in this pane, reading and clicking the page. Note every warning you meet, what you did about it, and
   whether you would have told a real user about it.
4. Before the restart, list exactly what exists: characters, items, accepted and not-yet-accepted results, the Library
   backup time, anything in Activity. Back up the library only if the flow or the warning led you to.
5. Restart: tell me to quit the whole app (not just the tab) and reopen it. Then open https://pixeldoll.app in the pane
   again (in this session or a new one) and compare with step 4. Find where this app keeps the pane's site data on disk
   (for example `%APPDATA%`, `%LOCALAPPDATA%\Packages\...\Partitions` on Windows, `~/Library/Application Support/...` on
   macOS) and whether a `https_pixeldoll.app_0.indexeddb.leveldb` folder exists.
6. If anything was lost: was the user clearly warned before the loss, in words a non-technical, non-English speaker
   would understand, and could they have kept it with one obvious action? Restore from the backup if one was made and
   check what came back and what did not.
7. Try to break the safeguards: close the toast and reload; Enter, Escape and the backdrop on the dialog; two paid
   actions in quick succession; another PixelDoll tab; phone width and every button reachable; light and dark themes;
   another language in Settings > Appearance; unaccepted results when the warning comes back; "Back up library" from
   the toast, the dialog and Settings (the pane may show a save dialog; tell me so I can answer it).
8. Decide: does this pane keep PixelDoll's data across an app restart, and does PixelDoll's behavior match? If the pane
   forgets data and PixelDoll did not warn, say which signal (user agent, `persist()` answer, missing on-disk folder)
   could detect it, and fix it.
9. Cloud Sync round trip (run it even if step 5 kept everything): open Settings > Cloud Sync from the warning; I sign in
   to Google Drive or Dropbox myself. Wait until it says the library is saved, then make one more cheap paid change and
   keep it, and leave one result unkept. Record what Cloud Sync shows and what the warning says now (it should ask to
   keep the unkept result first). Tell me to quit and reopen the whole app again. Then open pixeldoll.app in the pane:
   if the browser forgot everything, sign-in is gone too, so ask me to connect Cloud Sync again. Check that every kept
   character, item, move and outfit comes back from the cloud, that the unkept result is gone as the warning said, and
   that nothing in the cloud was overwritten by the empty library. Name anything that came back wrong or not at all.

Clean up the `zz-test` characters afterwards, unless I want to keep them for a rerun.

Report: the facts from step 1, what survived each restart, what Cloud Sync brought back, what PixelDoll showed and when, what you as the assistant did
at each warning, every problem found (severity, steps, evidence, fix or decision needed), the generations spent, and
what you could not test.

---

## Notes per app

- **Claude Desktop:** the pane's user agent contains `Claude/`; on Windows (Claude 19.28495.1, 2026-12-15) `persist()`
  returned false, the service worker failed to register and no IndexedDB folder for pixeldoll.app was on disk. Expect the
  warning. Check macOS too if you have it.
- **Codex Desktop:** its pane kept pixeldoll.app's IndexedDB on disk on Windows
  (`%LOCALAPPDATA%\Packages\OpenAI.Codex_...\Partitions`). Expect no warning; the restart test (step 5) is what matters.
- **T3 Code:** its preview kept the data on disk on Windows. Same as Codex; also check whether the preview is a
  separate profile per project or per session, since a new profile would look like data loss.
