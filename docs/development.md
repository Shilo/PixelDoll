# Develop PixelDoll

For the hosted app and Studio workflow, see the [PixelDoll README](../README.md) and [user guide](user-guide.md).
For the desktop build and separate native checks, see [Desktop and MCP architecture](architecture/desktop-mcp.md#build-the-windows-installer) and [desktop MCP integration tests](../desktop/test/README.md).

## Run locally

Use **Node.js 24.22.1** (`.nvmrc`) with its bundled **npm 11.19.1**. Dependency versions and the lockfile are pinned.
Run the app commands below from `app/`.

```sh
cd app
npm ci
npm run dev        # http://localhost:5173
```

Open `#/` for character selection; the bundled demo needs no key. Choose **Customize** to dress it or try **Top-down** and **Side-scroller** movement. To generate, open **More options → Connect PixelLab** and paste a key from
<https://pixellab.ai/account>. It stays in memory unless you check _Remember on this device_, and is only sent to
`api.pixellab.ai`. The local and hosted sites use the same connection flow.

Remembered keys use `localStorage['pixellabApiKey']`, shared with every app on the same origin. `https://pixeldoll.app/`
is its own origin. A key remembered there is available only to pages on that origin.
Only this name is used; older saved names are ignored and are
not migrated. Forget removes the shared saved key. Other open apps read it on their next load.

**Agent mode (AI agents only).** Automated agents (Claude, Codex, …) that test generations use a separate dev server:

```sh
npm run dev:agent   # http://localhost:5199, Vite mode "agent" (launch config "app-dev-agent")
```

It reads `PIXELLAB_API_KEY_AGENT_DEV` from a git-ignored `.env` at the repo root, server-side, and serves it at `/__dev/pixellab-key`
only to same-origin requests from localhost (`cache-control: no-store`). The app connects automatically and shows an
**Agent mode** badge. Humans don't use it. None of it exists outside `vite --mode agent`: Vite loads no `.env` files at all
(`envDir: false`, no `VITE_` variables), `vite build --mode agent` refuses to run, and CI fails if `dist/` mentions it. Never
commit `.env` and never print the key. See [AGENTS.md](../AGENTS.md).

The dev server exposes the `#/m1`, `#/m3`, `#/m4`, and `#/m5` harnesses and browser self-tests at `#/selftest`.
Their extra fixtures (s1, s4rig, s5) live in `app/dev-fixtures/`. The production build ships the demo fixture `s2`.

## Build and test

```sh
npm ci
npm run build      # -> app/dist (base './', works under any sub-path)
npm run preview    # serves app/dist on http://localhost:4173
npm run check      # strict Svelte, build-config and test type checks
npm test -- carousel.test.ts     # affected Vitest file, add other files on the same line
npm run test:all                # all unit files
```

On a workstation, `npm test` needs a file filter. A title by itself still collects the entire suite. Use `npm run test:all` (also `npm run selftest`) for an intentional full run. Local runs share a worker budget across checkouts. GitHub Actions still runs the complete suite.

For the local verification rules and spec map, see [Testing](../AGENTS.md#testing). For the tradeoffs, examples and CI timing data, see [test performance](testing/test-performance.md).

**Browser regression tests** use `@playwright/test` **1.65.0** with managed Chromium. They start their own local servers, skip the production build for known dev-only selections, exercise Studio workflows against the production build and run browser-only PNG/IndexedDB self-tests against the dev harness. Tests use the bundled demo, isolated storage and blocked PixelLab API requests: no key or credits are needed.

```sh
npx playwright install chromium   # first time only; a bare Linux machine may also need --with-deps
npm run e2e -- studio.spec.ts -g "toast activation"  # one affected flow
npm run e2e -- --all              # full browser run
```

Set `PLAYWRIGHT_CHANNEL=msedge` for an optional installed-Edge run. That is a separate check; a Chromium pass does not establish cross-browser compatibility. On a workstation `npm run e2e` runs one at a time per machine: a second run, from any checkout, waits for the first. `E2E_PREVIEW_PORT` and `E2E_DEV_PORT` change its local ports when the defaults are taken. `BASE` can point it at an already-running normal local server; keyless regressions do not need the agent server.

For large selections the wrapper may stop before queuing. Narrow the command with `-g` or append `--all` to confirm the same selection. Passing `--all` alone runs the full suite.

For screenshots, run `node app/scripts/shoot-mvp.mjs` from the repo root. Its output stays local in `docs/testing/img/`.
See [toolchain validation](testing/toolchain-standardization-2026-10-22.md).

## CI and deploy to GitHub Pages

[.github/workflows/pages.yml](../.github/workflows/pages.yml) runs on each push to main and each pull request that changes `app/`, `services/` or the workflow: `npm ci`, `npm run check`,
`npm test` and `npm run e2e` in `app/`; the browser command includes a build and a **dist guard** that fails the run if `app/dist` contains `__dev`,
`pixellab-key`, `PIXELLAB_API_KEY_AGENT_DEV`, agent-mode code, any `.env*` file or any source map. On a push to `main` it also deploys
`app/dist` to GitHub Pages. A manual run performs the checks and can also deploy from `main` with the `deploy` input. The workflow
requires no PixelLab secret or key environment variable. Enable Pages once: **Settings → Pages → Build and deployment → Source: GitHub
Actions**. The site is served at <https://pixeldoll.app/>, a custom domain verified on the GitHub account with HTTPS
enforced; `https://shilo.github.io/PixelDoll/` redirects there. The same build also works under a sub-path (a fork's
`<user>.github.io/PixelDoll/`) because Vite's `base` is `./` and the router uses `#/` hashes.

GitHub Pages cannot set response headers, so the Content-Security-Policy is a `<meta>` tag in `app/index.html`. It allows
scripts from `'self'` only and network calls to `api.pixellab.ai` and PixelLab's image hosts. Add any new origin there.

**Serve PixelDoll from its own origin.** Browsers isolate storage per origin (scheme + host + port), not per path. Every
project site of an account (`https://<user>.github.io/<repo>/`) shares the origin `https://<user>.github.io`. Any page on it
(another repo, a demo with third-party scripts, an XSS anywhere) can read PixelDoll's IndexedDB (projects, prompts, job
ledger), a key saved with "Remember on this device" (`localStorage`), and its same-origin `BroadcastChannel`. So deploy to
either:

- a custom domain (Settings → Pages → Custom domain), **recommended**, or
- a user or organization root site (`<name>.github.io`) that hosts nothing else.

The official site uses the custom domain `https://pixeldoll.app/`. A fork deployed as a project path is fine for trying
the demo, but for real work (your key, saved projects) use a custom domain. Never deploy it as a project path next to pages you do not control. PixelDoll keeps the key
in memory per tab by default and never broadcasts it to other tabs. Connect in the active queue tab, or close that tab to
run work here. The Connect sheet warns when "Remember" is turned on at a `*.github.io` project path.

## Repo layout

| Path      | What                                                                                                                                                                                                                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app/`    | The Studio (Svelte 5 + Vite 8 + TS). `src/studio/` UI, `src/lib/` pipeline (pixellab, rig, items, dress, compose, export, store), `src/ui/` M1–M5 harnesses, `public/fixtures/s2/` demo data, `dev-fixtures/` dev-server-only fixtures, `scripts/` selftest, e2e, screenshots, fixture builders. |
| `spikes/` | Node spikes S1–S5 against the live API (`spikes/api/*.mjs`).                                                                                                                                                                                                                                     |
| `docs/`   | Research, spikes, architecture, manifest spec, design, test reports. Start at the [docs index](README.md). `docs/media/` holds the README images.                                                                                                                                                |

Evidence media (spike outputs `spikes/api/out/`, test screenshots `docs/testing/img/`, design screenshots
`docs/design/screenshots/`) and the D2 mockup app `design-mockups/` are no longer tracked on `main`. They live at commit
[1f95029](https://github.com/Shilo/PixelDoll/tree/b35253a395f9a414f3c131ce43183ce25ff570fe); report links point there.
