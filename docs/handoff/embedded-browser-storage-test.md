# Handoff: test PixelDoll in an AI app's built-in browser

Paste the prompt below into a new session of Claude Desktop (Code tab), Codex Desktop or T3 Code, started in this
repository on `main`. Each app's agent tests its own built-in browser. Run it once per app.

---

You are testing https://pixeldoll.app (production) in **your own app's built-in browser pane**, not in an external
browser and not through Playwright. This is an honest live test: use PixelDoll the way a real user and their AI
assistant would, and actively try to lose a user's work or get stuck despite PixelDoll's safeguards. Do not steer around
a risky button or path to keep the test clean; a safeguard that only works when nobody clicks the wrong thing has
failed. First run `git pull` and `git log --oneline -40`, and read `docs/known-issues.md` (the "Browsers that refuse
persistent storage" and "Pixel edits stay on the frames they were made on" bullets) and
`app/src/studio/storageRisk.svelte.ts`. Production must run the build of the latest `main` commit that changed `app/`:
check that the newest run of `gh run list --branch main --limit 3` passed and finished after that commit; if not, wait.

Background. A non-technical, Portuguese-speaking user asked Claude to make characters and items in Claude Desktop's
built-in browser; Claude drove PixelDoll by reading and clicking the page and spent many paid generations. The user hit:

1. Claude Desktop's pane keeps site data in memory only, so everything vanished when Claude restarted (later a power
   outage did it again). Cloud Sync brought it back once they turned it on.
2. They installed the web app from More options thinking it was PixelDoll Desktop, and Settings > AI apps showed a
   download error and an "Open PixelDoll Desktop" button that did nothing (no Desktop release exists yet).
3. After they edited an item's pixels, new moves did not use the edit.
4. The image editor refused every Save ("These frames changed after the editor was opened").
5. "Keep" refused some items ("This item or its checks changed. Open it again"), always on hand-edited "(editado)"
   copies, and on any item if clicked within about 12 seconds of opening it.
6. "Reuse the design" (posing an item onto new moves) drew extras into items: guns into shirts on pistol and shooting
   moves, boots into pants, whole pants into jackets, one shoe dropped, near-white stray pixels at hems; the quality
   check missed most of these and raised false alarms ("Some body pixels were changed by the model").
7. After every PixelDoll release, a technical "Offline setup failed: … ServiceWorker …" notice appeared with no way
   to update.

What PixelDoll does now (check each one):

- **Storage warning** (Claude's pane only, detected by `Claude/<version>` in the user agent): a warning toast on every
  visit until a healthy Cloud Sync connection keeps a copy; it comes back after PixelLab work finishes while results
  still wait to be kept in Activity (backups and Cloud Sync carry neither), or while Try on looks or the library are
  newer than the last backup. The first new PixelLab request of each visit waits in a dialog: Set up Cloud Sync, Back up
  library, Cancel (focused) and Continue anyway. It stays on top of any sheet the request opens after it, such as the
  progress of "Generate 1 move" (`34f34c8a8`). Once `https://pixeldoll.app/releases/desktop.json` lists a Desktop
  release for this computer, the toast and dialog also offer "Get PixelDoll Desktop". Today that file is a 404, so the
  Desktop offer must not appear.
- **Install and AI apps** (`f326702d4`): on a desktop browser, More options has "Get PixelDoll Desktop…", which opens
  Settings > AI apps, and "Install web app", shown only when the browser offers an install prompt; Help has "Web app
  installation help…". Neither row appears on a phone or inside PixelDoll Desktop. With no Desktop release, Settings > AI
  apps says "PixelDoll Desktop isn't available to download yet." with no Open button and no download error; once
  `desktop.json` lists a release it shows Download and Open.
- **Editing a look:** opening Standing in the image editor explains that Standing can't change there and names "Make
  copy with new look".
- **Updates in a pane that blocks service workers:** the update notice says "Reload PixelDoll to update." and updating
  reloads into the new version, after the usual checks that protect unsaved work. No "Offline setup failed" text.
- **Image editor save** (`186e34bb2`, issue 4): open any item in the image editor, draw one pixel and Save: a check mark
  and an "Undo Frame edit" entry appear, not "These frames changed after you opened the editor". Draw and Save again in
  the same session: it saves again. It matters most on a character whose held item has a stowed look.
- **Keep** (`a7b62e843`, issue 5): an "(edited)" copy made with "Make copy with new look", and any item opened in Activity
  or Wardrobe, keeps at once with "Keep without …" or "Accept as is" right after it opens, with no "This item or its
  checks changed" message. After keeping, the storage warning no longer lists it as unkept. Keep also works while a fit
  of other items runs (`21261b8b4`); when real work on this item blocks it, the notice names that move or setup.
- **Worn items on weapon moves** (`62c673793`, issue 6): clothing posed onto a pistol or shooting move no longer has a
  gun drawn into it. Held items still follow the move.
- **Cloud Sync** (`84bf99804`): after one sync, a character stops uploading again on every sync, and a first download
  into an empty library lists characters as they arrive instead of after the whole download.
- **Other extras from issue 6** (`f6c16dede`): boots under a pants hem, pants under a jacket and a pistol past a sleeve
  are trimmed from worn items posed with "Reuse the design"; a trim that removes a lot, or keeps such parts, shows a
  review note instead of passing silently. A shoe that drops in an action move is now flagged.
- **Stray light pixels and false alarms** (`64929f7eb`, `c2f1b5f00`): no lone white pixels at hems, waists and chins
  of worn items or on Try on looks, and no "Some body pixels were changed by the model" on posed frames that look right.
- For every later commit on `main` that touches "Reuse the design" or the quality checks, read its message and test what
  it claims.

What you may and may not do:

- Real generations are part of this test. I connect my own PixelLab key myself in the pane (you never type, paste,
  print or screenshot a token). Before each paid action, tell me what it does and the cost PixelDoll shows, and go ahead
  once I agree; keep it to a few cheap generations. Never resend a paid request that failed; tell me instead.
- Answer the storage dialog the way the situation calls for, including "Continue anyway", and try every other answer
  too across visits.
- Cloud Sync: opening its setup is fine; I complete any sign-in myself.
- Use names starting with `zz-test` for anything you create, and leave my other characters alone.
- If something is broken (work lost with no clear warning, a wrong or technical message, a dialog that traps the user,
  a fix that doesn't do what its commit says), find the root cause and fix it in this repository following AGENTS.md
  (track it on the board, add a regression test, run the checks it names), or tell me if a fix needs my decision.
  Another session may be working on the same files: check `git status` and the board's Progress cards first, and ask
  me before editing a file someone else has uncommitted changes in.

Do this, and record evidence (values, screenshots of the page only):

1. Identify the pane: `navigator.userAgent`, `await navigator.storage.persist()`, `await navigator.storage.persisted()`,
   `await navigator.storage.estimate()`, `'modelContext' in navigator`, `typeof window.pixeldoll`, and whether
   `navigator.serviceWorker.register('/sw.js')` succeeds.
2. First open: the toast, its text and buttons; Settings > Library ("Last backup on this device"); Settings > Cloud
   Sync; Settings > AI apps; More options and Help (install entries).
3. Play the user's AI assistant: I ask you "make me a zz-test knight and give it a sword and a helmet". Do it the way you
   normally would in this pane, by reading and clicking. Note every warning you meet, what you did about it, and
   whether you would have told a real user about it. Then:
   - open the item in the image editor, change a few pixels on a frame you can edit, and Save; then do it again;
   - Keep any result that waits in Activity, once right after opening it, once after waiting, and once while another
     item's move runs;
   - open Standing in the image editor and read what it says;
   - if I agree to the cost, add one cheap move and look at the posed items frame by frame for extras (a weapon inside
     clothing, boots inside pants, stray light pixels at hems) and at what the quality check says.
4. Before the restart, list exactly what exists: characters, items, kept and not-yet-kept results, the Library backup
   time, anything in Activity.
5. Restart: tell me to quit the whole app (not just the tab) and reopen it. Then open https://pixeldoll.app in the pane
   again and compare with step 4. Find where this app keeps the pane's site data on disk (for example under
   `%APPDATA%` or `%LOCALAPPDATA%\Packages\...\Partitions` on Windows, `~/Library/Application Support/...` on macOS)
   and whether an `https_pixeldoll.app_0.indexeddb.leveldb` folder exists.
6. If anything was lost: was the user clearly warned before the loss, in words a non-technical, non-English speaker
   would understand, and could they have kept it with one obvious action? Restore from a backup if one was made and
   check what came back and what did not.
7. Cloud Sync round trip (run it even if step 5 kept everything): open Settings > Cloud Sync from the warning; I sign in
   to Google Drive or Dropbox myself. Wait until it says the library is saved, then make one more cheap paid change and
   keep it, change a color (free), and leave one result unkept. Record what Cloud Sync shows and what the warning says
   (it should ask to keep the unkept result first). Tell me to quit and reopen the whole app again. Then open
   pixeldoll.app in the pane: if the browser forgot everything, sign-in is gone too, so ask me to connect Cloud Sync
   again. Check that every kept character, item, move, color and outfit comes back, that the unkept result is gone as
   the warning said, and that nothing in the cloud was overwritten by the empty library.
8. Try to break the safeguards: close the toast and reload; Enter, Escape and the backdrop on the dialog; two paid
   actions in quick succession; after a reload, make "Generate 1 move" on an item the first paid action, so its progress
   sheet opens while the dialog waits, and check every dialog button is still reachable; another PixelDoll tab; phone width and every button reachable; light and dark themes;
   Portuguese in Settings > Appearance (read every new message there); "Back up library" from the toast, the dialog and
   Settings (the pane may show a save dialog; tell me so I can answer it).
9. If an "Update to v…" notice appears at any point, it must be plain and actionable; use it and check the version in
   Settings > About afterwards.
10. Decide: does this pane keep PixelDoll's data across a restart, and does PixelDoll's behavior match? If the pane
    forgets data and PixelDoll did not warn, say which signal (user agent, `persist()` answer, missing on-disk folder)
    could detect it, and fix it.

Clean up the `zz-test` characters afterwards (Move to Trash), unless I want to keep them for a rerun.

Report, short and in plain words: the facts from step 1; what survived each restart and what Cloud Sync brought back;
each check in "What PixelDoll does now" and each fix commit as pass or fail with evidence; every problem found
(severity, steps, evidence, fix made or decision needed); generations spent; what you could not test.

---

## Notes per app

- **Claude Desktop:** the pane's user agent contains `Claude/`. On Windows (Claude 19.28495.1, 2026-12-16)
  `persist()` returned false, the service worker failed to register, and a restart erased everything: characters,
  the PixelLab key and the Cloud Sync sign-in. Reconnecting Google Drive brought back all 7 characters exactly; the
  unkept move was lost as warned. Expect the warning. Check macOS too if you have it.
- **Codex Desktop:** its pane kept pixeldoll.app's IndexedDB on disk on Windows
  (`%LOCALAPPDATA%\Packages\OpenAI.Codex_...\Partitions`). Expect no storage warning; the restart test (step 5) is what
  matters, and steps 3, 7 and 9 still apply.
- **T3 Code:** its preview kept the data on disk on Windows. Same as Codex; also check whether the preview is a separate
  profile per project or per session, since a new profile would look like data loss.
