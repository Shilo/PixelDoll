# Desktop distribution

PixelDoll Desktop adds a local MCP connection so an AI app can work with the Studio library. The browser and installed PWA remain the simplest way to use Studio directly. This is the proposed public release contract. The private rehearsal uses test packages and has its own GitHub repository.

## Packages

| Platform    | Package                                                           | Qualification on GitHub-hosted runners                                                                                                                            |
| ----------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows x64 | Unsigned per-user NSIS setup `.exe`                               | Clean WebView2 bootstrap, MCP cold start, offline use, in-place upgrade from the published installer, uninstall, and the signed native update.                    |
| macOS 14+   | One ad hoc signed universal `.dmg` (update payload `.app.tar.gz`) | Install from the disk image, MCP cold start, offline use, reinstall over an older build keeping its data, uninstall, and the signed native update.                |
| Linux x64   | `.deb` built on Ubuntu 22.04                                      | Install with apt on Ubuntu 22.04 and 24.04, MCP cold start, offline use, reinstall over an older build keeping its data, uninstall, and the signed native update. |

Keep Tauri and GitHub Releases. Tauri packages the native shell and MCP companion and preserves the current application identifiers and Windows upgrade hooks. AppImage is portable, but registering a companion from a temporary mount would leave a broken path after exit, so it waits. Defer Windows ARM, Linux ARM, and stores. The Mac app is not notarized: a browser download goes through Gatekeeper's **Open Anyway** on first launch, which runners cannot test ([known issues](../known-issues.md#desktop-app-and-mcp)).

The desktop verification workflow builds an isolated amd64 Debian package on Ubuntu, checks that it contains both executables, and runs Linux native tests. The release qualifies the production packages on GitHub-hosted runners (table above); real AI app clients on Linux and macOS desktops remain [unverified](../known-issues.md#desktop-app-and-mcp). [Desktop verification workflow](../../.github/workflows/desktop.yml)

On iPhone and iPad, PixelDoll uses Safari and the Home Screen web app. A remote assistant can use desktop MCP through a separate supported host. Device testing for Safari, the Home Screen app, and remote workflows is deferred indefinitely. [Apple device qualification task](https://github.com/users/Shilo/projects/7/views/1?pane=issue&itemId=330703239)

## One release coordinator

1. Keep the existing Friday cutoff and Saturday retry. **Release now** selects the Pages deployment live when the workflow was dispatched. The next scheduled release starts its notes at the last published SHA. See [Releasing](../releasing.md) for both release paths.
2. Build a desktop package only for native changes. Use the native version and source SHA for packaging. Weekly notes link to the latest release, which carries copies of the installers.
3. The desktop package version is automatic, like the site's: [`desktop/scripts/version.mjs`](../../desktop/scripts/version.mjs) counts the commits that changed what the installer is built from (`desktop/**` except its tests and Markdown) after a fixed baseline, so a test or docs commit never offers users an update, so the first is 1.0.0 and each later one is higher, which the native updater requires. Every desktop build stamps it into the installer, the shell and the companion's MCP server info; nothing is bumped by hand. The web Studio version and GitHub web tag keep their existing numbering. Each desktop version gets its own `desktop-v<version>` GitHub release, tagged at the packaged commit. Keep the app ID, profile and companion path stable across upgrades.
4. Keep package jobs separate from the notes job and its API credentials. Build against the pinned SHA on native GitHub runners. Ship the Windows installer unsigned and use Tauri's ad hoc identity (`-`) on macOS. Build with the release job's signing configuration so a future publisher certificate or notarization can be added without changing the app ID, release cadence, or installer path. Publish SHA-256 checksums for every desktop package and add build provenance when supported.
5. Upload the installers, update payloads, signatures and SHA-256 checksums to the desktop version's GitHub draft. Check exact asset names, uploaded digests, version and source SHA before publishing it. A rerun cannot overwrite an already published installer. A replacement binary gets a new version.
6. Keep the web/PWA deployment and weekly notes publication independent of desktop packaging. A desktop release ships every platform or none: one failing platform holds the whole release until a later run passes. If desktop packaging fails, report the failure separately and publish the scheduled notes. The weekly release then carries copies of the previous verified installers.

Use stable versioned asset names and a small Pages metadata file to map each supported OS and architecture to its last verified public asset. Publish that metadata after verifying the release, with no signing credentials in the app. Keep GitHub's general `latest` release pointer for its usual notes behavior. It points to the weekly release, which gets its installer copies shortly after it publishes. GitHub's immutable release setting would also affect the existing banner-replacement path. Preserve editable notes and banners while treating installer bytes as immutable, then revisit the repository-level setting if that edit behavior changes.

## Download and first use

- In the web app and installed PWA on a computer, More shows **Get PixelDoll Desktop**, which opens **Settings → AI apps**, unless the browser exposes WebMCP (`navigator.modelContext`); that browser instead shows **AI apps**, since AI can use the tab there, and its **Install web app** row omits the note that AI apps need Desktop. That page offers the download when `releases/desktop.json` lists a verified package for the visitor's OS. When the feed lists a release with nothing for this OS it says so and links the releases; before any release (a 404) it says Desktop isn't available yet. More names the PWA action **Install web app** so the two are never confused. **Get PixelDoll Desktop** and that note are hidden on mobile and ChromeOS; **Install web app** appears wherever the browser offers an install prompt. Both are hidden in workspace copies (a backup opened as a copy) and in the native app.
- Load installer metadata when **AI apps** opens. Link to the matching PixelDoll GitHub release so visitors can choose their package. Package checks and downloads stay out of startup and offline precaching.
- Use the [installation guide](../user-guide.md#install-pixeldoll-desktop) for first-run instructions and the release's checksum file to check the download. The native updater ships in every package.

### First-run copy

- **Windows.** “The installer is unsigned. If SmartScreen shows **Windows protected your PC**, choose **More info**, then **Run anyway** if available.”
- **macOS.** “The app is ad hoc signed and hasn't been notarized. Copy it to Applications and try opening it. If macOS can't verify the developer, open **System Settings → Privacy & Security** and choose **Open Anyway**.”

**Release notes footer.** “Use PixelDoll with AI apps through MCP. Verify the installer against `SHA256SUMS` before opening it.” Include the applicable platform lines above and a link to the installation guide for an unavailable override or a damaged-app message.

## Desktop updates

Pages deploys Studio for web and Desktop from the same source. Studio and its MCP handlers update on the site's cadence. The service worker caches Studio and warms the optional AI tools after the first successful load. A cold launch without a network connection or a cached copy opens a small recovery page. The native package carries the shell and companion on an independent version line. Companion and shell upgrades ship together.

Signed Windows, macOS and Linux builds stage version-bound packages in the background. Quit from the tray or menu bar to apply a staged update without prompting or reopening Studio. If the update feed or renderer can't respond before quit, the next visible launch retries. Active MCP sessions, running companions and unfinished Studio work defer installation to a later quit. To install sooner, choose **Settings → About → Restart to update**. Studio flushes writes and checks generation work before installation. Updates preserve the library, AI access settings and registration. Studio and the PWA continue to reload their page for website updates.

The Mac updater replaces a writable installed `.app` with a verified `.app.tar.gz` payload. A read-only install uses the manual release action. The `.dmg` remains the initial install download and is subject to Gatekeeper's browser-download checks. The updater uses a Tauri signature alongside the bundle's ad hoc macOS signature. On Linux, PixelDoll verifies the downloaded `.deb` and asks for an administrator through its own polkit action; a root helper installs only a newer PixelDoll package with exactly the verified bytes.

The [updater qualification workflow](../../.github/workflows/desktop-updater-qualification.yml) builds and installs two versions signed with a key generated and destroyed in the run. It runs for each desktop release on Windows (`desktop-updater-qualification.yml`) and on macOS and Linux (`desktop-updater-unix.yml`). Their packages use an isolated profile and a loopback HTTPS feed. The shell checks the feed before using a staged update when online. It requires the advertised version to match the signed payload and revalidates cached bytes before installation. [Tauri updater signing](https://v2.tauri.app/plugin/updater/#signing-updates)

### Enable signed desktop channels

1. On a trusted machine, install the dependencies with `npm ci --prefix desktop` from the repository root. Run `node desktop/node_modules/@tauri-apps/cli/tauri.js signer generate --write-keys <absolute-private-key-path>` and choose a password when prompted. Store the private key outside the checkout and keep a secure backup of the key and its password.
2. Create the `desktop-release` environment on `Shilo/PixelDoll`, restrict deployments to `main`, and require approval. Set the private key file contents as environment secret `TAURI_SIGNING_PRIVATE_KEY` and its password as environment secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if applicable. Commit the generated `.pub` file as [`desktop/updater.pub`](../../desktop/updater.pub): it is public, every build compiles it in, and it must never change, so existing installs can verify later releases.

### Release a desktop version

[Desktop release](../../.github/workflows/desktop-release.yml) runs half an hour after the weekly notes release, on the same days, and on demand (**Run workflow**, a dry run by default). It ships Windows x64, macOS and Linux x64 together when the desktop version on `main` is higher than the one every platform in `releases/desktop.json` offers, so a week without installer changes does nothing.

1. **Decide.** Compares the version with the feed on `main`, the feed the site serves and the published `desktop-v<version>` release. A feed that landed but never deployed only needs a deploy, and a published release only needs the feed. Both resume after the owner's approval, so a withdrawn release never comes back by itself. Anything else builds. A draft means nothing shipped, so it is never resumed: the release step deletes every desktop draft and builds, qualifies and approves its version again.
2. **Package.** Builds each platform's package on its own runner, and the Debian package in an Ubuntu 22.04 container so it keeps running on that version, with `desktop/updater.pub` compiled in. No secret is involved, and it writes `SHA256SUMS` and the package description.
3. **Qualify.** Clean runners install those exact bytes, checked by SHA-256, and drive them against the live site: Windows in `desktop-live.yml`, macOS and Ubuntu 22.04 and 24.04 in `desktop-live-unix.yml` (22.04 in a container that [`ubuntu-container.sh`](../../.github/ubuntu-container.sh) prepares, because GitHub removes its 22.04 runners in April 2027). In parallel, `desktop-updater-qualification.yml` and `desktop-updater-unix.yml` build two isolated versions of the same commit, sign them with a disposable key and drive the real update from one to the other. Every check must pass.
4. **Release.** Waits for the owner's approval on `desktop-release`, then signs each qualified package after checking its digest, drafts one `desktop-v<version>` at the packaged commit with every download, update payload, `.sig` and one `SHA256SUMS`, re-downloads them to check every digest, publishes without making it the latest release, and checks that the tag points at the packaged commit. Last, it writes `releases/desktop.json` into the newest `main`, commits it when it changed (under each platform, `version`, `tag`, `url` for the update payload, `download` for the file a person installs, and `signature`) and dispatches a Pages deploy. The feed changes no `app/` path, so the site keeps its version with a new build id, as for release notes.

After either release workflow, [Attach desktop to weekly release](../../.github/workflows/attach-desktop.yml) copies the installers the feed offers, with their checksums, to the latest weekly `v<version>` release, so the release page most people open has them. It replaces copies of an older desktop version there; earlier weekly releases keep theirs. The `desktop-v<version>` release stays the original that the site and the updater use.

A release ships every platform or none. A published installer is never replaced: a fix gets a new version. A dry run packages and qualifies without approval and publishes nothing.

### Withdraw a bad version

This stops more copies from updating. A copy that already updated keeps the bad version until a higher one ships.

1. Stop new runs: `gh workflow disable desktop-release.yml --repo Shilo/PixelDoll`, and cancel a run that is active.
2. Turn its release back into a draft: `gh release edit desktop-v<version> --draft=true --repo Shilo/PixelDoll`.
3. Revert the commit on `main` that changed `releases/desktop.json` and push.
4. Deploy it: `gh workflow run pages.yml --ref main -f deploy=true --repo Shilo/PixelDoll`. The site may serve the old feed for 10 more minutes.
5. Check that <https://pixeldoll.app/releases/desktop.json> offers the earlier version.
6. Put the earlier installers back on the weekly release: `gh workflow run attach-desktop.yml --repo Shilo/PixelDoll`.
7. Release the fix as a higher version. First enable the workflow again with `gh workflow enable desktop-release.yml --repo Shilo/PixelDoll`.

## Qualification

Use a private Actions run to build native packages from a fixed source, test draft visibility and tag identity, reject missing or mismatched assets and verify the published bytes. Use only the repository's test token and fixture notes. Preserve the production checkout's line-ending rules and version history when rehearsing the full coordinator. Exercise a scheduled cutoff, an explicit mid-week release, a failed platform build, a rerun, and a notes-only release that leaves previous installer links intact. Keep production Pages state and paid API credentials out of this rehearsal. Use the same unsigned Windows and ad hoc macOS settings for the release candidate, and get maintainer approval before public publication.

For each advertised OS, verify the **Settings → AI apps** download link in a desktop browser after publishing the feed. Compare the candidate's SHA-256 checksum, test the first-run prompt and install it. Connect a supported AI app, close Studio, and run an MCP call that returns a PNG. Confirm that an in-place update preserves the library and registration. Test **Turn off AI access** and **Remove setup** against both PixelDoll-owned and manual configuration. Record the exact package, OS and client versions.

Exercise the download sheet in the web app and installed PWA across supported browsers. Include keyboard navigation, light and dark themes, iPad desktop mode, missing installer metadata, and an OS with no qualified download. Confirm that startup and PWA precache make no request for desktop metadata or binaries.

### Private rehearsal results

The December 2, 2026 rehearsal used a scratch history with the desktop source from `41f160752`. Native GitHub runners built a Windows x64 installer, Apple Silicon and Intel macOS disk images, and an Ubuntu amd64 Debian package. A Windows run caught a missing line-ending rule in the scratch export. Restoring the repository's `.gitattributes` fixed it.

GitHub published the four packages as the private `v0.0.1-rehearsal` prerelease from one pinned SHA after validating the draft uploads. All four downloaded hashes matched. Separate jobs installed or mounted the published packages and discovered 46 MCP tools on each platform. The Windows package was unsigned, and the Mac apps had ad hoc signatures. The joint publication of notes and desktop packages, the download sheet, and clean-machine GUI workflows remain release gates.

References: [Tauri distribution](https://v2.tauri.app/distribute/), [Apple signing and notarization through Tauri](https://v2.tauri.app/distribute/sign/macos/), [Microsoft Artifact Signing](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart), [GitHub draft releases](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository), [GitHub provenance](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations), [Tauri AppImage limitations](https://v2.tauri.app/distribute/appimage/).
