# Known issues and limits

Accepted limitations and standing risks. They are not tasks: open work lives on the [PixelDoll board](https://github.com/users/Shilo/projects/7).

## Credentials and hosting

- **Offline languages are optional.** English is included in the app. Other languages can be used offline after the
  matching catalog is cached. If the preferred catalog is missing, PixelDoll opens in English without changing the
  preference. Reconnect and reload to retrieve it, or to switch to a language you have not used yet. An older open tab
  may also need to update and reload before it can load a catalog no longer served by a newer deployment.
- **Intentional shared-origin trust.** Every app on this origin may use the optional remembered `pixellabApiKey`. A
  compromise in any such app can expose it. App-generated channel notifications contain no token, and Forget clears
  cooperating open apps. Origin isolation and encryption are not part of the current UX. See
  [shared token contract](shared-token-security.md).
- **Agent-only key mode is a convention.** `npm run dev:agent` reads `.env` for AI agents; humans use `npm run dev` (no
  key path). Builds refuse agent mode; the CI guard fails if key code or `.env` reaches `dist/`.
- **A reopen at the instant the last tab closes can stall once (Chromium).** Closing every app tab activates a waiting
  update. A navigation that starts within a few milliseconds of that close sometimes never sees the activation and spins
  until reload; a reload or a new tab then loads normally. No PixelDoll worker code runs in that window, and a person
  reopening by hand is far slower. The end-to-end test waits for activation before reopening (2026-11-10 stress runs).
- **Tab names during an update.** Tabs from before and after the change to numbered titles use general guidance when
  pointing to each other. Reloading the older tabs restores named guidance. If another tab takes a number during a
  reload, the reloading tab uses the lowest available number.

## Desktop app and MCP

- **Desktop qualification runs on GitHub-hosted runners.** Each release installs the Windows, macOS and Linux packages on clean runners (Windows Server, macOS 15 on Apple silicon and Intel, Ubuntu 24.04, and Ubuntu 22.04 in a container on that runner's newer kernel), drives MCP against the live site, online and offline, and updates and uninstalls them. Real AI app clients on macOS and Linux desktops, macOS 14, and phone access through a desktop host still need verification on real machines. [Desktop research and verification](research/2026-11-29-desktop-mcp/README.md)
- **Some client profiles need manual setup.** Alternate Claude Desktop installations, custom T3 Code provider homes, or multiple candidate configurations can make detection ambiguous. Use the active client's configuration and reload it before trying a tool. If an installation path changes, update the client's command to the new location. [Client setup](agent-integration.md)
- **First offline use needs a completed online visit.** Studio and the AI app tools are cached separately. If Studio opens offline before the AI app tools finish caching, reconnect and reload to use them. [Desktop architecture](architecture/desktop-mcp.md)
- **Previews have a size limit.** A client can receive metadata with the preview omitted when it exceeds the response limit. Ask for fewer frames or directions, or a smaller scale. Use Studio Export for full-size artwork. [Desktop tool workflow](agent-integration.md#use-the-tools)
- **The Linux update prompt trusts the user's session.** PixelDoll verifies a Debian update against its release key, then asks for an administrator through its own polkit action. The root helper installs only a newer version of the PixelDoll package, and only the exact bytes PixelDoll verified, but it does not check the release signature itself. A program already running as the same user could ask through the same prompt with a package it built under PixelDoll's name. Any such program can already show a generic administrator prompt, so check what you install when PixelDoll did not just offer an update. [Desktop architecture](architecture/desktop-mcp.md)
- **A Linux update that apt stops partway can leave PixelDoll half-installed.** If apt fails after unpacking the new version, for example in a package script, PixelDoll keeps running and offers the download. The next launch already runs the new version, which then counts itself current. Installing the downloaded package again, or running `sudo dpkg --configure -a`, finishes the update.
- **A Mac update interrupted at the wrong moment can leave PixelDoll in a backup folder.** PixelDoll updates only an app on APFS, where the updater swaps the old and new app in one step. If that swap fails anyway, the updater falls back to two moves and puts the old app back if the second fails. A crash or power loss between the two moves leaves the old app in a temporary folder and none in Applications; reinstalling from the disk image fixes it.
- Silent Windows setup can leave the app and its MCP companion at different versions if another program keeps the companion memory-mapped after closing its file handle (setup exits with code 1, and running setup again after the program releases the file repairs the install).
- **Updating a Mac from Desktop 1.0.0 ends the Cloud Sync sign-in.** WebKit keeps the key that protects the saved sign-in in the Keychain under the app ID, which changed after 1.0.0. The library stays; connect Cloud Sync again once.
- **macOS first launch is not qualified.** The Mac app is ad hoc signed and not notarized. Tests install it from the disk image on GitHub-hosted runners without the quarantine flag. Opening a browser download through Gatekeeper's Open Anyway, and updating such a copy, still need a manual check on a real Mac.

## Cloud Sync

- **GitHub team libraries use one active destination per browser profile.** A private initialized repository is required.
  Branch rules that require pull requests prevent team writes. Export to GitHub can open a pull request for review.
- **GitHub repository visibility applies immediately.** PixelDoll checks it before publishing, and GitHub checks the
  expected branch head atomically. A GitHub administrator can change repository visibility independently.
- **Remote deletions wait for open character views.** Switch away from the character in all local tabs to let the
  next sync apply a remote deletion.
- **Cloud Sync requires Web Locks.** Browsers without them keep changes on this device. You can still edit locally,
  import a downloaded copy, and disconnect the device. Use a browser with Web Locks for automatic sync.
- **Publishing checks for missing cloud history and item files.** PixelDoll repairs missing files it still has locally
  before publishing. Idle sync does not audit every cloud file, and older history needs a surviving copy to recover.
- **GitHub sync may take several minutes for large first uploads.** The browser stages the batch and sends each distinct
  changed blob through GitHub's rate-limited API. Git history keeps old snapshots. To start a smaller history, use a
  fresh private repository and keep the original available as long as collaborators need it.

Cloud Sync is visible to everyone and offers recovery from a downloaded copy. Connection options appear as the owner
registers the Google, Dropbox and GitHub sign-ins (docs/handoff/cloud-save/owner-checklist.md).

- **Safari and installed web apps have separate libraries and sign-ins.** Start and finish Cloud Sync in the same
  browser or installed app. If a provider returns you to Safari instead of the Home Screen app, retry inside the
  Home Screen app or use Cloud Sync in Safari. [Apple web app behavior](https://developer.apple.com/videos/play/wwdc2023/10120/?time=884)
- **Safari can clear local website data after seven days of browser use without a visit that interacts with the site.**
  Reconnect to recover work that reached your cloud library. Home Screen web apps are exempt from this time limit.
  [WebKit tracking prevention](https://webkit.org/tracking-prevention/#intelligent-tracking-prevention-itp)
- **Merges preserve complete versions.** Independent items and outfits can merge. Two changes to the same item keep one
  live and the other in a conflict note. When a merge would separate a move from its body frames or an equipped look from
  its artwork, Cloud Sync keeps both character versions for review.
- **A character deletion applies only to destinations with shared revision history.** If this device deletes a character
  before sharing a revision with a destination that already has that character ID, Cloud Sync restores the cloud copy
  and Studio shows a notice. Delete the character again after it syncs to apply the deletion to that destination.
- **Try on batches stay on the device that generated them.** Accepted Wardrobe items sync, and completed Try on looks can travel in a manual Library backup.
- **Old revisions and artwork are never pruned in v1.** Each change adds about 15 KB per changed item. Retention is built
  only if real libraries need it.
- **Import a downloaded copy adds only characters this device lacks,** and reads ZIPs up to 64 MB and 5,000 files each.
- **Cloud recovery needs a connected, writable library.** Use Recover from cloud in Trash to find synced versions of
  deleted characters, items, and States. Downloaded cloud folders import live characters only. Cloud history includes
  saved artwork, while drafts and unsynced edits need the original device. If a saved part does not fit the live
  character, recover the saved character as a separate copy.
- **Personal cloud copy deletion uses PixelDoll's reserved paths.** Keep unrelated files outside the marker path and the
  generated sync filenames under `devices/`, `revs/`, `objects/` and `packs/` in that folder.
- **A missing Google Drive folder** pauses a device that has published to that destination. Confirm Rebuild to republish
  the copies and history still available on the device. Writers can also rebuild a missing GitHub team library after confirming its repository.
- **Two first-time Drive connections can create separate folders** if Drive has yet to show each device the other's folder.
  Once Drive listings catch up, PixelDoll reads both folders. Keep both folders because either can hold artwork or history.
- **If the Google sign-in helper is down or over its free daily limit,** Google Drive sync pauses with Reconnect-style
  status after real failures; local work and Dropbox are unaffected.
- **Losing the Google OAuth client** (suspension or recreation) leaves the files in Drive but invisible to a new client
  under `drive.file`. Download the folder from Drive and use Import a downloaded copy.

## PixelLab credits and API

- **Credits are real money.** Query the balance before paid work. Creating a character costs about 2–5 gens up to a
  128 px body (the Default standing views only). **Add a move** estimates the selected model, motion source, frame count,
  and drawn views before items and retries. Some calls bill dollars; estimates are not caps. Lost responses may have run or charged and are never
  auto-resent.
- **Skeleton V3 has no separate End input.** Loop still controls exported playback. For text-driven Skeleton V3 Moves,
  Studio first generates motion to measure joints, then sends the poses to the Skeleton V3 renderer. An unavailable
  managed character uses standalone motion when the route is quoted. A paid managed submission that fails after the
  ownership check is not automatically replaced with a standalone submission.
- **Unknown paid outcomes.** Three Cast body joint-measurement outcomes remain unknown and cannot be reconciled (the
  synchronous endpoint returned no job IDs to query); do not infer their charges from
  the shared balance or resend them. Fitting records both generations and USD, including rejected attempts and explicit
  retries. See the [shared-equipment ledger](testing/shared-equipment-2026-10-22.md).
- **Interrupted State generation can require discarding the attempt.** Finished views can be kept and the remaining
  views quoted again only when Studio can prove those batches were never queued. If work stops after a batch is reserved
  but before its queue record is written, Studio will not resend it. Review Activity before deciding whether to discard
  the attempt and approve a new generation.
  Library backups preserve saved art, not pending State attempts or their job receipts.
- **Original generations depend on the device.** The Library download zips the raw results still kept in this device's jobs
  ledger for requests a saved character names. Finished records are pruned after a week and "Clear finished" sweeps their
  images, so older results, discarded drafts and deleted items cannot be recovered. Library backups carry saved
  characters and completed Try on artwork, including completed frames from partial fits. Restoring a backup keeps those
  results available without restarting their requests. The generation ledger stays on the device.
- **Canceling a managed State does not guarantee a refund.** In a trial-account check, PixelLab reported cancellation
  and $0 job usage, but the child later completed and the balance fell by 10 generations. Do not retry uncertain jobs
  or use that cancellation receipt as proof of no charge.
- **A failed AI operation may still be charging.** A Move that stops (for example on a frame overflow) leaves requests
  already sent running at PixelLab, and their usage arrives later. Until it does, the operation's receipt says
  `chargePending`, `get_activity` counts those requests in `session.pendingCalls`, and the AI budget keeps the whole
  reservation. A sent request PixelLab reports no usage for counts as unknown, never $0, so the budget also keeps the
  maximum. In the 2026-12-06 Ranger run the balance fell $0.35 more than the recorded charges. Four
  `/characters/animations` jobs from two failed attacks were still running when their receipts settled. Recorded
  motion jobs also reported only about $0.01 each. Comparing with PixelLab's usage history would show which cause applies.
- **API drift.** Template list, prices and Pro/Pro Flash behavior change; the OpenAPI snapshot in `research/pixellab/`
  is from 2026-10-20. The [November 2 contract capture](research/pixellab/2026-11-02-managed-custom-v3-contract.json)
  supersedes its managed custom `/characters/animations` description; see the folder's [contract note](research/pixellab/README.md).

## Generation and quality

- **Animal actions depend on how the body was made.** A four-legged character created in PixelDoll records its body
  (`rig.template`), so New move offers PixelLab's native gaits and PixelDoll's described animal actions on PixMiniMax and
  V3, priced without joint checks; Skeleton V3 and the animal skeleton clips stay unavailable. Its States are not measured
  either, so gear without frames for a pose such as Sit stays hidden there until it is drawn. A linked PixelLab animal
  whose body PixelDoll never recorded keeps the bear, cat, dog, horse and lion clips through the tested template path, but its frames get the
  humanoid 18-joint checks, which may flag or misplace joints. A saved animal clip redraws as itself only while the
  PixelLab link that drew it is current. [Template study](research/2026-12-11-pixellab-move-templates.md)
- **Template moves are qualified on the mannequin body, in south, east and north only.** PixelLab template IDs are
  per body template. Humanoids use `mannequin` and four-legged characters use `lion`. An imported PixelLab character made from
  another body template may refuse any template the Studio offers (`MOVE_TEMPLATES` in `routes.ts`) with a free 422.
  Diagonal views, clothing and held items were not part of the blind study. See the
  [template study](research/2026-11-24-template-study/README.md).
- **The Walk template is stronger in east than in south.** It won every east sheet. In south, the described walk won
  two of three seeds. Template frames can also sit 1 to 4 px from the standing art before the re-render, so watch for a
  small jump between Standing and a template move.
- **Described loops lose only exact standing seam frames.** A looping described move that opens or closes on a copy of
  the standing pose drops that frame. A seam that merely pauses near standing is kept, and can still read as a hitch.
- **Generated States and their equipment still need visual review.** A successful joint fit does not guarantee that
  props persist in a Move made from a State or that equipment stays aligned and free of stray pixels across facings.
  Review the State and Move separately before relying on them. See the
  [live alignment results](research/2026-11-18-pixeldoll-states/live-routing-matrix.md#production-studio-managed-state-to-saved-move).
- **V3 and PixMiniMax moves keep their body artwork.** Equipment uses poses found on those frames, so a successful
  body generation can still leave an equipment layer that needs review.
- **Automatic dye correction trades coverage for detail.** Close, unambiguous owned shades can be matched to the approved standing palette. A clip-wide veto keeps an existing visible RGB boundary from collapsing, so some generated shades remain outside exact dye ramps. This does not identify semantic pixel ownership or recover a missing motif. Global palette snapping remains unqualified. See the [palette experiment and boundary safeguard](research/deep-paperdoll-target-palette-2026-11-06.md).
- **Thin held-item fragments can be lost inside an allowed mask.** Conservative outline and held-component cleanup can
  remove valid rear handle or pommel pixels. Mask containment limits where pixels may survive; it is not a semantic
  weapon matte. Proposed restoration Rules A/B remain deferred because they restore known body-rim false positives.
  See the [joint reassessment](reviews/2026-11-02-joint-review-reassessment.md).
- **Experimental art still needs visual acceptance.** The east axe retains its complete head and geometric body contact,
  but raised fists merge with the skull, some hip grips are ambiguous, and body/lighting changes can pop. The starter
  attack may read as a punch and crouch rather than a chop; walk faces vary between frames. Rejected breathing idle also
  shows reported belly inflation and mouth artifacts. These still-image observations do not justify repainting frozen
  bodies or promoting an equipped preset. See the [complete-session review and disposition](reviews/2026-11-02-complete-session-counter-review.md).
- **Research spending has separate ledgers.** The starter enforces its local 150-unit motion counter. Remaining user
  allowances and older campaigns are reconciled manually; that counter is not a cross-campaign account cap. Estimates
  do not limit provider billing. A missing job record is not proof of non-submission and cannot release an uncertain hold.

- **The eight-direction starter pack is experimental and body-only.** One humanoid style and camera were tested.
  Standing idle reuses the frozen reference; generated breathing added unwanted effects and was rejected. Walk and the
  curated attack retain native artwork, but other proportions, cameras and body shapes are unqualified. The pack contains
  no weapon layers and does not replace Studio's default generation route. See the
  [starter evidence](research/2026-11-02-eight-direction-starter-pack.md).
- **Matching walk cadence does not prove planted feet.** Live walking now follows analog movement strength, fixing the
  half-speed movement/full-speed gait mismatch. Absolute stride speed still depends on sprite scale, projection and the
  destination game. The reviewed east sample had a 0.75 px boundary residual at an explicitly chosen native speed, while
  each held frame still represented 2.25 px of travel. Hidden or ambiguous feet remain unmeasured; neither result is a
  universal contact threshold. See the [closeout and measurements](research/2026-11-02-animation-closeout.md).
- **Held-item guards validate geometry, not anatomy or perspective.** Unmarked/off-body targets, transparent rigid-source
  anchors and known source clipping are blocked. These checks cannot identify fingers, supply hidden-hand positions,
  create missing directional weapon artwork or detect an axe head already absent from its source PNG. Native frame art
  and source/view-specific visual review remain necessary before equipped attacks become default presets. The single
  authored east axe is not evidence that weapons work correctly in all eight views.

- **Experimental motion retargeting is not universally qualified.** The dev-only Motion Lab now covers all 54 available native body/action/view profiles and supports authored contacts, measured soles and explicit weapon grips/masks. Equipped attacks and rendered foot planting still fail in some cases. A two-frame frozen-body grid repair is promising; full-clip quality, independent west/diagonal artwork and repeatability remain unqualified. Two older experimental walk reviews are retained. See the [targeted results and limitations](research/2026-10-28-motion-targeted-authoring.md).
  The [controlled November 1 comparison](research/2026-11-01-workflow-reconciliation.md) favors managed custom V3 body motion, but its equipment test adds a new hand and fails after weapon extraction. Exact protected pixels do not establish correct grip; neither route is a qualified Studio replacement.
  The [November 2 weapon-aware experiment](research/2026-11-02-weapon-aware-grip.md) deliberately authors the gripping hand and reuses known original body pixels elsewhere. Production inpaint extraction now enforces the exact submitted mask, including through cleanup and body cuts. Inside-mask anatomy, hidden grips, other views and transfer to other bodies still require review; the new custom-body workflow remains experimental.
  The later [clean-grip control](research/2026-11-02-clean-grip-qualification.md) removed the old sword cue, protected all body pixels and supported complete desired heads in narrow masks. It still omitted one axe head and changed the other shaft. Both raw artwork and extracted layers fail; no full-clip or repeat was purchased. Presets remain unqualified despite exact pixel preservation.

- **Generation is not bit-repeatable.** Same request + seed ≠ same pixels, so base frames are frozen and never
  regenerated; changing the base (`baseHash`) makes existing items stale.
- **Standing gear models can produce different designs.** Automatic uses Pro Flash for eligible characters with one drawn
  direction, including a mirrored opposite direction. The live samples confirm charges and usable output on the tested
  gear. They do not establish matching design quality between Pro Flash and Pro across all categories or prompts. The
  AI model choice in Advanced offers Pro for the standing design. See the
  [live routing and item evidence](research/2026-12-01-low-direction-items/README.md).
- **Try on looks from Pro and Pro Flash are less proven than Inpaint V3.** Choose for me keeps Inpaint V3 (or Pro where
  no Inpaint V3 count fits the frame or the plan, such as Tier 1 above 128 px), which passed
  every tested look. Pro edits and Pro Flash sheets stop at 9 looks, the most the live tests covered. Pro looks can
  resemble each other. Pro Flash sheets stop at 192 px because 240 and 256 px sheets drifted, and at 80 px half the
  looks on a 160 px sheet needed a look for changed body pixels. Pro Flash stays with worn and rigid gear until held
  looks pass on a rigged character. A [live cape test](research/2026-12-04-try-on-models/README.md#long-requests)
  verified the shorter wording, including a Pro reference. Some designs showed very little cape from the front
  even though extraction passed. Review the artwork before keeping a look.
- **Mirrored directions flip handedness and one-sided items** (west holds the sword in the left hand; an eyepatch, a single
  pauldron, a side part or a quiver on one shoulder moves to the other side). New forms default to Top-down 8, which
  mirrors the west views; Unique 8 or turning off a mirror gives independent views, and old projects stay mirrored.
  Independent views avoid the forced flip, but generated anatomy and grip still need review: the idle sword keeps a
  west-profile ambiguity, and the repaired Slash keeps its item review warnings. An item-only toggle cannot repair old
  flipped actions.
- **The hand covers the grip of a held item.** The body stays frozen, so a sword or lantern is drawn as two layers: the part
  off the body behind or beside it, and the part over the body on top of everything. Where PixelLab draws the fist over the
  grip, those pixels stay body, so the grip shows under the fingers, as a real grip would. The layering cuts nothing from the
  item at the grip; extraction cleanup can still drop small detached parts elsewhere.
- **Two-handed items are drawn in one hand.** Main hand is always the character's right hand and Off hand the left;
  left-handed characters are not supported. A **Two-handed** item takes both hands (the other hand's item comes off), but the
  frozen body is never redrawn, so the item stays drawn in its own hand: both hands hold it only in frames where the move
  already brings the hands together, and idle and walk carry it in one hand. No check tells a fist on a handle from a blade
  passing near a wrist; review those frames by eye. A two-handed item is never re-fitted for free onto another body (the
  re-fit moves an item by one wrist), as for any item that hides a slot.
- **A matching weapon for the other hand is drawn again.** **Make one for the Off hand…** reuses the description, not the
  pixels, so the pair can differ in small details.
- **A west main-hand item may cover the legs.** In a drawn west view the main hand is the far hand, but an item is split
  only into the part over the body and the part beside it, so a main-hand blade drawn across the legs stays in front of
  them.
- **Side views can put an Off hand item in the main hand.** In east views PixelLab sometimes draws a lantern, shield or bow
  in the hand nearest the viewer, the sword hand, instead of the far left hand behind the body. The hand check
  (G8) flags it for review; keeping the item keeps the wrong hand, and a mirrored west copies it. Try again or a repair of
  that view draws a new one (2026-11-07 live test: the lantern in east).
- **Historical item QA.** Older saved items lack replaceable checks; after an edit they stay marked for review with an
  explicit incomplete-check notice. Retained historical totals may omit old additions or include replaced frames until
  all older coverage is replaced. No paid recheck or silent reconstruction is performed.
- **A view kept without joints has no equipment.** When PixelLab finds no joints on some body frames of a move (new,
  replaced or a single redrawn view), its review offers Keep without fitting items for free: those views' body frames are
  saved as drawn, with no poses, and only those views are marked to make again before items can be fitted there. Item
  offers name the skipped views. Joints are never invented; the only inferred pose is one bridged interior frame, which
  the review discloses.
- **Retrying a long item move can reuse verified batches.** Finished batches with matching inputs stay in the move,
  and Generate again quotes the remaining work. When the original inputs for an older saved batch cannot be verified,
  Studio keeps those frames and stops before requesting a purchase.
- **A shifted repair batch does not stop the rest of the repair.** When a batch of a split equipment repair comes back
  1 px off, the remaining batches still run, then the whole repair waits in its review with the shift listed (G10):
  Keep current leaves the item as it was, Use repair keeps the new frames with that warning. Spending no longer stops
  early after a shift; those batches were priced and approved when the repair started, and nothing is sent beyond them.
- **A few item colors have no safe key color.** Items are drawn on a single-color stand-in body (green, else magenta, else
  blue, else azure) and separated by that color. An item whose words ban all four keys keeps magenta, and parts in those
  colors can be removed as if they were background. Two words can be enough ("a teal and red tunic": teal bans green, blue
  and azure). Colors the prompt never names (goblin-green armor) are now measured on the dressed views: a view whose colors
  lean toward the key gets a review note and Try again uses a measured key. The measure misses collisions that leave few
  near-key shades (one recorded magenta jester at 2 to 6 %), and the two recorded collisions it catches read 21 to 29 %, just
  above the 20 % note threshold.
  Workaround: describe one color differently, or review the item. Azure sits near blue-gray steel shading: steel stays gray since the
  round 3 despill fix (a green and purple plume on a steel helmet, a tabard over steel plate).
- **Combinations of body cuts.** Exports include the union of hidden body pixels for every valid equipment combination, including mirrored views. At most 256 body variants are generated. An inventory needing more combinations fails before generating sheets and asks for fewer designs that hide body pixels. Items made before round 3 keep showing the ears until re-dressed. See the [combined cut qualification](research/deep-paperdoll-ownership-followup-2026-11-06.md).
- **Long held items behind the body.** Since 2026-11-07 the part of a bow or spear that reappears past the body is kept
  (the frozen side-view bow keeps all its expected pixels; it lost a limb in 6 of 8 frames before). Bows may still turn
  against the hand in the side view; some of these clips are real flips of the bow, so the turn check keeps flagging them. An upright-bow wording looked better but did not reduce failing
  clips enough (round 3 arm V).
- **Bare bases vary by seed.** New characters are drawn fully bare; some seeds add tattoo-like blotches, gray skin or a
  background scene, and PixelLab occasionally adds a hair tuft or smoke to single animation frames. Re-roll the character
  ([bare-skin wording](research/bare-skin-base-wording-2026-10-25.md)).
- **Small accessories seen from the front only.** An empty back view of a small item (glasses from behind) is a review
  warning, not a re-roll; an empty front or side view always fails, so a small item worn only at the back of the head (a hair
  clip) fails its front view and ends in review ([round 5](research/lexingel-paperdoll-findings-round5-2026-10-25.md)).
- **Action poses invent props.** Slash poses draw swords and motion streaks even for helmets and capes; cleanup removes them
  from the saved layers, but streaks across the face can still fail the helmet's consistency check. Changing the action
  wording had no reliable effect (round 2 arm A). The body move itself is
  not immune: a slash body rendered on 2026-11-08 kept a sword in two side-view frames and a sliver in one front frame
  despite "empty hands, no weapon, no props, no effects", and the body has no prop cleanup. Its review note now names
  a weapon, prop or effect as a possible cause of colors missing from the standing body; a small prop, or one in body
  colors, is not caught because the color check measures the whole move
  ([prompt trim A/B](research/2026-11-07-paperdoll-cycle/prompt-trim-ab.md)).
- **PixelLab sends the start frame back on managed moves.** Despite `keep_first_frame: false`, pixminimax returned 9
  motion frames for 8 on every described move on 2026-11-08, frame 0 being the standing view. That view is the one
  PixelLab registered, which need not match ours (Fix frames, Adjust frame, an outfit drawn at creation; reported
  2026-11-23), so the app drops exactly one extra leading frame by position and records its silhouette overlap with our
  standing (`motionEcho.maskIoU`) as evidence, never as a check. Any other count still stops the move before the body is
  drawn. The managed walk template sends no `keep_first_frame` flag and is treated the same way: an extra leading
  frame no longer has to match our standing pixel for pixel ([prompt trim A/B](research/2026-11-07-paperdoll-cycle/prompt-trim-ab.md)).
- **Default-only characters (round 10, D26).** All standing views arrive together, because PixelLab draws every rotation
  in one job; the creator cannot show them one by one. The pivot comes from the standing south view (`default/south/0`),
  not from the first idle frame as on older characters, and moves added later keep it. Each move gets a new random
  seed; the character's seed no longer reaches its moves, so an earlier attempt cannot be reproduced.
- **Items made before idle and walk exist** (a Default-only character) have no frames for those moves until the user
  selects them after reviewing the move or uses each item's priced offer later.
- **Followed frames are approximate.** An item without frames for a move can follow its slot's joint
  ([joint follow](architecture/joint-follow.md)): its Standing frame is moved, and for hands turned, with the joint. Cloth
  sway, grip changes, depth swaps (a blade drawn over the body in a backswing) and foreshortening are not drawn, and an
  attack swing can miss the real weapon path by 10 to 30 px. Only a generated move draws it exactly. Paired slots (boots,
  gloves) follow one side, so on an upright body feet and other risky slots are off by default. A State without joints keeps the item hidden
  there. In a move without joints a worn item follows the body's own pixels under it, and hides where they no longer look
  the same, as leg wraps do on a walking horse; a humanoid's back item and stowed look then follow the body outline. A loose
  piece, such as a stirrup beside a wing, can float in frames where that part of the body moves away. A mirrored facing with its own item art keeps the body pixels its source facing hides, even in
  followed frames, since body cuts exist only for drawn facings.
- **Check held items while walking and attacking.** For a single connected weapon that follows the hand and lies
  entirely behind a single body layer, PixelDoll brings the pixels crossed by walking legs forward in the layered attack.
  The upper sheet is shared across walking frames, so those pixels may appear above clothing too. Authored and
  hand-edited layers, disconnected artwork and partial follows keep their original split and may still clip.
- **Small held objects can vanish behind the body in the back view.** Held items are no longer forced to point down: a red
  dot on the intended wrist picks the hand and the item's own description decides how it is held (a candle stays upright).
  A small object carried in front of the body can then be hidden in the standing back view, and the back-view moves may
  invent it, sometimes in the other hand; the hidden-view and hand checks flag those frames for review, and Try again draws
  a new one. See the [hand wording A/B](research/2026-11-07-paperdoll-cycle/hand-wording-ab.md).
- **Dark thin items over deep skin can lose pixels on non-green backgrounds.** The outline guard drops dark generated pixels
  over dark body pixels because PixelLab's redraws of the stand-in body are dark too. On the green background a dark strap
  is kept when it forms a straight line in a non-green color (a 1 px black strap keeps about 94 % on the deepest LPC tone),
  but on magenta, blue and azure backgrounds, and for dark bronze or teal straps, the old gap remains (as low as 32 % on the
  deepest tone). See [rim guard and skin tone](research/2026-11-07-paperdoll-cycle/fairness.md).
- **Near-black outlines tinted toward the key are recovered only when the stand-in does not use that shade.** PixelLab
  draws dark item outlines over the body in a near-black shade of the key (green (4,19,0)); they are kept when they touch
  the item, unless the same shade also appears on the bare stand-in 3+ px from the item, which marks it as the stand-in's own
  outline (magenta draws its outline that way). A stand-in outline seen only next to the item is still kept (about 4 neck
  px per frame on one magenta tunic walk view), and one stray far pixel of the item's outline shade costs that view its
  recovery (1 hair view in 356). Item outline px that stay within 40 of the key ramp are still keyed out, so long braids keep
  short dashed gaps (about 13 px per walk frame); a flat bright mannequin with no dark shades avoided this in a live test but
  made the model draw olive folds into red cloth, so it was rejected. See the [chroma key reference](research/2026-11-09-paperdoll-video-review/chroma-key.md).
- **The body outline can show 1 px beside posed garment edges.** On posed frames the base's dark outline (sometimes a
  sliver of shirt or skin) can sit just outside a torso garment, boot or cape edge, so the edge reads 2 px thick and flickers
  in motion (torso garments 1.77 px per frame; 30 % of posed torso frames have 3 or more). Hiding those body pixels fixed
  boots and capes but not torso garments, and would multiply exported base variants past the export cap, so it was not
  adopted. See the [paper-doll system review](research/2026-11-10-paperdoll-system-review/README.md#3-the-1-px-rim-qualified-and-rejected).
- **A 1 px key-tinted fringe can stay on item rims next to transparency.** Despill now only touches saturated, very dark or
  bright-key-adjacent tinted pixels, so blue-gray steel keeps its color on azure and blue keys. A faint fringe whose only removed
  neighbor is dark keeps its tint: 31 olive pixels on one frame of a red cloak on the green key (they were grayed before; the right
  color would be the cloak's dark red). See the [chroma key reference](research/2026-11-09-paperdoll-video-review/chroma-key.md).
- **The gray-smudge check (D1) compares views.** With three or more drawn views, a view is flagged only when it is much
  grayer than the item's least gray other view, so a neutral emblem drawn in every view passes. A smudge the provider adds
  to every view is therefore not flagged; items with one or two drawn views keep the stricter per-view rule. Lit gray px
  whose color is drawn in at least two other views count as design, so a smudge close to such a gray part (or one drawn in
  three or more views) is missed too: all 8 such synthetic smudges that the older rule caught. See the
  [word-list review](research/2026-11-07-paperdoll-cycle/review-word-lists.md) and the
  [2026-11-10 review](research/2026-11-10-external-layer-research-review/README.md).
- **One wrong dressed view can save as clean.** The dress call draws one keyframe per drawn view, and every item check
  compares a direction only with its own keyframe. A view drawn wrong is posed into that whole direction, passes every
  gate and auto-saves.
  - Live 2026-11-10: 3 of 79 views across 25 dress calls. The back of "a red cape" came out dusty rose on one seed and
    maroon on another (2 of 3 seeds), and a robe was drawn open in one view. All 3 items saved as clean.
  - Rejected checks: leave-one-out palette distance (one dress call shares one palette, so a recolor only reweights shared
    colors), extent and area outliers (fox tails, backpacks and cape backs legitimately differ by view), and a weighted
    foreign-color share (caught the cape, but its margin over a legitimate front-only crest was 0.056 on one prompt).
  - Item-specific prompts or notes, such as "check the back view" for capes, are rejected: they assume what the item is
    from its wording.
  - Workaround: inspect every direction before exporting; Try again redraws the item.
  - Revisit with more independent failing prompts before testing another check. See the
    [2026-11-10 review](research/2026-11-10-external-layer-research-review/README.md).
- **Garment regions use a 1/255 red and blue nudge** to keep shirt, shorts and detail colors disjoint (D10). Invisible, but
  it alters PixelLab pixels; upgrade path = per-layer region mask in the manifest.
  - A character split before Details existed keeps its two materials: the shirt and shorts colors still reach its gray eyes,
    hair and feet. Workaround: create or import the character again.
  - Without tracked joints the waist is a guess from the standing picture, so a deep crouch can put the line too high. In a
    figure below 75 % of the standing height the place of the head is unknown too, so gray hair there takes the shirt color.
- **The authored east axe is an experimental import.** Its full clip can now be opened and inspected in Studio, but only one body/view is supported and rear-foot contact is unknown in two merged poses. The source PNGs and Studio's garment-tagged images have distinct pixel identities. See the [Studio integration evidence](research/2026-11-02-studio-axe-integration.md); it is not a universal preset.
- **Stowed looks (Stow) are an MVP.** See [the implementation log](research/2026-12-07-weapon-holstering/implementation-log.md).
  - A mirrored west facing mirrors east, so the hilt shows over the other shoulder there.
  - Side views show the item edge-on. New stowed looks preserve thin strokes when shrinking the artwork.
    Gaps in the original can still show. Use Edit image for a free repair or Redraw to update a saved look.
  - On very small bodies (32 px frames) the resized item can look rough; Redraw or Edit image.
  - A look moves with the back but does not tilt with the torso.
  - A move with no joints in a facing (every move of the demo's copy) places the look, and a cape that follows the back, by
    the body's pixels under it, or by the body outline where those no longer look the same: approximate, and flagged in item
    details and export notes. By the outline, walks stay within 1 to 2 px of the joint placement; a frame with an arm above
    the head can be 5 px off. States without joints, and moves with joints in only
    some frames, hide it.
  - Unity import of `@stowed` paths and the native Unity stow check have not been run in a Unity Editor (none is
    installed on the workstation). The native Godot stow checks pass on Godot 4.7.2.
  - Copying an item to another character drops its stowed look.
  - PixelLab sometimes draws a weapon upside down. A sword with a clear crossguard is turned for free; anything else (an
    axe, a plain blade, a staff) keeps the drawn way up, so Redraw or Edit image.
  - Placement improvements reach a saved look only when it is redrawn (paid), as only the placed art is stored. See
    [why](research/2026-12-07-weapon-holstering/upright/design.md#why-the-master-is-not-saved).
  - By design, attacking never draws a stowed weapon (Studio Play and every runtime): the attack swings empty handed
    with the weapon on the back. A game that draws weapons to attack calls setStowed(false) first.
- **Pixel edits stay on the frames they were made on.** The image editor and Fix frames change only the moves and
  facings edited. Fitting an item to a new move poses its saved Standing design, not its Standing frames, so a
  hand edit (a cleaned Slash arc, a repainted sleeve, Standing itself) is not fitted onto new moves; the editor says so
  on an item's Standing frame. Frames an item follows the body with instead (joint follow, the stowed look) are posed
  from its current Standing, so a Standing edit shows there. To give new moves a
  new look, use **Make copy with new look…**: a copy made from Standing whose views pass the fitting checks can be fitted
  to new moves.

## Library backups

- **Browsers that refuse persistent storage can erase the library.** PixelDoll asks every browser to keep its storage on
  each launch; Chrome, Edge and Brave decide silently from engagement, bookmarks and installation, and Firefox asks the
  user. The browser pane in Claude's desktop app refuses and keeps site data in memory only, so the library is gone once
  Claude restarts (Claude 19.28495.1 on Windows, 2026-12-15; one user lost about 75 generations this way; untested on
  macOS). Codex desktop's in-app browser does keep it on disk. In Claude's pane, until a healthy Cloud Sync connection
  keeps a copy, the Cloud Sync reminder becomes a warning on every visit (even with no characters left, and even after
  Don't remind), and the first new PixelLab request of each visit waits for the person to continue, back up or set up
  Cloud Sync. A closed warning comes back once PixelLab work finishes, even with Cloud Sync connected, while results
  still wait to be kept (item drafts, move, state and appearance reviews, unfinished creations: no backup or Cloud Sync
  carries them) or while Try on looks (never in Cloud Sync) or the library are newer than the last backup. A Keep made in
  another tab updates the warning only after the next finished work or reload, and work that saves nothing, such as
  prompt Enhance, also brings it back. Cloud Sync's sign-in there is also erased on restart, so the person signs in
  again to get the copy back.
  Settings > Library shows when this device last made a backup; a browser download counts as soon as it starts.
- **One backup ZIP holds up to 500 valid characters and 5,000 ZIP entries.** The `backup.json` index takes one entry.
  With no retained archives or debug files, at most 4,999 distinct artwork blobs fit. Shared artwork counts once per
  pixel hash, and each attachment takes another entry. The finished ZIP, including headers, must be at most 64 MiB
  (67,108,864 bytes). Restore also checks a 128 MiB expanded ZIP total, a 64 MiB expanded limit per entry, and a
  67,108,864-pixel total for distinct artwork. Per-character validation caps logical layer pixels at the same count,
  including repeated frames. [Backup size card](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=314068449)
- **Large-library verification (2026-11-28).** A temporary Chromium self-test used the bundled `s2` demo's seven items,
  two moves, and four facings to build 19 artwork variants and fill out the library with intentional clones. The
  18,291,195-byte ZIP contained 500 records and 4,999 unique PNGs. Restore into a fresh browser context preserved all
  saved records, including presets and what each character was wearing, and matched the bytes of every PNG. Composed
  frame hashes matched for the two sampled characters across all moves, facings, presets, and current outfits.
  Restoring the same ZIP again skipped all characters. After a local edit, restoring made one renamed copy, kept
  the edited record intact, and reused the stored artwork. The next restore skipped the renamed copy too.
  Export and read both rejected 501 records, 5,001 entries, and a ZIP of 64 MiB plus one byte. A separate backup
  padded with a synthetic debug entry reached exactly 64 MiB and read successfully. The expanded ZIP and pixel
  limits above are from the implementation. This probe used desktop Chromium storage with space available.

## Exports

- **Pause game editor saves while publishing to a project folder.** PixelDoll rechecks the destination after
  recording a new path, compares existing bytes again after hashing, and checks for changes during staging.
  A retry asks before filling an empty file left by an interrupted write.
  Browsers cannot reserve a new path or make that final check and replacement one operation. An empty file
  created at the same instant, an indistinguishable empty replacement, or an edit after the last check can
  still be overwritten. Keep a backup of external edits.
- **GDevelop State playback was verified only in the exported web game**, not in the desktop editor UI or a desktop build.
- **Project folder: one folder per Unity game.** Characters linked to one folder share one Unity runtime in
  `pixeldoll-unity/`. Two different folders side by side in one Unity project would each install it, and Unity stops
  compiling on the duplicate assembly. PixelDoll refuses Unity folders that nest, but a browser cannot see folders side by
  side, so the Unity guide asks for one folder per game.
- **Unity generated assets you edit stop updating.** With a project folder, the shared Unity importer leaves a generated
  prefab, controller or clip, or a sheet's import settings, that you edited alone (it logs a warning) instead of rebuilding it, so that character no longer
  picks up changes until you delete its `unity/Generated/` folder. Customize a prefab variant instead. The ZIP importer
  still rebuilds `unity/Generated/` on every re-export. Use the generated prefab rather than sprites of the layer sheets: the
  importer slices those sheets itself, so a reference to one of their sprites is lost without a warning.
- **Project folder: RPG Maker sheets need the game's main folder.** RPG Maker loads characters only from `img/characters` (MZ,
  MV) or `Graphics/Characters` (VX Ace, VX, XP). PixelDoll looks for that folder when a folder is chosen and keeps the sheets
  there, with their own record. Any other folder, and one linked before 2026-12-23, keeps them in the character's subfolder
  to copy by hand; **Change folder** and the game's main folder fixes it. Sheets of deleted outfits stay, like every file.
- **Project folder: GDevelop keeps its runtime per character.** GDevelop's controller lives in each character's
  `game.json` events, so there is nothing to share on disk; merging the same character twice into one GDevelop project
  still collides on object and resource names.
- **Project folder: a runtime update is written file by file.** If one stops part way (a locked file, a crash), the
  `pixeldoll-<engine>/` folder holds a mix of old and new files until the next publish finishes it; older tabs stop
  meanwhile. Each file is replaced in one step, so no single file is ever half written.
- **Project folder: an older tab stops instead of downgrading.** Once a newer PixelDoll tab has updated a folder's shared
  runtime, older tabs pause that folder with a Reload message. Separate browser profiles do not share PixelDoll's records,
  so another profile sees the runtime as files it did not write and asks before replacing them.
- **GitHub export: files from exports before its record stay.** A folder exported before PixelDoll recorded its files
  (`.pixeldoll-export.json`) is adopted at the paths the next export writes. Files only an older export wrote, such as a
  deleted move's sheets or the old `sprites/` layout, are listed as left as is and stay until you delete them, because
  nothing proves PixelDoll wrote them. The same goes for any file the record does not list.
- **GitHub export: a file and a folder swapping places stops the export.** If a new export writes a folder where its last
  one wrote a file (or the reverse), the review lists the path as in the way. Delete it on GitHub, then export again.
- **Aseprite repeat metadata.** Play animation once exports tag repeat `1`; looping exports repeat `0`, which loops in the editor. Aseprite interprets `0` as unspecified for its own later export, so users must choose repetition there when exporting again. See [Aseprite tag repeats](https://www.aseprite.org/api/tag#tagrepeats).

## Imports

- **No Default on older characters.** Characters saved before Default (and the demo) are not upgraded and have no Default
  move; recreate or reimport them to get it.
- Old imports may have wearable frames but no dressed standing references, and incomplete body views are a character
  setup/import limit. Arbitrary PNG-folder or spritesheet ZIPs are not supported character import formats; they would
  need a user-confirmed layout mapper.
- If PixelLab cannot find joints on a saved standing original that is separate from the Standing clip, Fix frames
  cannot replace that original. Import a new copy with clearer standing artwork to use pose setup.

### PixelLab characters and paper dolls

Verified on 2026-11-30 against every character on the owner's accounts and live website downloads (PR 10). These are
limits of what PixelLab provides:

- **Equipment comes per State and needs a connection.** PixelLab's equipment export (Experimental, free) needs the
  account's token, so a library or ID import without a connection brings the body only. It holds one State's items, so
  Import from PixelLab fetches the export of every State it imports. PixelLab draws each State's gear as items of their
  own, with their own names: a piece becomes one item across States only when its slot, full name and hair setting match
  exactly and appear once in both States. Any other piece comes in as its own item, not worn, named after its State
  when its name is taken. A State whose export can't be used loses only its own items, with a note. Its items are matched to
  the character ZIP's frames by their pixels, allowing up to 1% changed pixels for small touch-ups made after the
  export; a move whose frames differ comes in as its own move from the export. A pending or failed equipment download imports the body with a note and **Try again**. PixelLab shares
  equipment only with the account that made the character, so a character from another account comes in bare with a
  note. Untested on Free and Tier 0 plans.
- **Worn outfit comes from the outfit sheet.** `paperdoll.json` does not say which variant is worn. PixelDoll matches each
  slot against the download's "with the outfit" standing sheet; without that sheet it falls back to the variant drawn on
  the most frames.
- **The name is the state's.** The download has no character name; PixelDoll uses the name in its sheet files (often
  `Idle`). Rename during import.
- **Only the base pose.** The format allows more paper-doll poses, but PixelLab's website cannot make them yet, so extra
  poses are left out with a note and that path is untested on real data.
- **PixelLab artifacts stay.** Moves are imported exactly as drawn, including stray marks PixelLab sometimes paints
  above a character.
- **Oblique characters** import as high top-down, as PixelLab's own ZIP labels them; PixelLab's v3 calls have no oblique
  camera for new items and moves.
- **Directions without a move canvas offset** (older PixelLab data) are centered by size, as other PixelLab ZIPs are.
- **256 px frames.** PixelLab grows a move's canvas past a 256 px character when the motion needs room, but its own
  skeleton, dressing and motion tools stop at 256 px, so PixelDoll keeps 256 px cells. A move direction or item frame
  whose art reaches past the cell is left out with a note; the rest of the character imports.

- **Characters saved on 2026-11-30 while Hands was keyed `hands` keep that key.** For about two hours Hands was saved as
  `hands` and Arms as `arms`; both are back to `arms` (Hands) and `arm_acc` (Arms), with no migration (owner decision).
  Such a character loads, wears and exports everything, but its gloves show in an extra "Hands" category (exported as
  `hands_2`), and bracers saved then stay in the Hands key, which keeps the label Arms. That extra "Hands" category,
  and the custom "Arms" category of a paper doll imported that morning, cannot share their items to another character
  until the category is renamed. Re-import the character to sort them.
- **Drawing by hand starts plain.** The drawing surface does not scale pictures: one larger than the character frame is refused, and a smaller one starts centered (items) or standing on the floor (moves, States) for you to line up. A drawn character goes to the import review; closing that review discards the drawing. A move drawn in only some facings has no frames in the others, like an imported move missing a direction. A drawn item has Standing frames only; in moves it follows the body like any item, and one that does not follow (clothing and boots on an upright body) shows in Standing only. It cannot be fitted to moves later; a paid new version can. A drawn or imported move or State has no measured joints, and drawing never buys them. In such a move worn items follow the body only where it still looks like Standing, and in such a State most stay hidden; the drawing surface says so.

## Shared items between characters

Free sharing copies exactly onto byte-identical frozen body cells with the same geometry and slot semantics. When no
frame copies or re-fits, any other body can wear the item free and unfitted, whatever its canvas size, camera, moves or
frame counts (owner decisions, 2026-11-12 and 2026-11-13: wearing an item that does not fit beats hiding it, with a soft
warning). Each target cell takes one source cell unchanged, from the same view only (a mirrored view through its drawn
view): the same move with its frames spread proportionally (frame i of n takes floor(i * m / n) of m), else a move of the
same kind (actionOf); a one-frame standing move takes the item's standing frame (its source's standing move, else its first
frame: the demo's walk starts standing). Cells with no art stay empty and the item hides there, like any item's missing
frames (owner decision, 2026-11-13: hiding beats borrowing another view or pose); shared tiles warn about them before the
item is worn. Each approximation is recorded on the item
(`unfitted` notes) and named in its tile, menu and details. Pixels are never scaled: on the same canvas size at the same place in the frame (a padded layer
keeps its padding around the target pivot, as a re-fit does); on another size each layer keeps its own canvas, centered
across the target cell with its pivot row on the target's; when the widths differ by an odd number of px and the target
mirrors views, each copied frame gains one transparent column so it can center. A layer whose pivot would fall outside it
or that would grow past 256 px is not worn (export would reject it); nor is an item with no art for any of the target's
moves and views. Those are the only blocks. A slot only the source
defines comes with its item. The bundled demo is a source too: its images are not stored, so a copy writes them with the
item. The demo itself never changes: wearing an item there saves an editable copy of the demo first. The source body's cuts, standing references and fit notes are dropped, so the body can show through where the
source body hid it, and nothing checks the alignment: the item is marked **Not fitted**, named in export warnings, never
re-fitted or extended, and a re-fit is never re-fitted again; both may be worn as drawn elsewhere, unchanged (the original wins a tie). An unfitted copy's details
show the source's findings for the unchanged pixels (a grip in the wrong hand stays a warning, not a block). Preserve: exact per-cell proof for copying; independent ids, materials and
outfit choices on each copy; safe deletion of the source character; and no generation without the New item sheet's
estimate and consent.

Main hand and Off hand items can also get a free approximate re-fit: each frame moves by the offset between the two
bodies' wrists (measured joints when stored, else the requested ones), without resampling, and the copy is marked
**Needs a look** with the frames to check when any failed. Limits: only the same canvas size and camera (each rig maps
its keypoints through its own pivot, so pivots may differ) and the same views, each drawn or mirrored from the same view
on both characters (a source with fewer views, such as 4 onto 8 directions, is made new; 8 onto 4 fits); both characters
need stored skeleton keypoints, and every target move must exist on the source with the same frame count (or stand
still); a pixel pushed off the canvas, a missing wrist or forearm, or mirrored hand labels reject the item; forearm
angle, body overlap (a front pixel within 2 px of the new body counts as on it) and occlusion checks are estimates, so
every failing frame is named to check and never rejects the item; the grip is
approximate (whole-pixel wrist offset, no rotation); items that hide body pixels or slots never re-fit; head items never
re-fit (head sizes differ by 2 to 5 px on the same canvas); side-scroller characters (east and west only) never re-fit,
since the hand side is confirmed facing south; a re-fit is never re-fitted again (exact copies of it are), and an item
whose own checks found it in the wrong hand facing south, north or a diagonal is not re-fitted (east and west grip
sides are unreliable, one arm hiding the other, so they are ignored). The source design's gray smudges and dark patches
move with the item and are named among the frames to check. Stray source pixels that the source's head or body hid can
show on the new body; no check finds them. A re-fit has no standing design for its new body, so moves
added later cannot be made for it: its details offer **Make one for** that character instead. An exact copy whose source
item later gains frames for this body (a move made there) offers **Copy from** that character for free instead of making
them; nothing syncs by itself. Offline
check over the stored real characters (2026-11-10): the bench adventurer's axe re-fits the Ranger with 7 of 36 frames to
check; its sword (13 of 36) and bow (11 of 36) on the Ranger and its axe on the imported Ragnarok (8 of 27) fail more
than a quarter (rejected before 2026-11-23, now offered with those frames to check); its sword on Ragnarok leaves the canvas; the other pairs differ in moves or hand labels. Live PixelLab
characters (2026-11-11, 4 directions with a mirrored west): Knight A's sword and shield re-fit Scout B with 13 % and 18 %
of frames to check and Knight C with 20 % and 0 %, all in side views.

**Make one for** draws a new item for the other body from the same description and category, at the normal new-item
price; it does not reuse the original's pixels, so it may look different, and like any new item it starts with the
standing pose (moves are priced and made separately). Keeping the original's look needs reference-image dressing
(Later card "Concept-image items").

Sharing covers this browser origin's saved characters only; there is no account or cloud sync. Clearing browser storage
can lose unexported work.

## Layout

- **Move saved equipment as drawn.** Use Wardrobe drag or Move to slot to correct any equipment category. The destination
  controls overlap and clipping. Existing pixels, pivots, and front/back layers stay where they were drawn, including the
  painted grip when moving between hands. A worn item takes its destination in the current look. Saved outfits keep an
  existing item in that destination. New moves reuse the standing artwork and preserve its authored grip. The generation
  canvas can add transparent margin, with a matching pivot offset that keeps painted pixels in place. At the model’s
  canvas limit, PixelDoll trims transparent margins if they fit and keeps the existing artwork if any painted pixel would
  be cut.

- The camera keeps room for a mounted, flying rider and never changes with the character, so a standing character fills
  only about 38% of the free stage height on Characters and 36% on Customize (measured at 1280×800).
- Windows shorter than about 250 px (for example 320×240) hide the equipment panel until the window grows, so only the
  stage and playback remain.
- Side-panel landscape sizes (844×390, 667×375, 568×320) shift the world image off-center when centering it on the
  character would need more than 1.3× upscaling.
- After PixelDoll reopens on Customize or New character, the browser's own Back may leave the site before the first click
  or key press, because browsers skip history entries added without one. The in-app Back button always works.

## Testing scope

Physical-phone testing is out of scope by user decision (2026-10-22). The live site passed the keyless Studio
regression in Edge, including emulated phone and tablet layouts; no physical-device or real-key claim.

- A full local end-to-end run at default parallelism can occasionally time out while the app is still starting (20 s),
  most recently in "standing-first items quote only standing…"; the same test passes when run alone (2026-11-11). Board
  card "Stop end-to-end startup timeouts under full parallel load".

- While a tab from before character mounts is still open, saving a demo's outfit there drops the mount chosen for that
  demo, which returns to its bundled link. Choose the mount again; saved characters keep theirs.

- The default Griffin (D37) is drawn at its own 152 px frame and never rescaled, so a much smaller or larger rider looks
  out of scale on it; link a mount of matching size. A four-legged rider sits on it by the same seat rule, which no paid
  review has qualified. Offline, before the bundled Griffin was ever cached, the default mount reads as unreadable and the
  rider stands alone.

- Character mounts (D36) have no part labels: facing the viewer the whole mount draws over the rider, so a tall head or
  neck can hide a small one, and in other facings the whole mount is behind it, so a near wing that should cover part of
  the rider in a side view does not. Engines receive placement data only (mount.json); leg hiding and pair playback
  are theirs to implement. The mount turns to its nearest facing with art, so give it the rider's facings (mirror West
  from East in Directions). Verified in Edge on the bundled Adventurer and Griffin only.
