# Desktop distribution

PixelDoll Desktop adds a local MCP connection so an AI app can work with the Studio library. The browser and installed PWA remain the simplest way to use Studio directly. This is the proposed public release contract. The private rehearsal uses test packages and has its own GitHub repository.

## Packages

| Platform    | First package                                     | Public qualification                                                                                                                                |
| ----------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows x64 | Unsigned per-user NSIS setup `.exe`               | Test the SmartScreen prompt, clean WebView2 bootstrap, MCP cold start, upgrade and uninstall.                                                       |
| macOS       | Apple Silicon `.dmg`; Intel `.dmg` once qualified | Ad hoc signatures on the app bundle and companion. Test Gatekeeper on a browser download and install into Applications before connecting an AI app. |
| Linux x64   | `.deb` for the tested Ubuntu versions             | Install with dependency resolution on a clean machine and test cold MCP with a real graphical session. Document the earliest tested distro.         |

Keep Tauri and GitHub Releases. Tauri packages the native shell, settings window, and MCP companion and preserves the current application identifiers and Windows upgrade hooks. Delay broader Linux packages until the installed companion has a stable path and can reach the user's GUI from an actual MCP host. AppImage is portable, but registering a companion from a temporary mount would leave a broken path after exit. Defer Windows ARM, Linux ARM, and stores. Apple Silicon and Intel can be built independently, which also avoids forwarding Tauri's universal target to the companion's Cargo build.

## One release coordinator

1. Keep the existing Friday cutoff and Saturday retry. **Release now** selects the Pages deployment live when the workflow was dispatched. The next scheduled release starts its notes at the last published SHA. See [Releasing](../releasing.md) for both release paths.
2. Build a desktop package only for native changes. Use the native version and source SHA for packaging. Weekly notes and Release now can carry links to a qualified native release.
3. Keep one desktop package version in `desktop/src-tauri/tauri.conf.json`. Bump it for each public desktop package, including an MCP-only fix. The normal desktop build stamps that version into the companion's MCP server info. The web Studio version and GitHub web tag keep their existing numbering. A combined GitHub release can have a web tag and a desktop package version, with the source SHA linking both. A desktop-only GitHub release can use `desktop-v<version>`. Include desktop changes in combined release notes. Keep the app ID, profile and companion path stable across upgrades.
4. Keep package jobs separate from the notes job and its API credentials. Build against the pinned SHA on native GitHub runners. Ship the Windows installer unsigned and use Tauri's ad hoc identity (`-`) on macOS. Build with the release job's signing configuration so a future publisher certificate or notarization can be added without changing the app ID, release cadence, or installer path. Publish SHA-256 checksums for every desktop package and add build provenance when supported.
5. For a combined release, upload the banner, the required installers, SHA-256 checksums and desktop manifest to the version's GitHub draft. Check exact asset names, uploaded digests, version and source SHA before promoting the installers. Keep an incomplete manual desktop release staged. Reruns reuse verified artifacts and existing notes. They cannot overwrite an already published installer. A replacement binary gets a new version.
6. Keep the web/PWA deployment and weekly notes publication independent of desktop packaging. Roll out combined publication only after each advertised platform qualifies, starting with the platforms that pass. If desktop packaging fails, report the failure separately and publish the scheduled notes. A notes-only release omits desktop links for that version and preserves the previous verified desktop download.

Use stable versioned asset names and a small Pages metadata file to map each supported OS and architecture to its last verified public asset. Publish that metadata after verifying the release, with no signing credentials in the app. Keep GitHub's general `latest` release pointer for its usual notes behavior. It can move to a notes-only release that has no installers. GitHub's immutable release setting would also affect the existing banner-replacement path. Preserve editable notes and banners while treating installer bytes as immutable, then revisit the repository-level setting if that edit behavior changes.

## Download and first use

- In the web app and installed PWA, offer **Desktop app for AI tools** in **Settings → About** on a supported desktop OS with a verified download. About already owns version and release actions. Keep the existing PWA install action in More. Hide the desktop download row on phones, tablets, unsupported operating systems, and in the native app. Keep the download guide reachable from GitHub notes for people downloading for another machine.
- Open a short sheet. Suggested copy: “Connect AI apps to your PixelDoll library through MCP. Install PixelDoll Desktop, then open Settings → AI apps. Your browser library and PixelLab connection stay in your browser. Move characters with a Library backup.” Offer **Back up library** when there is saved work and **See downloads for [OS]** to open installer choices, checksums, requirements and setup. Use the existing backup and sheet controls.
- Suggest the OS using local platform hints, with fallback and explicit mobile, ChromeOS and iPad exclusions. When CPU architecture is unavailable, show the choices for that OS. Avoid guessing Intel vs Apple Silicon from a browser's compatibility string. Load installer metadata when About opens, then show the row only if the verified manifest offers that OS. Accept release links only from the PixelDoll GitHub repository. Keep package checks and assets out of the startup and offline precache.
- Show the relevant first-run instruction in the download sheet. In the release notes footer, show the instruction for each attached installer. Link to that release's assets, `SHA256SUMS`, and the [installation guide](../user-guide.md#install-pixeldoll-desktop). In the native app, use **Settings → AI apps** as the setup entry point and use a manual update link before considering an updater.

### First-run copy

**Download sheet.** “PixelDoll Desktop is a free preview. Your OS may ask you to confirm the first launch. Download from the official release and verify the SHA-256 checksum.”

- **Windows.** “The installer is unsigned. If SmartScreen shows **Windows protected your PC**, choose **More info**, then **Run anyway** if available.”
- **macOS.** “The app is ad hoc signed and hasn't been notarized. Copy it to Applications and try opening it. If macOS can't verify the developer, open **System Settings → Privacy & Security** and choose **Open Anyway**.”

**Release notes footer.** “Use PixelDoll with AI apps through MCP. Verify the installer against `SHA256SUMS` before opening it.” Include the applicable platform lines above and a link to the installation guide for an unavailable override or a damaged-app message.

## Desktop updates

Pages deploys Studio for web and Desktop from the same source. Studio and its MCP handlers update on the site's cadence. The service worker caches Studio and warms the optional AI tools after the first successful load. A cold launch without a network connection or a cached copy opens a small recovery page. The native package carries the shell, settings window, and companion on an independent version line. Companion and shell upgrades ship together.

Signed Windows x64 NSIS and macOS app builds stage version-bound packages in the background. Quit from the tray or the macOS app menu to apply a staged update without prompting or reopening Studio. If the update feed or renderer can't respond before quit, the next visible launch retries. Active MCP sessions, running companions and unfinished Studio work defer installation to a later quit. To install sooner, choose **Settings → About → Open desktop update settings → Restart to update**. Studio flushes writes and checks generation work before installation. Updates preserve the library, AI access settings and registration. Studio and the PWA continue to reload their page for website updates.

The Mac updater replaces a writable installed `.app` with a verified `.app.tar.gz` payload. A read-only install uses the manual release action. The `.dmg` remains the initial install download and is subject to Gatekeeper's browser-download checks. The updater uses a Tauri signature alongside the bundle's ad hoc macOS signature. Linux `.deb` users get the desktop update notice and a GitHub release link in About and install newer packages through their package manager.

The private Windows and macOS workflows build and install two versions signed with a disposable key. Their packages use an isolated profile and a loopback HTTPS feed. The shell checks the feed before using a staged update when online. It requires the advertised version to match the signed payload and revalidates cached bytes before installation. [Tauri updater signing](https://v2.tauri.app/plugin/updater/#signing-updates)

### Enable signed desktop channels

1. On a trusted machine, install the dependencies with `npm ci --prefix desktop` from the repository root. Run `node desktop/node_modules/@tauri-apps/cli/tauri.js signer generate --write-keys <absolute-private-key-path>` and choose a password when prompted. Store the private key outside the checkout and keep a secure backup of the key and its password.
2. Create the `desktop-release` environment on `Shilo/PixelDoll`, restrict deployments to `main`, and require approval. Set the contents of the generated `.pub` file as environment variable `PIXELDOLL_UPDATER_PUBLIC_KEY`. Set the private key file contents as environment secret `TAURI_SIGNING_PRIVATE_KEY` and its password as environment secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if applicable. Keep the same key for subsequent releases so existing Windows packages can verify them.
3. Advance the native version and run **Prepare signed desktop release** from the approved source on `main`. Select Windows x64 or Apple Silicon, then repeat for the other platform if needed. The workflow stages the signed update, detached signature, SHA-256 checksums and candidate `desktop.json`. The Mac artifact also includes its `.dmg`. Ordinary desktop builds have no pinned key and use the manual update action.
4. Qualify the packages and run the oldest supported Windows installer against the candidate Pages build. Upload the verified assets to the versioned `desktop-v<version>` release and verify the published hashes before promoting the feed.
5. Commit the staged feed as `releases/desktop.json` through the Pages deployment. Under each qualified platform, `version` identifies the release, `tag` gives the manual release link, and `url` and `signature` let the native updater retrieve and verify the update. When staging both platforms, merge their entries from the two artifacts. Preserve other qualified platform entries and leave the feed alone on notes-only releases.

## Qualification

Use a private Actions run to build native packages from a fixed source, test draft visibility and tag identity, reject missing or mismatched assets and verify the published bytes. Use only the repository's test token and fixture notes. Preserve the production checkout's line-ending rules and version history when rehearsing the full coordinator. Exercise a scheduled cutoff, an explicit mid-week release, a failed platform build, a rerun, and a notes-only release that leaves previous installer links intact. Keep production Pages state and paid API credentials out of this rehearsal. Use the same unsigned Windows and ad hoc macOS settings for the release candidate, and get maintainer approval before public publication.

For each advertised OS, download the actual published candidate using a normal browser in a clean environment. Compare its SHA-256 checksum, test the first-run prompt and install it. Connect a supported AI app, close Studio, and run an MCP call that returns a PNG. Confirm that an in-place update preserves the library and registration. Test Disconnect and removal against both PixelDoll-owned and manual configuration. Record the exact package, OS and client versions. A successful matrix build proves packaging and makes installation testing possible.

Exercise the download sheet in the web app and installed PWA across supported browsers. Include keyboard navigation, light and dark themes, iPad desktop mode, missing installer metadata, and an OS with no qualified download. Confirm that startup and PWA precache make no request for desktop metadata or binaries.

### Private rehearsal results

The December 2, 2026 rehearsal used a scratch history with the desktop source from `41f160752`. Native GitHub runners built a Windows x64 installer, Apple Silicon and Intel macOS disk images, and an Ubuntu amd64 Debian package. A Windows run caught a missing line-ending rule in the scratch export. Restoring the repository's `.gitattributes` fixed it.

GitHub published the four packages as the private `v0.0.1-rehearsal` prerelease from one pinned SHA after validating the draft uploads. All four downloaded hashes matched. Separate jobs installed or mounted the published packages and discovered 46 MCP tools on each platform. The Windows package was unsigned, and the Mac apps had ad hoc signatures. The joint publication of notes and desktop packages, the download sheet, and clean-machine GUI workflows remain release gates.

References: [Tauri distribution](https://v2.tauri.app/distribute/), [Apple signing and notarization through Tauri](https://v2.tauri.app/distribute/sign/macos/), [Microsoft Artifact Signing](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart), [GitHub draft releases](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository), [GitHub provenance](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations), [Tauri AppImage limitations](https://v2.tauri.app/distribute/appimage/).
