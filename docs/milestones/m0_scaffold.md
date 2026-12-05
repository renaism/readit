# M0 — Scaffold

> Set up the extension project from zero to a working dev build that injects an empty overlay when the toolbar icon is clicked. Establishes the toolchain, folder layout, type config, and CI.

## 1. Project initialization

- [ ] `pnpm create wxt` with TypeScript + React template, or `pnpm dlx wxt@latest init` and choose the React variant.
- [ ] Verify `pnpm dev` starts the Vite dev server and opens a Firefox instance.
- [ ] Verify `pnpm dev chrome` opens Chrome.
- [ ] Rename the template project to `readit` and update `package.json` fields: `name`, `displayName`, `description`, `author`, `homepage`, `license` (MIT).
- [ ] Bump all dependency versions to pinned minors.

## 2. WXT configuration (`wxt.config.ts`)

- [ ] Set `manifestVersion` to `3`.
- [ ] Configure `browser` targets: first `firefox`, then `chrome`.
- [ ] Set `srcDir` to `src/`.
- [ ] Add `browser_specific_settings.gecko.id` (e.g. `readit@renaism`) for Firefox.
- [ ] Set `permissions` to the minimum needed:
  - `storage.local` — API key and settings.
  - `storage.session` — optional session cache.
- [ ] Add `host_permissions`:
  - `https://*.reddit.com/*` for content-script fetch fallback.
  - `https://*.openai.com/*` for OpenAI/OpenRouter.
  - `http://localhost:*` for Ollama/local LLMs.
- [ ] Add `optional_host_permissions` for user-configured custom provider origins.
- [ ] Add `background` entry with `persistent` type for Firefox event-page semantics.
- [ ] Add `action` object with `default_title: "ReadIt — synthesize this thread"` and `default_icon`.
- [ ] Add `commands` for the keyboard shortcut (e.g. `Ctrl+Shift+R` / `Cmd+Shift+R`).
- [ ] Add `externally_connectable` restriction to nothing (`ids: []`) to prevent external messaging.

## 3. TypeScript configuration (`tsconfig.json`)

- [ ] `strict: true`
- [ ] `target: "ES2022"`
- [ ] `module: "ESNext"`
- [ ] `moduleResolution: "bundler"`
- [ ] `jsx: "react-jsx"` or `"preserve"`
- [ ] `paths` alias for `@/` → `src/`
- [ ] `include` / `exclude` that covers `src/` and `tests/`

## 4. Biome configuration (`biome.json`)

- [ ] Enable `formatter` with `indentStyle: "space"`, `indentSize: 2`.
- [ ] Enable `linter` with `all` rules (or `recommended` + a few more).
- [ ] Set `files.ignoreUnknown: true` for generated artifacts.
- [ ] Add `package.json` scripts: `"fmt": "biome check --write"`, `"lint": "biome lint"`, `"typecheck": "tsc --noEmit"`.

## 5. Vitest configuration

- [ ] Install `vitest` and set up a `vitest.config.ts`.
- [ ] Enable `restoreMocks: true` and `clearMocks: true`.
- [ ] Add a `tests/` directory with a minimal smoke test (`1 + 1 === 2`).
- [ ] Verify `pnpm test` runs and passes.

## 6. CI pipeline (GitHub Actions)

- [ ] `.github/workflows/ci.yml` with a matrix for `pnpm lint`, `pnpm typecheck`, `pnpm test`.
- [ ] A separate `.github/workflows/build.yml` that runs `pnpm build` for both Firefox and Chrome on pushes to `main` and tags.
- [ ] Cache `pnpm` store and `node_modules` across runs.

## 7. Adapter types and registry (skeleton)

- [ ] `src/adapters/types.ts` — define `SiteAdapter<T>` interface, `NormalizedThread`, `PostNode`, `FetchContext`.
- [ ] `src/adapters/registry.ts` — `Registry` class with `register(adapter)`, `detect(url)`, `get(key)`.
- [ ] No actual Reddit adapter yet — just the contracts and an empty registry export.

## 8. Content script scaffold

- [ ] Create `src/entrypoints/content.tsx` with WXT's `defineContentScript`.
- [ ] Wire the content script to `onActionClicked` (WXT's `browser.action.onClicked`).
- [ ] On action click:
  - Call `detectAdapter` with the current URL.
  - If no adapter matches, show a brief toast/notification ("ReadIt: unsupported page").
  - If match found, log the adapter ID but do nothing else yet (no overlay).
- [ ] Add `onLocationChange` handler for SPA navigation: re-run detection.

## 9. Empty overlay injection

- [ ] Use WXT's `createShadowRootUi` to inject a minimal `<div>` into the page.
- [ ] The overlay should be a full-viewport backdrop with a centered panel.
- [ ] DOM: `<div id="readit-overlay"><div id="readit-panel"><p>ReadIt</p><button id="readit-close">Close</button></div></div>`.
- [ ] Attach handler: clicking "Close" or pressing `Escape` removes the overlay.
- [ ] Verify the overlay appears only on supported-page action clicks.

## 10. Background entrypoint scaffold

- [ ] Create `src/entrypoints/background.ts` placeholder with a log line.
- [ ] Verify WXT compiles both `background.ts` and `content.tsx` into browser-specific builds.

## 11. Options page scaffold

- [ ] Create `src/entrypoints/options/index.html` and `src/entrypoints/options/main.tsx`.
- [ ] Basic WXT options page with a placeholder heading.
- [ ] Register in WXT config so `browser.action.onClicked` can link to it.

## 12. Dev workflow verification

- [ ] `pnpm dev` — Firefox opens, extension loads, toolbar icon appears.
- [ ] `pnpm dev chrome` — Chrome opens, extension loads.
- [ ] Navigate to `https://old.reddit.com/r/AskReddit/comments/...` and click the action — overlay appears and closes.
- [ ] `pnpm build` produces valid `dist/` artifacts for both browsers.
- [ ] `pnpm lint` passes with zero warnings.
- [ ] `pnpm typecheck` passes.
- [ ] `pnpm test` passes.

## Deliverables

- Fully scaffolded extension directory with all config files.
- Working dev command (`pnpm dev`) for Firefox.
- Empty overlay on action click.
- GitHub Actions CI passing.
- `src/adapters/types.ts` and `src/adapters/registry.ts` defining the adapter contract.

## Dependencies to install

| Package | Purpose |
|---|---|
| `wxt` + `wxt/cli` | Build framework |
| `react` + `react-dom` | UI |
| `zod` | Validation (scaffold types now, schema later) |
| `vitest` | Unit tests |
| `biome` | Lint/format |
| `typescript` | Type checking |
| `@types/react` + `@types/react-dom` | React types |