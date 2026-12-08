# Gap C: answering PixelDoll's questions inside the AI app

Research and design at f7c838e7f (worktree `t3/mcp-in-app-approvals`, same commit as `feat/desktop-mcp`). Read-only: no tracked edits, no servers, no paid calls, no PixelLab source.

Owner direction (binding): when a tool needs the user, the user answers through the AI app, either in the host's UI or in chat. Opening PixelDoll's window becomes optional.

## Verdict

Most of the direction can ship safely. Some of it cannot be made safe, and this section says which.

1. **Elicitation-capable hosts (Claude Code, VS Code, OpenCode, Codex): yes.**
   - Budgets, control, irreversible actions, choices and Desktop folder grants can all be answered in the host's own dialog through MCP elicitation.
   - That answer is **host-attested, not model-generated**: the host renders the request, and the answer comes back in a protocol field the model never writes.
   - It is **not proof that a human answered**:
     - Claude Code documents an `Elicitation` hook that can accept requests for the user.
     - Any same-user process can run `pixeldoll-mcp` as its own client.
   - So answers that arrive outside PixelDoll get their own natively enforced daily spending allowance.
2. **PixelLab key: yes, on Desktop, without PixelDoll's window.**
   - URL-mode elicitation opens a one-time `http://127.0.0.1:<port>/…` page that the Desktop shell serves.
   - The user pastes the key in their browser. Rust hands it to Studio over the existing exact-origin channel.
   - The key never touches MCP, the client or the model.
   - This corrects the claim in `mcp-gaps.md` that URL mode "cannot store a key in the Desktop app's storage". A loopback hop solves exactly that.
3. **Cloud Sync sign-in: yes**, once the `pixeldoll://` deep-link work lands. URL-mode elicitation points at a loopback launcher URL that redirects to the provider's consent page.
4. **Folders on Desktop: yes for export, intake and backup.**
   - A form elicitation offers the native folder dialog (Tauri opens it without a webview gesture) or a typed path that Rust validates.
   - The **project folder** cannot be granted this way while it uses browser FileSystem handles, which need a click inside the webview.
   - The fix is a native `FolderTarget` on Desktop. The interface already exists for exactly this (`app/src/lib/project-folder/target.ts:1-2`).
5. **Hosts without elicitation (Claude Desktop today, and unverified hosts): an owner opt-in "confirm in chat" mode is workable but weaker.**
   - Evidence: an MCP server cannot tell a user's chat reply from the model's own decision. The spec gives no such channel, and `mcp-autonomy.md:186` already says "a tool call or `confirmed: true` from the same model is insufficient".
   - So the mode is off by default and turned on once per AI app by the owner, with a plain disclosure.
   - It is capped per request and per day, natively.
   - It never covers secrets, authority expansion or permanent deletion.
   - The default fallback for these hosts is a system notification with Approve and Deny buttons. That is still not PixelDoll's window, and the model cannot press it through MCP.

The window prompt never goes away. It stays mounted silently as a second place to answer, and it is the route when every other route is unavailable or refused by policy.

---

## 1. MCP elicitation: spec, modes and clients

### 1.1 The spec on 2026-07-28 (current) and earlier versions

Source: https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation and its changelog.

**Delivery changed on 2026-07-28 (MRTR, SEP-2322).**

- The server answers `tools/call` with `resultType: "input_required"`, `inputRequests` (a map of `elicitation/create` request objects) and an opaque `requestState`.
- The client fulfills the requests, then retries the same `tools/call` with `inputResponses` and the echoed `requestState`, using a new JSON-RPC id.
- Changelog item 7: MRTR "replaces the previous approach of sending server-initiated requests, such as … `elicitation/create`".
- rmcp 3.12.0, the version we use, enforces this. `Peer::create_elicitation` "Errors on protocol `2026-07-28` or later, which forbids server-to-client requests; return an `InputRequiredResult` instead" (`rmcp-3.12.0/src/service/server.rs:933-943`).

**On 2025-06-18 and 2025-11-25**, the server sends `elicitation/create` while the `tools/call` is still open. URL mode exists from 2025-11-25. The companion still serves those versions (`server.rs` test `official_client_lists_catalog_using_current_and_legacy_protocols`), so the design needs both paths.

**Capability.** On 2026-07-28, clients declare capability per request in `_meta.io.modelcontextprotocol/clientCapabilities`, for example `"elicitation": {"form": {}, "url": {}}`.

- "An empty capabilities object is equivalent to declaring support for `form` mode only."
- "Servers **MUST NOT** send elicitation requests with modes that are not supported by the client."
- Legacy sessions declare it at `initialize`.
- rmcp merges both views in `RequestContext::client_capabilities()` (`rmcp-3.12.0/src/service.rs:1322-1330`) and `Peer::supported_elicitation_modes()`.

**Form mode.**

- "Limited to flat objects whose properties are strings, numbers, booleans, or enums. The only array properties allowed are multi-select enums." String formats are `email`, `uri`, `date` and `date-time`.
- "Servers **MUST NOT** use form mode elicitation to request sensitive information such as passwords, API keys, access tokens, or payment credentials" and "**MUST** use URL mode" for them.
- Folder paths, yes/no confirmations and choices are allowed.

**URL mode.** "Data (other than the URL itself) is **not** exposed to the client."

- Server rules:
  - The URL **MUST NOT** contain user credentials or PII.
  - It **MUST NOT** be "pre-authenticated to access a protected resource".
  - It **SHOULD** use HTTPS except in development.
  - It "**MUST** verify the identity of the user who opens the URL", and ensure "the user who started the elicitation request … is the same user who completes" it.
- Client rules:
  - No pre-fetching.
  - Explicit consent before opening.
  - Show the full URL.
  - Open it so that neither "the client or LLM" can inspect the content or inputs.
- 2026-07-28 removed `elicitationId` and `notifications/elicitation/complete` (changelog item 11). The client learns completion by retrying, and "servers needing to correlate an elicitation across retries encode their own identifier in `requestState`".
- Loopback `http://127.0.0.1` is the RFC 8252 §7.3 native-app pattern. It is not HTTPS, so it falls under the SHOULD, not a MUST. Hosts may show it with a warning. Qualify each host.

**Answers.**

- `accept`: "User explicitly approved and submitted with data". URL mode omits `content`, and accept there "does not mean that the interaction is complete".
- `decline`: "User explicitly declined".
- `cancel`: "User dismissed without making an explicit choice".

**Who presents it.**

- Clients "**MUST** Provide UI that makes it clear which server is requesting information".
- Clients "**SHOULD** implement user approval controls", "allow users to decline … at any time", and for forms "review and modify their responses before sending".
- Tools page: "there **SHOULD** always be a human in the loop".
- **The spec does not literally say "the model cannot answer"**, so I do not claim it. What does hold structurally:
  - The model writes only `name` and `arguments`.
  - `inputResponses` and `requestState` (2026-07-28), or the JSON-RPC response to `elicitation/create` (legacy), are protocol fields the host sets.
  - A compliant host fills them from its own dialog or from an owner-configured hook. That is "host-attested".

### 1.2 Client support (evidence gathered 2026-12-07)

| Client                                   | Form                                                                       | URL                                                                                              | 2026-07-28 MRTR                          | Evidence                                                                                                                                                                                                                                               | Non-human answerer                                                                                                                         |
| ---------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Claude Code (CLI)                        | Yes, since v2.1.76 (Mar 2026, third-party dating)                          | Yes: v2.1.281 on 2026-07-28 connections, v2.1.287 on 2025-11-25 and older for user stdio servers | Yes                                      | code.claude.com/docs/en/mcp, section "Elicitation modes Claude Code declares"; issue anthropics/claude-code#88075, closed by a maintainer: "As of 2.1.281, Claude Code advertises and handles URL-mode elicitation on 2026-07-28 protocol connections" | **Yes.** The `Elicitation` hook "can answer the request for the user". `claude -p` and Agent SDK sessions cancel instead (summary-derived) |
| Claude Code VS Code/JetBrains extensions | Unconfirmed; one issue reports auto-decline                                | ?                                                                                                | ?                                        | offprompt PR #36 (secondary)                                                                                                                                                                                                                           | Auto-decline would look like a user refusal                                                                                                |
| Claude Desktop (chat, local stdio)       | **No evidence**                                                            | No evidence                                                                                      | Unconfirmed                              | Absent from vendor docs; mcpstepbystep marks it "Unconfirmed"                                                                                                                                                                                          | n/a                                                                                                                                        |
| VS Code (Copilot agent)                  | Yes ("Input requests … Don't enter passwords or API keys in these forms")  | Reported from 1.107; 1.143.1 declares `{form, url}` (secondary)                                  | Unconfirmed                              | code.visualstudio.com/docs/copilot/customization/mcp-servers                                                                                                                                                                                           | None documented                                                                                                                            |
| Cursor                                   | Listed as "Supported", mode unnamed; "partial" in matrices                 | ?                                                                                                | Unconfirmed                              | Docs URL now 308-redirects off-host (not followed); secondary only                                                                                                                                                                                     | ?                                                                                                                                          |
| OpenCode                                 | Yes ("shows the request as a form, or as a link to open for URL requests") | Yes                                                                                              | `protocol: auto \| legacy \| 2026-07-28` | opencode.ai/docs/mcp-servers                                                                                                                                                                                                                           | None documented                                                                                                                            |
| Codex                                    | Form 0.119.0, URL 0.144.0 (secondary)                                      | Yes (secondary)                                                                                  | ?                                        | offprompt PR #36                                                                                                                                                                                                                                       | ?                                                                                                                                          |

Treat every row except Claude Code CLI and OpenCode as **needs qualification**. Add each one to the existing client qualification record (`docs/research/2026-11-29-desktop-mcp/README.md`) with a free test: a control approval against a demo character.

### 1.3 What "host-attested" buys and what it does not

| Threat                                                                                           | Window prompt (today)                     | Elicitation answer                                                                                                                        |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Hallucinated consent (model says "the user agreed")                                              | Blocked                                   | **Blocked.** The model cannot write `inputResponses`                                                                                      |
| Prompt injection through tool results, web pages or images                                       | Blocked                                   | **Blocked** in compliant hosts. Injected text can steer what the model asks for, not the answer                                           |
| Misleading reason text shown to the user                                                         | Shown inside a PixelDoll frame            | Shown in the host dialog. PixelDoll puts its own facts (amount, target) first and labels the model's text as "Reason given by the AI app" |
| Owner-configured auto-accept hook                                                                | n/a                                       | Accepted as the owner's policy (mcp-autonomy.md:186 "authorize … by a trusted host surface")                                              |
| A model with shell access runs `pixeldoll-mcp` as its own client and answers its own elicitation | Needs UI automation of PixelDoll's window | **Possible.** The README already says "An arbitrary process with the same OS account can invoke that binary while access is enabled"      |

The last row is why real money stays bounded natively (section 3.4), not just by the renderer.

Two arguments against over-engineering this:

- That same process can already read the plaintext key from the WebView2 profile, so a determined local attacker is out of scope.
- The realistic threat is a confused or injected model using the intended interface. Caps bound that.

---

## 2. Broker and companion design

### 2.1 SDK

- `desktop/mcp/Cargo.toml` pins `rmcp = "=3.12.0"` with `["server", "transport-io"]`.
- Add the `elicitation` feature. It pulls in `url` and gives `ElicitRequestParams::{FormElicitationParams, UrlElicitationParams}`, `ElicitResult`, `supported_elicitation_modes` and `create_elicitation_with_timeout`.
- Also add it to the dev-dependency `client` feature so tests can drive both protocols.
- MRTR types (`CallToolResponse::InputRequired`, `InputRequiredResult`, and `CallToolRequestParams.input_responses` / `.request_state`) are already in the non-feature model. `call_tool` already returns `CallToolResponse` (`server.rs:85`).

### 2.2 One shape on the IPC, two shapes on MCP

The IPC stays one request and one reply per connection (`ipc.rs:95-108`). The renderer never learns which MCP version the client speaks.

```
Request::Call { call, lease }                 // unchanged envelope
  Call += input: Option<CallInput>            // new, set only by the companion
CallInput = { modes: ["form","url"],          // from context.client_capabilities() for THIS request
              resume?: { continuation: String, answers: Map<String, ElicitAnswer> } }
ElicitAnswer = { action: "accept"|"decline"|"cancel", content?: JsonObject }
```

The renderer's reply is either an ordinary result or a new reserved shape:

```json
{ "inputRequired": { "continuation": "<uuid>", "requests": { "<key>": { "mode": "form", "message": "...", "requestedSchema": {...} } } } }
```

**Companion behavior.**

On protocol ≥ 2026-07-28, convert the reply to `InputRequiredResult { input_requests, request_state: continuation }`. On the client's retry:

- `CallToolRequestParams.request_state` and `.input_responses` become `Call.input.resume`.
- The companion forwards `arguments` unchanged.
- The renderer refuses the resume if a hash of name and arguments differs from the parked call's, with `invalid`: "Retry with the original arguments".

On a legacy peer:

- The companion sends `create_elicitation_with_timeout` for each request in order, inside the still-open `call_tool`, with a 5-minute timeout to match `askApproval`.
- It then makes a second IPC `Call` carrying the resume. The final reply goes out as the `tools/call` result.
- If the client returns an error, or the peer lacks the mode, the resume carries `cancel` with `reason: "unsupported"`.

**`decode_result`** (`server.rs:116-139`) today rejects anything but text and PNG content. It gains one branch: an `inputRequired` object is accepted only when the companion sent `input` on that call. That stops a stale or compromised renderer from asking an older companion for elicitation.

**Deadlines.**

- A resume call uses the `Interactive` class (`broker.rs:433-444`, five minutes).
- The initial call keeps its own class. It replies with `inputRequired` as soon as a prompt opens, so it never waits on the user.

**Answer provenance.** The renderer accepts answers only from `call.input.resume`, which only the companion writes. Answers are never read from `arguments`. A tool argument named `approve` or `confirmed` changes nothing, consistent with mcp-autonomy.md:186.

**Broker attestation (defense in depth, recommended).**

- The broker records each `continuation` it delivered and each resume it received, with the action.
- `spending.rs` accepts a `source: "host"` reservation only with a continuation the broker saw answered `accept` for that session.
- A buggy renderer path cannot then label a window-less approval as host-approved without a real elicitation round trip.
- Both sides run in the shell process, so this is an in-process check, not new IPC.

**Versioning.**

- IPC protocol revision 3 → 4 (README: "Ship both binaries with the same IPC protocol revision").
- The renderer ABI stays 2, because the feature is additive.
- The shell advertises an optional `agent-elicitation` feature, as `agent-backup-folder` does today.
- The renderer emits `inputRequired` only when the shell advertises the feature **and** the call carries `input`. Older companions and shells keep today's window flow.

### 2.3 Capability negotiation and fallback

The companion reads `context.client_capabilities()` **on every call**, because 2026-07-28 declares it per request, and copies `modes` into `Call.input`.

| Client declares                                | What PixelDoll does                                                                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `form` + `url`                                 | Every route in this design                                                                                                   |
| `form` only (incl. bare `elicitation: {}`)     | Approvals, choices and folders in the host. Key and Cloud Sync fall back to the notification and window routes (section 6.1) |
| nothing                                        | Chat-confirm mode if the owner enabled it for this client, otherwise the notification and window routes (section 6)          |
| per-client override "Ask in PixelDoll instead" | Window route. This covers hosts that auto-decline                                                                            |

`pixeldoll_overview` reports `answers: "ai_app" | "chat" | "pixeldoll"` for the current connection, so the agent knows what to tell the user.

### 2.4 WebMCP and the in-app assistant

- **In-app assistant** (`assistant.ts`, `installApprovals()` at :13). PixelDoll _is_ the AI app here.
  - Render the same approval as a card inside the chat transcript, drawn by PixelDoll, not by the model.
  - Answer it with the existing `answerApproval(id, …)`.
  - Elicitation is not involved, and the window rule is satisfied trivially.
- **WebMCP.** There is no elicitation.
  - The WebMCP draft gives each tool's `execute(input, client)` a `ModelContextClient.requestUserInteraction(callback)`, which "asynchronously requests user input during the execution of a tool" (webmachinelearning.github.io/webmcp).
  - Wrap the in-page approval wait in `client.requestUserInteraction(...)` when it exists. The browser agent then knows to pause and hand control to the user.
  - The user still answers in the PixelDoll tab, which is where the browser agent already lives.
  - Residual risk to document: an actuating browser agent can click page buttons, and CDP-dispatched clicks report `isTrusted: true`.
  - That is why WebMCP keeps `singleUse` approvals and `MAX_GENERATIONS` (paid/index.ts:1094-1100) and gets no chat-confirm mode.
  - The key stays in the tab's ConnectSheet. URL mode is not applicable.
- **Developer console** (`window.pixeldoll`): unchanged, with no spending grant.

---

## 3. Approvals through elicitation

### 3.1 Where routing happens: one call context, no signature changes

All four helpers keep their signatures, so the seven in-flight work packages compile and behave as they do today. Routing comes from a call context attached to the call's `AbortSignal`:

```ts
// app/src/studio/automation/callContext.ts (new)
interface CallContext {
  session?: string;
  callId: string;
  transport: ToolTransport;
  modes: ("form" | "url")[];
  answers: "ai_app" | "chat" | "pixeldoll";
  raise(request: InputRequest): void;
} // hands an elicitation to the reply layer
export function bindContext(signal: AbortSignal, ctx: CallContext): void; // WeakMap<AbortSignal, CallContext>
export function contextOf(signal: AbortSignal): CallContext | undefined;
export function derive(
  parent: AbortSignal,
  ...others: AbortSignal[]
): AbortSignal; // AbortSignal.any + copy context
```

- `callTool` binds the root signal.
- The three places that make a new signal switch to `derive`:
  - `interactions.ts:63`
  - `paid/index.ts:253-259` (`approvalSignal`)
  - `assistant.ts:34`
- A helper that finds no context, such as a new work package's own `AbortController`, falls back to the window. That is safe by default, and it is the only thing a work package can "break": it loses the in-host route until it uses `derive`.

### 3.2 The reply layer and the 2-second pending pattern

In `desktop/start.ts respond()`, the reply layer races three things:

- the tool's result
- `ctx.raise(...)`, which any helper fires when it opens a prompt
- the 2-second grace in `deferInteraction`

Rules:

1. If a prompt opens for this call and `answers === "ai_app"` with a fitting mode, reply `inputRequired` **at once**.
   - Park the handler's promise under `continuation`, keyed by session.
   - The 2-second grace and `outcome: pending` are skipped. Answering pending would end the `tools/call`, and the host could no longer show the question.
2. The window dialog is still mounted, but **without `desktop_show`**. `installApprovals(focus)` gets a flag so focus is skipped for host-routed prompts.
   - Whichever surface answers first wins. `answerApproval` is id-guarded (approval.ts:49-53).
   - If the window answers first on a legacy peer, the companion sends `notifications/cancelled` for its outstanding `elicitation/create`. On 2026-07-28, the next retry simply gets the settled result.
3. On resume, map the answer (3.3), then await the parked promise.
   - If the handler had already produced a pending view (request_budget returns right after opening the prompt, paid/index.ts:319-372), return that activity's settled `get_activity` entry instead, with a short bounded wait for `record()`.
   - If the handler opens **another** prompt, reply `inputRequired` again. Budget then irreversible is two rounds. rmcp clients cap at `DEFAULT_MRTR_MAX_ROUNDS = 10`.
4. If no retry comes (client crash, user walked away), the prompt's own 5-minute timer settles it as `timeout` (approval.ts:85-86).
   - The parked continuation is then dropped.
   - `get_activity` reports the outcome as it does today, so a client that lost the thread can still recover.
5. `$session.closed` and `$cancel` abort parked continuations exactly as they abort calls today.
6. If `answers !== "ai_app"`, today's behavior is unchanged: the window prompt plus 2-second pending.

### 3.3 Form schemas per approval kind

PixelDoll writes every fact. The model's free text appears only as a quoted, labeled reason. Each boolean defaults to `false` and is `required`, so a host that submits defaults approves nothing.

**Budget** (`request_budget`, single-use paid start):

```json
{
  "mode": "form",
  "message": "PixelDoll: Claude asks to spend up to 24 PixelLab generations (about $0.96 on your plan), including 6 left from its current budget. The budget lasts 15 minutes and is charged only for requests PixelDoll sends.\nReason given by the AI app: “Add a walk Move to Knight.”",
  "requestedSchema": {
    "type": "object",
    "required": ["approve"],
    "properties": {
      "approve": {
        "type": "boolean",
        "title": "Approve up to 24 generations (about $0.96)",
        "default": false
      }
    }
  }
}
```

- No auto-approve opt-in and no daily-limit field in the host. Raising spending authority stays in PixelDoll (section 6.3).
- A budget above the per-request or remaining daily **host allowance** (3.4) is not elicited. It goes to the notification and window routes, and the reply's `stopAction` says why.

**Control** (`request_operation_control`, cancelling another connection's work):

```json
{
  "message": "PixelDoll: Claude asks to manage “Walk” on Knight, which another AI app started 12 min ago. It can then stop or retry it.",
  "requestedSchema": {
    "type": "object",
    "required": ["allow"],
    "properties": {
      "allow": {
        "type": "boolean",
        "title": "Let Claude manage this work",
        "default": false
      }
    }
  }
}
```

**Irreversible** (`confirmIrreversible`). The exact target comes from the purpose `Message`, which callers already build, rechecked after the answer as today:

```json
{
  "message": "PixelDoll: Claude asks to delete “Knight” and 3 related Trash entries forever. This cannot be undone.",
  "requestedSchema": {
    "type": "object",
    "required": ["confirm"],
    "properties": {
      "confirm": {
        "type": "boolean",
        "title": "Delete “Knight” forever",
        "default": false
      }
    }
  }
}
```

Severe class: delete forever, delete cloud copy, Activity Clear, delete all local work, install update. Add a typed check: `"name": {"type":"string","title":"Type Knight to confirm","maxLength":80}`, compared in the renderer. Form mode has no `pattern`, so the check happens server-side. It defeats hosts or hooks that blindly accept defaults. It is a speed bump, not security.

**Choice** (stopped Move resolution, sync conflict, `choose_paid_option`, project folder conflict actions):

```json
{
  "requestedSchema": {
    "type": "object",
    "required": ["choice"],
    "properties": {
      "choice": {
        "type": "string",
        "title": "What should PixelDoll do?",
        "oneOf": [
          { "const": "keep", "title": "Keep the files as they are" },
          { "const": "replace", "title": "Replace them with this export" }
        ]
      }
    }
  }
}
```

A paid option inside a choice shows its generations in the title and passes through the same allowance as a budget.

**Pending interactions** (`deferInteraction`). Add an optional 5th parameter, `elicit?: { form?: () => FormRequest; url?: () => UrlRequest; accept: (content) => Promise<ToolResult> }`.

- Without it, behavior is unchanged: window plus 2-second pending.
- `connect_pixellab`, `connect_cloud_sync` and `request_folder_access` supply it when they land or after.

**File pickers** (`requestFilePicker`): the browser save picker needs a webview gesture and stays a window route. In the host, the reply suggests folder delivery after `request_folder_access` (section 5). No new save-dialog path is needed (YAGNI).

**Answer mapping**

| Host answer                                     | `ApprovalAnswer`                          | Agent sees                                                                                                      | Refusal counter                  |
| ----------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| accept + required field true (and name matches) | `allowed`                                 | the tool's result                                                                                               | -                                |
| accept + false or mismatched name               | `denied`                                  | `needs_user` "The user declined in Claude, so nothing changed. Ask before trying again."                        | +1 (as today, paid/index.ts:372) |
| decline                                         | `denied`                                  | same                                                                                                            | +1                               |
| cancel                                          | `canceled`                                | `needs_user` "The user closed the prompt without answering; nothing changed. Ask the user before asking again." | no                               |
| no retry within 5 min                           | `timeout`                                 | via `get_activity`: same text as today                                                                          | +1 (as today)                    |
| host error, or capability vanished mid-call     | `unavailable` → window route, prompt kept | `outcome: pending`, follow with `get_activity`                                                                  | no                               |

Known host defect: the Claude Code IDE extension reportedly auto-declines. That would look like a refusal, so the per-client "Ask in PixelDoll instead" override exists, and qualification must cover it.

### 3.4 Keeping money bounded

New **host allowance** in the native spending journal (`desktop/src-tauri/src/spending.rs`):

- `source: "host"` grants reserve their full maximum, like automatic grants (desktop-mcp.md:34-36).
- Default **100 generations per local day**, matching the auto-approve first-use limit, and owner-editable.
- Per-request cap: the existing `MAX_GENERATIONS = 500` (paid/ledger.ts:4), with the owner able to set a lower one.
- The broker-attested continuation is required (2.2).

Approvals answered in the window or by auto-approve keep today's accounting. A budget above the remaining host allowance goes to the window or notification route.

After each host-approved spend, show a quiet system notification ("Claude: 24 generations approved in Claude Code") if the owner keeps the default on, and record "approved in <AI app>" in Activity.

---

## 4. Secrets

### 4.1 PixelLab key: URL mode to a loopback page (Desktop)

**Flow for `connect_pixellab` with `url` mode:**

1. Studio asks the shell for a ticket with `desktop_key_ticket { reason, clientLabel, mode }`.
2. Rust binds `127.0.0.1:0` (an ephemeral port) once per ticket, or reuses a single lazily started listener. It returns `http://127.0.0.1:<port>/k/<ticket>`, where the ticket is 256-bit random, single-use and expires in 10 minutes.
3. The reply is `inputRequired` with `{mode:"url", message:"PixelDoll: Claude asks you to connect your PixelLab account. Paste your key on the page that opens. Claude will not see it.", url}`.
4. The host shows the URL and opens it after consent. The user pastes the key and optionally ticks "Remember on this device", with the default from ConnectSheet.svelte:48.
5. Rust receives the POST and emits `pixellab-key` with `{ticket, key, remember}` **only to the main webview**, through the existing exact-origin capability. Studio runs the same `use()` path ConnectSheet runs (validate with free `GET /balance`, then install; ConnectSheet.svelte:126-149, app.svelte.ts:100-117).
6. The page polls `/k/<ticket>/status` and shows "Connected (Tier 2). You can close this tab" or "That key didn't work".
7. The host retries. On 2026-07-28 the retry carries the continuation in `requestState`. On a legacy peer the open call is resumed. The reply is `{connected, tier, credits, remembered}`, never the key.
8. If the user has not finished when the host retries, the reply is `inputRequired` again with the same URL. Claude Code 2.1.288 waits for "done" on servers that cannot report completion.

**Hardening checklist:**

- Bind to 127.0.0.1 only, with no `0.0.0.0` or `::`. AGENTS.md forbids exposing servers beyond localhost.
- Reject any request whose `Host` is not exactly `127.0.0.1:<port>`. This blocks DNS rebinding.
- POST only: require `Origin: http://127.0.0.1:<port>` and `Sec-Fetch-Site: same-origin`, plus a per-page CSRF token in a hidden field that is bound to the ticket.
- Consume the ticket on the first valid POST. Allow at most 5 failed attempts per ticket, then burn it.
- Response headers: `Content-Security-Policy: default-src 'none'; form-action 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. Use no external resources and no JavaScript, or one inline script hash for status polling.
- The key exists only in a `Zeroizing<String>` until the webview acknowledges it.
- Never log requests or bodies. `last-error.log` stays static-text only (README).
- Close the listener when no tickets are live.
- The page shows the requesting AI app's cleaned name and the PixelDoll-authored action. The model's reason appears only as a quoted line.

**Spec-mandated identity check.** The server must verify the user who opens the URL is the one who started the request. Locally:

- One OS user, loopback only, and a bearer ticket that exists only in the host's elicitation and the browser.
- If a model sees the URL, the worst case is that it opens the page and submits **a different key**, either its own or an attacker's. That swaps in another account, and later generations then go to that account.
- Mitigations:
  - Refuse `connect` while connected. `replace` first needs an irreversible approval naming that queued work could charge the new account (A-account.md section 1).
  - After any connect, show a system notification: "PixelLab connected for Claude: Tier N, X credits."
  - Record it in Activity.
- Residual risk: accepted and documented.

**Alternatives compared**

| Option                                                                                      | Key passes through MCP or model?              | Window needed?                           | Verdict                                                                                           |
| ------------------------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Tool argument                                                                               | Yes                                           | No                                       | **Rejected** (shared-token-security.md; AGENTS.md "never print, log")                             |
| Form elicitation                                                                            | Through the client, against the spec MUST NOT | No                                       | **Rejected**                                                                                      |
| URL mode → `https://pixeldoll.app/connect`                                                  | No                                            | No                                       | **Rejected.** It lands in the system browser profile, not the Desktop profile (desktop-mcp.md:14) |
| URL mode → loopback page (above)                                                            | No                                            | No                                       | **Recommended** for URL-capable hosts                                                             |
| URL mode → `pixeldoll://connect?ticket=`                                                    | No                                            | **Yes.** It opens ConnectSheet in Studio | Fallback when the host refuses `http:` URLs                                                       |
| Small native "Connect PixelLab" window (second Tauri window, bundled local page, no Studio) | No                                            | A PixelDoll window, though not Studio    | Fallback for form-only or no-elicitation hosts. Started from the notification's "Connect" action  |
| OS credential prompt (`CredUIPromptForWindowsCredentialsW`)                                 | No                                            | No                                       | Windows-only and confusing UI; not worth three platform implementations                           |

**Browser and WebMCP:** the key field in the same tab (ConnectSheet). The tab _is_ the surface the user already uses. No loopback is involved.

**In-app assistant:** the same ConnectSheet, opened from a chat card.

### 4.2 Cloud Sync sign-in

This depends on the `pixeldoll://` deep-link fix (A-account.md 2a: `d.` state marker, system browser forwards the code to the app, PKCE verifier stays in the webview).

Flow:

1. `connect_cloud_sync {provider}` builds the PKCE sign-in URL in the webview, as `connect()` does, but **without** `location.assign`.
2. It hands the shell a loopback launcher: `http://127.0.0.1:<port>/s/<ticket>`, which 302-redirects once to the provider consent URL.
   - This keeps the elicited URL short. Claude Code fixed a >4096-character URL bug in v2.1.257.
   - It also keeps `state` and `code_challenge` out of the model-visible text. They are not secrets, but this is good hygiene.
3. The reply is `inputRequired {mode:"url", message:"PixelDoll: sign in to Google Drive to sync your library. You choose the account; Claude does not.", url}`.
4. The provider redirects to `https://pixeldoll.app/` in the system browser, which hands off to `pixeldoll://oauth?...`. The shell forwards it to the main webview, which runs `completeSignIn`.
5. The host retries, and the reply is `{connected:true, provider}` from `get_sync_status` (no email, per cloudTools.ts:4). If the user has not finished, the reply is `inputRequired` again.

The provider consent screen is the user's real decision, so no separate control approval is needed in the host. The work package's window `askApproval({kind:'control'})` stays for the window route.

In the browser and WebMCP, `connect()` is a full-page navigation. The tool returns `leaving`, as A-account.md 2b designs. No elicitation is involved.

---

## 5. Folders

### 5.1 Export, intake and backup (Desktop)

The native commands `desktop_choose_export_folder`, `desktop_choose_backup_folder` and `desktop_choose_import_folder` (agent_export.rs:211-245, agent_import.rs:83-109) open the OS dialog without a webview gesture.

`request_folder_access {kind, reason}` with `form` mode:

```json
{
  "message": "PixelDoll: Claude asks for an export folder. PixelDoll will save new files there and never overwrite or delete files.\nReason given by the AI app: “…”",
  "requestedSchema": {
    "type": "object",
    "required": ["how"],
    "properties": {
      "how": {
        "type": "string",
        "title": "How do you want to choose it?",
        "oneOf": [
          {
            "const": "dialog",
            "title": "Open a folder window on this computer"
          },
          { "const": "path", "title": "Use the path I type below" }
        ]
      },
      "path": {
        "type": "string",
        "title": "Folder path (only for “Use the path”)",
        "maxLength": 1024
      }
    }
  }
}
```

- **`dialog`:** Rust opens the native picker.
  - Windows' foreground lock can leave the dialog behind the host window. The companion was started by the foreground host, so it may call `AllowSetForegroundWindow(<GUI pid>)` before the call. This needs qualification on Windows and macOS.
  - The grant is what the user picks, as today.
- **`path`:** Rust validates. It must:
  - be absolute
  - exist and be a directory
  - be canonicalized, with symlinks and junctions resolved before every later check
  - not be a drive or filesystem root, the home folder itself, or a system folder (`%WINDIR%`, `Program Files`, `/System`, `/usr`, `/etc`)
  - not be inside PixelDoll's own state or profile directories
  - not be a UNC or network path on Windows (offer `dialog` instead)
  - for export and backup: be writable, tested by probing a temp file

  Then store the grant exactly like a picked one, with the same revision and `EXPIRED` handling (agent_export.rs:236-240).

- **Why a typed path is acceptable here:** form mode is filled in by the user in the host, and paths are not credentials. The model never supplies the path. A tool argument `path` stays forbidden.
- **Result:** `{kind, granted:true, folderName}`, never the absolute path (consistent with `get_account_status`).

### 5.2 Project folder

The project folder uses FS Access handles (`projectFolder.svelte.ts:1346-1352` `showDirectoryPicker`, and `:1510-1524` `requestPermission`, "Must run straight from a click"). WebView2 grants these only with transient user activation inside the webview. An elicitation answer cannot supply that.

**Native alternative (recommended, Desktop only):**

- Add a `NativeFolderTarget` implementing the existing `FolderTarget` interface (`check`, `read`, `write` with staged atomic replace; target.ts:4-22). The interface was designed for "a native shell".
- Back it with a new `project_folder` grant kind in `agent_folder.rs`, which reuses the export folder's no-traversal, staging and publish code.
- The link record stores `{grantId}` instead of `handle` on Desktop.
- Linking and reconnecting then use the 5.1 elicitation, and Reconnect disappears on Desktop because native grants do not expire per session.
- Effort: 4-6 days. `projectFolder.svelte.ts` touches `handle` 29 times, and the link and permission state machine needs a Desktop branch.
- No migration is needed: preview data rules allow relinking.

Until then, `request_project_folder` on Desktop and in browsers stays a trusted-click window route. It reports `answers: "pixeldoll"` honestly.

---

## 6. Clients without elicitation

### 6.1 Default route: system notification (no opt-in needed)

For a no-elicitation host such as Claude Desktop, with chat mode off, the prompt is mounted silently in Studio **and** posted as an OS notification with actions:

- Approval: **Approve** and **Deny**.
- Key: **Connect**, which opens the small Connect window from 4.1.
- Folder: **Choose folder**, which opens the native dialog.

The tool returns today's `outcome: pending` plus `answer: "notification"`, so the agent tells the user to look for it.

- Clicking the notification body opens Studio on the prompt, which is the same as today.
- The model cannot press a notification through MCP. With general UI automation it could, but that is the same bar as the window today.
- Implement with `tauri-plugin-notification` actions. Actions need qualification per platform: Windows toast actions work for packaged apps with an AUMID, macOS needs categories, and Linux depends on the notification daemon.
- Where actions are unsupported, the notification carries only "Open PixelDoll to answer".

### 6.2 Owner opt-in: "Let this AI app confirm in chat"

**Pushback first, with evidence.**

- MCP has no channel that distinguishes the user's chat reply from the model's own output.
- A tool `confirm_request` called "after the user said yes" is, to the server, the same as one the model calls on its own or because a tool result told it to.
- `mcp-autonomy.md:186` already rules this insufficient "to expand its authority".

So this mode trades safety for autonomy. It must be explicit, bounded, auditable, and never cover secrets or authority. With those limits it is workable.

**Where the owner turns it on (once).** In Settings → AI apps, on each client's row, beside **Add** and **Set up**. The owner is already in PixelDoll at that moment, because turning on access is the one step that stays manual (mcp-gaps.md "Holds").

Toggle: **Let <AI app> confirm requests in chat**. Disclosure text, localized and shown on the toggle, not hidden:

> When you confirm in chat, PixelDoll can't tell your reply from the AI's own decision. A web page, file or image the AI reads could make it approve without you. Limits below apply. Deleting forever, connecting accounts and changing these settings always need you in PixelDoll.

Owner settings, stored in the native policy store next to the spending policy:

| Setting                      | Default            | Notes                                                                                             |
| ---------------------------- | ------------------ | ------------------------------------------------------------------------------------------------- |
| Per request                  | 10 generations     | Hard ceiling 50                                                                                   |
| Per day (chat)               | 30 generations     | Native journal `source:"chat"`, separate from the host and automatic allowances; explicit 0 = off |
| Actions that can't be undone | "Recoverable only" | Choices: "Never" / "Recoverable only". There is no "All"                                          |

The policy resets on key change, via the credential fingerprint (desktop-mcp.md:38). Client identity is the self-reported `clientInfo.name`, the same weakness as today's `clientLabel`. Document that the toggle is per name, not per binary.

**Protocol.**

1. Any prompt that would go to the window instead returns:
   ```json
   {
     "outcome": "needs_confirmation",
     "activityId": "…",
     "expiresAt": "…",
     "ask": "PixelDoll: approve up to 8 generations (about $0.32) to add a walk Move to Knight?",
     "next": [
       {
         "tool": "confirm_request",
         "why": "Show `ask` to the user word for word and call this with their answer. Never answer for them."
       }
     ]
   }
   ```
2. `confirm_request {activityId, answer: "allow"|"deny", userReply: string}` is listed only for clients with the mode on.
   - `userReply` is the user's verbatim words. It goes to Activity as an audit trail and is not verified.
   - Rules: single-use, same session, at most one open per session, and expiry at 5 minutes.
3. Every chat-confirmed approval triggers a system notification after the fact ("Claude approved 8 generations in chat") and an Activity row marked **Confirmed in chat**.

**What stays refused in chat mode**, answered with the window or notification route and a `stopAction`:

- The PixelLab key, Cloud Sync, GitHub sign-in or any other secret or account choice.
- Turning AI access on, adding clients, changing any spending or chat policy, or auto-approve.
- Granting folders by typed path. A chat-confirmed **dialog** open is allowed, because the user then picks in the OS dialog.
- The severe irreversible class from 3.3: delete forever, delete cloud copy, Activity Clear, delete all local work, install update.
- Cancelling or controlling work another connection or Studio started.
- Anything over the per-request or daily chat allowance.

Recoverable actions are allowed when policy is "Recoverable only": move to Trash, disconnect Cloud Sync, unlink a project folder, forget the key, undo and redo.

**Instructions.** `instructions.md` is 1960 of its 2048-byte limit (test `instructions_stay_concise`, server.rs). Spend about 80 bytes on a single line: "When a result says needs_confirmation, show `ask` verbatim and wait for the user." Put the detail in `pixeldoll_overview`.

### 6.3 What no mode allows

These always require PixelDoll's own UI (window or the small Connect window), whatever the client:

- Turning on access. It is impossible anyway: with access off the companion refuses.
- Registering clients.
- Raising any allowance or enabling auto-approve or chat mode.

---

## 7. Scope: concrete changes

### 7.1 Renderer (app/)

| File                                                   | Change                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `studio/automation/callContext.ts` (new)               | `bindContext`, `contextOf` and `derive` (3.1)                                                                                                                                                                                                                                                                      |
| `studio/automation/tools.ts` `callTool`                | Bind context: transport, session, `Call.input.modes`, and per-client `answers` from settings                                                                                                                                                                                                                       |
| `studio/automation/paid/approval.ts`                   | `askApproval`: when `contextOf(signal)` routes to `ai_app`, publish to listeners with `silent: true` (no `desktop_show`) and `ctx.raise(formFor(approval))`; route `chat` to a needs_confirmation result. `confirmIrreversible`: same, with a `severity` read from a purpose-to-severity map. Signatures unchanged |
| `studio/automation/interactions.ts`                    | Optional `elicit` parameter. Grace logic yields to `raise`. `derive` instead of a bare controller                                                                                                                                                                                                                  |
| `studio/automation/paid/index.ts`                      | `derive` at :259. Budget form text. Check host or chat allowance before eliciting. New spending `source`                                                                                                                                                                                                           |
| `desktop/start.ts` `respond`                           | Parked continuations, resume handling, argument-hash check, `inputRequired` reply                                                                                                                                                                                                                                  |
| `desktop/approvals.ts`                                 | `silent` approvals do not call focus                                                                                                                                                                                                                                                                               |
| `desktop/filePickerPrompt.ts`                          | Unchanged (window route). Host suggestion text only                                                                                                                                                                                                                                                                |
| `desktop/notifications.ts` (new)                       | Notification-action route (6.1)                                                                                                                                                                                                                                                                                    |
| `studio/automation/confirmRequest.ts` (new)            | `confirm_request` tool plus chat-mode policy checks                                                                                                                                                                                                                                                                |
| `studio/automation/assistant.ts`                       | Inline approval cards; `derive` at :34                                                                                                                                                                                                                                                                             |
| WebMCP adapter (bridge.ts)                             | Pass `client` from `execute(input, client)` into context; wrap waits in `requestUserInteraction`                                                                                                                                                                                                                   |
| `toolCatalog.ts`, `catalog.json`                       | `confirm_request` listed only in chat mode. Desktop annotation: resume calls run under the `interactive` timeout                                                                                                                                                                                                   |
| `overview.ts`                                          | `answers` per connection                                                                                                                                                                                                                                                                                           |
| `studioOnly.ts`, `instructions.md`                     | 6.2 line; keep under 2048 bytes                                                                                                                                                                                                                                                                                    |
| AI apps settings UI (ConnectAiApps / SpendingSettings) | Per client: "Answer in the AI app" (default on), "Ask in PixelDoll instead", "Confirm in chat" with disclosure and caps. Host allowance field. Notification toggle. All strings via `app/src/locales/`                                                                                                             |

### 7.2 Companion and broker (desktop/mcp)

- `Cargo.toml`: rmcp `elicitation` feature, for server and the dev client.
- `server.rs call_tool`:
  - Read `client_capabilities()` into `Call.input`.
  - Map `request_state` and `input_responses` to `resume`.
  - Map an `inputRequired` reply to `CallToolResponse::InputRequired` on 2026-07-28 peers, or drive `create_elicitation_with_timeout` then a resume call on legacy peers.
  - `decode_result` gains the `inputRequired` branch, allowed only when `input` was sent.
- `broker.rs`:
  - `Call.input`.
  - Track delivered and answered continuations per session for attestation, cleared on `$session.closed`.
  - Resume calls use the `Interactive` deadline.
- `ipc.rs`: protocol revision 4. The README documents the new fields.
- Tests: a rmcp client on `LATEST` (MRTR) and `V_2025_11_25` (legacy request) covering accept, decline, cancel, timeout, mismatched-arguments resume, capability absent, and session close with a parked continuation.

### 7.3 Shell (desktop/src-tauri)

- `spending.rs`:
  - `source: host | chat` reservations with their own daily allowances.
  - A host reservation requires a broker-attested continuation.
  - Policy fields for chat mode.
- New `loopback.rs`: the ticketed key page and Cloud Sync launcher (4.1, 4.2), plus commands `desktop_key_ticket`, `desktop_signin_ticket` and the event `pixellab-key`, all on the exact-origin capability list in desktop-mcp.md.
- `agent_folder.rs`, `agent_export.rs`, `agent_import.rs`: `choose_*` gains a path-validation entry (5.1); `AllowSetForegroundWindow` handling.
- Later: a `project_folder` grant kind with read and atomic write (5.2).
- `tauri-plugin-notification` with actions (6.1).

### 7.4 Docs

Update all of these:

- `desktop-mcp.md`: consent, the loopback page, the new commands, and the trust paragraph on host-attested answers.
- `mcp-gaps.md`: correct the URL-mode sentence and update the rule section.
- `agent-integration.md`: approvals and paid work sections, and client notes.
- `shared-token-security.md`: add the loopback hop to the security boundary. The key is never in a URL, log or export.
- The client qualification record.

### 7.5 Effort and order

Days are engineering days with tests. All of it is free: no PixelLab generations, and `/balance` only for key validation.

| #   | Step                                                                                                                                                                          | Effort  | Depends on                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------------- |
| 0   | Let the seven work packages merge first. Their touch points (approval.ts, interactions.ts, toolCatalog.ts, catalog.json, studioOnly.ts, instructions.md) are where this lands | -       | -                           |
| 1   | `callContext` + `derive` in the three signal sites. No behavior change                                                                                                        | 1 d     | 0                           |
| 2   | Companion and broker: MRTR, legacy elicitation, IPC rev 4, `agent-elicitation` feature, attestation, Rust tests                                                               | 3–4 d   | - (can run parallel to 0–1) |
| 3   | Renderer reply layer: parked continuations, `inputRequired`, `askApproval` and `confirmIrreversible` routing with the 3.3 schemas, answer mapping, silent window prompt       | 3 d     | 1, 2                        |
| 4   | Native host allowance in `spending.rs`, settings UI (answer in AI app, Ask in PixelDoll override, allowance), notification after approval                                     | 2–3 d   | 3                           |
| 5   | `deferInteraction` `elicit` parameter + `request_folder_access` form route with path validation and foreground handling                                                       | 1–2 d   | 3, request_folder_access WP |
| 6   | Loopback key page + `connect_pixellab` URL route + security review                                                                                                            | 3–4 d   | 3, connect_pixellab WP      |
| 7   | Cloud Sync URL launcher                                                                                                                                                       | 1 d     | 6, deep-link WP             |
| 8   | Notification-action route for no-elicitation hosts                                                                                                                            | 2 d     | 3                           |
| 9   | Chat-confirm trust mode: `confirm_request`, policy, caps, refusal list, disclosure                                                                                            | 2–3 d   | 4                           |
| 10  | WebMCP `requestUserInteraction` wrapper and in-app assistant inline cards                                                                                                     | 1–1.5 d | 1                           |
| 11  | Native project folder target (Desktop)                                                                                                                                        | 4–6 d   | 5                           |
| 12  | Client qualification (Claude Code CLI and extension, VS Code, OpenCode, Cursor, Codex; Claude Desktop for the notification route)                                             | 1–2 d   | 3–8                         |

Totals: about **20–30 days**. A first useful slice is steps 1–4, about 9–11 days: every approval answerable in Claude Code, VS Code and OpenCode, with money bounded natively.

**Checks.** Unit tests for routing and answer mapping (approval, interactions, callContext). Rust tests for both protocols. The Desktop native harness for loopback and spending. Per the AGENTS.md test map, e2e for the settings UI:

- `studio -g "approval"`
- `auth`, plus `studio -g "remembered key|Connect"` for the key route

Approval and dialog plumbing is used across screens, so consider a full `--all` run once at the end.

### 7.6 How this stays compatible with the in-flight work packages

- No helper signature changes. Missing context means the window route, which is today's behavior.
- `deferInteraction`'s new parameter is optional and last.
- New fields on `Approval` are optional.
- New IPC fields are additive behind a protocol revision, and the renderer emits `inputRequired` only when the shell and call opt in.
- The work packages' `connect_pixellab`, `connect_cloud_sync`, `request_project_folder` and `request_folder_access` keep their window flows. Steps 5–7 add an `elicit` descriptor to each afterwards.
- Merge conflicts are limited to the files in step 0.

## Open questions for the owner

1. **Loopback HTTP listener in the shell.** It is new local attack surface, localhost-only. AGENTS.md allows local IPC and the MCP server on the user's machine, but an HTTP listener is a new kind. Approve it, or choose the small native Connect window instead.
2. **Default for "Answer in the AI app".** I recommend on, with a 100-generation daily host allowance, per the owner's autonomy direction.
3. **Chat-confirm defaults.** 10 per request, 30 per day, "Recoverable only". Or should chat mode exist at all, given the notification route covers Claude Desktop without opt-in?
4. **Native project folder.** Worth 4–6 days now, or keep the window click for linking a project folder?

## Sources

- MCP elicitation 2026-07-28: https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation · changelog: https://modelcontextprotocol.io/specification/2026-07-28/changelog · tools: https://modelcontextprotocol.io/specification/2026-07-28/server/tools
- rmcp 3.12.0 local source: `src/model/mrtr.rs`, `src/service/server.rs:925-943, 1063-1090`, `src/service.rs:1322-1330`, CHANGELOG (3.0.0 "add MRTR behavior support (SEP-2322)", 3.6.0 "reject requests to 2026-07-28 clients")
- Claude Code: https://code.claude.com/docs/en/mcp (elicitation modes) · https://code.claude.com/docs/en/hooks (Elicitation hook) · https://github.com/anthropics/claude-code/issues/88075 · https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md (body not retrieved; versions from docs and issue)
- VS Code: https://code.visualstudio.com/docs/copilot/customization/mcp-servers
- OpenCode: https://opencode.ai/docs/mcp-servers/
- Secondary, unverified: https://github.com/offprompt/offprompt/pull/36 · https://mcpstepbystep.com/learn/mcp-client-support/ · https://www.scalekit.com/blog/mcp-elicitation-explained · https://vercel.com/i/mcp-elicitation-form-vs-url-mode
- WebMCP `requestUserInteraction`: https://webmachinelearning.github.io/webmcp/ · https://w3c.github.io/threat-model-webmcp/
- RFC 8252 §7.3 and §8.3 (loopback redirects for native apps), RFC 7636 (PKCE)
- Repo: approval.ts, interactions.ts, filePickerPrompt.ts, desktop/start.ts, paid/index.ts:193-372 and :1094-1130, paid/ledger.ts:4-5, desktop/mcp/src/{server,ipc,broker}.rs, desktop/mcp/README.md, docs/architecture/{desktop-mcp,mcp-gaps,mcp-autonomy}.md, docs/shared-token-security.md, docs/research/2026-12-07-mcp-gaps/account-sync-folders.md, app/src/lib/project-folder/target.ts
