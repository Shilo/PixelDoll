# Desktop Cloud Sync adapter contract

The desktop window loads the live PixelDoll site at `https://pixeldoll.app` in its own WebView profile. That profile has its own local library and sync device identity. Cloud Sync exchanges saved characters between profiles that connect to the same library. Connecting can upload the existing local characters. Jobs, drafts, settings, and credentials stay in each profile. Browser tabs in one profile share a database. Different browser profiles, browsers, and desktop installations sync as separate devices.

## Authorization boundary

The desktop integration will supply the authorize step. Shared code owns the attempt, PKCE verifier, state validation, token exchange and refresh, and committing credentials. Google and GitHub exchanges that need a secret use the token Worker. Dropbox uses its existing direct secretless PKCE flow.

1. Reserve a callback and determine its exact redirect URI before building the authorize URL. A platform that chooses a dynamic port needs this preparation step before `authorize({ provider, authorizeUrl, state, codeChallenge })`.
2. Start the platform authorize step and return `{ code, state, redirectUri }` to shared completion. On the web, the existing navigation and startup callback supply this result across reload. Desktop opens the system browser and returns the callback to the initiating app.
3. Bind provider, OAuth client ID and exact redirect URI to the pending attempt. Keep the single-use state and supersession checks. Redeem against the recorded URI after checking that the returned URI matches. Associate the grant with its provider and client ID so refresh uses the client that issued it.
4. Bind any native HTTP listener only to loopback, before browser launch. Match its path and state and close it on success, cancellation, timeout or quit. Refresh the initiating window's connection state after commit. Keep credentials out of cross-window notifications.

The Worker currently allows fixed website redirects and one credential pair per provider. Requests made from the live desktop window use the existing website origin in the Worker's allow-list and the site's CSP. The loopback callback is separate from that window origin. The Worker still needs to validate the desktop callback according to the provider's registered redirect rules and select the matching client for exchange and refresh.

## Provider evidence and release checks

| Provider | Desktop flow | Required live proof |
| --- | --- | --- |
| Google Drive | Desktop-app client in the existing Cloud project. Google documents a system browser and random loopback port for Desktop clients. | Prove that both the web and desktop grants can discover and update the same `drive.file` library root with this account. |
| Dropbox | Same app key and secretless PKCE. Dropbox requires the exact registered redirect URI including the port. A loopback callback therefore needs a registered fixed URI and an explicit port-in-use error. | Confirm the exact `127.0.0.1` URI is accepted by the app registration and test refresh after exchange. |
| GitHub | Test the GitHub App's registered callback contract or evaluate the documented GitHub App device flow as a separate authorization variant. Device flow changes the adapter result and exchange, so decide it before implementing that provider. | Test the actual App registration. GitHub App callback documentation does not establish arbitrary loopback ports. |

- [Google OAuth for desktop apps](https://developers.google.com/identity/protocols/oauth2/native-app)
- [Dropbox OAuth](https://developers.dropbox.com/oauth-guide) and [Dropbox staff on exact ports](https://community.dropbox.com/en/discussion/717835/api-redirect-uri-allow-multiple-ports-on-localhost)
- [GitHub App callbacks](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-user-authorization-callback-url) and [GitHub App user authorization flows](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)

## Integration pilot

Use disposable libraries and verify desktop-first and browser-first setup, Chrome and Firefox, two machines, and concurrent edits with both apps open. Exercise simultaneous first connections to an empty Drive destination, separate grants refreshing or being revoked, interrupted head publication, hidden cold launch, tray edits, and sleep and wake. Tray scheduling is a separate desktop behavior from authorization. Verify sync continues under the chosen desktop lifecycle without changing foreground web behavior.

A library backup remains the bridge before native sign-in ships.
