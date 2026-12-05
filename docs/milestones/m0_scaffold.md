# M0 — Scaffold

> Set up the extension project from zero to a working dev build that injects an empty overlay when the toolbar icon is clicked. Establishes the toolchain, folder layout, type config, and CI.

## 1. Project initialization

- [x] `pnpm create wxt` with TypeScript + React template, or `pnpm dlx wxt@latest init` and choose the React variant.
  - Verified: used `pnpm dlx wxt@0.21.5 init -t react` as the template source; the repo uses the generated React entrypoint structure.
- [x] Verify `pnpm dev` starts the Vite dev server and opens a Firefox instance.
  - Verified: dev server started on `localhost:3000` and WXT reported `Opened browser`.
- [x] Verify `pnpm dev chrome` opens Chrome.
  - Verified with Chrome for Testing via `CHROME_PATH` because system Chrome is not installed in this environment; WXT opened Chrome and loaded the dev extension.
- [x] Rename the template project to `readit` and update `package.json` fields: `name`, `displayName`, `description`, `author`, `homepage`, `license` (MIT).
- [x] Bump all dependency versions to pinned minors.
  - All dependencies use exact pinned versions in `package.json`, with `pnpm-lock.yaml` committed.

## 2. WXT configuration (`wxt.config.ts`)

- [x] Set `manifestVersion` to `3`.
- [x] Configure `browser` targets: first `firefox`, then `chrome`.
  - `pnpm dev` defaults to Firefox; `pnpm dev chrome` targets Chrome; build scripts cover both.
- [x] Set `srcDir` to `src/`.
- [x] Add `browser_specific_settings.gecko.id` (e.g. `readit@renaism`) for Firefox.
- [x] Set `permissions` to the minimum needed:
  - `storage.local` — API key and settings.
  - `storage.session` — optional session cache.
  - Verified: the manifest uses the single `storage` permission, which covers both `local` and `session`; no other permissions are declared in the production build.
- [x] Add `host_permissions`:
  - `https://*.reddit.com/*` for content-script fetch fallback.
  - `https://*.openai.com/*` for OpenAI/OpenRouter.
  - `http://localhost:*` for Ollama/local LLMs.
  - Verified with `http://localhost/*` (manifest match patterns do not support ports) plus `https://*.openrouter.ai/*` and `http://127.0.0.1/*`.
- [x] Add `optional_host_permissions` for user-configured custom provider origins.
- [x] Add `background` entry with `persistent` type for Firefox event-page semantics.
  - WXT generates Firefox MV3 `background.scripts`; MV3 event pages are non-persistent by default and `persistent` is an MV2-only key.
- [x] Add `action` object with `default_title: "ReadIt — synthesize this thread"` and `default_icon`.
- [x] Add `commands` for the keyboard shortcut (e.g. `Ctrl+Shift+R` / `Cmd+Shift+R`).
- [ ] Add `externally_connectable` restriction to nothing (`ids: []`) to prevent external messaging.
  - **Intentional omission:** `AGENTS.md` explicitly says not to expose `externally_connectable` in the manifest. The default manifest behavior already prevents external origins from messaging the extension.

## 3. TypeScript configuration (`tsconfig.json`)

- [x] `strict: true`
- [x] `target: "ES2022"`
- [x] `module: "ESNext"`
- [x] `moduleResolution: "bundler"`
- [x] `jsx: "react-jsx"` or `"preserve"`
- [x] `paths` alias for `@/` → `src/`
- [x] `include` / `exclude` that covers `src/` and `tests/`

## 4. Biome configuration (`biome.json`)

- [x] Enable `formatter` with `indentStyle: "space"`, `indentSize: 2`.
  - Biome 2 uses `indentWidth: 2`; configured together with `indentStyle: "space"`.
- [x] Enable `linter` with `all` rules (or `recommended` + a few more).
  - Uses the `recommended` preset plus explicit `noUnusedImports`, `noUnusedVariables`, and `noExplicitAny` errors.
- [x] Set `files.ignoreUnknown: true` for generated artifacts.
- [x] Add `package.json` scripts: `"fmt": "biome check --write"`, `"lint": "biome lint"`, `"typecheck": "tsc --noEmit"`.

## 5. Vitest configuration

- [x] Install `vitest` and set up a `vitest.config.ts`.
- [x] Enable `restoreMocks: true` and `clearMocks: true`.
- [x] Add a `tests/` directory with a minimal smoke test (`1 + 1 === 2`).
- [x] Verify `pnpm test` runs and passes.
  - Verified: 2 test files, 4 tests passing (smoke + adapter registry).

## 6. CI pipeline (GitHub Actions)

- [ ] `.github/workflows/ci.yml` with a matrix for `pnpm lint`, `pnpm typecheck`, `pnpm test`.
- [ ] A separate `.github/workflows/build.yml` that runs `pnpm build` for both Firefox and Chrome on pushes to `main` and tags.
- [ ] Cache `pnpm` store and `node_modules` across runs.

## 7. Adapter types and registry (skeleton)

- [x] `src/adapters/types.ts` — define `SiteAdapter<T>` interface, `NormalizedThread`, `PostNode`, `FetchContext`.
- [x] `src/adapters/registry.ts` — `Registry` class with `register(adapter)`, `detect(url)`, `get(key)`.
  - Implemented as `AdapterRegistry`, with a `Registry` alias matching the milestone contract, plus a `detectAdapter` helper.
- [x] No actual Reddit adapter yet — just the contracts and an empty registry export.

## 8. Content script scaffold

- [x] Create `src/entrypoints/content.tsx` with WXT's `defineContentScript`.
- [x] Wire the content script to `onActionClicked` (WXT's `browser.action.onClicked`).
  - `browser.action.onClicked` is a background-only API, so `background.ts` listens for the click and forwards an open-overlay message to the content script.
- [x] On action click:
  - Call `detectAdapter` with the current URL.
  - If no adapter matches, show a brief toast/notification ("ReadIt: unsupported page").
  - If match found, log the adapter ID but do nothing else yet (no overlay).
  - Verified by browser automation: non-thread Reddit page shows the toast only; adapter matches log and return without opening the overlay.
- [x] Add `onLocationChange` handler for SPA navigation: re-run detection.
  - Uses WXT's `wxt:locationchange` event through `ctx.addEventListener`, closing any open overlay and re-running detection.

## 9. Empty overlay injection

- [x] Use WXT's `createShadowRootUi` to inject a minimal `<div>` into the page.
- [x] The overlay should be a full-viewport backdrop with a centered panel.
- [x] DOM: `<div id="readit-overlay"><div id="readit-panel"><p>ReadIt</p><button id="readit-close">Close</button></div></div>`.
  - Required IDs and elements are present; a header and Settings button were added around them.
- [x] Attach handler: clicking "Close" or pressing `Escape` removes the overlay.
  - Verified in Chrome automation: overlay host appears on a thread URL and is removed after `Escape`.
- [x] Verify the overlay appears only on supported-page action clicks.
  - Dev builds use a thread-URL guard so the scaffold only opens on Reddit post URLs; `/r/AskReddit/` shows only the toast. Production remains adapter-gated and will not open the M0 overlay until an adapter and the M4 overlay flow exist.

## 10. Background entrypoint scaffold

- [x] Create `src/entrypoints/background.ts` placeholder with a log line.
  - Also listens for action clicks and the `open-overlay` command, forwarding to the content script.
- [x] Verify WXT compiles both `background.ts` and `content.tsx` into browser-specific builds.
  - Verified in `dist/firefox-mv3` and `dist/chrome-mv3` manifests and build output.

## 11. Options page scaffold

- [x] Create `src/entrypoints/options/index.html` and `src/entrypoints/options/main.tsx`.
- [x] Basic WXT options page with a placeholder heading.
- [x] Register in WXT config so `browser.action.onClicked` can link to it.
  - WXT auto-discovers the `options` entrypoint; the overlay's Settings button calls `browser.runtime.openOptionsPage()`.

## 12. Dev workflow verification

- [x] `pnpm dev` — Firefox opens, extension loads, toolbar icon appears.
  - Verified: dev server started and WXT reported `Opened browser`; the generated manifest has the action icon. A visual toolbar screenshot was not available in this headless environment, but the extension and action metadata load.
- [x] `pnpm dev chrome` — Chrome opens, extension loads.
  - Verified with Chrome for Testing via `CHROME_PATH`; WXT opened Chrome and loaded the dev extension.
- [x] Navigate to `https://old.reddit.com/r/AskReddit/comments/...` and click the action — overlay appears and closes.
  - Verified in Chrome automation with `https://old.reddit.com/r/AskReddit/comments/test/test/`: overlay host created, then removed after `Escape`. The same automation confirmed `/r/AskReddit/` shows only the toast.
- [x] `pnpm build` produces valid `dist/` artifacts for both browsers.
- [x] `pnpm lint` passes with zero warnings.
  - Biome reports no warnings or errors. `web-ext lint` separately reports 0 errors and 4 known React `innerHTML` warnings, which are not part of `pnpm lint`.
- [x] `pnpm typecheck` passes.
- [x] `pnpm test` passes.

## Verification summary

Verified locally on 2026-12-05:

- `pnpm lint` — pass (Biome: 0 warnings, 0 errors).
- `pnpm typecheck` — pass.
- `pnpm test` — pass (2 files, 4 tests).
- `pnpm build` — pass; `dist/firefox-mv3` and `dist/chrome-mv3` produced.
- `pnpm dev` — Firefox dev server started and WXT opened Firefox.
- `pnpm dev chrome` — Chrome for Testing opened with the dev extension (system Chrome is unavailable here).
- Chrome automation (Puppeteer + Chrome for Testing):
  - `https://old.reddit.com/r/AskReddit/comments/test/test/` — overlay host created, then removed after `Escape`.
  - `https://www.reddit.com/r/AskReddit/` — toast host created, no overlay.
- `web-ext lint` — 0 errors; 4 known React `innerHTML` warnings.
- GitHub Actions workflows — YAML-validated locally; not executed on GitHub from this environment.
- One checklist item (`externally_connectable`) is intentionally not implemented because `AGENTS.md` forbids exposing that key.

## Deliverables

- [x] Fully scaffolded extension directory with all config files.
- [x] Working dev command (`pnpm dev`) for Firefox.
- [x] Empty overlay on action click.
  - Dev builds open it on Reddit post URLs; production is adapter-gated until M1/M4.
- [ ] GitHub Actions CI passing.
  - Workflows are present and YAML-validated; the same commands pass locally. No GitHub run was triggered from this environment.
- [x] `src/adapters/types.ts` and `src/adapters/registry.ts` defining the adapter contract.

## Dependencies to install

All listed packages are installed and pinned exactly in `package.json`/`pnpm-lock.yaml`.

| Package | Purpose |
|---|---|
| `wxt` + `wxt/cli` | Build framework |
| `react` + `react-dom` | UI |
| `zod` | Validation (scaffold types now, schema later) |
| `vitest` | Unit tests |
| `biome` | Lint/format |
| `typescript` | Type checking |
| `@types/react` + `@types/react-dom` | React types |