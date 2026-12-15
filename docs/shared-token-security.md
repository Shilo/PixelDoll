# Shared PixelLab credential contract

Decision: 2026-10-23. PixelDoll, Backpack, and future applications on this origin intentionally share the optional,
unencrypted `localStorage['pixellabApiKey']`. Existing paste/connect/Remember controls remain unchanged. No passphrase,
encryption, backend, or additional unlock step is required. Apps on other origins do not share this storage.
Since 2026-10-25 PixelDoll is served from `https://pixeldoll.app` and Backpack from `https://shilo.github.io`, so the two
no longer share a remembered key; each keeps this contract on its own origin.

## Cross-app notifications

Only the shared storage names and message meanings must agree. Applications may use different implementations;
the two current helper files happen to match for convenience. Reading `pixellabApiKey` alone is sufficient to share
a remembered token; adopting this protocol additionally gives an app coordinated Forget behavior.

- After changing the saved key, send the bare string `key-changed` on `BroadcastChannel('pixellab-auth')`.
  Other remembered sessions read the current `pixellabApiKey` value, never a key from a message. If it changes to a
  different nonempty key, open connections keep their current account as session-only; they never silently switch
  queued work or the visible library to another account. Newly opened/reloaded apps read the saved value as usual.
- Forget first removes the saved key and clears the initiating app's credentials, then writes a fresh UUID to
  `localStorage['pixellabAuthForget']` and broadcasts `{ type: 'signed-out', id: '<same UUID>' }` on that channel.
  This marker is not a credential. It reaches session-only clients even when no saved token existed. The current
  stored marker wins over delayed channel messages; acknowledge the current marker on a fresh user connection.
- Listen for both storage and channel events. Deduplicate the same Forget UUID. Reconcile after `pageshow` and
  visibility restoration to catch missed notifications. A canonical storage removal disconnects remembered clients;
  `localStorage.clear()` disconnects all cooperating clients. No receiver echoes events or removes another app's newer saved key.
- Session-restoring apps associate their tab credential with the current Forget marker. They discard that tab copy
  if a newer Forget occurred while the page was inactive. Untagged old session records are discarded, never migrated.
  Never restore a stale credential after Forget.
- Explicit reconnection invalidates stale responses before the new account is verified.
  Clearing local credentials prevents future requests; it cannot recall requests already submitted or revoke a stolen token.

Future apps can adopt this protocol without a shared runtime dependency. Existing/uncooperative pages may still hold
their own memory copies; only PixelLab can revoke the credential globally. If both browser storage and messaging
are unavailable, cross-tab notification cannot be guaranteed. App-generated channel messages and Forget notifications must never carry a token; native storage events inherently expose old/new values on this intentionally shared origin. Never put tokens in URLs, logs, or exports.

## Security boundary

Every same-origin app and its script dependencies are trusted with the saved token. Anyone controlling that browser
profile or executing malicious same-origin code may recover it. Keep persistence optional, constrain scripts with CSP,
limit authenticated requests to PixelLab, omit cookies, avoid authenticated redirects, and keep agent credentials out of builds.

On Desktop, an AI app can open PixelDoll's one-time key page on `127.0.0.1`
([one-time pages](architecture/desktop-mcp.md#one-time-pages-on-127001)). That hop is inside this boundary: the key
goes from the user's browser to the shell over loopback only, then only to the main webview's exact Studio origin.
It is never in a URL, log, MCP message, tool result, export or the model's context, and the page accepts it only from
a same-origin form with a one-use token on a short-lived, single-use ticket.

Production GitHub Pages enforces supported CSP/referrer meta tags, but does not apply `_headers`. In particular,
`frame-ancestors` needs an actual response header. Local-preview headers must not be described as protection already
deployed by Pages. Both entry points refuse to initialize the app when framed, mitigating clickjacking on Pages;
this client guard is not a replacement for response-header protection. A future static hosting/CDN change can deliver
headers without adding an application backend.

User-deferred on 2026-10-23 and explicitly reaffirmed on 2026-11-02: persisted PixelDoll queue credential ownership stays
in Later, outside the current preview scope and not a release blocker. The owner considers account switching uncommon
and prefers avoiding additional queue complexity; no usage data establishes its frequency. Waiting work can use a
replacement token after an explicit manual switch or reload and could charge that token's account. Two offline,
mock-transport cases reproduced this; no provider request or real charge was made. This risk is accepted for now,
not fixed or claimed impossible. Already-submitted work must never be resent as a remedy.

Revisit on an owner request, relevant user reports or planned account-switching support. Future scope includes
enqueue/dedup/recovery/polling, preserving accepted job IDs and keeping unowned saved work separate. Open tabs already
avoid automatically adopting another saved account; durable queue-account isolation is not implemented. The existing
Later card "Persisted queue credential ownership" on the [board](https://github.com/users/Shilo/projects/7) tracks this.
A separate deferred card keeps optional response-header hosting work for a future hosting review.

Encryption is deferred (tracked on the [board](https://github.com/users/Shilo/projects/7)): a fixed bundled key or an automatically available saved decryption key
does not solve same-origin token theft, while a separate passphrase adds unwanted friction. Reassess only when there
is a concrete protection goal and an acceptable independent unlock or provider-delegation mechanism.
